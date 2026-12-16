//! Linux stdio bridge. Only the short-lived Node control process reads Mew state.
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::env;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::os::unix::process::CommandExt;
use std::process::{Child, Command, ExitCode, Stdio};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc, Arc, Mutex,
};
use std::thread;
use std::time::{Duration, Instant};

const VERSION: &str = "mew-shared-mcp-v1";
const MAX_PLAN: u64 = 4 * 1024 * 1024;
const MAX_LINE: u64 = 10 * 1024 * 1024;
const INIT_TIMEOUT: Duration = Duration::from_secs(60);
static STOP: AtomicBool = AtomicBool::new(false);

extern "C" fn stop(_: libc::c_int) {
    STOP.store(true, Ordering::Relaxed);
}

fn spawn(command: &mut Command) -> io::Result<Child> {
    let parent = std::process::id() as libc::pid_t;
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .process_group(0);
    // Only async-signal-safe system calls between fork and exec. Check for a
    // parent exit in the window before the kernel installed the death signal.
    unsafe {
        command.pre_exec(move || {
            if libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL) != 0 || libc::getppid() != parent
            {
                return Err(io::Error::from(io::ErrorKind::Interrupted));
            }
            Ok(())
        });
    }
    command.spawn()
}

struct Binding {
    script: String,
    directory: String,
    name: String,
    node: String,
}

impl Binding {
    fn control(&self, request: Value) -> Option<Value> {
        let mut child = spawn(Command::new(&self.node).args([
            &self.script,
            "",
            VERSION,
            &self.directory,
            &self.name,
        ]))
        .ok()?;
        let mut output = child.stdout.take()?.take(MAX_PLAN + 1);
        let reader = thread::spawn(move || {
            let mut bytes = Vec::new();
            if output.read_to_end(&mut bytes).ok()? > MAX_PLAN as usize {
                return None;
            }
            serde_json::from_slice::<Value>(&bytes).ok()
        });
        let deadline = Instant::now() + Duration::from_secs(5);
        if child
            .stdin
            .take()?
            .write_all(request.to_string().as_bytes())
            .is_ok()
        {
            while Instant::now() < deadline && !STOP.load(Ordering::Relaxed) {
                match child.try_wait() {
                    Ok(Some(status)) if status.success() => {
                        while !reader.is_finished() {
                            if Instant::now() >= deadline {
                                return None;
                            }
                            thread::sleep(Duration::from_millis(1));
                        }
                        let reply = reader.join().ok()??;
                        return (reply["protocol"] == VERSION).then_some(reply);
                    }
                    Ok(None) => thread::sleep(Duration::from_millis(2)),
                    _ => break,
                }
            }
        }
        let _ = child.kill();
        let _ = child.wait();
        None
    }

    fn launch(&self) -> Option<(Child, String)> {
        let plan = self.control(json!({"protocol":VERSION,"op":"launch"}))?;
        let identity = plan["identity"].as_str()?.to_owned();
        if identity.len() != 64 || !identity.bytes().all(|c| c.is_ascii_hexdigit()) {
            return None;
        }
        let mut command = Command::new(plan["command"].as_str()?);
        for arg in plan["args"].as_array()? {
            command.arg(arg.as_str()?);
        }
        if let Some(cwd) = plan.get("cwd") {
            let path = std::path::Path::new(cwd.as_str()?);
            if !path.is_absolute() {
                return None;
            }
            command.current_dir(path);
        }
        command.env_clear();
        for (key, value) in plan["env"].as_object()? {
            if key.is_empty() || key.contains('=') {
                return None;
            }
            command.env(key, value.as_str()?);
        }
        if STOP.load(Ordering::Relaxed) {
            return None;
        }
        Some((spawn(&mut command).ok()?, identity))
    }
}

#[derive(Default)]
struct Pending {
    // Independent ID spaces allow a server request during a client request.
    requests: [HashMap<String, Option<Instant>>; 2],
    // Cancellation needs no reply, but a reply may already be in flight.
    cancelled: [VecDeque<String>; 2],
}

impl Pending {
    fn accept(&mut self, side: usize, msg: &Value) -> bool {
        if msg["jsonrpc"] != "2.0"
            || !msg.as_object().is_some_and(|fields| {
                fields.keys().all(|k| {
                    matches!(
                        k.as_str(),
                        "jsonrpc" | "method" | "params" | "id" | "error" | "result"
                    )
                })
            })
        {
            return false;
        }
        let id = msg.get("id");
        if id.is_some_and(|v| {
            !v.is_i64() && !v.is_string() || v.as_str().is_some_and(|s| s.len() > 4096)
        }) {
            return false;
        }
        if let Some(method) = msg.get("method") {
            if !method.is_string()
                || msg.get("params").is_some_and(|p| !p.is_object())
                || msg.get("error").is_some()
                || msg.get("result").is_some()
            {
                return false;
            }
            let Some(id) = id else {
                if method == "notifications/cancelled" {
                    let key = msg["params"]["requestId"].to_string();
                    if self.requests[side].remove(&key).is_some() {
                        let recent = &mut self.cancelled[side];
                        if recent.len() == 128 {
                            recent.pop_front();
                        }
                        recent.push_back(key);
                    }
                }
                return true;
            };
            let key = id.to_string();
            self.cancelled[side].retain(|other| *other != key);
            let pending = &mut self.requests[side];
            let deadline =
                (side == 0 && method == "initialize").then(|| Instant::now() + INIT_TIMEOUT);
            return pending.len() < 4096 && pending.insert(key, deadline).is_none();
        }
        if let Some(error) = msg.get("error") {
            if msg.get("result").is_some()
                || !error["code"].is_i64()
                || !error["message"].is_string()
            {
                return false;
            }
            if id.is_none() {
                return true;
            }
        } else if !msg["result"].is_object() {
            return false;
        }
        let Some(id) = id else {
            return false;
        };
        let key = id.to_string();
        if self.requests[1 - side].remove(&key).is_some() {
            return true;
        }
        let recent = &mut self.cancelled[1 - side];
        if let Some(index) = recent.iter().position(|v| *v == key) {
            recent.remove(index);
            return true;
        }
        false
    }

    fn timed_out(&self, now: Instant) -> bool {
        self.requests[0]
            .values()
            .flatten()
            .any(|deadline| now >= *deadline)
    }
}

#[derive(Clone, Copy, PartialEq)]
enum End {
    Client,
    Upstream,
    Timeout,
}

fn pump(input: impl Read, mut output: impl Write, side: usize, state: &Mutex<Pending>) -> End {
    let mut input = BufReader::new(input);
    let source = if side == 0 {
        End::Client
    } else {
        End::Upstream
    };
    let mut line = Vec::new();
    loop {
        line.clear();
        if input
            .by_ref()
            .take(MAX_LINE + 1)
            .read_until(b'\n', &mut line)
            .is_err()
            || !line.ends_with(b"\n")
            || line.len() as u64 > MAX_LINE
        {
            return source;
        }
        let Ok(msg) = serde_json::from_slice::<Value>(&line) else {
            return source;
        };
        if !state.lock().unwrap().accept(side, &msg) {
            return source;
        }
        // Preserve payload bytes and apply backpressure separately in each direction.
        if output
            .write_all(&line)
            .and_then(|_| output.flush())
            .is_err()
        {
            return if side == 0 {
                End::Upstream
            } else {
                End::Client
            };
        }
    }
}

// Observe the leader without reaping it, keeping the group ID reserved until cleanup.
fn exited(child: &Child) -> bool {
    unsafe {
        let mut info: libc::siginfo_t = std::mem::zeroed();
        libc::waitid(
            libc::P_PID,
            child.id(),
            &mut info,
            libc::WEXITED | libc::WNOHANG | libc::WNOWAIT,
        ) == 0
            && info.si_pid() != 0
    }
}

fn cleanup(child: &mut Child, graceful: bool) {
    let group = -(child.id() as libc::pid_t);
    for signal in [libc::SIGTERM, libc::SIGKILL] {
        if graceful || signal == libc::SIGKILL {
            let deadline = Instant::now() + Duration::from_secs(2);
            while !exited(child) && Instant::now() < deadline && !STOP.load(Ordering::Relaxed) {
                thread::sleep(Duration::from_millis(5));
            }
        }
        unsafe {
            libc::kill(group, signal);
        }
    }
    let _ = child.wait();
}

fn relay(mut child: Child) -> End {
    let stdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let pending = Arc::new(Mutex::new(Pending::default()));
    let (tx, rx) = mpsc::channel();
    let (up, down) = (pending.clone(), pending.clone());
    let sender = tx.clone();
    thread::spawn(move || {
        let _ = sender.send(pump(io::stdin(), stdin, 0, &up));
    });
    thread::spawn(move || {
        let _ = tx.send(pump(stdout, io::stdout(), 1, &down));
    });
    let reason = loop {
        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(end) => break end,
            Err(mpsc::RecvTimeoutError::Disconnected) => break End::Upstream,
            Err(_) => (),
        }
        if STOP.load(Ordering::Relaxed) {
            break End::Client;
        }
        if exited(&child) {
            break End::Upstream;
        }
        if pending.lock().unwrap().timed_out(Instant::now()) {
            break End::Timeout;
        }
    };
    cleanup(&mut child, reason == End::Client);
    reason
}

fn main() -> ExitCode {
    let args: Vec<_> = env::args().skip(1).collect();
    if args == ["--protocol"] {
        println!("{VERSION}");
        return ExitCode::SUCCESS;
    }
    let Ok([script, directory, name, node]) = <[String; 4]>::try_from(args) else {
        return ExitCode::FAILURE;
    };
    let binding = Binding {
        script,
        directory,
        name,
        node,
    };
    for signal in [libc::SIGTERM, libc::SIGINT, libc::SIGHUP] {
        unsafe {
            libc::signal(signal, stop as *const () as libc::sighandler_t);
        }
    }
    let Some((child, identity)) = binding.launch() else {
        if STOP.load(Ordering::Relaxed) {
            return ExitCode::SUCCESS;
        }
        // Client stdin is untouched. The existing bridge owns launch errors.
        let _ = Command::new(binding.node)
            .args([binding.script, binding.directory, binding.name])
            .exec();
        return ExitCode::FAILURE;
    };
    let end = relay(child);
    if end == End::Client || STOP.load(Ordering::Relaxed) {
        return ExitCode::SUCCESS;
    }
    binding.control(json!({"protocol":VERSION,"op":"failure","identity":identity,"timeout":end == End::Timeout}));
    eprintln!("MCP connection unavailable. Connect the server in Mew.");
    ExitCode::FAILURE
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cancelled_requests_allow_one_racing_reply() {
        let mut state = Pending::default();
        for id in 1..=5000 {
            assert!(state.accept(0, &json!({"jsonrpc":"2.0","method":"tools/call","id":id})));
            assert!(state.accept(0, &json!({"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":id}})));
        }
        assert!(state.requests[0].is_empty());
        let reply = json!({"jsonrpc":"2.0","id":5000,"error":{"code":-1,"message":"cancelled"}});
        assert!(state.accept(1, &reply));
        assert!(!state.accept(1, &reply));
    }

    #[test]
    fn timeout_only_applies_to_pending_initialization() {
        let mut state = Pending::default();
        let future = Instant::now() + INIT_TIMEOUT + Duration::from_secs(1);
        assert!(state.accept(0, &json!({"jsonrpc":"2.0","method":"initialize","id":1})));
        assert!(state.timed_out(future));
        assert!(!state.accept(0, &json!({"jsonrpc":"2.0","id":1,"result":{}})));
        assert!(state.accept(1, &json!({"jsonrpc":"2.0","id":1,"result":{}})));
        assert!(!state.timed_out(future));
    }
}
