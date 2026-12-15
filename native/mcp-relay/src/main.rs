//! Session-local stdio MCP relay: one Unix-socket request per JSON-RPC line.
//! Same protocol as server/mcp-line-relay.mjs (ADR 0248); keep them in step.
//! Usage: mew-mcp-relay <socket> [directory] [error label]
use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::net::UnixStream;
use std::sync::{Arc, Mutex};
use std::time::Duration;

const MAX_RESPONSE: u64 = 2_000_000;

fn relay(endpoint: &str, line: &str) -> std::io::Result<String> {
    let mut socket = UnixStream::connect(endpoint)?;
    socket.set_read_timeout(Some(Duration::from_secs(65)))?;
    socket.write_all(line.as_bytes())?;
    socket.write_all(b"\n")?;
    let mut reader = BufReader::new(socket.take(MAX_RESPONSE));
    let mut response = String::new();
    reader.read_line(&mut response)?;
    if !response.ends_with('\n') {
        return Err(std::io::Error::other("MEWCAT_DISCONNECTED"));
    }
    response.pop();
    Ok(response)
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let Some(endpoint) = args.get(1).cloned() else { std::process::exit(1) };
    let label = args.get(3).cloned().unwrap_or_else(|| "MEWCAT_DISCONNECTED".into());
    let stdout = Arc::new(Mutex::new(std::io::stdout()));
    let mut inflight: Vec<std::thread::JoinHandle<()>> = Vec::new();
    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        let Ok(request) = serde_json::from_str::<serde_json::Value>(&line) else { continue };
        let Some(id) = request.get("id").cloned() else { continue };
        let (endpoint, label, stdout) = (endpoint.clone(), label.clone(), stdout.clone());
        // Requests run concurrently: one slow tool call must not hold back the others.
        inflight.retain(|handle| !handle.is_finished());
        inflight.push(std::thread::spawn(move || {
            let reply = relay(&endpoint, &line).unwrap_or_else(|_| {
                serde_json::json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32603, "message": label } }).to_string()
            });
            let mut out = stdout.lock().unwrap();
            let _ = writeln!(out, "{reply}");
            let _ = out.flush();
        }));
    }
    // stdin closed: let in-flight requests finish before exiting.
    for handle in inflight { let _ = handle.join(); }
}
