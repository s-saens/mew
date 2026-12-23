---
title: "0289. Opt-in Rust backend subsystems for collab bridge, file watching, search indexing, and history search"
description: "Introduces four opt-in Rust backend components (native/collab-bridge N-API addon, native/fs-watcher, native/search-indexer, and native/history-search) behind explicit environment flags while preserving Node policy ownership and fallback parity. Extends ADR 0259 and ADR 0262."
created: "2026-12-22"
updated: "2026-12-22"
status: "proposed"
extends:
  - 0259-incremental-rust-backend.md
  - 0262-history-and-supervisor-trials.md
  - 0288-shared-rust-agent-daemon.md
---

## Context

[ADR 0259](0259-incremental-rust-backend.md) established incremental evaluation of Rust at backend process boundaries while keeping policy, access control, and fallback paths in Node. Earlier trials showed two clear patterns:

- **Wins occur when a heavy runtime layer is eliminated whole:** Replacing the built-in and local shared MCP Node relays cut idle PSS by 42–98%, and replacing Yjs with Yrs cut 50-room memory by 32–36% and update latency by up to 9.8×.
- **Partial delegation fails:** Moving only JSONL line projection to `native/history-parser` left the ~66 MiB Node Worker resident and added IPC overhead (+7.6% slower, [ADR 0262](0262-history-and-supervisor-trials.md)). Running parallel index reads inside Node accelerated cold builds by 29–38% but breached the 5% event-loop latency gate ([ADR 0260](0260-bounded-search-reads.md)).

Four remaining backend hotspots carry high standalone memory or event-loop cost inside the Mew server:

1. `server/collabAgent.ts` loads `happy-dom` + headless Tiptap + `ywasm` (~111 MiB PSS above base) solely to diff Markdown disk edits into the `default` Yrs XML fragment.
2. `server/watcher.ts` walks directories in Node and registers one `fs.watch` handle per directory, risking `ENOSPC` watch exhaustion and event-loop bursts on large trees.
3. `server/searchCatalog.ts` performs sequential or event-loop-contending `stat`, `readFile`, and SQLite FTS5 indexing on Node's main thread.
4. `server/agent-session-search-service.ts` spawns a ~66 MiB Node Worker thread (`agent-session-search-worker.ts`) to keep transcript and provider JSONL search off the main thread.

## Decision

Implement four independent, **opt-in** Rust components under `native/`, each selectable via an explicit environment flag and retaining the existing Node implementation as the default fallback until multi-platform packaging and soak gates pass:

1. **Priority 1 — `native/collab-bridge` (`MEW_COLLAB_BRIDGE_RUST=1`, N-API cdylib `mew-collab-bridge.node`):**
   - Uses `yrs` (UTF-16 offsets) and `pulldown-cmark` to reconcile GFM Markdown directly against the `default` `XmlFragment`, implement append-only block fast path (preserving existing XML node identities and user carets), handle synchronous `markdownRoomEdit`, and encode `y-protocols/awareness` frames for the `agent` participant.
   - Because `server/agent-text-edit.ts` requires synchronous `markdownRoomEdit` execution with zero `await` points between file check, rename, and room publication, this component uses an in-process N-API addon rather than a child process.
   - Documents containing custom HTML/Mew extensions (`data-mew-db`, `<details>` toggles, media embeds, annotations, or unknown XML elements) report `supported: false` and lazily upgrade that room to the existing Tiptap + `happy-dom` path.
2. **Priority 2 — `native/fs-watcher` (`MEW_WATCHER_RUST=1`, standalone binary `mew-fs-watcher`):**
   - Uses `notify` and `ignore` to walk allowed directories (skipping `.git`, `.data`, `node_modules`, `.worktrees`, `build`, and Mew's ignore list), register non-recursive OS watches in Rust, dynamically maintain watches on directory creation/removal, coalesce bursts in a native thread, and emit compact NDJSON batches to `server/watcher.ts`.
3. **Priority 3 — `native/search-indexer` (`MEW_SEARCH_INDEX_RUST=1`, standalone binary `mew-search-indexer`):**
   - Persistent NDJSON helper (30 s idle exit) using `rayon` and bundled `rusqlite` (SQLite with FTS5 trigram).
   - Node retains `createPathVisibility`, media/download extension filtering, and `createProjectPathResolver` in 32-path yielded chunks (`setImmediate`). Rust executes `stat`, realpath containment verification, parallel file reading, NUL rejection, and transactional SQLite `schema_version = 2` updates (`search_meta`, `search_files`, `search_fts`).
4. **Priority 4 — `native/history-search` (`MEW_HISTORY_SEARCH_RUST=1`, standalone binary `mew-history-search`):**
   - Persistent NDJSON helper (60 s idle exit) using `rayon`, `unicode-normalization`, `sha2`, and bundled `rusqlite`.
   - Replaces the entire Node Worker (`agent-session-search-worker.ts`) rather than only line projection: handles Mew `transcripts.sqlite` search/backfill, Codex/Claude JSONL discovery and streaming parse, incremental SQLite FTS5 indexing, NFKC normalization, Korean/English concept synonym expansion, snippet extraction, and deterministic merging.
   - Node retains account-scoped `CODEX_HOME`/`CLAUDE_CONFIG_DIR` resolution and passes resolved paths per request.

## Alternatives

- **Keep all four in Node:** Leaves ~111 MiB (`happy-dom`/Tiptap) and ~35–52 MiB (History Worker) on the server, keeps 2.2 s cold search builds on 4,000-file trees, and keeps per-directory `fs.watch` handles in Node.
- **Process helper for `collab-bridge`:** Rejected because `markdownRoomEdit` must remain synchronous (`editAgentText` forbids `await` between disk verification and room publication).
- **In-process N-API addons for watcher, search indexer, and history search:** Rejected to preserve crash isolation and avoid linking bundled `libsqlite3` into the main Node process when standalone 2–3 MB helpers achieve < 1.2 MiB idle PSS and clean 30–60 s idle teardown.
- **Switch defaults immediately:** Rejected; macOS/Windows release packaging and production soak tests remain prerequisites before changing defaults.

## Rationale and Impact

Local empirical benchmarks on Linux x86-64 (Node `v24.16.0`, Rust `1.99.1`) confirm every component beats the [ADR 0259](0259-incremental-rust-backend.md) rollout targets:

- **Priority 1 (`collab-bridge`):** Room open **78× faster** (119.9 -> 1.53 ms), 20 checked edits **110× faster** (233.4 -> 2.11 ms), server process **-111.1 MiB PSS (-54.6%)** with zero `happy-dom` load on standard GFM docs.
- **Priority 2 (`fs-watcher`):** Directory scan **7.0× faster** (34.5 -> 4.94 ms), **0** Node `fs.watch` handles (down from 302), 1.18 MiB standalone PSS.
- **Priority 3 (`search-indexer`):** 4,000-file cold index **11.6× faster** (2,251 -> 194.3 ms), unchanged **9.5× faster** (884 -> 93.3 ms), -9.1 MiB PSS (-13.8%), 0.87 MiB idle helper PSS.
- **Priority 4 (`history-search`):** Cold startup **27.6× faster** (213.4 -> 7.73 ms), full 600-pair fixture **29.8% faster** (848 -> 595 ms), peak PSS **-52.3 MiB (-47.0%)**, 0.75 MiB idle helper PSS, 100% SHA-256 result-digest parity.

Detailed protocols, rollout phases, and benchmark methodology live in [Rust backend core subsystems plan](../work/rust-backend-core-subsystems.md) and [Rust migration empirical benchmarks](../work/rust-migration-benchmarks.md).
