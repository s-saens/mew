//! Native Rust parallel search index builder for Mew (`server/searchCatalog.ts`).
//!
//! Offloads `stat`, symlink boundary verification, `rayon` parallel file reads, and
//! SQLite FTS5 trigram indexing off the Node.js event loop while matching Mew's exact
//! `schema_version = 2` SQLite schema (`search_meta`, `search_files`, `search_fts`).

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{self, BufRead, Write};
use std::path::{Path, PathBuf};
use std::time::{Instant, UNIX_EPOCH};

use rayon::prelude::*;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

const VERSION: &str = "mew-search-indexer-v1";
const SCHEMA_VERSION: i64 = 2;

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
enum Request {
    Index {
        id: u64,
        #[serde(rename = "dbPath")]
        db_path: String,
        project: String,
        scope: String,
        #[serde(rename = "projectRoot")]
        project_root: String,
        paths: Vec<String>,
        #[serde(rename = "removeMissing", default)]
        remove_missing: bool,
        #[serde(rename = "removedPaths", default)]
        removed_paths: Vec<String>,
    },
    RemovePrefix {
        id: u64,
        #[serde(rename = "dbPath")]
        db_path: String,
        project: String,
        prefixes: Vec<String>,
    },
    CloseAll {
        id: u64,
    },
}

#[derive(Serialize, Default)]
struct IndexStats {
    reads: usize,
    added: usize,
    changed: usize,
    removed: usize,
    #[serde(rename = "statMs")]
    stat_ms: f64,
    #[serde(rename = "readMs")]
    read_ms: f64,
    #[serde(rename = "writeMs")]
    write_ms: f64,
}

#[derive(Serialize)]
struct Response {
    id: u64,
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    stats: Option<IndexStats>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

enum PreparedChange {
    Remove(String),
    Upsert {
        path: String,
        mtime_ms: f64,
        size: i64,
        content: String,
    },
}

fn initialize_db(file: &Path) -> Result<Connection, String> {
    if let Some(parent) = file.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("mkdir failed: {e}"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(parent, fs::Permissions::from_mode(0o700));
        }
    }
    let conn = Connection::open(file).map_err(|e| format!("sqlite open failed: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(file, fs::Permissions::from_mode(0o600));
    }
    conn.execute_batch(
        "
        PRAGMA busy_timeout = 5000;
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        CREATE TABLE IF NOT EXISTS search_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS search_files (
            id INTEGER PRIMARY KEY,
            project TEXT NOT NULL,
            path TEXT NOT NULL,
            mtime_ms REAL NOT NULL,
            size INTEGER NOT NULL,
            UNIQUE(project, path)
        );
        CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
            body,
            scope,
            tokenize='trigram'
        );
        ",
    )
    .map_err(|e| format!("schema init failed: {e}"))?;

    let existing_ver: Option<String> = conn
        .query_row(
            "SELECT value FROM search_meta WHERE key='schema_version'",
            [],
            |row| row.get(0),
        )
        .ok();
    if let Some(ver) = existing_ver {
        if ver.parse::<i64>().ok() != Some(SCHEMA_VERSION) {
            conn.execute_batch(
                "
                DROP TABLE IF EXISTS search_files;
                DROP TABLE IF EXISTS search_fts;
                CREATE TABLE search_files (
                    id INTEGER PRIMARY KEY,
                    project TEXT NOT NULL,
                    path TEXT NOT NULL,
                    mtime_ms REAL NOT NULL,
                    size INTEGER NOT NULL,
                    UNIQUE(project, path)
                );
                CREATE VIRTUAL TABLE search_fts USING fts5(body, scope, tokenize='trigram');
                ",
            )
            .map_err(|e| format!("schema upgrade failed: {e}"))?;
        }
    }
    conn.execute(
        "INSERT OR REPLACE INTO search_meta(key, value) VALUES ('schema_version', ?1)",
        params![SCHEMA_VERSION.to_string()],
    )
    .map_err(|e| format!("schema version write failed: {e}"))?;
    Ok(conn)
}

fn discard_db(file: &Path) {
    let base = file.to_string_lossy();
    for suffix in ["", "-wal", "-shm"] {
        let _ = fs::remove_file(format!("{base}{suffix}"));
    }
}

fn open_or_recover<'a>(dbs: &'a mut HashMap<String, Connection>, db_path: &str) -> Result<&'a mut Connection, String> {
    if !dbs.contains_key(db_path) {
        let path = Path::new(db_path);
        let conn = match initialize_db(path) {
            Ok(c) => c,
            Err(_) => {
                discard_db(path);
                initialize_db(path)?
            }
        };
        dbs.insert(db_path.to_string(), conn);
    }
    Ok(dbs.get_mut(db_path).unwrap())
}

fn mtime_ms_of(meta: &fs::Metadata) -> f64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| (d.as_secs() as f64) * 1000.0 + (d.subsec_nanos() as f64) / 1_000_000.0)
        .unwrap_or(0.0)
}

fn prepare_one(
    canonical_root: &Path,
    rel_path: &str,
    existing: Option<(f64, i64)>,
) -> (Option<PreparedChange>, bool) {
    let joined = canonical_root.join(rel_path);
    let meta = match fs::metadata(&joined) {
        Ok(m) => m,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            return (Some(PreparedChange::Remove(rel_path.to_string())), false);
        }
        Err(_) => return (None, false),
    };
    if !meta.is_file() {
        return (Some(PreparedChange::Remove(rel_path.to_string())), false);
    }
    let mtime_ms = mtime_ms_of(&meta);
    let size = meta.len() as i64;
    if let Some((old_mtime, old_size)) = existing {
        if old_size == size && (old_mtime - mtime_ms).abs() < 0.001 {
            return (None, false);
        }
    }
    // Recheck realpath containment so symlinks cannot escape the project root.
    let expected = canonical_root.join(rel_path);
    let real = match fs::canonicalize(&joined) {
        Ok(r) => r,
        Err(_) => return (Some(PreparedChange::Remove(rel_path.to_string())), false),
    };
    if real != expected {
        return (Some(PreparedChange::Remove(rel_path.to_string())), false);
    }
    let bytes = match fs::read(&real) {
        Ok(b) => b,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            return (Some(PreparedChange::Remove(rel_path.to_string())), false);
        }
        Err(_) => return (None, false),
    };
    if bytes.contains(&0) {
        return (Some(PreparedChange::Remove(rel_path.to_string())), true);
    }
    let content = String::from_utf8_lossy(&bytes).into_owned();
    (
        Some(PreparedChange::Upsert {
            path: rel_path.to_string(),
            mtime_ms,
            size,
            content,
        }),
        true,
    )
}

fn handle_index(
    dbs: &mut HashMap<String, Connection>,
    db_path: &str,
    project: &str,
    scope: &str,
    project_root: &str,
    paths: Vec<String>,
    remove_missing: bool,
    removed_paths: Vec<String>,
) -> Result<IndexStats, String> {
    let canonical_root = fs::canonicalize(project_root)
        .unwrap_or_else(|_| PathBuf::from(project_root));
    let conn = open_or_recover(dbs, db_path)?;

    let mut existing: HashMap<String, (i64, f64, i64)> = HashMap::new();
    {
        let mut stmt = conn
            .prepare("SELECT id, path, mtime_ms, size FROM search_files WHERE project=?1")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![project], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, f64>(2)?,
                    row.get::<_, i64>(3)?,
                ))
            })
            .map_err(|e| e.to_string())?;
        for row in rows.flatten() {
            existing.insert(row.1, (row.0, row.2, row.3));
        }
    }

    let mut changes: Vec<PreparedChange> = Vec::new();
    if remove_missing {
        let wanted: HashSet<&str> = paths.iter().map(|s| s.as_str()).collect();
        for stored_path in existing.keys() {
            if !wanted.contains(stored_path.as_str()) {
                changes.push(PreparedChange::Remove(stored_path.clone()));
            }
        }
    }
    for rem in removed_paths {
        changes.push(PreparedChange::Remove(rem));
    }

    let io_start = Instant::now();
    let prepared: Vec<(Option<PreparedChange>, bool)> = paths
        .par_iter()
        .map(|rel| {
            let prev = existing.get(rel).map(|(_, m, s)| (*m, *s));
            prepare_one(&canonical_root, rel, prev)
        })
        .collect();
    let io_ms = io_start.elapsed().as_secs_f64() * 1000.0;

    let mut stats = IndexStats::default();
    for (chg, did_read) in prepared {
        if did_read {
            stats.reads += 1;
        }
        if let Some(c) = chg {
            changes.push(c);
        }
    }
    if stats.reads > 0 {
        stats.read_ms = io_ms;
    } else {
        stats.stat_ms = io_ms;
    }

    if changes.is_empty() {
        return Ok(stats);
    }

    let write_start = Instant::now();
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    {
        let mut select = tx
            .prepare_cached("SELECT id FROM search_files WHERE project=?1 AND path=?2")
            .map_err(|e| e.to_string())?;
        let mut remove_fts = tx
            .prepare_cached("DELETE FROM search_fts WHERE rowid=?1")
            .map_err(|e| e.to_string())?;
        let mut remove_file = tx
            .prepare_cached("DELETE FROM search_files WHERE id=?1")
            .map_err(|e| e.to_string())?;
        let mut update_file = tx
            .prepare_cached("UPDATE search_files SET mtime_ms=?1, size=?2 WHERE id=?3")
            .map_err(|e| e.to_string())?;
        let mut insert_file = tx
            .prepare_cached(
                "INSERT INTO search_files(project, path, mtime_ms, size) VALUES (?1, ?2, ?3, ?4)",
            )
            .map_err(|e| e.to_string())?;
        let mut insert_fts = tx
            .prepare_cached("INSERT INTO search_fts(rowid, body, scope) VALUES (?1, ?2, ?3)")
            .map_err(|e| e.to_string())?;

        for change in changes {
            match change {
                PreparedChange::Remove(rel) => {
                    let id: Option<i64> = select
                        .query_row(params![project, rel], |row| row.get(0))
                        .ok();
                    if let Some(id) = id {
                        remove_fts.execute(params![id]).map_err(|e| e.to_string())?;
                        remove_file.execute(params![id]).map_err(|e| e.to_string())?;
                        stats.removed += 1;
                    }
                }
                PreparedChange::Upsert {
                    path,
                    mtime_ms,
                    size,
                    content,
                } => {
                    let existing_id: Option<i64> = select
                        .query_row(params![project, &path], |row| row.get(0))
                        .ok();
                    let id = if let Some(id) = existing_id {
                        remove_fts.execute(params![id]).map_err(|e| e.to_string())?;
                        update_file
                            .execute(params![mtime_ms, size, id])
                            .map_err(|e| e.to_string())?;
                        stats.changed += 1;
                        id
                    } else {
                        insert_file
                            .execute(params![project, &path, mtime_ms, size])
                            .map_err(|e| e.to_string())?;
                        stats.added += 1;
                        tx.last_insert_rowid()
                    };
                    insert_fts
                        .execute(params![id, &content, scope])
                        .map_err(|e| e.to_string())?;
                }
            }
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    stats.write_ms = write_start.elapsed().as_secs_f64() * 1000.0;
    Ok(stats)
}

fn handle_remove_prefix(
    dbs: &mut HashMap<String, Connection>,
    db_path: &str,
    project: &str,
    prefixes: Vec<String>,
) -> Result<IndexStats, String> {
    let conn = open_or_recover(dbs, db_path)?;
    let mut stats = IndexStats::default();
    let start = Instant::now();
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;
    {
        let mut select = tx
            .prepare_cached(
                "SELECT id FROM search_files WHERE project=?1 AND (path=?2 OR (path>=?3 AND path<?4))",
            )
            .map_err(|e| e.to_string())?;
        let mut remove_fts = tx
            .prepare_cached("DELETE FROM search_fts WHERE rowid=?1")
            .map_err(|e| e.to_string())?;
        let mut remove_file = tx
            .prepare_cached("DELETE FROM search_files WHERE id=?1")
            .map_err(|e| e.to_string())?;

        for prefix in prefixes {
            let lower = format!("{prefix}/");
            let upper = format!("{prefix}0");
            let ids: Vec<i64> = select
                .query_map(params![project, prefix, lower, upper], |row| row.get(0))
                .map_err(|e| e.to_string())?
                .flatten()
                .collect();
            for id in ids {
                remove_fts.execute(params![id]).map_err(|e| e.to_string())?;
                remove_file.execute(params![id]).map_err(|e| e.to_string())?;
                stats.removed += 1;
            }
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    stats.write_ms = start.elapsed().as_secs_f64() * 1000.0;
    Ok(stats)
}

fn main() -> io::Result<()> {
    let mut stdout = io::stdout().lock();
    writeln!(stdout, "{{\"type\":\"ready\",\"version\":\"{VERSION}\"}}")?;
    stdout.flush()?;

    let mut dbs: HashMap<String, Connection> = HashMap::new();
    let stdin = io::stdin();
    for line in stdin.lock().lines() {
        let line = match line {
            Ok(l) => l,
            Err(_) => break,
        };
        if line.trim().is_empty() {
            continue;
        }
        let req: Request = match serde_json::from_str(&line) {
            Ok(r) => r,
            Err(e) => {
                let resp = Response {
                    id: 0,
                    ok: false,
                    stats: None,
                    error: Some(format!("invalid request: {e}")),
                };
                serde_json::to_writer(&mut stdout, &resp)?;
                stdout.write_all(b"\n")?;
                stdout.flush()?;
                continue;
            }
        };

        let resp = match req {
            Request::Index {
                id,
                db_path,
                project,
                scope,
                project_root,
                paths,
                remove_missing,
                removed_paths,
            } => match handle_index(
                &mut dbs,
                &db_path,
                &project,
                &scope,
                &project_root,
                paths,
                remove_missing,
                removed_paths,
            ) {
                Ok(stats) => Response {
                    id,
                    ok: true,
                    stats: Some(stats),
                    error: None,
                },
                Err(error) => {
                    dbs.remove(&db_path);
                    Response {
                        id,
                        ok: false,
                        stats: None,
                        error: Some(error),
                    }
                }
            },
            Request::RemovePrefix {
                id,
                db_path,
                project,
                prefixes,
            } => match handle_remove_prefix(&mut dbs, &db_path, &project, prefixes) {
                Ok(stats) => Response {
                    id,
                    ok: true,
                    stats: Some(stats),
                    error: None,
                },
                Err(error) => {
                    dbs.remove(&db_path);
                    Response {
                        id,
                        ok: false,
                        stats: None,
                        error: Some(error),
                    }
                }
            },
            Request::CloseAll { id } => {
                dbs.clear();
                Response {
                    id,
                    ok: true,
                    stats: None,
                    error: None,
                }
            }
        };

        serde_json::to_writer(&mut stdout, &resp)?;
        stdout.write_all(b"\n")?;
        stdout.flush()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn indexes_korean_english_trigrams_skips_unchanged_and_removes_prefixes() {
        let tmp = std::env::temp_dir().join(format!("mew-search-idx-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let proj = tmp.join("proj");
        fs::create_dir_all(proj.join("100%_real")).unwrap();
        fs::create_dir_all(proj.join("100AAreal")).unwrap();
        fs::write(proj.join("korean.md"), "사이드바 검색 계획을 구현한다\n").unwrap();
        fs::write(proj.join("100%_real/a.md"), "remove-only phrase\n").unwrap();
        fs::write(proj.join("100AAreal/b.md"), "keep-only phrase\n").unwrap();
        fs::write(proj.join("bin.dat"), b"hello\0world").unwrap();

        let db_path = tmp.join("catalog.sqlite");
        let db_str = db_path.to_string_lossy().to_string();
        let mut dbs = HashMap::new();
        let scope = "abc123scope";

        let s1 = handle_index(
            &mut dbs,
            &db_str,
            "p1",
            scope,
            proj.to_str().unwrap(),
            vec![
                "korean.md".into(),
                "100%_real/a.md".into(),
                "100AAreal/b.md".into(),
                "bin.dat".into(),
            ],
            true,
            vec![],
        )
        .unwrap();
        assert_eq!(s1.reads, 4);
        assert_eq!(s1.added, 3); // bin.dat skipped because of NUL byte

        // Second pass unchanged should perform 0 reads.
        let s2 = handle_index(
            &mut dbs,
            &db_str,
            "p1",
            scope,
            proj.to_str().unwrap(),
            vec![
                "korean.md".into(),
                "100%_real/a.md".into(),
                "100AAreal/b.md".into(),
            ],
            true,
            vec![],
        )
        .unwrap();
        assert_eq!(s2.reads, 0);

        // Prefix removal must only remove 100%_real, not 100AAreal.
        let s3 = handle_remove_prefix(&mut dbs, &db_str, "p1", vec!["100%_real".into()]).unwrap();
        assert_eq!(s3.removed, 1);

        let conn = dbs.get(&db_str).unwrap();
        let found: Vec<String> = conn
            .prepare(
                "SELECT f.path FROM search_fts s CROSS JOIN search_files f ON f.id = s.rowid
                 WHERE search_fts MATCH ?1 AND f.project = ?2",
            )
            .unwrap()
            .query_map(
                params!["body : \"검색 계획\" AND scope : \"abc123scope\"", "p1"],
                |r| r.get(0),
            )
            .unwrap()
            .flatten()
            .collect();
        assert_eq!(found, vec!["korean.md"]);

        let _ = fs::remove_dir_all(&tmp);
    }
}
