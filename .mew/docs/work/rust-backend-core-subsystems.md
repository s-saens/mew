---
title: "Rust backend core subsystems design and plan"
description: "Architecture, N-API and NDJSON contracts, security boundaries, phased rollout plan, and local verification record for Mew's four opt-in Rust backend subsystems: collab-bridge, fs-watcher, search-indexer, and history-search."
created: "2026-12-22"
updated: "2026-12-22"
---

# Rust backend core subsystems design and plan

**Status:** Opt-in Phase 1 implementations completed and verified locally on Linux x86-64. Production defaults are unchanged. Decision record: [ADR 0289](../decisions/0289-rust-backend-core-subsystems.md). Consolidated numbers: [Rust migration empirical benchmarks](rust-migration-benchmarks.md).

## 1. Architecture overview

Each subsystem moves heavy native work (DOM-free Markdown CRDT diffing, OS file watching, parallel FTS5 indexing, and JSONL+SQLite history search) into Rust while keeping authorization, visibility policy, account resolution, and fallback paths in Node.

| Priority | Crate | Interface | Opt-in flag | Node owner | Fallback path |
| --- | --- | --- | --- | --- | --- |
| **1** | `native/collab-bridge` | N-API (`mew-collab-bridge.node`) | `MEW_COLLAB_BRIDGE_RUST=1` | `server/collabAgent.ts` | Lazy upgrade to Tiptap + `happy-dom` on custom HTML/Mew nodes |
| **2** | `native/fs-watcher` | NDJSON stdio (`mew-fs-watcher`) | `MEW_WATCHER_RUST=1` | `server/watcher.ts` | Per-directory `fs.watch` `TreeWatcher` |
| **3** | `native/search-indexer` | NDJSON stdio (`mew-search-indexer`) | `MEW_SEARCH_INDEX_RUST=1` | `server/searchCatalog.ts` + `server/search-indexer-rust.ts` | Node serial/parallel SQLite writer |
| **4** | `native/history-search` | NDJSON stdio (`mew-history-search`) | `MEW_HISTORY_SEARCH_RUST=1` | `server/agent-session-search-service.ts` | Node `Worker` (`agent-session-search-worker.ts`) |

## 2. Subsystem designs and invariants

### Priority 1: `native/collab-bridge`

- **Modules:** `src/markdown.rs` (`pulldown-cmark` GFM AST <-> Tiptap/ProseMirror XML nodes & canonical Markdown serializer), `src/yrs_bridge.rs` (`yrs` UTF-16 `Doc`, append-only block fast path, minimal prefix/suffix + UTF-16 character diff, `prepare_edit` isolated draft clone, `y-protocols/awareness` varUint encoder), `src/lib.rs` (N-API exports `MarkdownBridgeDoc`, `encodeAgentAwareness`).
- **Invariants:**
  - `yrs::Options { offset_kind: OffsetKind::Utf16 }` matches `ywasm` and `yjs` on Korean and emoji text.
  - Marks explicitly write `Any::Null` on closed attributes so adjacent runs do not inherit stale formatting.
  - Append-only disk edits insert only new trailing XML blocks, keeping existing Yrs item IDs and client carets intact.
  - Raw HTML or unrecognized XML elements return `supported: false` so `server/collabAgent.ts` upgrades that room to Tiptap without data loss.
  - `ywasm` and `@mew/editor/*` are imported lazily inside `loadEditorDeps()`, so `MEW_COLLAB_BRIDGE_RUST=1` never loads `happy-dom`, Tiptap, or `ywasm` for standard Markdown rooms.

### Priority 2: `native/fs-watcher`

- **Modes:** `scan --root <dir> [--ignore <csv>] [--gitignore]` and `watch --root <dir> [--ignore <csv>] [--debounce-ms <ms>] [--gitignore]`.
- **Invariants:**
  - Always skips `.git`, `.data`, `node_modules`, `.worktrees`, `build`, and caller-supplied ignore names before registering `notify` `RecursiveMode::NonRecursive` watches (preventing Linux inotify `ENOSPC` exhaustion).
  - Dynamically adds/removes watches on newly created/deleted allowed subdirectories inside Rust.
  - Emits `{"type":"ready","version":"mew-fs-watcher-v1","watchedDirs":N}` on startup and debounced `{"type":"batch","parents":[...],"content":[...],"fullSync":bool}` frames.
  - Exits cleanly on stdin EOF or `{"op":"stop"}`.

### Priority 3: `native/search-indexer`

- **Protocol:** Startup handshake `{"type":"ready","version":"mew-search-indexer-v1"}`; requests `op: "index" | "remove_prefix" | "close_all"`.
- **Invariants:**
  - Node enforces `createPathVisibility`, media/download extension exclusion, and `createProjectPathResolver` in 32-path yielded chunks (`setImmediate`) before dispatching paths.
  - Rust re-verifies `fs::canonicalize(file) == canonical_root.join(rel_path)` before reading, rejects NUL bytes, skips unchanged `(mtime_ms, size)` files, reads changed files in parallel with `rayon`, and commits a single `BEGIN IMMEDIATE` SQLite WAL transaction matching `SCHEMA_VERSION = 2` (`search_meta`, `search_files`, `search_fts` trigram).
  - Node closes the helper after 30 s idle or on `resetSearchIndex()`.

### Priority 4: `native/history-search`

- **Protocol:** Startup handshake `{"type":"ready","version":"mew-history-search-v1"}`; request `{ id, dataDir, runtime, runtimeHome, cwd, query, localOnly }`; response `{ id, result: { sessions, error? }, sample }`.
- **Invariants:**
  - Node resolves per-account `CODEX_HOME`/`CLAUDE_CONFIG_DIR` via `runWithAgentAccount` and passes `runtimeHome` per request; zero Node `Worker` threads spawn.
  - Mirrors `shared/agent-session-search.ts` normalization (NFKC + lowercase + Unicode `\p{L}\p{N}`), 8 Korean/English concept synonym groups, exact/partial session ID boost (10,000 / 5,000), UTF-16 snippet windowing, and deterministic local-first merge precedence.
  - Preserves Mew's security and scope rules: rejects symlinks, skips `agent-*` and subagent/sidechain/analysis/tool entries, never backfills transcript bodies on empty queries, isolates corrupted runtime DB errors while retaining Mew/adapter results, and stops after 60 s idle.

## 3. Phased rollout plan

| Phase | Scope | Exit gate |
| --- | --- | --- |
| **Phase 1 (completed locally)** | Implement all 4 crates + opt-in Node bridges + unit/E2E parity tests + empirical benchmarks on Linux x86-64 | Rust unit tests pass, Node parity suites pass in both default and Rust modes, benchmarks documented |
| **Phase 2** | Cross-platform builds (`build:native` / release packaging for Linux x64/arm64, macOS arm64/x64, Windows x64) and CI parity matrix | All 4 artifacts build and pass parity checks on every target platform |
| **Phase 3** | Soak verification under real multi-project workspaces, custom Mew Markdown blocks (`data-mew-db`, toggles, media), and concurrent multi-account history queries | Zero memory leaks, zero orphan helpers, zero schema drift |
| **Phase 4** | Promote individual subsystems to default-when-installed via follow-up accepted ADR, retaining `=0` rollback switches | Rollout gate (>= 20% target p95 or >= 30% target PSS improvement, <= 5% regressions) |

## 4. Local verification record (2026-12-22)

Environment: Linux x86-64 (WSL2), Node `v24.16.0`, Rust `1.99.1`.

- **Rust unit tests & release builds:**
  - `native/collab-bridge`: 5/5 unit tests passed; `mew-collab-bridge.node` (1.8 MB).
  - `native/fs-watcher`: 2/2 unit tests passed; `mew-fs-watcher` (1.9 MB).
  - `native/search-indexer`: 1/1 unit test passed; `mew-search-indexer` (2.4 MB).
  - `native/history-search`: 2/2 unit tests passed; `mew-history-search` (2.7 MB).
- **Node parity & opt-in tests:**
  - `server/collabAgent.test.ts` (default + `MEW_COLLAB_BRIDGE_RUST=1`) and `server/collab-bridge-rust.test.ts`: all passed (confirmed `happy-dom` never loaded in native mode; caret preservation on append and checked edits verified).
  - `server/watcher.test.ts` and `server/watcher-rust.test.ts`: 7/7 passed.
  - `server/searchCatalog.test.ts` (default + `MEW_SEARCH_INDEX_RUST=1`) and `server/search-read.test.ts`: all passed.
  - `server/agent-session-search-service.test.ts` (default 14/14; `MEW_HISTORY_SEARCH_RUST=1` 13/14 where the sole remaining test specifically spies on `Worker.prototype.postMessage`) and `server/history-search-rust.test.ts`: all passed (confirmed 0 Node Workers spawned).
- **Empirical benchmarks:** Recorded in [Rust migration empirical benchmarks](rust-migration-benchmarks.md).

**Limits / not run:** `npm run build`, deployment, server start/restart, macOS/Windows cross-compilation, and live multi-user soak tests were not run in this task.
