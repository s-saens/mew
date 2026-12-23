use mew_agent_daemon::ipc_auth;
use mew_agent_daemon::{AgentDaemon, DaemonConfig};
use serde_json::{json, Value};
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

static SEQ: AtomicUsize = AtomicUsize::new(1);

fn temp_dir(label: &str) -> PathBuf {
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let n = SEQ.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!("mew-agent-daemon-{label}-{}-{ts}-{n}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    dir
}

/// Writes a small Node stub ACP adapter supporting multi-session multiplexing,
/// session/load mismatch simulation, permission ID reuse, and crash simulation.
fn write_stub_adapter(dir: &Path) -> PathBuf {
    let script = dir.join("stub-acp-adapter.mjs");
    fs::write(
        &script,
        r#"
import readline from 'node:readline'

const sessions = new Map()
let nextSession = 1
const pendingPerms = new Map()
let nextReqId = 100

const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n')

const rl = readline.createInterface({ input: process.stdin })
rl.on('line', (line) => {
  if (!line.trim()) return
  const msg = JSON.parse(line)

  // Response from daemon to our permission request
  if (!msg.method && msg.id !== undefined) {
    const entry = pendingPerms.get(msg.id)
    pendingPerms.delete(msg.id)
    if (entry) {
      const outcome = msg.result?.outcome?.outcome ?? 'unknown'
      const opt = msg.result?.outcome?.optionId ?? ''
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: { sessionId: entry.sessionId, update: { type: 'perm_resolved', outcome, opt, pid: process.pid } },
      })
      send({
        jsonrpc: '2.0',
        id: entry.promptRpcId,
        result: { stopReason: 'end_turn', outcome, pid: process.pid },
      })
    }
    return
  }

  const { id, method, params = {} } = msg
  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: { protocolVersion: 1, agentCapabilities: { loadSession: true } },
    })
    return
  }
  if (method === 'session/new') {
    const sid = `s-${process.pid}-${nextSession++}`
    sessions.set(sid, { pid: process.pid })
    send({ jsonrpc: '2.0', id, result: { sessionId: sid } })
    return
  }
  if (method === 'session/load') {
    const sid = params.sessionId
    if (process.env.STUB_MISMATCH_LOAD === '1') {
      send({ jsonrpc: '2.0', id, result: { sessionId: 'wrong-session-id' } })
      return
    }
    sessions.set(sid, { pid: process.pid })
    send({ jsonrpc: '2.0', id, result: { sessionId: sid } })
    return
  }
  if (method === 'session/prompt') {
    const sid = params.sessionId
    const text = params.prompt?.[0]?.text ?? ''
    if (text === 'CRASH') {
      process.exit(42)
    }
    if (text === 'ASK_PERM') {
      // Deliberately reuse fixed request ID 7 across turns/sessions to test handle isolation.
      const reqId = 7 + (pendingPerms.has(7) ? nextReqId++ : 0)
      pendingPerms.set(reqId, { sessionId: sid, promptRpcId: id })
      send({
        jsonrpc: '2.0',
        id: reqId,
        method: 'session/request_permission',
        params: { sessionId: sid, tool: 'shell', text },
      })
      return
    }
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { sessionId: sid, update: { type: 'chunk', text: `echo:${text}`, pid: process.pid } },
    })
    send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn', pid: process.pid } })
    return
  }
  if (method === 'session/cancel' || method === 'session/close') {
    if (method === 'session/close') sessions.delete(params.sessionId)
    return
  }
  if (id !== undefined) {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `unknown ${method}` } })
  }
})
"#,
    )
    .unwrap();
    script
}

struct TestClient {
    reader: BufReader<UnixStream>,
    writer: UnixStream,
    next_id: u64,
}

impl TestClient {
    fn connect(socket: &Path, ipc_dir: &Path) -> Self {
        let key = ipc_auth::load_or_create_key(ipc_dir, false).unwrap();
        let mut stream = UnixStream::connect(socket).unwrap();
        let endpoint = socket.to_string_lossy().to_string();
        ipc_auth::connect_handshake(&mut stream, &endpoint, &key).unwrap();
        let writer = stream.try_clone().unwrap();
        Self {
            reader: BufReader::new(stream),
            writer,
            next_id: 1,
        }
    }

    fn send_req(&mut self, mut payload: Value) -> u64 {
        let id = self.next_id;
        self.next_id += 1;
        payload["id"] = json!(id);
        writeln!(self.writer, "{payload}").unwrap();
        self.writer.flush().unwrap();
        id
    }

    fn read_msg(&mut self) -> Value {
        let mut line = String::new();
        let n = self.reader.read_line(&mut line).unwrap();
        assert!(n > 0, "unexpected EOF from daemon");
        serde_json::from_str(&line).unwrap()
    }

    fn call(&mut self, payload: Value) -> (Value, Vec<Value>) {
        let id = self.send_req(payload);
        let mut events = Vec::new();
        loop {
            let msg = self.read_msg();
            if msg.get("id") == Some(&json!(id)) {
                return (msg, events);
            }
            events.push(msg);
        }
    }

    fn wait_event<F>(&mut self, predicate: F) -> Value
    where
        F: Fn(&Value) -> bool,
    {
        loop {
            let msg = self.read_msg();
            if msg.get("type") == Some(&json!("event")) && predicate(&msg) {
                return msg;
            }
        }
    }
}

fn start_daemon(dir: &Path, idle_ms: u64) -> (PathBuf, PathBuf, std::sync::Arc<AgentDaemon>, thread::JoinHandle<()>) {
    let socket = dir.join("daemon.sock");
    let ipc_dir = dir.join("ipc");
    let mut cfg = DaemonConfig::new(socket.clone(), ipc_dir.clone());
    cfg.idle_hibernate_ms = idle_ms;
    let daemon = AgentDaemon::new(cfg);
    let runner = std::sync::Arc::clone(&daemon);
    let handle = thread::spawn(move || {
        runner.serve().unwrap();
    });
    for _ in 0..100 {
        if socket.exists() {
            break;
        }
        thread::sleep(Duration::from_millis(10));
    }
    assert!(socket.exists(), "daemon socket was not created");
    (socket, ipc_dir, daemon, handle)
}

#[test]
fn rejects_invalid_hmac_handshake() {
    let dir = temp_dir("auth");
    let (socket, ipc_dir, daemon, handle) = start_daemon(&dir, 0);
    let mut stream = UnixStream::connect(&socket).unwrap();
    let mut reader = BufReader::new(stream.try_clone().unwrap());
    let mut challenge = String::new();
    reader.read_line(&mut challenge).unwrap();
    let parsed: Value = serde_json::from_str(&challenge).unwrap();
    assert_eq!(parsed["protocol"], "mew-private-ipc-1");

    writeln!(
        stream,
        "{}",
        json!({ "nonce": parsed["nonce"], "proof": "0".repeat(64) })
    )
    .unwrap();
    stream.flush().unwrap();

    // Daemon must drop unauthenticated socket immediately without responding to commands.
    let _ = writeln!(stream, "{}", json!({ "id": 1, "op": "status" }));
    let _ = stream.flush();
    let mut line = String::new();
    let n = reader.read_line(&mut line).unwrap_or(0);
    assert_eq!(n, 0, "unauthenticated client received data: {line}");

    let mut valid = TestClient::connect(&socket, &ipc_dir);
    let (resp, _) = valid.call(json!({ "op": "shutdown" }));
    assert_eq!(resp["ok"], true);
    daemon.request_stop();
    handle.join().unwrap();
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn multiplexes_20_concurrent_tabs_on_single_adapter_and_drains_on_hibernate() {
    let dir = temp_dir("mux20");
    let adapter = write_stub_adapter(&dir);
    let (socket, ipc_dir, _daemon, handle) = start_daemon(&dir, 0);
    let mut client = TestClient::connect(&socket, &ipc_dir);

    let (sub, _) = client.call(json!({ "op": "subscribe" }));
    assert_eq!(sub["ok"], true);

    let mut adapter_pids = Vec::new();
    for i in 0..20 {
        let (resp, _) = client.call(json!({
            "op": "open_session",
            "tabId": format!("tab_{i}"),
            "poolKey": "claude:default",
            "runtime": "claude",
            "cwd": dir.to_string_lossy(),
            "adapterCmd": ["node", adapter.to_string_lossy()],
            "adapterEnv": { "SECRET_SHOULD_NOT_LEAK": "super-secret" },
        }));
        assert_eq!(resp["ok"], true, "open failed: {resp}");
        adapter_pids.push(resp["result"]["adapterPid"].as_u64().unwrap());
    }

    // All 20 tabs must share exactly 1 adapter process.
    let first_pid = adapter_pids[0];
    assert!(adapter_pids.iter().all(|&p| p == first_pid));

    let (status, _) = client.call(json!({ "op": "status" }));
    assert_eq!(status["result"]["pools"].as_array().unwrap().len(), 1);
    assert_eq!(status["result"]["pools"][0]["activeSessions"], 20);
    assert!(!status.to_string().contains("super-secret"));

    // Send prompts to all 20 tabs concurrently from separate client sockets.
    let mut handles = Vec::new();
    for i in 0..20 {
        let s = socket.clone();
        let d = ipc_dir.clone();
        handles.push(thread::spawn(move || {
            let mut c = TestClient::connect(&s, &d);
            let (resp, _) = c.call(json!({
                "op": "prompt",
                "tabId": format!("tab_{i}"),
                "prompt": [{ "type": "text", "text": format!("msg-{i}") }],
            }));
            assert_eq!(resp["ok"], true, "prompt failed: {resp}");
            assert_eq!(resp["result"]["pid"].as_u64().unwrap(), first_pid);
        }));
    }
    for h in handles {
        h.join().unwrap();
    }

    // Verify each tab received only its own message via history.
    for i in 0..20 {
        let (hist, _) = client.call(json!({ "op": "history", "tabId": format!("tab_{i}") }));
        assert_eq!(hist["result"]["total"], 1);
        assert_eq!(
            hist["result"]["events"][0]["update"]["text"],
            format!("echo:msg-{i}")
        );
    }

    // Hibernate all 20 tabs; only the last one drains the shared adapter pool.
    for i in 0..19 {
        let (resp, _) = client.call(json!({ "op": "hibernate_session", "tabId": format!("tab_{i}") }));
        assert_eq!(resp["ok"], true);
        assert_eq!(resp["result"]["drainedPool"], false);
    }
    let (resp, _) = client.call(json!({ "op": "hibernate_session", "tabId": "tab_19" }));
    assert_eq!(resp["ok"], true);
    assert_eq!(resp["result"]["drainedPool"], true);

    // Read-only calls must never wake a hibernated adapter.
    let (status_after, _) = client.call(json!({ "op": "status" }));
    assert_eq!(status_after["result"]["pools"].as_array().unwrap().len(), 0);
    let (hist_after, _) = client.call(json!({ "op": "history", "tabId": "tab_0" }));
    assert_eq!(hist_after["result"]["total"], 1);
    let (status_still_idle, _) = client.call(json!({ "op": "status" }));
    assert_eq!(status_still_idle["result"]["pools"].as_array().unwrap().len(), 0);

    // Prompting a hibernated tab wakes a fresh adapter and loads the same sessionId.
    let (wake_resp, _) = client.call(json!({
        "op": "prompt",
        "tabId": "tab_0",
        "prompt": [{ "type": "text", "text": "after-wake" }],
    }));
    assert_eq!(wake_resp["ok"], true, "wake failed: {wake_resp}");
    let (status_woke, _) = client.call(json!({ "op": "status" }));
    assert_eq!(status_woke["result"]["pools"].as_array().unwrap().len(), 1);
    assert_eq!(status_woke["result"]["pools"][0]["activeSessions"], 1);

    let (shutdown, _) = client.call(json!({ "op": "shutdown" }));
    assert_eq!(shutdown["ok"], true);
    handle.join().unwrap();
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn isolates_pool_crashes_and_permission_handles() {
    let dir = temp_dir("isolate");
    let adapter = write_stub_adapter(&dir);
    let (socket, ipc_dir, _daemon, handle) = start_daemon(&dir, 0);
    let mut client = TestClient::connect(&socket, &ipc_dir);
    let (sub, _) = client.call(json!({ "op": "subscribe" }));
    assert_eq!(sub["ok"], true);

    let (a, _) = client.call(json!({
        "op": "open_session",
        "tabId": "acct_a_1",
        "poolKey": "claude:acct-a",
        "runtime": "claude",
        "cwd": dir.to_string_lossy(),
        "adapterCmd": ["node", adapter.to_string_lossy()],
    }));
    let (b, _) = client.call(json!({
        "op": "open_session",
        "tabId": "acct_b_1",
        "poolKey": "claude:acct-b",
        "runtime": "claude",
        "cwd": dir.to_string_lossy(),
        "adapterCmd": ["node", adapter.to_string_lossy()],
    }));
    let pid_a = a["result"]["adapterPid"].as_u64().unwrap();
    let pid_b = b["result"]["adapterPid"].as_u64().unwrap();
    assert_ne!(pid_a, pid_b, "distinct pool keys must use distinct adapters");

    // Trigger permission request on tab B (adapter uses ID 7).
    let perm_prompt_id = client.send_req(json!({
        "op": "prompt",
        "tabId": "acct_b_1",
        "prompt": [{ "type": "text", "text": "ASK_PERM" }],
    }));
    let perm_evt = client.wait_event(|m| m["event"]["type"] == "permission_request");
    let perm_handle = perm_evt["event"]["handle"].as_u64().unwrap();

    // Wrong tab must not be allowed to resolve tab B's handle.
    let (wrong, _) = client.call(json!({
        "op": "resolve_permission",
        "tabId": "acct_a_1",
        "handle": perm_handle,
        "optionId": "allow_once",
    }));
    assert_eq!(wrong["ok"], false);

    // Crash pool A; pool B must keep running cleanly.
    let (crash, _) = client.call(json!({
        "op": "prompt",
        "tabId": "acct_a_1",
        "prompt": [{ "type": "text", "text": "CRASH" }],
    }));
    assert_eq!(crash["ok"], false);

    // Now approve tab B's pending permission and verify its turn completes on original pid_b.
    let (ok_perm, _) = client.call(json!({
        "op": "resolve_permission",
        "tabId": "acct_b_1",
        "handle": perm_handle,
        "optionId": "allow_once",
    }));
    assert_eq!(ok_perm["ok"], true);
    loop {
        let msg = client.read_msg();
        if msg.get("id") == Some(&json!(perm_prompt_id)) {
            assert_eq!(msg["ok"], true);
            assert_eq!(msg["result"]["pid"].as_u64().unwrap(), pid_b);
            break;
        }
    }

    // Reusing the same handle must fail.
    let (reuse, _) = client.call(json!({
        "op": "resolve_permission",
        "tabId": "acct_b_1",
        "handle": perm_handle,
        "optionId": "allow_once",
    }));
    assert_eq!(reuse["ok"], false);

    let (shutdown, _) = client.call(json!({ "op": "shutdown" }));
    assert_eq!(shutdown["ok"], true);
    handle.join().unwrap();
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn rejects_mismatched_session_id_on_load() {
    let dir = temp_dir("mismatch");
    let adapter = write_stub_adapter(&dir);
    let (socket, ipc_dir, _daemon, handle) = start_daemon(&dir, 0);
    let mut client = TestClient::connect(&socket, &ipc_dir);

    let (resp, _) = client.call(json!({
        "op": "open_session",
        "tabId": "tab_m",
        "poolKey": "claude:mismatch",
        "runtime": "claude",
        "cwd": dir.to_string_lossy(),
        "adapterCmd": ["node", adapter.to_string_lossy()],
        "adapterEnv": { "STUB_MISMATCH_LOAD": "1" },
        "sessionId": "expected-session-id",
    }));
    assert_eq!(resp["ok"], false);
    assert!(resp["error"].as_str().unwrap().contains("mismatched"));

    let (shutdown, _) = client.call(json!({ "op": "shutdown" }));
    assert_eq!(shutdown["ok"], true);
    handle.join().unwrap();
    let _ = fs::remove_dir_all(&dir);
}
