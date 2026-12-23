use std::fs::{self, File};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde_json::Value;

const MAX_LINE_BYTES: usize = 8 * 1024 * 1024;

#[derive(Debug, Clone)]
pub struct SourceFile {
    pub path: PathBuf,
    pub path_str: String,
    pub mtime_ms: f64,
    pub size: i64,
}

#[derive(Debug, Clone)]
pub enum SessionSearchText {
    Message {
        role: &'static str,
        text: String,
        message_id: Option<String>,
    },
    TurnBreak,
}

#[derive(Debug)]
pub struct ParsedSource {
    pub session_id: String,
    pub count: usize,
    pub records: Vec<SessionSearchText>,
}

fn same_cwd(left: &str, right: &str) -> bool {
    let l = fs::canonicalize(left)
        .unwrap_or_else(|_| PathBuf::from(left))
        .to_string_lossy()
        .to_lowercase();
    let r = fs::canonicalize(right)
        .unwrap_or_else(|_| PathBuf::from(right))
        .to_string_lossy()
        .to_lowercase();
    l == r || left.trim_end_matches('/').to_lowercase() == right.trim_end_matches('/').to_lowercase()
}

fn cwd_slug(cwd: &str) -> String {
    cwd.chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect::<String>()
        .to_lowercase()
}

fn is_non_symlink_dir(path: &Path) -> bool {
    fs::symlink_metadata(path)
        .map(|m| m.is_dir() && !m.file_type().is_symlink())
        .unwrap_or(false)
}

fn is_digits_2_to_4(name: &str) -> bool {
    (2..=4).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_digit())
}

pub fn discover_sources(runtime: &str, home: &Path, cwd: &str) -> Vec<SourceFile> {
    let mut files = Vec::new();
    if runtime == "claude" {
        let projects = home.join("projects");
        if is_non_symlink_dir(&projects) {
            let target = cwd_slug(cwd);
            if let Ok(entries) = fs::read_dir(&projects) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if !is_non_symlink_dir(&path) {
                        continue;
                    }
                    let name = entry.file_name().to_string_lossy().to_lowercase();
                    if name != target {
                        continue;
                    }
                    if let Ok(sub_entries) = fs::read_dir(&path) {
                        for sub in sub_entries.flatten() {
                            let sp = sub.path();
                            let fname = sub.file_name().to_string_lossy().into_owned();
                            if fname.ends_with(".jsonl") && !fname.starts_with("agent-") {
                                files.push(sp);
                            }
                        }
                    }
                }
            }
        }
    } else if runtime == "codex" {
        for sub in ["sessions", "archived_sessions"] {
            walk_codex(&home.join(sub), 0, &mut files);
        }
    }

    let mut out = Vec::with_capacity(files.len());
    for file in files {
        let Ok(meta) = fs::symlink_metadata(&file) else {
            continue;
        };
        if !meta.is_file() || meta.file_type().is_symlink() {
            continue;
        }
        let mtime_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| (d.as_secs() as f64) * 1000.0 + (d.subsec_nanos() as f64) / 1_000_000.0)
            .unwrap_or(0.0);
        let path_str = file.to_string_lossy().into_owned();
        out.push(SourceFile {
            path: file,
            path_str,
            mtime_ms,
            size: meta.len() as i64,
        });
    }
    out
}

fn walk_codex(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    if !is_non_symlink_dir(dir) {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if meta.file_type().is_symlink() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if meta.is_file() && name.ends_with(".jsonl") {
            out.push(path);
        } else if meta.is_dir() && depth < 3 && is_digits_2_to_4(&name) {
            walk_codex(&path, depth + 1, out);
        }
    }
}

fn is_harness_notice(text: &str) -> bool {
    let trimmed = text.trim_start();
    if trimmed.starts_with(
        "This session is being continued from a previous conversation that ran out of context. The summary below covers",
    ) {
        return true;
    }
    let t = text.trim();
    t.starts_with("<task-notification>") && t.ends_with("</task-notification>")
}

fn strip_local_command_meta(text: &str) -> String {
    if is_harness_notice(text) {
        return String::new();
    }
    let mut rest = text;
    let mut stripped = false;
    let mut command: Vec<&str> = Vec::new();
    loop {
        let trimmed = rest.trim_start();
        let mut matched = false;
        for tag in ["local-command-caveat", "local-command-stdout", "local-command-stderr"] {
            let open = format!("<{tag}>");
            let close = format!("</{tag}>");
            if let Some(after_open) = trimmed.strip_prefix(&open) {
                if let Some(end_idx) = after_open.find(&close) {
                    stripped = true;
                    rest = &after_open[end_idx + close.len()..];
                    matched = true;
                    break;
                }
            }
        }
        if matched {
            continue;
        }
        for tag in ["command-name", "command-message", "command-args"] {
            let open = format!("<{tag}>");
            let close = format!("</{tag}>");
            if let Some(after_open) = trimmed.strip_prefix(&open) {
                if let Some(end_idx) = after_open.find(&close) {
                    stripped = true;
                    if tag == "command-name" || tag == "command-args" {
                        let inner = after_open[..end_idx].trim();
                        if !inner.is_empty() {
                            command.push(inner);
                        }
                    }
                    rest = &after_open[end_idx + close.len()..];
                    matched = true;
                    break;
                }
            }
        }
        if !matched {
            break;
        }
    }
    if !stripped {
        return text.to_string();
    }
    let body = rest.trim();
    let head = command.join(" ");
    if !head.is_empty() && !body.is_empty() {
        format!("{head}\n\n{body}")
    } else if !head.is_empty() {
        head
    } else {
        body.to_string()
    }
}

fn clean_user_text(text: &str, runtime: &str) -> String {
    if runtime == "codex" {
        let t = text.trim();
        if t.starts_with("<environment_context>") && t.ends_with("</environment_context>") {
            return String::new();
        }
        if t.starts_with("# AGENTS.md instructions for ")
            && t.contains("<INSTRUCTIONS>")
            && (t.ends_with("</INSTRUCTIONS>") || t.ends_with("</environment_context>"))
        {
            return String::new();
        }
    }
    let marker = "<mew-context version=\"1\">";
    if let Some(start) = text.rfind(marker) {
        if text.trim_end().ends_with("</mew-context>")
            && text[start + marker.len()..]
                .trim_start()
                .starts_with("You are working through mew.")
        {
            return text[..start].trim().to_string();
        }
    }
    text.trim().to_string()
}

fn extract_text_content(val: &Value, is_codex: bool) -> String {
    if let Some(s) = val.as_str() {
        return s.to_string();
    }
    let Some(arr) = val.as_array() else {
        return String::new();
    };
    let mut parts = Vec::new();
    for item in arr {
        let Some(obj) = item.as_object() else {
            continue;
        };
        let Some(kind) = obj.get("type").and_then(|v| v.as_str()) else {
            continue;
        };
        let allowed = if is_codex {
            kind == "input_text" || kind == "output_text"
        } else {
            kind == "text"
        };
        if allowed {
            if let Some(text) = obj.get("text").and_then(|v| v.as_str()) {
                parts.push(text);
            }
        }
    }
    parts.join("\n")
}

/// Streams a Codex or Claude JSONL session file and extracts indexable `(role, text)` messages.
/// Returns `Ok(None)` when the session belongs to another project or subagent.
pub fn parse_source_file(
    source: &SourceFile,
    runtime: &str,
    cwd: &str,
) -> Result<Option<ParsedSource>, String> {
    let is_codex = runtime == "codex";
    let file = File::open(&source.path).map_err(|e| e.to_string())?;
    let mut reader = BufReader::with_capacity(64 * 1024, file);

    let mut session_id: Option<String> = if !is_codex {
        source
            .path
            .file_stem()
            .and_then(|s| s.to_str())
            .map(|s| s.to_string())
    } else {
        None
    };
    let mut matched_cwd = false;
    let mut count = 0usize;
    let mut records: Vec<SessionSearchText> = Vec::new();
    let mut line_buf: Vec<u8> = Vec::new();

    loop {
        line_buf.clear();
        let n = reader.read_until(b'\n', &mut line_buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        if line_buf.len() > MAX_LINE_BYTES {
            continue;
        }
        // Strip trailing \r\n
        while matches!(line_buf.last(), Some(b'\n' | b'\r')) {
            line_buf.pop();
        }
        if line_buf.iter().all(|b| b.is_ascii_whitespace()) {
            continue;
        }
        count += 1;

        let Ok(entry) = serde_json::from_slice::<Value>(&line_buf) else {
            continue;
        };
        let Some(obj) = entry.as_object() else {
            continue;
        };
        if obj.get("isSidechain").and_then(|v| v.as_bool()) == Some(true) {
            continue;
        }

        let mut role: Option<&'static str> = None;
        let mut text = String::new();

        if is_codex {
            let Some(payload) = obj.get("payload").and_then(|v| v.as_object()) else {
                continue;
            };
            let entry_type = obj.get("type").and_then(|v| v.as_str()).unwrap_or("");
            if entry_type == "session_meta" {
                if let Some(origin) = payload.get("source") {
                    if origin
                        .as_str()
                        .is_some_and(|s| s.to_lowercase().contains("subagent"))
                    {
                        return Ok(None);
                    }
                    if origin
                        .as_object()
                        .is_some_and(|m| m.contains_key("subagent"))
                    {
                        return Ok(None);
                    }
                }
                if payload.get("parent_thread_id").and_then(|v| v.as_str()).is_some() {
                    return Ok(None);
                }
                let Some(entry_cwd) = payload.get("cwd").and_then(|v| v.as_str()) else {
                    return Ok(None);
                };
                if !same_cwd(entry_cwd, cwd) {
                    return Ok(None);
                }
                let Some(id) = payload.get("id").and_then(|v| v.as_str()) else {
                    return Ok(None);
                };
                if id.trim().is_empty() {
                    return Ok(None);
                }
                session_id = Some(id.to_string());
                matched_cwd = true;
            } else if entry_type == "response_item"
                && payload.get("type").and_then(|v| v.as_str()) == Some("message")
                && payload.get("channel").and_then(|v| v.as_str()) != Some("analysis")
            {
                match payload.get("role").and_then(|v| v.as_str()) {
                    Some("user") => {
                        role = Some("user");
                        if let Some(c) = payload.get("content") {
                            text = extract_text_content(c, true);
                        }
                    }
                    Some("assistant") => {
                        role = Some("assistant");
                        if let Some(c) = payload.get("content") {
                            text = extract_text_content(c, true);
                        }
                    }
                    _ => {}
                }
            }
        } else {
            if let Some(entry_cwd) = obj.get("cwd").and_then(|v| v.as_str()) {
                if !same_cwd(entry_cwd, cwd) {
                    return Ok(None);
                }
                matched_cwd = true;
            }
            if obj.get("isMeta").and_then(|v| v.as_bool()) == Some(true) {
                continue;
            }
            match obj.get("type").and_then(|v| v.as_str()) {
                Some("user") => {
                    role = Some("user");
                    if let Some(c) = obj.get("message").and_then(|m| m.get("content")) {
                        text = extract_text_content(c, false);
                    }
                }
                Some("assistant") => {
                    role = Some("assistant");
                    if let Some(c) = obj.get("message").and_then(|m| m.get("content")) {
                        text = extract_text_content(c, false);
                    }
                }
                _ => {}
            }
        }

        if let Some(r) = role {
            if !is_codex && r == "user" {
                text = strip_local_command_meta(&text);
            }
            if r == "user" {
                text = clean_user_text(&text, runtime);
            }
            if !text.trim().is_empty() {
                records.push(SessionSearchText::Message {
                    role: r,
                    text,
                    message_id: None,
                });
                records.push(SessionSearchText::TurnBreak);
            }
        }
    }

    let Some(sid) = session_id else {
        return Ok(None);
    };
    if !matched_cwd {
        return Ok(None);
    }
    Ok(Some(ParsedSource {
        session_id: sid,
        count,
        records,
    }))
}
