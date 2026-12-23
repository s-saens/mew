use mew_agent_daemon::{AgentDaemon, DaemonConfig};
use std::path::PathBuf;
use std::process;
use std::sync::Arc;

static STOP_FLAG: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

extern "C" fn handle_signal(_: libc::c_int) {
    STOP_FLAG.store(true, std::sync::atomic::Ordering::Release);
}

fn parse_args() -> Result<DaemonConfig, String> {
    let mut args = std::env::args().skip(1);
    let mut socket: Option<PathBuf> = None;
    let mut ipc_dir: Option<PathBuf> = None;
    let mut idle_ms: u64 = 20 * 60 * 1000;
    let mut max_events: usize = 2000;

    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--socket" => socket = Some(PathBuf::from(args.next().ok_or("missing --socket value")?)),
            "--ipc-dir" => ipc_dir = Some(PathBuf::from(args.next().ok_or("missing --ipc-dir value")?)),
            "--idle-ms" => {
                idle_ms = args
                    .next()
                    .ok_or("missing --idle-ms value")?
                    .parse()
                    .map_err(|_| "invalid --idle-ms value")?;
            }
            "--max-events" => {
                max_events = args
                    .next()
                    .ok_or("missing --max-events value")?
                    .parse()
                    .map_err(|_| "invalid --max-events value")?;
            }
            other => return Err(format!("unknown argument: {other}")),
        }
    }

    let socket_path = socket.ok_or("required: --socket <path>")?;
    let ipc_dir = ipc_dir.ok_or("required: --ipc-dir <dir>")?;
    Ok(DaemonConfig {
        socket_path,
        ipc_dir,
        idle_hibernate_ms: idle_ms,
        max_display_events: max_events,
    })
}

fn main() {
    let config = match parse_args() {
        Ok(c) => c,
        Err(err) => {
            eprintln!("mew-agent-daemon: {err}");
            process::exit(2);
        }
    };

    unsafe {
        libc::signal(libc::SIGTERM, handle_signal as *const () as usize);
        libc::signal(libc::SIGINT, handle_signal as *const () as usize);
    }

    let daemon = AgentDaemon::new(config);
    let watcher = Arc::clone(&daemon);
    std::thread::spawn(move || loop {
        if STOP_FLAG.load(std::sync::atomic::Ordering::Acquire) {
            watcher.request_stop();
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    });

    if let Err(err) = daemon.serve() {
        eprintln!("mew-agent-daemon: {err}");
        process::exit(1);
    }
}
