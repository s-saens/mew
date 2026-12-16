//! Stateless JSONL projection. Node owns file access, scope checks and indexing.
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};

const VERSION: &str = "mew-history-v1";
const MAX_BYTES: usize = 1024 * 1024;

fn content(value: &Value, codex: bool) -> String {
    if let Some(text) = value.as_str() {
        return text.to_owned();
    }
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|part| {
            let kind = part["type"].as_str()?;
            if if codex {
                matches!(kind, "input_text" | "output_text")
            } else {
                kind == "text"
            } {
                part["text"].as_str()
            } else {
                None
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

// Null asks Node to parse the original line (including all Codex session metadata).
fn project(line: &[u8], codex: bool) -> Value {
    let Ok(entry) = serde_json::from_slice::<Value>(line) else {
        return Value::Null;
    };
    if entry["isSidechain"] == true {
        return json!([null, null, ""]);
    }
    let kind = entry["type"].as_str();
    let (cwd, role, body) = if codex {
        if kind == Some("session_meta") {
            return Value::Null;
        }
        let payload = &entry["payload"];
        let message = kind == Some("response_item")
            && payload["type"] == "message"
            && payload["channel"] != "analysis";
        (
            None,
            payload["role"].as_str().filter(|_| message),
            &payload["content"],
        )
    } else {
        (
            entry["cwd"].as_str(),
            kind.filter(|_| entry["isMeta"] != true),
            &entry["message"]["content"],
        )
    };
    match role {
        Some("user" | "assistant") => json!([cwd, role, content(body, codex)]),
        _ => json!([cwd, null, ""]),
    }
}

fn main() -> io::Result<()> {
    let codex = match std::env::args().nth(1).as_deref() {
        Some("codex") => true,
        Some("claude") => false,
        _ => return Err(io::ErrorKind::InvalidInput.into()),
    };
    let mut input = io::stdin().lock();
    let mut output = io::stdout().lock();
    writeln!(output, "{VERSION}")?;
    output.flush()?;
    let mut header = String::new();
    let mut line = Vec::new();
    loop {
        header.clear();
        if std::io::Read::take(&mut input, 128).read_line(&mut header)? == 0 {
            return Ok(());
        }
        let [id, count]: [usize; 2] = serde_json::from_str(&header)?;
        if !header.ends_with('\n') || !(1..=256).contains(&count) {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let mut remaining = MAX_BYTES;
        let mut rows = Vec::with_capacity(count);
        for _ in 0..count {
            line.clear();
            let n =
                std::io::Read::take(&mut input, remaining as u64).read_until(b'\n', &mut line)?;
            if !line.ends_with(b"\n") {
                return Err(io::ErrorKind::InvalidData.into());
            }
            remaining -= n;
            rows.push(project(&line, codex));
        }
        serde_json::to_writer(&mut output, &(id, rows))?;
        writeln!(output)?;
        output.flush()?;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preserves_scope_and_projects_only_visible_blocks() {
        assert_eq!(
            project(br#"{"cwd":"x","type":"user","isMeta":true}"#, false),
            json!(["x", null, ""])
        );
        assert_eq!(project(br#"{"type":"assistant","message":{"content":[{"type":"thinking","text":"secret"},{"type":"text","text":"ok"}]}}"#, false), json!([null, "assistant", "ok"]));
        assert_eq!(project(br#"{"type":"response_item","payload":{"type":"message","role":"assistant","channel":"analysis","content":"secret"}}"#, true), json!([null, null, ""]));
    }

    #[test]
    fn defers_metadata_and_json_dialect_differences() {
        assert!(project(br#"{"type":"session_meta","payload":{}}"#, true).is_null());
        assert!(project(br#"{"type":"user","message":{"content":"\ud800"}}"#, false).is_null());
        assert!(project(b"broken", true).is_null());
    }
}
