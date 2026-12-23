//! Shared ACP adapter process pool keyed by `(runtime, account/env)` fingerprint.

use crate::protocol::{read_bounded_line, MAX_LINE_BYTES};
use crate::session::AdapterLaunchSpec;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{self, BufReader, Write};
use std::os::unix::process::CommandExt;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

const TERMINATE_GRACE: Duration = Duration::from_millis(1500);
const DEFAULT_RPC_TIMEOUT: Duration = Duration::from_secs(120);

pub trait PoolCallbacks: Send + Sync + 'static {
    fn on_notification(&self, pool_key: &str, method: &str, params: Value);
    fn on_server_request(&self, pool_key: &str, request_id: Value, method: &str, params: Value);
    fn on_pool_exit(&self, pool_key: &str, adapter_pid: u32, reason: String);
}

struct ChildHandle {
    child: Child,
    pgid: i32,
}

pub struct AdapterPool {
    pub pool_key: String,
    pub runtime: String,
    pub pid: u32,
    next_rpc_id: AtomicU64,
    writer: Mutex<Option<ChildStdin>>,
    pending: Mutex<HashMap<u64, mpsc::Sender<Result<Value, String>>>>,
    child: Mutex<Option<ChildHandle>>,
    alive: AtomicBool,
    exited_notified: AtomicBool,
    initialized: AtomicBool,
    callbacks: Arc<dyn PoolCallbacks>,
}

impl AdapterPool {
    pub fn spawn(
        pool_key: String,
        runtime: String,
        spec: &AdapterLaunchSpec,
        cwd: &str,
        callbacks: Arc<dyn PoolCallbacks>,
    ) -> io::Result<Arc<Self>> {
        if spec.cmd.is_empty() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "adapterCmd must not be empty",
            ));
        }

        let mut command = Command::new(&spec.cmd[0]);
        if spec.cmd.len() > 1 {
            command.args(&spec.cmd[1..]);
        }
        command
            .current_dir(cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        for (key, value) in &spec.env {
            command.env(key, value);
        }
        // Own process group so draining an empty pool reaps the adapter and its descendants.
        unsafe {
            command.pre_exec(|| {
                if libc::setsid() == -1 {
                    return Err(io::Error::last_os_error());
                }
                Ok(())
            });
        }

        let mut child = command.spawn()?;
        let pid = child.id();
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| io::Error::new(io::ErrorKind::BrokenPipe, "missing adapter stdin"))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| io::Error::new(io::ErrorKind::BrokenPipe, "missing adapter stdout"))?;

        let pool = Arc::new(Self {
            pool_key,
            runtime,
            pid,
            next_rpc_id: AtomicU64::new(1),
            writer: Mutex::new(Some(stdin)),
            pending: Mutex::new(HashMap::new()),
            child: Mutex::new(Some(ChildHandle {
                child,
                pgid: pid as i32,
            })),
            alive: AtomicBool::new(true),
            exited_notified: AtomicBool::new(false),
            initialized: AtomicBool::new(false),
            callbacks,
        });

        let reader_pool = Arc::clone(&pool);
        thread::Builder::new()
            .name(format!("mew-pool-{}", pool.pool_key))
            .spawn(move || {
                let mut reader = BufReader::new(stdout);
                let reason = loop {
                    match read_bounded_line(&mut reader, MAX_LINE_BYTES) {
                        Ok(Some(line)) => {
                            if line.trim().is_empty() {
                                continue;
                            }
                            match serde_json::from_str::<Value>(&line) {
                                Ok(msg) => reader_pool.dispatch_message(msg),
                                Err(err) => {
                                    break format!("invalid adapter JSON: {err}");
                                }
                            }
                        }
                        Ok(None) => break "adapter stdout closed".to_string(),
                        Err(err) => break format!("adapter read error: {err}"),
                    }
                };
                reader_pool.handle_exit(reason);
            })?;

        Ok(pool)
    }

    pub fn is_alive(&self) -> bool {
        self.alive.load(Ordering::Acquire)
    }

    pub fn is_initialized(&self) -> bool {
        self.initialized.load(Ordering::Acquire)
    }

    pub fn initialize(&self) -> io::Result<Value> {
        let reply = self.request(
            "initialize",
            json!({
                "protocolVersion": 1,
                "clientCapabilities": {
                    "auth": { "terminal": true },
                    "elicitation": { "url": {} },
                    "session": { "configOptions": {} },
                    "_meta": { "terminal-auth": true }
                }
            }),
            Duration::from_secs(30),
        )?;
        let version = reply.get("protocolVersion").and_then(Value::as_u64);
        if version != Some(1) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                format!("unsupported ACP protocolVersion: {version:?}"),
            ));
        }
        self.initialized.store(true, Ordering::Release);
        Ok(reply)
    }

    pub fn send_raw(&self, message: &Value) -> io::Result<()> {
        if !self.is_alive() {
            return Err(io::Error::new(
                io::ErrorKind::BrokenPipe,
                "adapter pool is not running",
            ));
        }
        let encoded = serde_json::to_string(message)
            .map_err(|err| io::Error::new(io::ErrorKind::InvalidData, err))?;
        let mut guard = self
            .writer
            .lock()
            .map_err(|_| io::Error::new(io::ErrorKind::Other, "writer lock poisoned"))?;
        let stdin = guard
            .as_mut()
            .ok_or_else(|| io::Error::new(io::ErrorKind::BrokenPipe, "adapter stdin closed"))?;
        stdin.write_all(encoded.as_bytes())?;
        stdin.write_all(b"\n")?;
        stdin.flush()
    }

    pub fn notify(&self, method: &str, params: Value) -> io::Result<()> {
        self.send_raw(&json!({
            "jsonrpc": "2.0",
            "method": method,
            "params": params,
        }))
    }

    pub fn reply(&self, request_id: Value, result: Value) -> io::Result<()> {
        self.send_raw(&json!({
            "jsonrpc": "2.0",
            "id": request_id,
            "result": result,
        }))
    }

    pub fn request(&self, method: &str, params: Value, timeout: Duration) -> io::Result<Value> {
        let id = self.next_rpc_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        {
            let mut pending = self
                .pending
                .lock()
                .map_err(|_| io::Error::new(io::ErrorKind::Other, "pending lock poisoned"))?;
            pending.insert(id, tx);
        }

        if let Err(err) = self.send_raw(&json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        })) {
            if let Ok(mut pending) = self.pending.lock() {
                pending.remove(&id);
            }
            return Err(err);
        }

        match rx.recv_timeout(timeout) {
            Ok(Ok(value)) => Ok(value),
            Ok(Err(message)) => Err(io::Error::new(io::ErrorKind::Other, message)),
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if let Ok(mut pending) = self.pending.lock() {
                    pending.remove(&id);
                }
                Err(io::Error::new(
                    io::ErrorKind::TimedOut,
                    format!("ACP request '{method}' timed out"),
                ))
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => Err(io::Error::new(
                io::ErrorKind::BrokenPipe,
                "adapter exited while awaiting reply",
            )),
        }
    }

    pub fn request_default(&self, method: &str, params: Value) -> io::Result<Value> {
        self.request(method, params, DEFAULT_RPC_TIMEOUT)
    }

    fn dispatch_message(&self, msg: Value) {
        let method = msg.get("method").and_then(Value::as_str);
        let id = msg.get("id");

        match (method, id) {
            (Some(method), Some(req_id)) => {
                let params = msg.get("params").cloned().unwrap_or(Value::Null);
                self.callbacks
                    .on_server_request(&self.pool_key, req_id.clone(), method, params);
            }
            (Some(method), None) => {
                let params = msg.get("params").cloned().unwrap_or(Value::Null);
                self.callbacks.on_notification(&self.pool_key, method, params);
            }
            (None, Some(resp_id)) => {
                if let Some(num) = resp_id.as_u64() {
                    let sender = self.pending.lock().ok().and_then(|mut map| map.remove(&num));
                    if let Some(tx) = sender {
                        let outcome = if let Some(err) = msg.get("error") {
                            let message = err
                                .get("message")
                                .and_then(Value::as_str)
                                .unwrap_or("adapter returned error")
                                .to_string();
                            Err(message)
                        } else {
                            Ok(msg.get("result").cloned().unwrap_or(Value::Null))
                        };
                        let _ = tx.send(outcome);
                    }
                }
            }
            (None, None) => {}
        }
    }

    fn fail_all_pending(&self, reason: &str) {
        if let Ok(mut pending) = self.pending.lock() {
            for (_, tx) in pending.drain() {
                let _ = tx.send(Err(reason.to_string()));
            }
        }
    }

    fn handle_exit(&self, reason: String) {
        self.alive.store(false, Ordering::Release);
        if let Ok(mut writer) = self.writer.lock() {
            writer.take();
        }
        self.fail_all_pending(&reason);
        self.reap_child(false);
        if !self.exited_notified.swap(true, Ordering::AcqRel) {
            self.callbacks
                .on_pool_exit(&self.pool_key, self.pid, reason);
        }
    }

    /// Terminates the adapter's process group cleanly (SIGTERM -> grace -> SIGKILL -> wait).
    pub fn terminate(&self) {
        self.alive.store(false, Ordering::Release);
        if let Ok(mut writer) = self.writer.lock() {
            writer.take();
        }
        self.fail_all_pending("adapter pool terminated");
        self.reap_child(true);
    }

    fn reap_child(&self, send_signal: bool) {
        let handle = self.child.lock().ok().and_then(|mut slot| slot.take());
        let Some(mut handle) = handle else {
            return;
        };

        if send_signal {
            unsafe {
                libc::kill(-handle.pgid, libc::SIGTERM);
            }
            let deadline = Instant::now() + TERMINATE_GRACE;
            loop {
                match handle.child.try_wait() {
                    Ok(Some(_)) => return,
                    Ok(None) if Instant::now() < deadline => {
                        thread::sleep(Duration::from_millis(20));
                    }
                    _ => break,
                }
            }
            unsafe {
                libc::kill(-handle.pgid, libc::SIGKILL);
            }
        }
        let _ = handle.child.wait();
    }
}

impl Drop for AdapterPool {
    fn drop(&mut self) {
        self.alive.store(false, Ordering::Release);
        self.fail_all_pending("adapter pool dropped");
        self.reap_child(true);
    }
}
