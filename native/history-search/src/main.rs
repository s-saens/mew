//! Full native Rust History search engine for Mew (`server/agent-session-search-service.ts`).
//!
//! Replaces the ~66 MiB Node Worker thread (`agent-session-search-worker.ts`) when opted in
//! via `MEW_HISTORY_SEARCH_RUST=1`. Handles both Mew SQLite transcript search/backfill and
//! Codex/Claude JSONL discovery, streaming parsing, FTS5 trigram indexing, NFKC normalization,
//! concept synonym expansion, snippet extraction, and result merging in one lightweight process.

mod normalize;
mod parser;
mod sqlite_store;

use std::collections::HashSet;
use std::io::{self, BufRead, Write};
use std::path::Path;
use std::time::Instant;

use serde::{Deserialize, Serialize};

use crate::normalize::{merge_session_search_results, SessionSearchResult};
use crate::sqlite_store::{search_agent_transcripts, search_runtime_history};

const VERSION: &str = "mew-history-search-v1";
const PARTIAL_ERROR: &str = "일부 대화를 검색하지 못했습니다";

#[derive(Deserialize)]
struct SearchRequest {
    id: u64,
    #[serde(rename = "dataDir")]
    data_dir: String,
    runtime: String,
    #[serde(rename = "runtimeHome")]
    runtime_home: Option<String>,
    cwd: String,
    query: String,
    #[serde(rename = "localOnly", default)]
    local_only: bool,
}

#[derive(Serialize)]
struct SearchPayload {
    sessions: Vec<SessionSearchResult>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    superseded: Option<Vec<String>>,
}

#[derive(Serialize, Default)]
struct SearchSample {
    #[serde(rename = "workMs")]
    work_ms: f64,
    added: usize,
    changed: usize,
    removed: usize,
}

#[derive(Serialize)]
struct SearchResponse {
    id: u64,
    result: SearchPayload,
    sample: SearchSample,
}

fn handle_request(req: SearchRequest) -> SearchResponse {
    let started = Instant::now();
    let data_dir = Path::new(&req.data_dir);
    let mut all_results: Vec<SessionSearchResult> = Vec::new();
    let mut superseded: Vec<String> = Vec::new();
    let mut had_error = false;
    let mut sample = SearchSample::default();

    // 1. Mew transcripts SQLite search.
    match search_agent_transcripts(data_dir, &req.runtime, &req.cwd, &req.query, !req.local_only) {
        Ok((rows, sup)) => {
            all_results.extend(rows);
            superseded = sup;
        }
        Err(_) => had_error = true,
    }
    let superseded_set: HashSet<&str> = superseded.iter().map(|s| s.as_str()).collect();

    // 2. Runtime original JSONL history search (only for non-empty non-localOnly queries).
    if !req.query.trim().is_empty() && !req.local_only {
        if let Some(ref home) = req.runtime_home {
            if req.runtime == "codex" || req.runtime == "claude" {
                match search_runtime_history(
                    data_dir,
                    &req.runtime,
                    Path::new(home),
                    &req.cwd,
                    &req.query,
                ) {
                    Ok((rows, counts)) => {
                        sample.added += counts.added;
                        sample.changed += counts.changed;
                        sample.removed += counts.removed;
                        for mut r in rows {
                            if superseded_set.contains(r.session_id.as_str()) {
                                continue;
                            }
                            r.runtime = Some(req.runtime.clone());
                            all_results.push(r);
                        }
                    }
                    Err(_) => had_error = true,
                }
            }
        }
    }

    let sessions = merge_session_search_results(all_results, &req.query, 50);
    sample.work_ms = started.elapsed().as_secs_f64() * 1000.0;

    SearchResponse {
        id: req.id,
        result: SearchPayload {
            sessions,
            error: if had_error {
                Some(PARTIAL_ERROR.to_string())
            } else {
                None
            },
            superseded: if superseded.is_empty() {
                None
            } else {
                Some(superseded)
            },
        },
        sample,
    }
}

fn main() -> io::Result<()> {
    let mut stdout = io::stdout().lock();
    writeln!(stdout, "{{\"type\":\"ready\",\"version\":\"{VERSION}\"}}")?;
    stdout.flush()?;

    let stdin = io::stdin();
    for line in stdin.lock().lines() {
        let line = match line {
            Ok(l) => l,
            Err(_) => break,
        };
        if line.trim().is_empty() {
            continue;
        }
        let req: SearchRequest = match serde_json::from_str(&line) {
            Ok(r) => r,
            Err(_) => continue,
        };
        let resp = handle_request(req);
        serde_json::to_writer(&mut stdout, &resp)?;
        stdout.write_all(b"\n")?;
        stdout.flush()?;
    }
    Ok(())
}
