//! Shared Rust agent daemon multiplexing tabs and pooling official ACP adapters.

pub mod ipc_auth;
pub mod pool;
pub mod protocol;
pub mod session;

use crate::pool::{AdapterPool, PoolCallbacks};
use crate::protocol::{
    err_response, event_push, is_valid_pool_key, is_valid_session_id, is_valid_tab_id,
    ok_response, read_bounded_line, MAX_LINE_BYTES,
};
use crate::session::{
    now_ms, AdapterLaunchSpec, PendingPermission, SessionRecord, SessionState,
    DEFAULT_MAX_DISPLAY_EVENTS,
};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{self, BufReader, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::Duration;

const SUBSCRIBER_QUEUE_CAPACITY: usize = 256;

#[derive(Debug, Clone)]
pub struct DaemonConfig {
    pub socket_path: PathBuf,
    pub ipc_dir: PathBuf,
    pub idle_hibernate_ms: u64,
    pub max_display_events: usize,
}

impl DaemonConfig {
    pub fn new(socket_path: PathBuf, ipc_dir: PathBuf) -> Self {
        Self {
            socket_path,
            ipc_dir,
            idle_hibernate_ms: 20 * 60 * 1000,
            max_display_events: DEFAULT_MAX_DISPLAY_EVENTS,
        }
    }
}

struct Subscriber {
    tabs: Option<HashSet<String>>,
    tx: mpsc::SyncSender<String>,
}

struct DaemonState {
    sessions: HashMap<String, SessionRecord>,
    /// Maps `(pool_key, session_id)` -> `tab_id` for O(1) notification routing.
    session_routes: HashMap<(String, String), String>,
    pools: HashMap<String, Arc<AdapterPool>>,
    pool_tabs: HashMap<String, HashSet<String>>,
    pending_permissions: HashMap<u64, PendingPermission>,
    subscribers: HashMap<u64, Subscriber>,
}

pub struct AgentDaemon {
    config: DaemonConfig,
    state: Mutex<DaemonState>,
    pool_init_locks: Mutex<HashMap<String, Arc<Mutex<()>>>>,
    next_permission_handle: AtomicU64,
    next_subscriber_id: AtomicU64,
    stop: AtomicBool,
}

impl AgentDaemon {
    pub fn new(config: DaemonConfig) -> Arc<Self> {
        Arc::new(Self {
            config,
            state: Mutex::new(DaemonState {
                sessions: HashMap::new(),
                session_routes: HashMap::new(),
                pools: HashMap::new(),
                pool_tabs: HashMap::new(),
                pending_permissions: HashMap::new(),
                subscribers: HashMap::new(),
            }),
            pool_init_locks: Mutex::new(HashMap::new()),
            next_permission_handle: AtomicU64::new(1),
            next_subscriber_id: AtomicU64::new(1),
            stop: AtomicBool::new(false),
        })
    }

    pub fn request_stop(&self) {
        self.stop.store(true, Ordering::Release);
    }

    pub fn is_stopping(&self) -> bool {
        self.stop.load(Ordering::Acquire)
    }

    /// Starts the Unix domain socket listener and idle sweeper until `shutdown` or `request_stop`.
    pub fn serve(self: &Arc<Self>) -> io::Result<()> {
        let key = ipc_auth::load_or_create_key(&self.config.ipc_dir, true)?;
        if let Some(parent) = self.config.socket_path.parent() {
            fs::create_dir_all(parent)?;
        }
        let _ = fs::remove_file(&self.config.socket_path);
        let endpoint = self.config.socket_path.to_string_lossy().to_string();
        let listener = UnixListener::bind(&self.config.socket_path)?;
        fs::set_permissions(&self.config.socket_path, fs::Permissions::from_mode(0o600))?;
        listener.set_nonblocking(true)?;

        let sweeper = if self.config.idle_hibernate_ms > 0 {
            let daemon = Arc::clone(self);
            Some(
                thread::Builder::new()
                    .name("mew-daemon-sweeper".into())
                    .spawn(move || daemon.run_sweeper())?,
            )
        } else {
            None
        };

        while !self.is_stopping() {
            match listener.accept() {
                Ok((stream, _)) => {
                    let _ = stream.set_nonblocking(false);
                    let daemon = Arc::clone(self);
                    let key_copy = key.clone();
                    let endpoint_copy = endpoint.clone();
                    let _ = thread::Builder::new()
                        .name("mew-daemon-client".into())
                        .spawn(move || daemon.handle_client(stream, &endpoint_copy, &key_copy));
                }
                Err(err) if err.kind() == io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(25));
                }
                Err(err) => {
                    if self.is_stopping() {
                        break;
                    }
                    return Err(err);
                }
            }
        }

        self.shutdown_all_pools();
        let _ = fs::remove_file(&self.config.socket_path);
        if let Some(handle) = sweeper {
            let _ = handle.join();
        }
        Ok(())
    }

    fn run_sweeper(&self) {
        let interval_ms = (self.config.idle_hibernate_ms / 4).clamp(50, 5000);
        while !self.is_stopping() {
            thread::sleep(Duration::from_millis(interval_ms));
            if self.is_stopping() {
                break;
            }
            let now = now_ms();
            let idle_tabs: Vec<String> = {
                let Ok(state) = self.state.lock() else {
                    continue;
                };
                state
                    .sessions
                    .values()
                    .filter(|s| {
                        s.can_hibernate()
                            && now.saturating_sub(s.last_activity_ms)
                                >= self.config.idle_hibernate_ms
                    })
                    .map(|s| s.tab_id.clone())
                    .collect()
            };
            for tab_id in idle_tabs {
                let _ = self.hibernate_session(&tab_id);
            }
        }
    }

    fn handle_client(self: &Arc<Self>, mut stream: UnixStream, endpoint: &str, key: &str) {
        if ipc_auth::accept_handshake(&mut stream, endpoint, key).is_err() {
            return;
        }
        let Ok(writer_stream) = stream.try_clone() else {
            return;
        };
        let (tx, rx) = mpsc::sync_channel::<String>(SUBSCRIBER_QUEUE_CAPACITY);
        let sub_id = self.next_subscriber_id.fetch_add(1, Ordering::Relaxed);

        let writer_thread = thread::Builder::new()
            .name(format!("mew-daemon-writer-{sub_id}"))
            .spawn(move || {
                let mut out = writer_stream;
                for line in rx {
                    if out.write_all(line.as_bytes()).is_err()
                        || out.write_all(b"\n").is_err()
                        || out.flush().is_err()
                    {
                        break;
                    }
                }
            });
        let Ok(writer_thread) = writer_thread else {
            return;
        };

        let mut reader = BufReader::new(stream);
        while let Ok(Some(line)) = read_bounded_line(&mut reader, MAX_LINE_BYTES) {
            if line.trim().is_empty() {
                continue;
            }
            let parsed: Value = match serde_json::from_str(&line) {
                Ok(val) => val,
                Err(err) => {
                    let _ = tx.try_send(err_response(Value::Null, format!("invalid JSON: {err}")).to_string());
                    continue;
                }
            };
            let id = parsed.get("id").cloned().unwrap_or(Value::Null);
            let op = parsed
                .get("op")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();

            if op == "subscribe" {
                let tabs = parsed.get("tabIds").and_then(Value::as_array).map(|arr| {
                    arr.iter()
                        .filter_map(Value::as_str)
                        .map(ToOwned::to_owned)
                        .collect::<HashSet<_>>()
                });
                if let Ok(mut state) = self.state.lock() {
                    state.subscribers.insert(
                        sub_id,
                        Subscriber {
                            tabs,
                            tx: tx.clone(),
                        },
                    );
                }
                let _ = tx.send(ok_response(id, json!({ "subscribed": true })).to_string());
                continue;
            }

            if op == "prompt" {
                // Run prompt asynchronously relative to this connection reader so cancel and
                // resolve_permission can arrive on the same socket while a turn is active.
                let daemon = Arc::clone(self);
                let reply_tx = tx.clone();
                let req = parsed.clone();
                let _ = thread::Builder::new()
                    .name("mew-daemon-prompt".into())
                    .spawn(move || {
                        let resp = daemon.dispatch_request(id, &op, &req);
                        let _ = reply_tx.send(resp.to_string());
                    });
                continue;
            }

            let resp = self.dispatch_request(id, &op, &parsed);
            let _ = tx.send(resp.to_string());
            if op == "shutdown" {
                break;
            }
        }

        if let Ok(mut state) = self.state.lock() {
            state.subscribers.remove(&sub_id);
        }
        drop(tx);
        let _ = writer_thread.join();
    }

    fn dispatch_request(self: &Arc<Self>, id: Value, op: &str, req: &Value) -> Value {
        match op {
            "status" => ok_response(id, self.status()),
            "list_sessions" => ok_response(id, json!({ "sessions": self.list_sessions() })),
            "history" => match self.history(req) {
                Ok(result) => ok_response(id, result),
                Err(err) => err_response(id, err),
            },
            "open_session" => match self.open_session(req) {
                Ok(result) => ok_response(id, result),
                Err(err) => err_response(id, err),
            },
            "prompt" => match self.prompt(req) {
                Ok(result) => ok_response(id, result),
                Err(err) => err_response(id, err),
            },
            "cancel" => match req.get("tabId").and_then(Value::as_str) {
                Some(tab_id) => match self.cancel(tab_id) {
                    Ok(()) => ok_response(id, json!({ "cancelled": true })),
                    Err(err) => err_response(id, err),
                },
                None => err_response(id, "missing tabId"),
            },
            "resolve_permission" => match self.resolve_permission(req) {
                Ok(()) => ok_response(id, json!({ "resolved": true })),
                Err(err) => err_response(id, err),
            },
            "hibernate_session" => match req.get("tabId").and_then(Value::as_str) {
                Some(tab_id) => match self.hibernate_session(tab_id) {
                    Ok(drained_pool) => {
                        ok_response(id, json!({ "hibernated": true, "drainedPool": drained_pool }))
                    }
                    Err(err) => err_response(id, err),
                },
                None => err_response(id, "missing tabId"),
            },
            "close_session" => match req.get("tabId").and_then(Value::as_str) {
                Some(tab_id) => match self.close_session(tab_id) {
                    Ok(drained_pool) => {
                        ok_response(id, json!({ "closed": true, "drainedPool": drained_pool }))
                    }
                    Err(err) => err_response(id, err),
                },
                None => err_response(id, "missing tabId"),
            },
            "shutdown" => {
                self.request_stop();
                ok_response(id, json!({ "stopping": true }))
            }
            _ => err_response(id, format!("unknown op: {op}")),
        }
    }

    /// Read-only daemon snapshot. Never starts or wakes adapters.
    pub fn status(&self) -> Value {
        let state = self.state.lock().expect("state lock");
        let pools: Vec<Value> = state
            .pools
            .values()
            .map(|pool| {
                let active = state
                    .pool_tabs
                    .get(&pool.pool_key)
                    .map(HashSet::len)
                    .unwrap_or(0);
                json!({
                    "poolKey": pool.pool_key,
                    "runtime": pool.runtime,
                    "adapterPid": pool.pid,
                    "activeSessions": active,
                    "initialized": pool.is_initialized(),
                    "alive": pool.is_alive(),
                })
            })
            .collect();
        let sessions: Vec<Value> = state.sessions.values().map(SessionRecord::summary).collect();
        json!({
            "pid": std::process::id(),
            "version": env!("CARGO_PKG_VERSION"),
            "pools": pools,
            "sessions": sessions,
        })
    }

    /// Read-only session listing. Never starts or wakes adapters.
    pub fn list_sessions(&self) -> Vec<Value> {
        let state = self.state.lock().expect("state lock");
        state.sessions.values().map(SessionRecord::summary).collect()
    }

    fn history(&self, req: &Value) -> Result<Value, String> {
        let tab_id = req
            .get("tabId")
            .and_then(Value::as_str)
            .ok_or("missing tabId")?;
        let offset = req.get("offset").and_then(Value::as_u64).unwrap_or(0) as usize;
        let limit = req
            .get("limit")
            .and_then(Value::as_u64)
            .unwrap_or(200)
            .min(1000) as usize;
        let state = self.state.lock().map_err(|_| "state lock poisoned")?;
        let session = state
            .sessions
            .get(tab_id)
            .ok_or_else(|| format!("unknown tab: {tab_id}"))?;
        let (total, events) = session.history_slice(offset, limit);
        Ok(json!({ "tabId": tab_id, "total": total, "events": events }))
    }

    fn pool_lock(&self, pool_key: &str) -> Arc<Mutex<()>> {
        let mut locks = self.pool_init_locks.lock().expect("pool_init_locks");
        Arc::clone(
            locks
                .entry(pool_key.to_string())
                .or_insert_with(|| Arc::new(Mutex::new(()))),
        )
    }

    /// Guarantees exactly one adapter process is spawned per `poolKey` even under concurrent calls.
    fn ensure_pool(
        self: &Arc<Self>,
        pool_key: &str,
        runtime: &str,
        spec: &AdapterLaunchSpec,
        cwd: &str,
    ) -> Result<(Arc<AdapterPool>, bool), String> {
        let lock = self.pool_lock(pool_key);
        let _guard = lock.lock().map_err(|_| "pool init lock poisoned")?;

        if let Some(existing) = self
            .state
            .lock()
            .map_err(|_| "state lock poisoned")?
            .pools
            .get(pool_key)
            .cloned()
        {
            if existing.is_alive() {
                return Ok((existing, true));
            }
        }

        let callbacks: Arc<dyn PoolCallbacks> = Arc::clone(self) as Arc<dyn PoolCallbacks>;
        let pool = AdapterPool::spawn(
            pool_key.to_string(),
            runtime.to_string(),
            spec,
            cwd,
            callbacks,
        )
        .map_err(|err| format!("failed to spawn adapter pool '{pool_key}': {err}"))?;

        if let Err(err) = pool.initialize() {
            pool.terminate();
            return Err(format!("adapter initialize failed for '{pool_key}': {err}"));
        }

        let mut state = self.state.lock().map_err(|_| "state lock poisoned")?;
        state.pools.insert(pool_key.to_string(), Arc::clone(&pool));
        Ok((pool, false))
    }

    fn open_session(self: &Arc<Self>, req: &Value) -> Result<Value, String> {
        let tab_id = req
            .get("tabId")
            .and_then(Value::as_str)
            .ok_or("missing tabId")?;
        let pool_key = req
            .get("poolKey")
            .and_then(Value::as_str)
            .ok_or("missing poolKey")?;
        let runtime = req
            .get("runtime")
            .and_then(Value::as_str)
            .ok_or("missing runtime")?;
        let cwd = req
            .get("cwd")
            .and_then(Value::as_str)
            .ok_or("missing cwd")?;
        if !is_valid_tab_id(tab_id) {
            return Err("invalid tabId".into());
        }
        if !is_valid_pool_key(pool_key) {
            return Err("invalid poolKey".into());
        }
        if !Path::new(cwd).is_absolute() {
            return Err("cwd must be absolute".into());
        }
        let cmd: Vec<String> = req
            .get("adapterCmd")
            .and_then(Value::as_array)
            .ok_or("missing adapterCmd")?
            .iter()
            .filter_map(Value::as_str)
            .map(ToOwned::to_owned)
            .collect();
        if cmd.is_empty() {
            return Err("adapterCmd must not be empty".into());
        }
        let env: HashMap<String, String> = req
            .get("adapterEnv")
            .and_then(Value::as_object)
            .map(|obj| {
                obj.iter()
                    .filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_string())))
                    .collect()
            })
            .unwrap_or_default();
        let requested_session_id = match req.get("sessionId").and_then(Value::as_str) {
            Some(s) if !s.is_empty() => {
                if !is_valid_session_id(s) {
                    return Err("invalid sessionId".into());
                }
                Some(s.to_string())
            }
            _ => None,
        };

        let spec = AdapterLaunchSpec { cmd, env };

        {
            let mut state = self.state.lock().map_err(|_| "state lock poisoned")?;
            if let Some(existing) = state.sessions.get(tab_id) {
                if existing.state == SessionState::Active && existing.pool_key == pool_key {
                    return Ok(json!({
                        "tabId": tab_id,
                        "poolKey": pool_key,
                        "sessionId": existing.session_id,
                        "state": "active",
                        "reusedPool": true,
                    }));
                }
            } else {
                state.sessions.insert(
                    tab_id.to_string(),
                    SessionRecord::new(
                        tab_id.to_string(),
                        pool_key.to_string(),
                        runtime.to_string(),
                        cwd.to_string(),
                        spec.clone(),
                        requested_session_id.clone(),
                        self.config.max_display_events,
                    ),
                );
            }
        }

        let (pool, reused_pool) = self.ensure_pool(pool_key, runtime, &spec, cwd)?;
        let session_id = self.attach_session_to_pool(tab_id, pool_key, cwd, &pool, requested_session_id)?;

        Ok(json!({
            "tabId": tab_id,
            "poolKey": pool_key,
            "sessionId": session_id,
            "state": "active",
            "reusedPool": reused_pool,
            "adapterPid": pool.pid,
        }))
    }

    fn attach_session_to_pool(
        &self,
        tab_id: &str,
        pool_key: &str,
        cwd: &str,
        pool: &Arc<AdapterPool>,
        existing_session_id: Option<String>,
    ) -> Result<String, String> {
        // Pre-register route before `session/load` so streamed replay notifications route cleanly.
        if let Some(ref sid) = existing_session_id {
            let mut state = self.state.lock().map_err(|_| "state lock poisoned")?;
            state
                .session_routes
                .insert((pool_key.to_string(), sid.clone()), tab_id.to_string());
        }

        let reply = match &existing_session_id {
            Some(sid) => pool.request_default(
                "session/load",
                json!({ "sessionId": sid, "cwd": cwd, "mcpServers": [] }),
            ),
            None => pool.request_default(
                "session/new",
                json!({ "cwd": cwd, "mcpServers": [] }),
            ),
        }
        .map_err(|err| {
            if let (Some(sid), Ok(mut state)) = (&existing_session_id, self.state.lock()) {
                state.session_routes.remove(&(pool_key.to_string(), sid.clone()));
            }
            err.to_string()
        })?;

        let returned_id = reply
            .get("sessionId")
            .and_then(Value::as_str)
            .ok_or("adapter response missing sessionId")?;
        if !is_valid_session_id(returned_id) {
            return Err("adapter returned invalid sessionId".into());
        }
        if let Some(ref expected) = existing_session_id {
            if expected != returned_id {
                if let Ok(mut state) = self.state.lock() {
                    state.session_routes.remove(&(pool_key.to_string(), expected.clone()));
                }
                return Err("adapter session/load returned mismatched sessionId".into());
            }
        }

        let mut state = self.state.lock().map_err(|_| "state lock poisoned")?;
        state
            .session_routes
            .insert((pool_key.to_string(), returned_id.to_string()), tab_id.to_string());
        state
            .pool_tabs
            .entry(pool_key.to_string())
            .or_default()
            .insert(tab_id.to_string());
        if let Some(session) = state.sessions.get_mut(tab_id) {
            session.session_id = Some(returned_id.to_string());
            session.state = SessionState::Active;
            session.touch();
        }
        Ok(returned_id.to_string())
    }

    fn wake_if_needed(self: &Arc<Self>, tab_id: &str) -> Result<(Arc<AdapterPool>, String), String> {
        let (pool_key, runtime, cwd, spec, session_id, state_now) = {
            let state = self.state.lock().map_err(|_| "state lock poisoned")?;
            let session = state
                .sessions
                .get(tab_id)
                .ok_or_else(|| format!("unknown tab: {tab_id}"))?;
            (
                session.pool_key.clone(),
                session.runtime.clone(),
                session.cwd.clone(),
                session.adapter.clone(),
                session.session_id.clone(),
                session.state,
            )
        };

        if state_now == SessionState::Active {
            if let (Some(pool), Some(sid)) = (
                self.state
                    .lock()
                    .map_err(|_| "state lock poisoned")?
                    .pools
                    .get(&pool_key)
                    .cloned(),
                session_id.clone(),
            ) {
                if pool.is_alive() {
                    return Ok((pool, sid));
                }
            }
        }

        let (pool, _) = self.ensure_pool(&pool_key, &runtime, &spec, &cwd)?;
        let sid = self.attach_session_to_pool(tab_id, &pool_key, &cwd, &pool, session_id)?;
        Ok((pool, sid))
    }

    fn prompt(self: &Arc<Self>, req: &Value) -> Result<Value, String> {
        let tab_id = req
            .get("tabId")
            .and_then(Value::as_str)
            .ok_or("missing tabId")?;
        let prompt = req.get("prompt").cloned().unwrap_or_else(|| json!([]));

        let (pool, session_id) = self.wake_if_needed(tab_id)?;
        {
            let mut state = self.state.lock().map_err(|_| "state lock poisoned")?;
            let session = state
                .sessions
                .get_mut(tab_id)
                .ok_or_else(|| format!("unknown tab: {tab_id}"))?;
            if session.busy {
                return Err("session already has an active turn".into());
            }
            session.busy = true;
            session.touch();
        }

        struct BusyGuard<'a> {
            daemon: &'a AgentDaemon,
            tab_id: &'a str,
        }
        impl Drop for BusyGuard<'_> {
            fn drop(&mut self) {
                if let Ok(mut state) = self.daemon.state.lock() {
                    if let Some(session) = state.sessions.get_mut(self.tab_id) {
                        session.busy = false;
                        session.touch();
                    }
                }
            }
        }
        let _guard = BusyGuard { daemon: self, tab_id };

        pool.request_default(
            "session/prompt",
            json!({ "sessionId": session_id, "prompt": prompt }),
        )
        .map_err(|err| err.to_string())
    }

    fn cancel(&self, tab_id: &str) -> Result<(), String> {
        let (pool, session_id) = {
            let state = self.state.lock().map_err(|_| "state lock poisoned")?;
            let session = state
                .sessions
                .get(tab_id)
                .ok_or_else(|| format!("unknown tab: {tab_id}"))?;
            let pool = state
                .pools
                .get(&session.pool_key)
                .cloned()
                .ok_or("adapter pool is not active")?;
            let sid = session
                .session_id
                .clone()
                .ok_or("session has no active ACP sessionId")?;
            (pool, sid)
        };
        pool.notify("session/cancel", json!({ "sessionId": session_id }))
            .map_err(|err| err.to_string())
    }

    fn resolve_permission(&self, req: &Value) -> Result<(), String> {
        let tab_id = req
            .get("tabId")
            .and_then(Value::as_str)
            .ok_or("missing tabId")?;
        let handle = req
            .get("handle")
            .and_then(Value::as_u64)
            .ok_or("missing handle")?;
        let option_id = req.get("optionId").and_then(Value::as_str);

        let (pool, request_id) = {
            let mut state = self.state.lock().map_err(|_| "state lock poisoned")?;
            let entry = state
                .pending_permissions
                .get(&handle)
                .ok_or("unknown or expired permission handle")?;
            if entry.tab_id != tab_id {
                return Err("permission handle does not belong to tab".into());
            }
            let entry = state
                .pending_permissions
                .remove(&handle)
                .expect("checked above");
            if let Some(session) = state.sessions.get_mut(tab_id) {
                session.pending_permissions.retain(|&h| h != handle);
                session.touch();
            }
            let pool = state
                .pools
                .get(&entry.pool_key)
                .cloned()
                .ok_or("adapter pool is no longer active")?;
            (pool, entry.adapter_request_id)
        };

        let outcome = match option_id {
            Some(opt) => json!({ "outcome": { "outcome": "selected", "optionId": opt } }),
            None => json!({ "outcome": { "outcome": "cancelled" } }),
        };
        pool.reply(request_id, outcome).map_err(|err| err.to_string())
    }

    pub fn hibernate_session(&self, tab_id: &str) -> Result<bool, String> {
        let pool_to_drain: Option<Arc<AdapterPool>>;
        let notify_pool_close: Option<(Arc<AdapterPool>, String)>;

        {
            let mut state = self.state.lock().map_err(|_| "state lock poisoned")?;
            let session = state
                .sessions
                .get_mut(tab_id)
                .ok_or_else(|| format!("unknown tab: {tab_id}"))?;
            if session.state == SessionState::Hibernated {
                return Ok(false);
            }
            if !session.can_hibernate() {
                return Err("session cannot hibernate while busy or awaiting permission".into());
            }
            let pool_key = session.pool_key.clone();
            let sid = session.session_id.clone();
            session.state = SessionState::Hibernated;

            if let Some(ref sid_val) = sid {
                state.session_routes.remove(&(pool_key.clone(), sid_val.clone()));
            }
            let mut drained = false;
            if let Some(tabs) = state.pool_tabs.get_mut(&pool_key) {
                tabs.remove(tab_id);
                if tabs.is_empty() {
                    state.pool_tabs.remove(&pool_key);
                    drained = true;
                }
            }
            if drained {
                pool_to_drain = state.pools.remove(&pool_key);
                notify_pool_close = None;
            } else {
                pool_to_drain = None;
                notify_pool_close = sid.and_then(|s| state.pools.get(&pool_key).cloned().map(|p| (p, s)));
            }
        }

        if let Some((pool, sid)) = notify_pool_close {
            let _ = pool.notify("session/close", json!({ "sessionId": sid }));
        }
        let drained_pool = pool_to_drain.is_some();
        if let Some(pool) = pool_to_drain {
            pool.terminate();
        }
        self.broadcast(tab_id, json!({ "type": "session_hibernated", "drainedPool": drained_pool }));
        Ok(drained_pool)
    }

    pub fn close_session(&self, tab_id: &str) -> Result<bool, String> {
        let pool_to_drain: Option<Arc<AdapterPool>>;
        let notify_pool_close: Option<(Arc<AdapterPool>, String)>;

        {
            let mut state = self.state.lock().map_err(|_| "state lock poisoned")?;
            let session = state
                .sessions
                .remove(tab_id)
                .ok_or_else(|| format!("unknown tab: {tab_id}"))?;
            for handle in session.pending_permissions {
                state.pending_permissions.remove(&handle);
            }
            if let Some(ref sid) = session.session_id {
                state.session_routes.remove(&(session.pool_key.clone(), sid.clone()));
            }
            let mut drained = false;
            if let Some(tabs) = state.pool_tabs.get_mut(&session.pool_key) {
                tabs.remove(tab_id);
                if tabs.is_empty() {
                    state.pool_tabs.remove(&session.pool_key);
                    drained = true;
                }
            }
            if drained {
                pool_to_drain = state.pools.remove(&session.pool_key);
                notify_pool_close = None;
            } else {
                pool_to_drain = None;
                notify_pool_close = session
                    .session_id
                    .and_then(|s| state.pools.get(&session.pool_key).cloned().map(|p| (p, s)));
            }
        }

        if let Some((pool, sid)) = notify_pool_close {
            let _ = pool.notify("session/close", json!({ "sessionId": sid }));
        }
        let drained_pool = pool_to_drain.is_some();
        if let Some(pool) = pool_to_drain {
            pool.terminate();
        }
        self.broadcast(tab_id, json!({ "type": "session_closed", "drainedPool": drained_pool }));
        Ok(drained_pool)
    }

    fn shutdown_all_pools(&self) {
        let pools: Vec<Arc<AdapterPool>> = {
            let Ok(mut state) = self.state.lock() else {
                return;
            };
            state.pool_tabs.clear();
            state.session_routes.clear();
            state.pending_permissions.clear();
            state.pools.drain().map(|(_, p)| p).collect()
        };
        for pool in pools {
            pool.terminate();
        }
    }

    fn broadcast(&self, tab_id: &str, event: Value) {
        let encoded = event_push(tab_id, event).to_string();
        if let Ok(mut state) = self.state.lock() {
            state.subscribers.retain(|_, sub| {
                let interested = sub
                    .tabs
                    .as_ref()
                    .map_or(true, |set| set.contains(tab_id));
                if !interested {
                    return true;
                }
                match sub.tx.try_send(encoded.clone()) {
                    Ok(()) | Err(mpsc::TrySendError::Full(_)) => true,
                    Err(mpsc::TrySendError::Disconnected(_)) => false,
                }
            });
        }
    }
}

impl PoolCallbacks for AgentDaemon {
    fn on_notification(&self, pool_key: &str, method: &str, params: Value) {
        if method != "session/update" {
            return;
        }
        let Some(sid) = params.get("sessionId").and_then(Value::as_str) else {
            return;
        };
        let (tab_id, event) = {
            let Ok(mut state) = self.state.lock() else {
                return;
            };
            let Some(tab_id) = state
                .session_routes
                .get(&(pool_key.to_string(), sid.to_string()))
                .cloned()
            else {
                return;
            };
            let event = json!({
                "type": "session_update",
                "sessionId": sid,
                "update": params.get("update").cloned().unwrap_or(params),
            });
            if let Some(session) = state.sessions.get_mut(&tab_id) {
                session.push_event(event.clone());
                session.touch();
            }
            (tab_id, event)
        };
        self.broadcast(&tab_id, event);
    }

    fn on_server_request(&self, pool_key: &str, request_id: Value, method: &str, params: Value) {
        if method != "session/request_permission" {
            return;
        }
        let Some(sid) = params.get("sessionId").and_then(Value::as_str) else {
            return;
        };
        let (tab_id, handle) = {
            let Ok(mut state) = self.state.lock() else {
                return;
            };
            let Some(tab_id) = state
                .session_routes
                .get(&(pool_key.to_string(), sid.to_string()))
                .cloned()
            else {
                return;
            };
            let handle = self.next_permission_handle.fetch_add(1, Ordering::Relaxed);
            state.pending_permissions.insert(
                handle,
                PendingPermission {
                    handle,
                    tab_id: tab_id.clone(),
                    pool_key: pool_key.to_string(),
                    adapter_request_id: request_id,
                },
            );
            if let Some(session) = state.sessions.get_mut(&tab_id) {
                session.pending_permissions.push(handle);
                session.touch();
            }
            (tab_id, handle)
        };
        self.broadcast(
            &tab_id,
            json!({
                "type": "permission_request",
                "handle": handle,
                "sessionId": sid,
                "params": params,
            }),
        );
    }

    fn on_pool_exit(&self, pool_key: &str, adapter_pid: u32, reason: String) {
        let affected_tabs: Vec<String> = {
            let Ok(mut state) = self.state.lock() else {
                return;
            };
            // Guard against a delayed exit callback from a superseded adapter generation.
            if let Some(current) = state.pools.get(pool_key) {
                if current.pid != adapter_pid {
                    return;
                }
            } else {
                return;
            }
            state.pools.remove(pool_key);
            let tabs: Vec<String> = state
                .pool_tabs
                .remove(pool_key)
                .map(|set| set.into_iter().collect())
                .unwrap_or_default();
            for tab_id in &tabs {
                let (handles, sid) = if let Some(session) = state.sessions.get_mut(tab_id) {
                    session.state = SessionState::Hibernated;
                    session.busy = false;
                    (
                        session.pending_permissions.drain(..).collect::<Vec<_>>(),
                        session.session_id.clone(),
                    )
                } else {
                    (Vec::new(), None)
                };
                for handle in handles {
                    state.pending_permissions.remove(&handle);
                }
                if let Some(sid) = sid {
                    state.session_routes.remove(&(pool_key.to_string(), sid));
                }
            }
            tabs
        };
        for tab_id in affected_tabs {
            self.broadcast(
                &tab_id,
                json!({
                    "type": "adapter_exited",
                    "poolKey": pool_key,
                    "reason": reason,
                }),
            );
        }
    }
}
