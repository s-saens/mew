use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;

use rayon::prelude::*;
use rusqlite::{params, Connection, OpenFlags};
use sha2::{Digest, Sha256};

use crate::normalize::{
    format_iso_millis, history_search_snippet, history_search_terms, history_session_id_score,
    merge_session_search_results, normalize_history_search, slice_utf16, SessionSearchResult,
    MAX_HISTORY_QUERY_LENGTH,
};
use crate::parser::{discover_sources, parse_source_file, SessionSearchText};

const SEGMENT_CHARS: usize = 16 * 1024;
const OVERLAP_CHARS: usize = 1024;
const RESULT_LIMIT: usize = 50;
const LEGACY_CONTINUATION_MIGRATION: &str = "legacy-carried-v1";
const SUPERSEDED_SQL: &str = "NOT EXISTS (
  SELECT 1 FROM session_continuations c
  JOIN sessions t ON t.key=c.target_key
  LEFT JOIN history_search_sessions th ON th.key=t.key
  WHERE c.source_key=history_search_sessions.key
    AND (th.key IS NULL OR th.title IS NOT NULL)
)";

#[derive(Default)]
pub struct SyncCounts {
    pub added: usize,
    pub changed: usize,
    pub removed: usize,
}

fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{b:02x}");
    }
    hex
}

fn scope_hash(runtime: &str, cwd: &str) -> String {
    let json = serde_json::to_string(&(runtime, cwd.to_lowercase())).unwrap();
    sha256_hex(&json)
}

fn quote_fts(term: &str) -> String {
    format!("\"{}\"", term.replace('"', "\"\""))
}

pub fn initialize_agent_session_search(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS history_search_sessions (
          key TEXT PRIMARY KEY, runtime TEXT NOT NULL, cwd TEXT NOT NULL,
          session_id TEXT NOT NULL, normalized_id TEXT NOT NULL,
          revision TEXT NOT NULL, count INTEGER NOT NULL, updated_at INTEGER NOT NULL,
          title TEXT, title_pending INTEGER NOT NULL DEFAULT 0,
          tail_id INTEGER, tail_role TEXT, tail_message_id TEXT
        );
        CREATE INDEX IF NOT EXISTS history_search_scope ON history_search_sessions(runtime,cwd,updated_at DESC);
        CREATE TABLE IF NOT EXISTS history_search_messages (
          id INTEGER PRIMARY KEY, session_key TEXT NOT NULL,
          body TEXT NOT NULL, normalized TEXT NOT NULL, scope TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS history_search_message_session ON history_search_messages(session_key,id);
        CREATE INDEX IF NOT EXISTS history_search_message_scope ON history_search_messages(scope);
        CREATE VIRTUAL TABLE IF NOT EXISTS history_search_fts USING fts5(
          normalized, scope, content='history_search_messages', content_rowid='id', tokenize='trigram'
        );
        CREATE TRIGGER IF NOT EXISTS history_search_insert AFTER INSERT ON history_search_messages BEGIN
          INSERT INTO history_search_fts(rowid,normalized,scope) VALUES(new.id,new.normalized,new.scope);
        END;
        CREATE TRIGGER IF NOT EXISTS history_search_delete AFTER DELETE ON history_search_messages BEGIN
          INSERT INTO history_search_fts(history_search_fts,rowid,normalized,scope) VALUES('delete',old.id,old.normalized,old.scope);
        END;
        CREATE TRIGGER IF NOT EXISTS history_search_update AFTER UPDATE ON history_search_messages BEGIN
          INSERT INTO history_search_fts(history_search_fts,rowid,normalized,scope) VALUES('delete',old.id,old.normalized,old.scope);
          INSERT INTO history_search_fts(rowid,normalized,scope) VALUES(new.id,new.normalized,new.scope);
        END;
        ",
    )
    .map_err(|e| e.to_string())
}

fn remove_agent_session_search(conn: &Connection, key: &str) -> Result<(), String> {
    conn.execute(
        "DELETE FROM history_search_messages WHERE session_key=?1",
        params![key],
    )
    .map_err(|e| e.to_string())?;
    conn.execute(
        "DELETE FROM history_search_sessions WHERE key=?1",
        params![key],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

struct SessionSourceMeta<'a> {
    key: &'a str,
    runtime: &'a str,
    cwd: &'a str,
    session_id: &'a str,
    revision: &'a str,
    count: i64,
    updated_at: i64,
}

fn collapse_ws_trim_start_128(s: &str) -> String {
    let mut out = String::new();
    let mut in_ws = false;
    for ch in s.chars() {
        if ch.is_whitespace() {
            if !out.is_empty() {
                in_ws = true;
            }
        } else {
            if in_ws {
                out.push(' ');
                in_ws = false;
            }
            out.push(ch);
        }
    }
    slice_utf16(&out, 128).to_string()
}

fn update_agent_session_search(
    conn: &Connection,
    source: &SessionSourceMeta<'_>,
    records: &[SessionSearchText],
    start: usize,
) -> Result<(), String> {
    let previous = if start > 0 {
        conn.query_row(
            "SELECT title, title_pending, tail_id, tail_role, tail_message_id FROM history_search_sessions WHERE key=?1",
            params![source.key],
            |row| {
                Ok((
                    row.get::<_, Option<String>>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, Option<i64>>(2)?,
                    row.get::<_, Option<String>>(3)?,
                    row.get::<_, Option<String>>(4)?,
                ))
            },
        )
        .ok()
    } else {
        None
    };

    if previous.is_none() {
        remove_agent_session_search(conn, source.key)?;
    }

    let source_scope = scope_hash(source.runtime, source.cwd);
    let (mut title, mut title_pending, mut tail_id, mut tail_role, mut tail_message_id) =
        match previous {
            Some((t, tp, tid, tr, tmid)) => (t, tp == 1, tid, tr, tmid),
            None => (None, false, None, None, None),
        };

    let mut body: String = match tail_id {
        Some(id) => conn
            .query_row(
                "SELECT body FROM history_search_messages WHERE id=?1",
                params![id],
                |r| r.get::<_, String>(0),
            )
            .unwrap_or_default(),
        None => String::new(),
    };
    let mut dirty = false;

    let mut insert = conn
        .prepare_cached(
            "INSERT INTO history_search_messages(session_key,body,normalized,scope) VALUES(?1,?2,?3,?4)",
        )
        .map_err(|e| e.to_string())?;
    let mut replace = conn
        .prepare_cached("UPDATE history_search_messages SET body=?1,normalized=?2 WHERE id=?3")
        .map_err(|e| e.to_string())?;

    let flush = |dirty: &mut bool,
                 tail_id: &mut Option<i64>,
                 body: &str,
                 insert: &mut rusqlite::CachedStatement<'_>,
                 replace: &mut rusqlite::CachedStatement<'_>|
     -> Result<(), String> {
        if !*dirty {
            return Ok(());
        }
        let normalized = normalize_history_search(body);
        if let Some(id) = *tail_id {
            replace
                .execute(params![body, normalized, id])
                .map_err(|e| e.to_string())?;
        } else {
            insert
                .execute(params![source.key, body, normalized, source_scope])
                .map_err(|e| e.to_string())?;
            *tail_id = Some(conn.last_insert_rowid());
        }
        *dirty = false;
        Ok(())
    };

    for record in records {
        match record {
            SessionSearchText::TurnBreak => {
                flush(&mut dirty, &mut tail_id, &body, &mut insert, &mut replace)?;
                tail_role = None;
                tail_message_id = None;
                tail_id = None;
                body.clear();
                title_pending = false;
            }
            SessionSearchText::Message {
                role,
                text,
                message_id,
            } => {
                if text.is_empty() {
                    continue;
                }
                if tail_role.as_deref() != Some(*role)
                    || (message_id.is_some()
                        && tail_message_id.is_some()
                        && message_id.as_deref() != tail_message_id.as_deref())
                {
                    flush(&mut dirty, &mut tail_id, &body, &mut insert, &mut replace)?;
                    tail_id = None;
                    body.clear();
                    tail_message_id = None;
                    title_pending = false;
                }
                if title.is_none() && *role == "user" {
                    title = Some(String::new());
                    title_pending = true;
                }
                if title_pending && *role == "user" {
                    let combined = format!("{}{text}", title.as_deref().unwrap_or(""));
                    title = Some(collapse_ws_trim_start_128(&combined));
                }
                if *role != "user" {
                    title_pending = false;
                }
                tail_role = Some((*role).to_string());
                if message_id.is_some() {
                    tail_message_id = message_id.clone();
                }

                // Append in bounded 16 KiB UTF-16 chunks with 1 KiB overlap.
                let chars: Vec<char> = text.chars().collect();
                let mut offset = 0usize;
                while offset < chars.len() {
                    let body_u16 = body.encode_utf16().count();
                    if body_u16 >= SEGMENT_CHARS - 1 {
                        flush(&mut dirty, &mut tail_id, &body, &mut insert, &mut replace)?;
                        let bchars: Vec<char> = body.chars().collect();
                        let mut keep_u16 = 0usize;
                        let mut cut = bchars.len();
                        while cut > 0 {
                            let l = bchars[cut - 1].len_utf16();
                            if keep_u16 + l > OVERLAP_CHARS {
                                break;
                            }
                            keep_u16 += l;
                            cut -= 1;
                        }
                        body = bchars[cut..].iter().collect();
                        tail_id = None;
                    }
                    let budget = SEGMENT_CHARS.saturating_sub(body.encode_utf16().count());
                    let mut used = 0usize;
                    let mut end = offset;
                    while end < chars.len() {
                        let l = chars[end].len_utf16();
                        if used + l > budget && end > offset {
                            break;
                        }
                        used += l;
                        end += 1;
                    }
                    if end <= offset {
                        break;
                    }
                    for c in &chars[offset..end] {
                        body.push(*c);
                    }
                    offset = end;
                    dirty = true;
                }
            }
        }
    }

    flush(&mut dirty, &mut tail_id, &body, &mut insert, &mut replace)?;

    let clean_title = title.filter(|t| !t.is_empty());
    conn.execute(
        "INSERT INTO history_search_sessions
          (key,runtime,cwd,session_id,normalized_id,revision,count,updated_at,title,title_pending,tail_id,tail_role,tail_message_id)
          VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13) ON CONFLICT(key) DO UPDATE SET
            runtime=excluded.runtime,cwd=excluded.cwd,session_id=excluded.session_id,normalized_id=excluded.normalized_id,
            revision=excluded.revision,count=excluded.count,updated_at=excluded.updated_at,title=excluded.title,
            title_pending=excluded.title_pending,tail_id=excluded.tail_id,tail_role=excluded.tail_role,tail_message_id=excluded.tail_message_id",
        params![
            source.key,
            source.runtime,
            source.cwd.to_lowercase(),
            source.session_id,
            normalize_history_search(source.session_id),
            source.revision,
            source.count,
            source.updated_at,
            clean_title,
            if title_pending { 1i64 } else { 0i64 },
            tail_id,
            tail_role,
            tail_message_id,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn query_agent_session_search(
    conn: &Connection,
    runtime: &str,
    cwd: &str,
    input: &str,
    exclude_superseded: bool,
) -> Result<Vec<SessionSearchResult>, String> {
    let query = slice_utf16(input.trim(), MAX_HISTORY_QUERY_LENGTH);
    let normalized_cwd = cwd.to_lowercase();
    let active_filter = if exclude_superseded {
        format!(" AND {SUPERSEDED_SQL}")
    } else {
        String::new()
    };

    if query.is_empty() {
        let sql = format!(
            "SELECT key,session_id,title,updated_at FROM history_search_sessions
             WHERE runtime=?1 AND cwd=?2{active_filter} ORDER BY updated_at DESC LIMIT ?3"
        );
        let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![runtime, normalized_cwd, RESULT_LIMIT as i64], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, i64>(3)?,
                ))
            })
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for row in rows.flatten() {
            out.push(SessionSearchResult {
                session_id: row.1,
                cwd: Some(cwd.to_string()),
                runtime: None,
                title: row.2.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
                updated_at: Some(format_iso_millis(row.3)),
                snippet: None,
                score: Some(0),
            });
        }
        return Ok(out);
    }

    let normalized = normalize_history_search(query);
    if normalized.is_empty() {
        return Ok(Vec::new());
    }

    let mut found: Vec<SessionSearchResult> = Vec::new();
    {
        let sql = format!(
            "SELECT key,session_id,title,updated_at FROM history_search_sessions
             WHERE runtime=?1 AND cwd=?2{active_filter} AND instr(normalized_id,?3)>0
             ORDER BY CASE WHEN normalized_id=?4 THEN 0 ELSE 1 END,updated_at DESC LIMIT ?5"
        );
        let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(
                params![
                    runtime,
                    normalized_cwd,
                    normalized,
                    normalized,
                    RESULT_LIMIT as i64
                ],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, Option<String>>(2)?,
                        r.get::<_, i64>(3)?,
                    ))
                },
            )
            .map_err(|e| e.to_string())?;
        for row in rows.flatten() {
            let score = history_session_id_score(&row.1, query);
            found.push(SessionSearchResult {
                session_id: row.1,
                cwd: Some(cwd.to_string()),
                runtime: None,
                title: row.2.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
                updated_at: Some(format_iso_millis(row.3)),
                snippet: None,
                score: Some(score),
            });
        }
    }

    let source_scope = scope_hash(runtime, cwd);
    let mut find_snippet = conn
        .prepare(
            "SELECT body FROM history_search_messages WHERE session_key=?1 AND instr(normalized,?2)>0 ORDER BY id LIMIT 1",
        )
        .map_err(|e| e.to_string())?;

    for (index, group) in history_search_terms(query).iter().enumerate() {
        let mut values: Vec<rusqlite::types::Value> = vec![
            rusqlite::types::Value::Text(runtime.to_string()),
            rusqlite::types::Value::Text(normalized_cwd.clone()),
        ];
        let mut conditions = Vec::new();
        for term in group {
            if term.chars().count() >= 3 {
                let fts = format!(
                    "scope:{} AND normalized:{}",
                    quote_fts(&source_scope),
                    quote_fts(term)
                );
                values.push(rusqlite::types::Value::Text(fts));
                conditions.push(
                    "key IN (SELECT m.session_key FROM history_search_messages m JOIN history_search_fts f ON f.rowid=m.id WHERE history_search_fts MATCH ?)",
                );
            } else {
                values.push(rusqlite::types::Value::Text(source_scope.clone()));
                values.push(rusqlite::types::Value::Text(term.clone()));
                conditions.push(
                    "key IN (SELECT session_key FROM history_search_messages WHERE scope=? AND instr(normalized,?)>0)",
                );
            }
        }
        values.push(rusqlite::types::Value::Integer(RESULT_LIMIT as i64));
        let sql = format!(
            "SELECT key,session_id,title,updated_at FROM history_search_sessions
             WHERE runtime=? AND cwd=?{active_filter} AND {} ORDER BY updated_at DESC LIMIT ?",
            conditions.join(" AND ")
        );
        let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(rusqlite::params_from_iter(values.iter()), |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, i64>(3)?,
                ))
            })
            .map_err(|e| e.to_string())?;
        for row in rows.flatten() {
            let body: Option<String> = find_snippet
                .query_row(params![row.0, group[0]], |r| r.get(0))
                .ok();
            let snippet = body.map(|b| history_search_snippet(&b, query));
            found.push(SessionSearchResult {
                session_id: row.1,
                cwd: Some(cwd.to_string()),
                runtime: None,
                title: row.2.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
                updated_at: Some(format_iso_millis(row.3)),
                snippet,
                score: Some(100 - index as i64),
            });
        }
    }

    Ok(merge_session_search_results(found, query, RESULT_LIMIT))
}

fn backfill_transcript_search(conn: &Connection, runtime: &str, cwd: &str) -> Result<(), String> {
    let mut stmt = conn
        .prepare(
            "SELECT s.key,s.runtime,s.cwd,s.session_id,s.revision,s.count,s.updated_at
             FROM sessions s LEFT JOIN history_search_sessions h ON h.key=s.key
             WHERE s.runtime=?1 AND (h.key IS NULL OR h.revision<>s.revision OR h.count<>s.count)",
        )
        .map_err(|e| e.to_string())?;
    let sources: Vec<(String, String, String, String, String, i64, i64)> = stmt
        .query_map(params![runtime], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
            ))
        })
        .map_err(|e| e.to_string())?
        .flatten()
        .collect();

    let cwd_lower = cwd.to_lowercase();
    for (key, rt, scwd, sid, rev, count, updated_at) in sources {
        if scwd.to_lowercase() != cwd_lower {
            continue;
        }
        conn.execute_batch("BEGIN IMMEDIATE")
            .map_err(|e| e.to_string())?;
        let res: Result<(), String> = (|| {
            let indexed: Option<(String, i64)> = conn
                .query_row(
                    "SELECT revision,count FROM history_search_sessions WHERE key=?1",
                    params![key],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .ok();
            let start = match indexed {
                Some((ref irev, icount)) if irev == &rev && icount <= count => icount as usize,
                _ => 0,
            };
            let mut ev_stmt = conn
                .prepare("SELECT payload FROM events WHERE session_key=?1 AND seq>=?2 ORDER BY seq")
                .map_err(|e| e.to_string())?;
            let payloads: Vec<String> = ev_stmt
                .query_map(params![key, start as i64], |r| r.get(0))
                .map_err(|e| e.to_string())?
                .flatten()
                .collect();
            let mut records = Vec::new();
            for payload in payloads {
                let Ok(val) = serde_json::from_str::<serde_json::Value>(&payload) else {
                    continue;
                };
                match val.get("type").and_then(|v| v.as_str()) {
                    Some("turn_end") => records.push(SessionSearchText::TurnBreak),
                    Some("update") => {
                        let Some(upd) = val.get("update") else {
                            continue;
                        };
                        let su = upd.get("sessionUpdate").and_then(|v| v.as_str());
                        let role = match su {
                            Some("user_message_chunk") => "user",
                            Some("agent_message_chunk") => "assistant",
                            _ => continue,
                        };
                        let Some(content) = upd.get("content") else {
                            continue;
                        };
                        if content.get("type").and_then(|v| v.as_str()) != Some("text") {
                            continue;
                        }
                        let Some(text) = content.get("text").and_then(|v| v.as_str()) else {
                            continue;
                        };
                        let message_id = upd
                            .get("messageId")
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string());
                        records.push(SessionSearchText::Message {
                            role,
                            text: text.to_string(),
                            message_id,
                        });
                    }
                    _ => {}
                }
            }
            let meta = SessionSourceMeta {
                key: &key,
                runtime: &rt,
                cwd: &scwd,
                session_id: &sid,
                revision: &rev,
                count,
                updated_at,
            };
            update_agent_session_search(conn, &meta, &records, start)
        })();
        match res {
            Ok(()) => conn.execute_batch("COMMIT").map_err(|e| e.to_string())?,
            Err(e) => {
                let _ = conn.execute_batch("ROLLBACK");
                return Err(e);
            }
        }
    }
    Ok(())
}

fn initialize_continuations(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS session_continuations (
          source_key TEXT NOT NULL, target_key TEXT NOT NULL,
          PRIMARY KEY (source_key, target_key)
        );
        CREATE INDEX IF NOT EXISTS session_continuations_source ON session_continuations(source_key);
        CREATE INDEX IF NOT EXISTS session_continuations_target ON session_continuations(target_key);
        CREATE TABLE IF NOT EXISTS session_continuation_migrations (name TEXT PRIMARY KEY);
        ",
    )
    .map_err(|e| e.to_string())?;

    let done: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM session_continuation_migrations WHERE name=?1",
            params![LEGACY_CONTINUATION_MIGRATION],
            |r| r.get(0),
        )
        .ok();
    if done.is_some() {
        return Ok(());
    }

    conn.execute_batch("BEGIN IMMEDIATE")
        .map_err(|e| e.to_string())?;
    let res: Result<(), String> = (|| {
        let already: Option<i64> = conn
            .query_row(
                "SELECT 1 FROM session_continuation_migrations WHERE name=?1",
                params![LEGACY_CONTINUATION_MIGRATION],
                |r| r.get(0),
            )
            .ok();
        if already.is_some() {
            return Ok(());
        }
        let carried_cwds: HashSet<String> = conn
            .prepare(
                "SELECT DISTINCT s.cwd FROM sessions s
                 JOIN events e ON e.session_key=s.key AND e.seq=0
                 WHERE json_valid(e.payload) AND json_extract(e.payload,'$.carried')=1",
            )
            .map_err(|e| e.to_string())?
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?
            .flatten()
            .map(|c| c.to_lowercase())
            .collect();

        if !carried_cwds.is_empty() {
            let mut stmt = conn
                .prepare("SELECT key, cwd, count, updated_at FROM sessions")
                .map_err(|e| e.to_string())?;
            let sessions: Vec<(String, String, i64, i64)> = stmt
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
                .map_err(|e| e.to_string())?
                .flatten()
                .collect();

            let mut ev_stmt = conn
                .prepare("SELECT payload FROM events WHERE session_key=?1 AND seq<32 ORDER BY seq")
                .map_err(|e| e.to_string())?;
            let mut groups: HashMap<String, Vec<(String, i64, i64, bool)>> = HashMap::new();

            for (key, scwd, count, updated_at) in sessions {
                let cwd_lower = scwd.to_lowercase();
                if !carried_cwds.contains(&cwd_lower) {
                    continue;
                }
                let payloads: Vec<String> = ev_stmt
                    .query_map(params![&key], |r| r.get(0))
                    .map_err(|e| e.to_string())?
                    .flatten()
                    .collect();
                let mut identity: Option<(String, bool)> = None;
                let mut first_user: Option<String> = None;
                let mut first_start: Option<(f64, bool)> = None;
                for payload in payloads {
                    let Ok(val) = serde_json::from_str::<serde_json::Value>(&payload) else {
                        continue;
                    };
                    let carried = val.get("carried").and_then(|v| v.as_bool()) == Some(true);
                    if let Some(bid) = val.get("bubbleId").and_then(|v| v.as_str()) {
                        if !bid.is_empty() {
                            identity = Some((format!("bubble:{bid}"), carried));
                            break;
                        }
                    }
                    if first_user.is_none()
                        && val.get("type").and_then(|v| v.as_str()) == Some("update")
                    {
                        if let Some(upd) = val.get("update") {
                            if upd.get("sessionUpdate").and_then(|v| v.as_str())
                                == Some("user_message_chunk")
                            {
                                if let Some(content) = upd.get("content") {
                                    if content.get("type").and_then(|v| v.as_str()) == Some("text") {
                                        if let Some(text) =
                                            content.get("text").and_then(|v| v.as_str())
                                        {
                                            first_user = Some(slice_utf16(text, 128).to_string());
                                        }
                                    }
                                }
                            }
                        }
                    }
                    if first_start.is_none()
                        && val.get("type").and_then(|v| v.as_str()) == Some("turn_start")
                    {
                        if let Some(started) = val.get("startedAt").and_then(|v| v.as_f64()) {
                            if started.is_finite() {
                                first_start = Some((started, carried));
                            }
                        }
                    }
                }
                let resolved = identity.or_else(|| {
                    first_start.and_then(|(started, carried)| {
                        first_user.map(|u| (format!("start:{started}:{u}"), carried))
                    })
                });
                if let Some((root_id, carried)) = resolved {
                    groups
                        .entry(format!("{cwd_lower}\0{root_id}"))
                        .or_default()
                        .push((key, count, updated_at, carried));
                }
            }

            let mut insert = conn
                .prepare(
                    "INSERT OR IGNORE INTO session_continuations(source_key,target_key) VALUES(?1,?2)",
                )
                .map_err(|e| e.to_string())?;
            for mut group in groups.into_values() {
                if group.len() < 2 || !group.iter().any(|item| item.3) {
                    continue;
                }
                group.sort_by(|a, b| {
                    a.2.cmp(&b.2)
                        .then_with(|| a.3.cmp(&b.3))
                        .then_with(|| a.1.cmp(&b.1))
                        .then_with(|| a.0.cmp(&b.0))
                });
                for i in 0..group.len() - 1 {
                    if let Some(successor) = group[i + 1..].iter().find(|item| item.3) {
                        if successor.0 != group[i].0 {
                            insert
                                .execute(params![&group[i].0, &successor.0])
                                .map_err(|e| e.to_string())?;
                        }
                    }
                }
            }
        }
        conn.execute(
            "INSERT OR IGNORE INTO session_continuation_migrations(name) VALUES(?1)",
            params![LEGACY_CONTINUATION_MIGRATION],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    })();
    match res {
        Ok(()) => conn.execute_batch("COMMIT").map_err(|e| e.to_string()),
        Err(e) => {
            let _ = conn.execute_batch("ROLLBACK");
            Err(e)
        }
    }
}

pub fn search_agent_transcripts(
    data_dir: &Path,
    runtime: &str,
    cwd: &str,
    query: &str,
    collect_superseded: bool,
) -> Result<(Vec<SessionSearchResult>, Vec<String>), String> {
    let file = data_dir.join("agent-transcripts").join("transcripts.sqlite");
    if !file.exists() {
        return Ok((Vec::new(), Vec::new()));
    }
    let conn = Connection::open(&file).map_err(|e| e.to_string())?;
    conn.execute_batch("PRAGMA busy_timeout=1000; PRAGMA journal_mode=WAL;")
        .map_err(|e| e.to_string())?;
    initialize_agent_session_search(&conn)?;
    initialize_continuations(&conn)?;

    let cwd_lower = cwd.to_lowercase();
    let mut superseded: Vec<String> = Vec::new();
    if collect_superseded {
        let mut sup_stmt = conn
            .prepare(
                "SELECT s.session_id, s.cwd
                 FROM sessions s
                 WHERE s.runtime=?1
                   AND EXISTS (
                     SELECT 1 FROM session_continuations c
                     JOIN sessions t ON t.key=c.target_key
                     LEFT JOIN history_search_sessions th ON th.key=t.key
                     WHERE c.source_key=s.key
                       AND (th.key IS NULL OR th.title IS NOT NULL)
                   )",
            )
            .map_err(|e| e.to_string())?;
        let sup_rows = sup_stmt
            .query_map(params![runtime], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })
            .map_err(|e| e.to_string())?;
        for row in sup_rows.flatten() {
            if row.1.to_lowercase() == cwd_lower {
                superseded.push(row.0);
            }
        }
    }

    if query.trim().is_empty() {
        let mut stmt = conn
            .prepare(
                "SELECT s.runtime,s.session_id,s.cwd,s.updated_at,h.title
                 FROM sessions s LEFT JOIN history_search_sessions h ON h.key=s.key
                 WHERE (h.key IS NULL OR h.title IS NOT NULL)
                   AND NOT EXISTS (
                     SELECT 1 FROM session_continuations c
                     JOIN sessions t ON t.key=c.target_key
                     LEFT JOIN history_search_sessions th ON th.key=t.key
                     WHERE c.source_key=s.key
                       AND (th.key IS NULL OR th.title IS NOT NULL)
                   )
                 ORDER BY s.updated_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, Option<String>>(4)?,
                ))
            })
            .map_err(|e| e.to_string())?;
        let mut recent = Vec::new();
        for row in rows.flatten() {
            if row.2.to_lowercase() != cwd_lower {
                continue;
            }
            recent.push(SessionSearchResult {
                session_id: row.1,
                cwd: Some(cwd.to_string()),
                runtime: Some(row.0),
                title: row.4,
                updated_at: Some(format_iso_millis(row.3)),
                snippet: None,
                score: Some(0),
            });
            if recent.len() == RESULT_LIMIT {
                break;
            }
        }
        return Ok((recent, superseded));
    }

    let runtimes: Vec<String> = conn
        .prepare("SELECT DISTINCT runtime FROM sessions")
        .map_err(|e| e.to_string())?
        .query_map([], |r| r.get(0))
        .map_err(|e| e.to_string())?
        .flatten()
        .collect();

    let mut all = Vec::new();
    for rt in runtimes {
        backfill_transcript_search(&conn, &rt, cwd)?;
        for mut r in query_agent_session_search(&conn, &rt, cwd, query, true)? {
            r.runtime = Some(rt.clone());
            all.push(r);
        }
    }
    Ok((merge_session_search_results(all, query, RESULT_LIMIT), superseded))
}

pub fn search_runtime_history(
    data_dir: &Path,
    runtime: &str,
    home: &Path,
    cwd: &str,
    query: &str,
) -> Result<(Vec<SessionSearchResult>, SyncCounts), String> {
    let dir = data_dir.join("agent-runtime-search");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&dir, fs::Permissions::from_mode(0o700));
    }
    let home_str = home.to_string_lossy();
    let db_hash = sha256_hex(&serde_json::to_string(&(runtime, home_str.as_ref(), cwd)).unwrap());
    let db_file = dir.join(format!("{db_hash}.sqlite"));

    let found = discover_sources(runtime, home, cwd);
    let mut counts = SyncCounts::default();
    let mut failures: Vec<String> = Vec::new();

    {
        let conn = Connection::open(&db_file).map_err(|e| e.to_string())?;
        conn.execute_batch("PRAGMA busy_timeout=1000; PRAGMA journal_mode=WAL; PRAGMA temp_store=FILE;")
            .map_err(|e| e.to_string())?;
        initialize_agent_session_search(&conn)?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS runtime_history_sources (
               file TEXT PRIMARY KEY, mtime REAL NOT NULL, size INTEGER NOT NULL, session_key TEXT
             );",
        )
        .map_err(|e| e.to_string())?;

        let mut previous: HashMap<String, (f64, i64, Option<String>)> = HashMap::new();
        {
            let mut stmt = conn
                .prepare("SELECT file,mtime,size,session_key FROM runtime_history_sources")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, f64>(1)?,
                        r.get::<_, i64>(2)?,
                        r.get::<_, Option<String>>(3)?,
                    ))
                })
                .map_err(|e| e.to_string())?;
            for row in rows.flatten() {
                previous.insert(row.0, (row.1, row.2, row.3));
            }
        }

        let mut changed_sources = Vec::new();
        for src in found {
            let old = previous.remove(&src.path_str);
            if let Some((old_mtime, old_size, _)) = old {
                if old_size == src.size && (old_mtime - src.mtime_ms).abs() < 0.001 {
                    continue;
                }
            }
            changed_sources.push((src, old));
        }

        // Parse changed JSONL files in parallel via rayon.
        let parsed_results: Vec<_> = changed_sources
            .par_iter()
            .map(|(src, _)| parse_source_file(src, runtime, cwd))
            .collect();

        for ((src, old), parsed_res) in changed_sources.into_iter().zip(parsed_results.into_iter()) {
            let old_key = old.as_ref().and_then(|(_, _, k)| k.clone());
            match parsed_res {
                Ok(parsed_opt) => {
                    conn.execute_batch("BEGIN").map_err(|e| e.to_string())?;
                    let res: Result<(), String> = (|| {
                        if let Some(ref ok) = old_key {
                            remove_agent_session_search(&conn, ok)?;
                        }
                        let key_opt = if let Some(parsed) = parsed_opt {
                            let key = sha256_hex(&src.path_str);
                            let rev = format!("{}:{}", src.mtime_ms, src.size);
                            let meta = SessionSourceMeta {
                                key: &key,
                                runtime,
                                cwd,
                                session_id: &parsed.session_id,
                                revision: &rev,
                                count: parsed.count as i64,
                                updated_at: src.mtime_ms.round() as i64,
                            };
                            update_agent_session_search(&conn, &meta, &parsed.records, 0)?;
                            Some(key)
                        } else {
                            None
                        };
                        conn.execute(
                            "INSERT OR REPLACE INTO runtime_history_sources(file,mtime,size,session_key) VALUES(?1,?2,?3,?4)",
                            params![src.path_str, src.mtime_ms, src.size, key_opt],
                        )
                        .map_err(|e| e.to_string())?;
                        Ok(())
                    })();
                    match res {
                        Ok(()) => {
                            conn.execute_batch("COMMIT").map_err(|e| e.to_string())?;
                            if old.is_some() {
                                counts.changed += 1;
                            } else {
                                counts.added += 1;
                            }
                        }
                        Err(e) => {
                            let _ = conn.execute_batch("ROLLBACK");
                            failures.push(e);
                        }
                    }
                }
                Err(e) => {
                    if let Some(ref ok) = old_key {
                        let _ = remove_agent_session_search(&conn, ok);
                    }
                    let _ = conn.execute(
                        "DELETE FROM runtime_history_sources WHERE file=?1",
                        params![src.path_str],
                    );
                    failures.push(e);
                }
            }
        }

        if !previous.is_empty() {
            conn.execute_batch("BEGIN").map_err(|e| e.to_string())?;
            for (missing, (_, _, old_key)) in &previous {
                if let Some(ok) = old_key {
                    remove_agent_session_search(&conn, ok)?;
                }
                conn.execute(
                    "DELETE FROM runtime_history_sources WHERE file=?1",
                    params![missing],
                )
                .map_err(|e| e.to_string())?;
            }
            conn.execute_batch("COMMIT").map_err(|e| e.to_string())?;
            counts.removed += previous.len();
        }
    }

    if !failures.is_empty() {
        return Err(failures.join("; "));
    }

    let ro = Connection::open_with_flags(&db_file, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| e.to_string())?;
    let results = query_agent_session_search(&ro, runtime, cwd, query, false)?;
    Ok((results, counts))
}
