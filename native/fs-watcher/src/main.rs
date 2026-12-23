//! Native Rust filesystem watcher and directory scanner for Mew (`server/watcher.ts`).
//!
//! Registers non-recursive OS watches only on allowed directories (skipping `node_modules`,
//! `.git`, `.data`, `.worktrees`, `build`, and configured ignore names) to prevent Linux
//! `ENOSPC` watch exhaustion and move burst coalescing/debouncing off the Node event loop.

use std::collections::{BTreeSet, HashSet};
use std::io::{self, BufRead, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use ignore::WalkBuilder;
use notify::event::{EventKind, ModifyKind};
use notify::{Config, Event, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;

const VERSION: &str = "mew-fs-watcher-v1";
const ALWAYS_EXCLUDED: &[&str] = &[".git", ".data", "node_modules", ".worktrees", "build"];

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum OutMessage {
    Ready {
        version: &'static str,
        #[serde(rename = "watchedDirs")]
        watched_dirs: usize,
    },
    Batch {
        parents: Vec<String>,
        content: Vec<String>,
        #[serde(rename = "fullSync")]
        full_sync: bool,
    },
}

struct WatchConfig {
    root: PathBuf,
    ignore_names: HashSet<String>,
    debounce_ms: u64,
    respect_gitignore: bool,
}

fn is_excluded_segment(seg: &str, ignore_names: &HashSet<String>) -> bool {
    ALWAYS_EXCLUDED.contains(&seg) || ignore_names.contains(seg)
}

fn is_allowed_relative(rel: &Path, ignore_names: &HashSet<String>) -> bool {
    for comp in rel.components() {
        match comp {
            Component::Normal(os) => {
                let s = os.to_string_lossy();
                if is_excluded_segment(&s, ignore_names) {
                    return false;
                }
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return false,
        }
    }
    true
}

fn to_posix_rel(root: &Path, target: &Path) -> Option<String> {
    let rel = target.strip_prefix(root).ok()?;
    let parts: Vec<String> = rel
        .components()
        .filter_map(|c| match c {
            Component::Normal(os) => Some(os.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect();
    Some(parts.join("/"))
}

fn collect_allowed_dirs(
    root: &Path,
    ignore_names: &HashSet<String>,
    respect_gitignore: bool,
) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if respect_gitignore {
        let ignore_clone = ignore_names.clone();
        let root_clone = root.to_path_buf();
        let walker = WalkBuilder::new(root)
            .hidden(false)
            .git_ignore(true)
            .git_global(false)
            .git_exclude(true)
            .follow_links(false)
            .filter_entry(move |entry| {
                if entry.path() == root_clone {
                    return true;
                }
                if let Some(name) = entry.file_name().to_str() {
                    if is_excluded_segment(name, &ignore_clone) {
                        return false;
                    }
                }
                true
            })
            .build();
        for entry in walker.flatten() {
            if entry.file_type().is_some_and(|ft| ft.is_dir()) {
                dirs.push(entry.into_path());
            }
        }
        return dirs;
    }

    // Fast deterministic recursive walk skipping excluded subtrees without descending.
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        dirs.push(dir.clone());
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        let mut subdirs = Vec::new();
        for entry in entries.flatten() {
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if !ft.is_dir() {
                continue;
            }
            let name = entry.file_name();
            let Some(name_str) = name.to_str() else {
                continue;
            };
            if is_excluded_segment(name_str, ignore_names) {
                continue;
            }
            subdirs.push(entry.path());
        }
        // Push in reverse sorted order for deterministic traversal.
        subdirs.sort();
        for sub in subdirs.into_iter().rev() {
            stack.push(sub);
        }
    }
    dirs
}

fn emit(msg: &OutMessage) -> io::Result<()> {
    let mut stdout = io::stdout().lock();
    serde_json::to_writer(&mut stdout, msg)?;
    stdout.write_all(b"\n")?;
    stdout.flush()
}

fn parse_args() -> Result<(String, WatchConfig), String> {
    let mut args = std::env::args().skip(1);
    let mode = args
        .next()
        .ok_or_else(|| "usage: mew-fs-watcher <watch|scan> --root <dir>".to_string())?;
    let mut root: Option<PathBuf> = None;
    let mut ignore_names = HashSet::new();
    let mut debounce_ms: u64 = 300;
    let mut respect_gitignore = false;

    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--root" => {
                let val = args.next().ok_or("--root requires a value")?;
                root = Some(PathBuf::from(val));
            }
            "--ignore" => {
                let val = args.next().ok_or("--ignore requires a value")?;
                for name in val.split(',').filter(|s| !s.is_empty()) {
                    ignore_names.insert(name.to_string());
                }
            }
            "--debounce-ms" => {
                let val = args.next().ok_or("--debounce-ms requires a value")?;
                debounce_ms = val
                    .parse::<u64>()
                    .map_err(|_| "invalid --debounce-ms integer")?;
            }
            "--gitignore" => {
                respect_gitignore = true;
            }
            other => return Err(format!("unknown argument: {other}")),
        }
    }

    let root = root.ok_or("--root is required")?;
    Ok((
        mode,
        WatchConfig {
            root,
            ignore_names,
            debounce_ms,
            respect_gitignore,
        },
    ))
}

fn sync_watches(
    watcher: &mut RecommendedWatcher,
    watched: &mut HashSet<PathBuf>,
    cfg: &WatchConfig,
) {
    let desired: HashSet<PathBuf> =
        collect_allowed_dirs(&cfg.root, &cfg.ignore_names, cfg.respect_gitignore)
            .into_iter()
            .collect();
    let to_remove: Vec<PathBuf> = watched
        .iter()
        .filter(|d| !desired.contains(*d))
        .cloned()
        .collect();
    for dir in to_remove {
        let _ = watcher.unwatch(&dir);
        watched.remove(&dir);
    }
    for dir in desired {
        if !watched.contains(&dir) && watcher.watch(&dir, RecursiveMode::NonRecursive).is_ok() {
            watched.insert(dir);
        }
    }
}

fn watch_subtree(
    watcher: &mut RecommendedWatcher,
    watched: &mut HashSet<PathBuf>,
    target: &Path,
    cfg: &WatchConfig,
) {
    let Ok(rel) = target.strip_prefix(&cfg.root) else {
        return;
    };
    if !is_allowed_relative(rel, &cfg.ignore_names) {
        return;
    }
    if target.is_dir() {
        for dir in collect_allowed_dirs(target, &cfg.ignore_names, cfg.respect_gitignore) {
            if let Ok(sub_rel) = dir.strip_prefix(&cfg.root) {
                if is_allowed_relative(sub_rel, &cfg.ignore_names)
                    && !watched.contains(&dir)
                    && watcher.watch(&dir, RecursiveMode::NonRecursive).is_ok()
                {
                    watched.insert(dir);
                }
            }
        }
    } else {
        // Remove stale watches for deleted directory subtrees.
        let stale: Vec<PathBuf> = watched
            .iter()
            .filter(|d| *d == target || d.starts_with(target))
            .filter(|d| !d.is_dir())
            .cloned()
            .collect();
        for dir in stale {
            let _ = watcher.unwatch(&dir);
            watched.remove(&dir);
        }
    }
}

fn run_watch(cfg: WatchConfig) -> Result<(), String> {
    let (tx, rx) = mpsc::channel::<notify::Result<Event>>();
    let mut watcher = RecommendedWatcher::new(
        move |res| {
            let _ = tx.send(res);
        },
        Config::default(),
    )
    .map_err(|e| format!("watcher init failed: {e}"))?;

    let mut watched = HashSet::new();
    sync_watches(&mut watcher, &mut watched, &cfg);

    // Watch stdin for parent exit or explicit stop/resync command.
    let (cmd_tx, cmd_rx) = mpsc::channel::<String>();
    thread::spawn(move || {
        let stdin = io::stdin();
        for line in stdin.lock().lines() {
            match line {
                Ok(text) => {
                    if cmd_tx.send(text).is_err() {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
        let _ = cmd_tx.send("EOF".to_string());
    });

    emit(&OutMessage::Ready {
        version: VERSION,
        watched_dirs: watched.len(),
    })
    .map_err(|e| e.to_string())?;

    let debounce = Duration::from_millis(cfg.debounce_ms.max(10));
    let poll_step = Duration::from_millis(25);
    let mut pending_parents = BTreeSet::<String>::new();
    let mut pending_content = BTreeSet::<String>::new();
    let mut pending_targets = Vec::<PathBuf>::new();
    let mut full_sync = false;
    let mut deadline: Option<Instant> = None;

    loop {
        while let Ok(cmd) = cmd_rx.try_recv() {
            if cmd == "EOF" || cmd.contains("\"stop\"") {
                return Ok(());
            }
            if cmd.contains("\"resync\"") {
                sync_watches(&mut watcher, &mut watched, &cfg);
            }
        }

        let wait = match deadline {
            Some(dl) => dl.saturating_duration_since(Instant::now()).min(poll_step),
            None => poll_step,
        };

        match rx.recv_timeout(wait) {
            Ok(Ok(event)) => {
                if event.need_rescan() {
                    full_sync = true;
                    deadline = Some(Instant::now() + debounce);
                    continue;
                }
                let is_structural = matches!(
                    event.kind,
                    EventKind::Create(_)
                        | EventKind::Remove(_)
                        | EventKind::Modify(ModifyKind::Name(_))
                );
                let is_content = matches!(
                    event.kind,
                    EventKind::Modify(ModifyKind::Data(_) | ModifyKind::Any | ModifyKind::Metadata(_))
                );
                if !is_structural && !is_content {
                    continue;
                }

                let mut recorded = false;
                for path in event.paths {
                    let Ok(rel) = path.strip_prefix(&cfg.root) else {
                        continue;
                    };
                    if !is_allowed_relative(rel, &cfg.ignore_names) {
                        continue;
                    }
                    let Some(rel_str) = to_posix_rel(&cfg.root, &path) else {
                        continue;
                    };
                    if rel_str.is_empty() {
                        if is_structural {
                            pending_parents.insert(String::new());
                            full_sync = true;
                            recorded = true;
                        }
                        continue;
                    }
                    if is_structural {
                        let parent = match rel_str.rfind('/') {
                            Some(idx) => rel_str[..idx].to_string(),
                            None => String::new(),
                        };
                        pending_parents.insert(parent.clone());
                        if rel_str == ".mew" || rel_str.ends_with("/.mew") {
                            if !parent.is_empty() {
                                let grand = match parent.rfind('/') {
                                    Some(idx) => parent[..idx].to_string(),
                                    None => String::new(),
                                };
                                pending_parents.insert(grand);
                            }
                        }
                        pending_content.insert(rel_str);
                        pending_targets.push(path);
                        recorded = true;
                    } else if is_content {
                        pending_content.insert(rel_str);
                        recorded = true;
                    }
                }
                if recorded {
                    deadline = Some(Instant::now() + debounce);
                }
            }
            Ok(Err(_)) => {
                full_sync = true;
                deadline = Some(Instant::now() + debounce);
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => return Ok(()),
        }

        if let Some(dl) = deadline {
            if Instant::now() >= dl {
                deadline = None;
                if full_sync {
                    sync_watches(&mut watcher, &mut watched, &cfg);
                } else {
                    for target in pending_targets.drain(..) {
                        watch_subtree(&mut watcher, &mut watched, &target, &cfg);
                    }
                }
                let parents: Vec<String> = std::mem::take(&mut pending_parents).into_iter().collect();
                let content: Vec<String> = std::mem::take(&mut pending_content).into_iter().collect();
                let fs_flag = std::mem::take(&mut full_sync);
                if !parents.is_empty() || !content.is_empty() || fs_flag {
                    if emit(&OutMessage::Batch {
                        parents,
                        content,
                        full_sync: fs_flag,
                    })
                    .is_err()
                    {
                        return Ok(());
                    }
                }
            }
        }
    }
}

fn main() {
    let (mode, cfg) = match parse_args() {
        Ok(v) => v,
        Err(err) => {
            eprintln!("{err}");
            std::process::exit(2);
        }
    };

    match mode.as_str() {
        "scan" => {
            let dirs = collect_allowed_dirs(&cfg.root, &cfg.ignore_names, cfg.respect_gitignore);
            let out: Vec<String> = dirs
                .into_iter()
                .map(|p| p.to_string_lossy().into_owned())
                .collect();
            let mut stdout = io::stdout().lock();
            if let Err(err) = serde_json::to_writer(&mut stdout, &out)
                .map_err(io::Error::from)
                .and_then(|_| stdout.write_all(b"\n"))
            {
                eprintln!("scan output error: {err}");
                std::process::exit(1);
            }
        }
        "watch" => {
            if let Err(err) = run_watch(cfg) {
                eprintln!("{err}");
                std::process::exit(1);
            }
        }
        other => {
            eprintln!("unknown mode: {other}");
            std::process::exit(2);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn skips_excluded_subtrees_and_preserves_allowed_dirs() {
        let tmp = std::env::temp_dir().join(format!("mew-fs-watcher-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        for d in [
            "src/components",
            ".mew",
            "node_modules/pkg/sub",
            "dist/assets",
            "build/out",
            ".git/objects",
            ".data/secret",
            ".worktrees/branch/src",
        ] {
            fs::create_dir_all(tmp.join(d)).unwrap();
        }
        let mut ignore = HashSet::new();
        ignore.insert("dist".to_string());

        let dirs = collect_allowed_dirs(&tmp, &ignore, false);
        let rels: HashSet<String> = dirs
            .iter()
            .filter_map(|p| to_posix_rel(&tmp, p))
            .collect();

        assert!(rels.contains(""));
        assert!(rels.contains("src"));
        assert!(rels.contains("src/components"));
        assert!(rels.contains(".mew"));
        for bad in ["node_modules", "dist", "build", ".git", ".data", ".worktrees"] {
            assert!(
                !rels.iter().any(|r| r == bad || r.starts_with(&format!("{bad}/"))),
                "should exclude {bad}"
            );
        }
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn worktree_root_itself_is_watched_when_explicitly_targeted() {
        let tmp = std::env::temp_dir().join(format!("mew-fs-watcher-wt-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let wt = tmp.join(".worktrees/task");
        fs::create_dir_all(wt.join("src")).unwrap();

        let empty = HashSet::new();
        let parent_dirs = collect_allowed_dirs(&tmp, &empty, false);
        assert_eq!(parent_dirs, vec![tmp.clone()]);

        let wt_dirs = collect_allowed_dirs(&wt, &empty, false);
        assert_eq!(wt_dirs, vec![wt.clone(), wt.join("src")]);

        let _ = fs::remove_dir_all(&tmp);
    }
}
