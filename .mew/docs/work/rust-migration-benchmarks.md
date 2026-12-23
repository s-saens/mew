---
title: "Rust migration empirical benchmarks"
description: "At-a-glance empirical before-and-after measurements across every Rust backend migration in Mew: MCP relays, Yjs to Yrs, shared Rust agent daemon, Markdown collab bridge, file watcher, parallel search indexer, full history search engine, and held trials."
created: "2026-12-22"
updated: "2026-12-22"
---

# Rust migration empirical benchmarks

This page consolidates local empirical before-and-after measurements for every Rust component in Mew. All newly measured runs executed on **2026-12-22** on Linux x86-64 (WSL2), Node `v24.16.0`, and Rust `1.99.1`, using isolated temporary fixtures and Linux `/proc/<pid>/smaps_rollup` for RSS/PSS. Earlier 2026-12-17 relay and tab baselines from [Rust backend migration plan](rust-backend-migration.md) ran on the same host and Node version.

## At-a-glance scoreboard

| Area | Status | Opt-in / Default | Primary metric (Before -> After) | Memory effect (PSS / RSS) | Binary size |
| --- | --- | --- | --- | --- | ---: |
| **Built-in MCP relay** (`native/mcp-relay`) | Shipped | Default when built ([ADR 0248](../decisions/0248-native-mcp-line-relay.md)) | Idle process footprint | **19.00 -> 0.45 MiB PSS** (-97.6%)<br>47.10 -> 1.96 MiB RSS (-95.8%) | ~0.4 MB |
| **Local shared MCP relay** (`native/shared-mcp-relay`) | Shipped | Default Linux x64 bundle ([ADR 0263](../decisions/0263-bundled-linux-shared-relay.md)) | 3× SDK startup p95: 221.6 -> **211.6 ms** (-4.5%) | 3× light: **126.8 -> 48.1 MiB PSS** (-62.1%)<br>3× SDK: **186.7 -> 108.4 MiB PSS** (-42.0%) | ~0.5 MB |
| **Yjs -> Yrs CRDT** (`ywasm` & `native/collab`) | Shipped | Default ([ADR 0282](../decisions/0282-direct-yrs-bindings.md)) | Apply 400 updates p50: 7.95 -> **0.81 ms** (**9.8× faster**)<br>50 rooms hydrate p50: 63.35 -> **20.57 ms** (**3.1× faster**) | 50 rooms: **101.57 -> 65.45–69.39 MiB PSS** (-32% to -36%) | 0.9 MB (`.node`) |
| **Shared Rust agent daemon** (`native/agent-daemon`) | Phase 1 | Opt-in prototype ([ADR 0288](../decisions/0288-shared-rust-agent-daemon.md)) | 10–20 stub tabs: O(N) processes -> **2 processes** (56.6 ms ready for 20 tabs) | 10 stub tabs: **855.7 -> 15.12 MiB PSS** (-98.2%)<br>20 stub tabs: **15.15 MiB PSS** (daemon **0.82 MiB**) | 0.6 MB |
| **Priority 1: Collab Markdown bridge** (`native/collab-bridge`) | Implemented | `MEW_COLLAB_BRIDGE_RUST=1` ([ADR 0289](../decisions/0289-rust-backend-core-subsystems.md)) | Room open p50: 119.9 -> **1.53 ms** (**78× faster**)<br>20 checked edits p50: 233.4 -> **2.11 ms** (**110× faster**) | Server process: **203.6 -> 92.5 MiB PSS** (**-111.1 MiB, -54.6%**)<br>249.9 -> 138.2 MiB RSS (`happy-dom` eliminated) | 1.8 MB (`.node`) |
| **Priority 2: File watcher** (`native/fs-watcher`) | Implemented | `MEW_WATCHER_RUST=1` ([ADR 0289](../decisions/0289-rust-backend-core-subsystems.md)) | Dir scan (702 dirs, 302 allowed): 34.5 -> **4.94 ms** (**7.0× faster**)<br>Node `fs.watch` handles: 302 -> **0** | Helper standalone: **1.18 MiB PSS / 2.84 MiB RSS**<br>Loop p95: 5.54 -> 5.23 ms (-5.6%) | 1.9 MB |
| **Priority 3: Search indexer** (`native/search-indexer`) | Implemented | `MEW_SEARCH_INDEX_RUST=1` ([ADR 0289](../decisions/0289-rust-backend-core-subsystems.md)) | 4,000-file cold build p50: 2,251 -> **194.3 ms** (**11.6× faster**)<br>Unchanged: 884 -> **93.3 ms** (**9.5× faster**) | 4,000-file PSS: **65.7 -> 56.6 MiB** (-13.8%)<br>Helper idle: **0.87 MiB PSS / 2.70 MiB RSS** | 2.4 MB |
| **Priority 4: Full history search** (`native/history-search`) | Implemented | `MEW_HISTORY_SEARCH_RUST=1` ([ADR 0289](../decisions/0289-rust-backend-core-subsystems.md)) | Cold startup p50: 213.4 -> **7.73 ms** (**27.6× faster**)<br>Full 600-pair fixture: 848.1 -> **595.3 ms** (-29.8%) | Peak PSS: **111.3 -> 59.0 MiB** (**-52.3 MiB, -47.0%**)<br>Settled PSS: **93.6 -> 59.0 MiB** (Worker eliminated; helper **0.75 MiB**) | 2.7 MB |
| *Held: Partial history parser* (`native/history-parser`) | Held | Off ([ADR 0262](../decisions/0262-history-and-supervisor-trials.md)) | Full fixture p50: 824.9 -> **888.0 ms** (+7.6% slower) | Settled PSS: **101.3 -> 104.8 MiB** (+3.5 MiB worse) | 0.3 MB |

## Visual comparison

```mermaid
xychart-beta
    title "Memory Reduction by Migration (PSS MiB, Lower Is Better)"
    x-axis ["MCP Relay", "Yjs->Yrs (50rm)", "Daemon (10tab)", "P1 CollabBridge", "P4 History"]
    y-axis "PSS (MiB)" 0 --> 900
    bar [19.0, 101.6, 855.7, 203.6, 111.3]
    bar [0.45, 69.4, 15.1, 92.5, 59.0]
```

*(First bar = Before / JS baseline; second bar = After / Rust implementation. Note that the 10-tab daemon bar compares isolated stub-adapter fixtures and excludes provider CLIs.)*

```mermaid
xychart-beta
    title "Speedup Factor Across Latency-Critical Workloads (Higher Is Better)"
    x-axis ["Yrs Apply400", "P1 Open", "P1 20-Edits", "P2 Scan", "P3 4k-Cold", "P4 Startup"]
    y-axis "Speedup (x)" 0 --> 120
    bar [9.8, 78.3, 110.6, 7.0, 11.6, 27.6]
```

## Detailed measurements by component

### 1. Yjs -> Yrs (`yjs` vs `ywasm` vs `native/collab`)

Command: `node server/collab-yrs-benchmark.mjs` (15 alternating fresh processes per variant). Workload: apply 400 incremental XML paragraph updates containing English and Korean text, run 50 `step1`/`step2` sync handshakes, and hydrate 50 populated rooms from a full v1 snapshot.

| Metric (p50 / p95) | `yjs` (JS) | `ywasm` (Wasm Yrs) | `native/collab` (Rust N-API Yrs) | Native Yrs vs Yjs |
| --- | ---: | ---: | ---: | ---: |
| Apply 400 updates (ms) | 7.95 / 10.23 | 5.64 / 6.20 | **0.81 / 1.08** | **9.8× faster (-89.8% p50)** |
| 50 sync handshakes (ms) | 10.36 / 12.44 | 5.71 / 9.02 | **2.46 / 3.07** | **4.2× faster (-76.3% p50)** |
| Hydrate 50 rooms (ms) | 63.35 / 72.36 | 21.43 / 25.80 | **20.57 / 23.81** | **3.1× faster (-67.5% p50)** |
| 50 rooms RSS (MiB) | 140.71 / 145.43 | **105.75 / 108.12** | 108.71 / 109.48 | **-32.0 MiB (-22.7%)** |
| 50 rooms PSS (MiB) | 101.57 / 106.34 | **65.45 / 67.84** | 69.39 / 70.20 | **-32.2 MiB (-31.7%)** |

**Takeaway:** Both Yrs backends cut 50-room memory by ~32–36% and hydration time by 3×. Native N-API Yrs (`native/collab`) is an additional 7× faster than `ywasm` on incremental update application because it avoids crossing the Wasm linear-memory boundary per update.

### 2. Shared Rust Agent Daemon (`native/agent-daemon`)

Command: `node server/agent-daemon-benchmark.mjs` compared against per-tab Node source supervisors in [Rust backend migration plan](rust-backend-migration.md#phase-0-measurements-on-2026-12-17) (`node server/workload-tabs-benchmark.mjs`).

| Active stub tabs | Per-tab Node (`workload-tabs-benchmark`) | Rust daemon + 1 pooled stub adapter | Daemon PSS | Adapter PSS | Ready time |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 2 procs, 101.7 MiB PSS | **2 procs, 15.02 MiB PSS** (-85.2%) | 0.83 MiB | 14.19 MiB | 51.5 ms |
| 5 | 10 procs, 443.8 MiB PSS | **2 procs, 15.00 MiB PSS** (-96.6%) | 0.79 MiB | 14.21 MiB | 50.9 ms |
| 10 | 20 procs, 855.7 MiB PSS | **2 procs, 15.12 MiB PSS** (-98.2%) | 0.80 MiB | 14.32 MiB | 61.2 ms |
| 20 | *(40 procs, ~1.7 GiB+ est.)* | **2 procs, 15.15 MiB PSS** | 0.82 MiB | 14.33 MiB | 56.6 ms |

**Evidence boundary:** Stub fixtures exclude real `claude-agent-acp` (~68 MiB PSS per pooled process) and `codex-acp` (~60–70 MiB PSS) adapters as well as provider CLIs (`claude` ~145–180 MB RSS per session). Pooling reduces Mew's supervisor + adapter layer from O(N) to O(1) per `(runtime, account/env)` key. See [Shared Rust agent daemon plan](shared-rust-agent-daemon.md).

### 3. Priority 1: Native Markdown Collab Bridge (`native/collab-bridge`)

Command: `node server/collab-bridge-benchmark.mjs` (15 alternating fresh processes). Workload: import `collabAgent.ts`, open a Markdown room, and apply 20 checked `markdownRoomEdit` mutations containing headings, bold, inline code, Korean text, and lists.

| Metric (p50 / p95) | Tiptap + `happy-dom` (default) | Rust N-API (`MEW_COLLAB_BRIDGE_RUST=1`) | Delta |
| --- | ---: | ---: | ---: |
| Room open (ms) | 119.87 / 130.53 | **1.53 / 2.09** | **78.3× faster (-98.7%)** |
| 20 checked edits (ms) | 233.40 / 254.83 | **2.11 / 3.96** | **110.6× faster (-99.1%)** |
| Process RSS (MiB) | 249.88 / 263.98 | **138.23 / 139.47** | **-111.65 MiB (-44.7%)** |
| Process PSS (MiB) | 203.63 / 217.78 | **92.50 / 93.71** | **-111.13 MiB (-54.6%)** |
| `happy-dom` loaded | Yes (1) | **No (0)** | Eliminated for GFM docs |

**Evidence boundary:** Documents containing custom HTML/Mew blocks (`data-mew-db`, `<details>` toggles, media embeds, annotations) trigger lazy fallback to Tiptap for that room, loading `happy-dom` only when actually needed.

### 4. Priority 2: Native File Watcher (`native/fs-watcher`)

Command: `node server/watcher-benchmark.mjs` (15 alternating fresh processes). Fixture: 702 directories total (302 watched source directories + 300 `node_modules` + 100 `build` excluded directories), followed by a 100-file write burst with a 100 ms debounce window.

| Metric (p50 / p95) | Node `fs.watch` (default) | Rust `mew-fs-watcher` (`MEW_WATCHER_RUST=1`) | Delta |
| --- | ---: | ---: | ---: |
| Directory scan (ms) | 34.49 / 38.77 | **4.94 / 5.49** | **7.0× faster (-85.7%)** |
| Combined scan + watch setup (ms) | 36.22 *(34.49 + 1.73)* | **26.50 / 28.78** | **-26.8% p50** |
| 100-file burst delivery (ms, 100 ms debounce) | 103.90 / 105.27 | 111.26 / 113.46 | +7.4 ms (25 ms poll granularity) |
| Node `fs.watch` handles | 302 | **0** | All inotify handles moved to Rust |
| Node event-loop delay p95 (ms) | 5.20 / 5.54 | **5.12 / 5.23** | **-5.6% tail** |
| Helper standalone memory | — | **1.18 MiB PSS / 2.84 MiB RSS** | Negligible overhead |

**Evidence boundary:** In the isolated harness, the `node` variant imports `watcher.ts` (and its module graph: 72.21 MiB PSS) while the `rust` harness spawns `mew-fs-watcher` directly (21.24 MiB PSS including bare Node driver). Inside the live server, `watcher.ts` is already loaded; the main live benefits are 7× faster directory walks, zero Node `FSWatcher` handles, native `.gitignore` support, and burst coalescing off the Node event loop.

### 5. Priority 3: Native Parallel Search Indexer (`native/search-indexer`)

Command: `node server/search-indexer-benchmark.mjs` (500 files × 15 rounds) and `MEW_SEARCH_BENCH_FILES=4000 MEW_SEARCH_BENCH_ROUNDS=5 node server/search-indexer-benchmark.mjs` (4,000 files × 5 rounds). Node retains path visibility and resolution in 32-path yielded chunks; Rust performs `stat`, symlink verification, `rayon` parallel reads, and SQLite FTS5 trigram writes.

#### 500-file fixture (15 rounds, p50 / p95)

| Metric | Serial Node | Parallel Node | Rust (`MEW_SEARCH_INDEX_RUST=1`) | Rust vs Serial |
| --- | ---: | ---: | ---: | ---: |
| Cold build (ms) | 297.60 / 330.12 | 191.72 / 205.91 | **46.25 / 49.21** | **6.4× faster (-84.5%)** |
| Unchanged reopen (ms) | 114.54 / 118.90 | 59.77 / 64.91 | **18.43 / 19.64** | **6.2× faster (-83.9%)** |
| 1% churn (ms) | 118.33 / 120.44 | 64.50 / 68.48 | **17.03 / 18.57** | **6.9× faster (-85.6%)** |
| Process-tree PSS (MiB) | 48.56 / 49.22 | 48.57 / 49.57 | **48.05 / 49.27** | Flat (-0.5 MiB) |

#### 4,000-file fixture (5 rounds, p50 / p95)

| Metric | Serial Node | Parallel Node | Rust (`MEW_SEARCH_INDEX_RUST=1`) | Rust vs Serial |
| --- | ---: | ---: | ---: | ---: |
| Cold build (ms) | 2,250.97 / 2,296.26 | 1,384.13 / 1,396.34 | **194.33 / 202.93** | **11.6× faster (-91.4%)** |
| Unchanged reopen (ms) | 884.30 / 889.56 | 439.52 / 460.06 | **93.32 / 97.91** | **9.5× faster (-89.4%)** |
| 1% churn (ms) | 878.41 / 891.30 | 444.73 / 481.99 | **97.83 / 98.32** | **9.0× faster (-88.9%)** |
| Event-loop delay p95 (ms) | 5.19 / 5.22 | 5.36 / 5.84 | 5.64 / 6.03 | +0.45 ms (includes 3 spawns/trial) |
| Process-tree PSS (MiB) | 65.69 / 66.14 | 64.98 / 65.49 | **56.61 / 57.38** | **-9.08 MiB (-13.8%)** |

**Key lesson caught during benchmarking:** An initial unchunked authorization loop in Node spiked 4,000-file event-loop p95 to `153.75 ms`. Chunking `splitAuthorizedPathsAsync` to 32 paths with `createProjectPathResolver` and `setImmediate` reduced event-loop p95 to `5.64 ms` while cutting 4,000-file cold build from `320 ms` to `194 ms`. Helper standalone idle memory is **0.87 MiB PSS / 2.70 MiB RSS**.

### 6. Priority 4: Full Native History Search Engine (`native/history-search`)

Command: `node server/history-search-rust-benchmark.mjs` (15 alternating fresh processes). Uses the exact 600-pair Codex + Claude fixture from `server/history-index-benchmark.mjs` and asserts identical SHA-256 result digests across every variant (`parityVerified: true`).

| Metric (p50 / p95) | Node Worker (default) | Partial Rust parser (held, 12-17) | Full Rust (`MEW_HISTORY_SEARCH_RUST=1`) | Full Rust vs Node Worker |
| --- | ---: | ---: | ---: | ---: |
| Cold startup (ms) | 213.38 / 235.77 | *(same Worker)* | **7.73 / 9.59** | **27.6× faster (-96.4%)** |
| Codex initial import (ms) | 88.58 / 96.50 | 99.58 / 158.48 | **77.11 / 81.56** | **-13.0% p50 (-15.5% p95)** |
| Codex append (ms) | 47.91 / 52.38 | 57.94 / 75.58 | **39.20 / 43.04** | **-18.2% p50 (-17.8% p95)** |
| Codex malformed (ms) | 47.80 / 51.35 | 58.21 / 69.44 | **39.47 / 44.99** | **-17.4% p50 (-12.4% p95)** |
| Codex warm query (ms) | 2.95 / 5.68 | 2.63 / 4.76 | **2.29 / 3.01** | **-22.4% p50 (-47.0% p95)** |
| Claude initial import (ms) | 81.82 / 92.54 | 93.38 / 139.27 | **76.57 / 82.79** | **-6.4% p50 (-10.5% p95)** |
| Claude append (ms) | 47.35 / 52.69 | 58.68 / 71.71 | **44.43 / 45.72** | **-6.2% p50 (-13.2% p95)** |
| Claude malformed (ms) | 47.15 / 51.46 | 57.78 / 71.28 | **43.76 / 46.76** | **-7.2% p50 (-9.1% p95)** |
| Claude warm query (ms) | 2.89 / 5.01 | 3.01 / 4.75 | **2.65 / 3.93** | **-8.3% p50 (-21.6% p95)** |
| Full fixture duration (ms) | 848.05 / 884.52 | 887.98 / 1135.39 | **595.31 / 604.56** | **-29.8% p50 (-31.7% p95)** |
| Sampled peak PSS (MiB) | 111.30 / 112.96 | 118.40 / 121.45 | **59.04 / 60.69** | **-52.26 MiB (-47.0%)** |
| Settled PSS (MiB) | 93.59 / 95.25 | 104.83 / 107.93 | **59.04 / 60.69** | **-34.55 MiB (-36.9%)** |
| Event-loop delay p95 (ms) | 6.80 / 7.88 | — | **6.67 / 6.91** | **-12.3% tail** |

**Key lesson:** Moving only JSONL parsing to Rust (`native/history-parser`) kept the ~66 MiB Node Worker alive and added IPC copying, making every metric worse. Replacing the **entire** Worker (JSONL discovery, streaming parse, SQLite FTS5 indexing, NFKC normalization, concept synonyms, snippet extraction, and merging) with `mew-history-search` (**0.75 MiB PSS / 2.57 MiB RSS** idle) eliminated the Worker completely and improved every single latency and memory metric.

## Cumulative server memory picture

Combining the newly implemented opt-in subsystems on a single Mew server process (excluding provider CLIs and browser):

| Workload component | Before (Node) | After (Rust opt-in) | Net PSS saving |
| --- | ---: | ---: | ---: |
| Markdown collab bridge (`happy-dom` + Tiptap) | ~111 MiB above base | ~1.8 MB `.node` addon | **~111 MiB** |
| History search Worker (active burst) | ~52 MiB peak / ~35 MiB settled | 0.75 MiB Rust helper | **~35–52 MiB** |
| Search index build (4,000 files) | 65.7 MiB PSS | 56.6 MiB PSS | **~9 MiB** |
| 50 active collab rooms (Yjs -> Yrs) | 101.6 MiB PSS | 69.4 MiB PSS | **~32 MiB** |
| 20 active agent tabs (Mew layer, stub adapters) | ~1.7 GiB+ PSS (per-tab) | ~15 MiB PSS (pooled stub; ~75–125 MiB with real pooled Node adapter) | **~1.5–2.1 GiB** |

## Reproduction commands

Run from the repository root on Linux after building the native artifacts:

```bash
node server/collab-yrs-benchmark.mjs
node server/collab-bridge-benchmark.mjs
node server/watcher-benchmark.mjs
node server/search-indexer-benchmark.mjs
MEW_SEARCH_BENCH_FILES=4000 MEW_SEARCH_BENCH_ROUNDS=5 node server/search-indexer-benchmark.mjs
node server/history-search-rust-benchmark.mjs
node server/agent-daemon-benchmark.mjs
```

Related records: [ADR 0288](../decisions/0288-shared-rust-agent-daemon.md), [ADR 0289](../decisions/0289-rust-backend-core-subsystems.md), [Rust backend core subsystems plan](rust-backend-core-subsystems.md), [Shared Rust agent daemon plan](shared-rust-agent-daemon.md), [Rust backend migration plan](rust-backend-migration.md), and [Process memory](../development/process-memory.md).
