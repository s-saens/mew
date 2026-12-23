---
title: "Rust backend migration plan"
description: "Reports independent search trials, the bundled Linux x64 shared MCP rollout, History and the isolated Claude ACP supervisor handshake, and links the consolidated 2026-12-22 empirical Rust benchmark report and opt-in core subsystem plans (ADR 0288, ADR 0289)."
created: "2026-12-17"
updated: "2026-12-22"
---

# Rust backend migration plan

**2026-12-22 update:** For consolidated empirical before-and-after measurements across MCP relays, Yjs -> Yrs, the shared Rust agent daemon ([ADR 0288](../decisions/0288-shared-rust-agent-daemon.md)), and the four opt-in core subsystems (`collab-bridge`, `fs-watcher`, `search-indexer`, `history-search`; [ADR 0289](../decisions/0289-rust-backend-core-subsystems.md)), see [Rust migration empirical benchmarks](rust-migration-benchmarks.md) and [Rust backend core subsystems plan](rust-backend-core-subsystems.md).

**2026-12-17.** Bundled Linux x64 now prefers Rust for eligible local shared MCP commands. Other phases remain experimental. [ADR 0259](../decisions/0259-incremental-rust-backend.md) describes the boundary. Start with search if full scans are frequent. If idle RAM is the priority, count live local shared MCP relays first and move phase 2 ahead of phase 1 when several run together. Skip phases that lack a measurable workload.

## Local baseline

Measured at `d9bb8879` on Linux x86-64, WSL2, Node 24.16.0 and SQLite 3.53.0. These isolated checks exclude browser rendering, network delays and live server load.

| Workload | Observed time | Interpretation |
| --- | --- | --- |
| Initial index, 4,000 small files | 2,302 ms, one build | Measure repeated rebuilds before choosing a target |
| Progressive full scan, one match in the last file | 1,370 ms | Includes sequential reads, matching and yielding |
| Same wildcard, ready index, one candidate | 4.12 ms | Preserve this path and avoid helper startup |
| Warm visibility, 5,000 files, showAll false | 178.52 ms scalar, 54.30 ms batched | Use the batched baseline for future comparisons |

Run `node server/search-performance-benchmark.mjs` and `node server/catalog-performance-benchmark.ts 5000 7`. Search and visibility report medians of five and seven rounds respectively. Both check equivalent output. See the [fixture design](../research/search-catalog-performance.md). All timings above use the existing implementation.

For the [built-in MCP relay](../decisions/0248-native-mcp-line-relay.md), run each executable separately with `/missing.sock`, keep stdin open without requests, sample Linux `/proc/<pid>/smaps_rollup` after two seconds and close stdin. Median of five fresh processes per variant, KiB divided by 1,024.

| Existing command | RSS (MiB) | PSS (MiB) |
| --- | --- | --- |
| `node server/mcp-line-relay.mjs` | 47.10 | 19.00 |
| `native/mcp-relay/mew-mcp-relay` (local binary SHA-256 prefix `4d6f9f3d6876`) | 1.96 | 0.45 |

The Rust relay used about 96% less idle RSS. PSS apportions shared pages and depends on other running processes. Measure the whole process tree together before claiming machine-wide savings. Installations already using Rust gain **zero** from this switch.

## Migration sequence

### 0. Establish workload frequency

Record aggregate counts for indexed searches, fallback scans, cancellations, changed files and concurrent processes by role. Separate active, hibernating and detached tabs at 1, 5 and 10 tabs. Use [process memory](../development/process-memory.md) for lifecycle and existing measurements. Profile file reads, matching, SQLite, queueing and IPC separately. Exclude file contents, paths and prompts from telemetry.

#### Phase 0 measurements on 2026-12-17

The local fixture spent most of its scan time reading files. **Hold the Rust scanner experiment.** First measure how often real requests fall back and whether better index coverage can avoid those reads. Three read-only role snapshots saw one server, two supervisors, one recognized adapter, no direct native provider children and no built-in or shared relays. These snapshots give no reason to prioritize phase 2 on this installation. They establish neither peak concurrency nor typical usage.

Run these commands from the repository root. The first two use disposable inputs. The third samples running processes without connecting to them. The fourth uses isolated sessions.

```bash
MEW_WORKLOAD_PROFILE=1 node server/search-performance-benchmark.mjs
node --test server/workload-profile.test.ts
node server/workload-processes.ts
node server/workload-tabs-benchmark.mjs
```

On Linux x86-64 under WSL2, Node 24.16.0 and SQLite 3.53.0, the 4,000-file benchmark built the index in 2,514 ms. Five timed rounds gave median scan and indexed times of 1,323.45 ms and 3.98 ms with identical results. The following totals include one parity run before the timed rounds.

| Path | Scans | Reads | Resolve (ms) | Read (ms) | Match (ms) | Yield (ms) |
| --- | --- | --- | --- | --- | --- | --- |
| Fallback | 6 | 24,000 | 1,183.58 | 6,437.84 | 438.59 | 17.44 |
| Indexed | 6 | 6 | 0.36 | 1.87 | 0.74 | 0 |

File reads took 80% of the four measured fallback stages. Six FTS queries took 19.23 ms in total. The initial 4,000 additions, unchanged reconciliation and 40 edits produced 4,040 index reads (1,234.81 ms), 135.51 ms in SQLite write batches and 578.43 ms of cumulative waiting across 41 queued jobs. The benchmark calls scanners directly, so HTTP request counts remain zero.

The isolated API test issued three requests with one indexed scan, one fallback and one cancellation before scanning. Four History requests included a concurrent pair and one source addition, update and removal. In one run, the summed waits for startup, dispatch and queueing were 283.81, 58.71 and 60.43 ms. Worker processing took 147.71 ms and reply delivery took 0.50 ms. See [search counters](../features/projects-files-search/filename-content-search-and-replacement.md#performance-instrumentation) and [History timing boundaries](../development/agent-sessions.md#history-search). These scripted ratios do not estimate production request frequencies. For representative traffic, use differences between consecutive [opt-in reports](../../../docs/configuration/environment.md#server-settings) from one process.

Each cell below gives the measured number of session processes plus stub adapters, then their combined median PSS in MiB over three runs. [Tab sampling](../development/process-memory.md#process-counts-and-tab-states) uses source-mode sessions. Detached samples precede idle release. Hibernation uses an accelerated timer.

| Tabs | Active | Detached | Hibernating |
| --- | --- | --- | --- |
| 1 | 1 + 1, 101.7 | 1 + 1, 101.4 | 1 + 0, 73.3 |
| 5 | 5 + 5, 443.8 | 5 + 5, 443.9 | 5 + 0, 324.4 |
| 10 | 10 + 10, 855.7 | 10 + 10, 855.8 | 10 + 0, 629.4 |

### 1. Accelerate fallback search

Compare bounded concurrent reads in Node against a Rust batch scanner for `searchInProjectProgressively` in `server/search.ts`. Start with case-sensitive literals. Let Node resolve and open authorized files, stream bounded chunks and keep preview generation. Extend to the benchmark wildcard only after proving equivalent semantics. Route unsupported patterns through Node. Preserve ordering, UTF-16 offsets, split Unicode characters, NUL handling, truncation, cancellation and [search permissions](../features/projects-files-search/filename-content-search-and-replacement.md).

If reads dominate, improve index availability and stop the scanner experiment. For slow rebuilds, profile `prepareIndexChange` in `server/searchCatalog.ts` before moving any preprocessing. Retain generation checks, deletion handling and the SQLite writer. Test cold builds, unchanged files and 1% churn separately.

#### Phase 1 results on 2026-12-17

**Keep both parallel trials off by default.** The [phase 0 read cost](#phase-0-measurements-on-2026-12-17) triggered the stop condition for the Rust scanner. [ADR 0260](../decisions/0260-bounded-search-reads.md) records the Node trials. One prepares the index sooner and the other overlaps source reads during progressive fallback. The [search contract](../features/projects-files-search/filename-content-search-and-replacement.md#bounded-read-trials) covers independent switches, access checks, cancellation and rollback. Both paths now preserve edits and removals queued during a rebuild.

Run `node server/search-read-benchmark.mjs` from the repository root. It alternates fresh Node processes for 30 trials per variant with 500 small files. Each process builds a new SQLite index, reopens it unchanged, then reopens it after 1% of files change. Cold refers to an empty index with newly written files in the OS cache. Each scan has a match in the fifth and last files. The benchmark compares full results including UTF-16 offsets and previews with the synchronous scanner. First result means the scanner callback before SSE buffering. Timings exclude catalog discovery and initial request authorization. The parallel variant includes the additional access checks.

On Linux x86-64 under WSL2 with Node 24.16.0, two sets of 30 paired trials agreed on the direction of the fallback and build effects. The table reports p50 / p95 in ms from the repeat without competing test runs. CPU columns cover the same operation.

| Operation | Serial elapsed | Parallel elapsed | Serial CPU | Parallel CPU |
| --- | --- | --- | --- | --- |
| Cold build | 309.09 / 323.25 | 200.88 / 217.22 | 331.65 / 345.23 | 248.17 / 268.50 |
| Unchanged | 124.73 / 127.83 | 62.19 / 66.28 | 126.72 / 130.00 | 68.82 / 72.99 |
| 1% churn | 126.49 / 131.33 | 63.29 / 67.83 | 128.39 / 132.56 | 69.15 / 73.92 |
| Case-sensitive literal fallback | 182.07 / 188.59 | 120.78 / 131.72 | 191.85 / 198.06 | 152.20 / 166.48 |
| Wildcard fallback | 188.63 / 196.05 | 127.30 / 136.76 | 218.98 / 228.00 | 178.08 / 190.90 |
| Indexed literal | 2.13 / 2.45 | 2.07 / 2.39 | 2.44 / 2.76 | 2.32 / 2.91 |
| Indexed wildcard | 2.16 / 2.58 | 1.96 / 2.18 | 2.25 / 2.66 | 2.02 / 2.28 |

The p95 completion time fell about 30% for both fallback queries. Literal first-result latency rose from 2.64 / 2.99 to 3.79 / 4.31 ms. Wildcard first-result latency rose from 2.65 / 2.95 to 3.10 / 3.43 ms. Indexed first results measured 1.72 / 1.92 versus 1.68 / 1.99 ms for literals and 1.76 / 1.94 versus 1.57 / 1.80 ms for wildcards. The same serial source verification runs in both indexed cases.

| Whole trial | Serial p50 / p95 | Parallel p50 / p95 |
| --- | --- | --- |
| Process elapsed including startup, fixture, settling and shutdown (ms) | 1,179.79 / 1,204.00 | 815.44 / 864.41 |
| Within-run event-loop p95 at 5 ms resolution (ms) | 5.18 / 5.24 | 5.44 / 6.14 |
| Peak RSS (MiB) | 101.11 / 101.94 | 100.03 / 100.94 |
| RSS after 100 ms idle (MiB) | 101.11 / 101.94 | 100.03 / 100.94 |
| PSS after 100 ms idle (MiB) | 62.10 / 63.14 | 61.05 / 62.27 |

Each measured process ran alone without a helper. In `prepareIndexChange`, cold median summed stat, metadata lookup and read times were 42.39, 21.01 and 152.21 ms in serial and 170.74, 4.56 and 336.02 ms in parallel. Concurrent waits overlap. The writer took 6.59 and 6.29 ms respectively. Both variants read exactly 500, 0 and 5 files in the three index passes. A separate `MEW_SEARCH_BENCH_FILES=4000 MEW_SEARCH_BENCH_ROUNDS=1 node server/search-read-benchmark.mjs` check verified parity at the file cap and 4,000 / 0 / 40 index reads.

The first-result and event-loop regressions exceed the 5% gate. Separate the contributions of the two switches and measure representative project sizes, access rules and storage before considering a default change. Production fallback frequency remains unknown.

#### Independent search trials

The benchmark now rotates serial, index only, fallback reads only and both options. Each variant passed the existing result and index-read assertions over 30 fresh processes with 500 files on Linux x64 and Node 24.16.0. Values below are p95 milliseconds.

| Mode | Cold index | Unchanged | 1% edits | Literal scan | First literal | Wildcard scan | Event loop |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Serial | 367.05 | 144.28 | 144.56 | 203.22 | 3.28 | 214.22 | 5.31 |
| Index only | 261.11 | 77.06 | 76.86 | 205.33 | 3.54 | 208.65 | 5.72 |
| Reads only | 360.80 | 137.66 | 140.80 | 146.17 | 5.43 | 149.60 | 5.53 |
| Both | 239.66 | 75.59 | 76.96 | 142.60 | 5.00 | 149.85 | 6.27 |

Index preparation alone cut cold p95 by 29% but event-loop p95 rose 7.7%. Read-ahead alone cut literal completion by 28% but delayed the first hit by 65%. Neither clears the 5% regression limit. Keep serial defaults under [ADR 0260](../decisions/0260-bounded-search-reads.md). Repeat on other storage and project sizes before rollout.

### 2. Replace a local shared MCP relay process

Target only local command definitions in `server/shared-mcp-stdio.ts`. Compare with direct local launch where equivalent. A Rust relay saves runtime overhead only if the bundled Node relay exits or never starts. Keep remote OAuth in Node. Verify environment expansion, cwd, initialization, notifications, server requests, failure reporting and child cleanup against `server/shared-mcp-stdio.test.ts`. The built-in one-response relay cannot handle this bidirectional contract unchanged.

#### Phase 2 results on 2026-12-17

**Initial opt-in trial, superseded for bundled Linux x64.** [ADR 0261](../decisions/0261-local-shared-mcp-relay.md) records the decision. The [runtime contract](../development/shared-mcp.md#local-rust-relay-trial) covers `MEW_SHARED_MCP_RUST=1`, private launch settings, failure reporting and rollback. Node exits before the configured local command starts. The built-in relay, connection checks, HTTP, SSE and OAuth keep their existing paths.

On Linux x86-64 under WSL2 with Node 24.16.0 and Cargo, run `npm run build` and then `node server/shared-mcp-relay-benchmark.mjs`. Each set rotates the order of the current Node bundle, the Rust relay and direct execution over 30 fresh launches per variant. Each uses the same isolated local Node fixture and verifies initialization, a server request, notifications and tool responses. Direct execution measures the protocol cost for this fixture. It lacks Mew's private settings handoff and readiness reporting.

The table shows p50 / p95 from the second of two full comparisons. Timing begins before binding selection, including the Rust compatibility probe. First result includes the initial tool list after the handshake. The warm batch sends 100 more sequential list requests. Total time includes 100 ms idle, memory sampling and shutdown. CPU uses Linux child ticks in the driver after exit, including reaped descendants. Event-loop delay is the driver's within-run p95 at 5 ms resolution. Memory sums the relay and its current child, sampled every 5 ms during startup and again after the warm batch and idle period. Brief peaks can escape sampling.

| Metric | Node bridge | Rust bridge | Direct command |
| --- | --- | --- | --- |
| Cold initialization (ms) | 82.29 / 89.06 | 91.09 / 94.82 | 20.72 / 23.25 |
| First tool list (ms) | 84.80 / 92.18 | 92.07 / 96.27 | 21.69 / 24.02 |
| Warm batch (ms) | 35.91 / 41.47 | 22.22 / 25.05 | 15.59 / 18.43 |
| Shutdown (ms) | 9.89 / 10.70 | 5.61 / 5.74 | 4.04 / 4.65 |
| Total (ms) | 234.67 / 243.64 | 221.82 / 226.91 | 143.11 / 147.15 |
| Process-tree CPU (ms) | 140 / 150 | 110 / 120 | 40 / 50 |
| Driver event-loop delay (ms) | 5.79 / 6.02 | 5.87 / 6.21 | 5.59 / 5.94 |
| Sampled peak RSS (MiB) | 112.50 / 112.71 | 66.74 / 68.53 | 47.34 / 47.35 |
| Sampled peak PSS (MiB) | 54.12 / 54.31 | 38.14 / 39.58 | 22.67 / 22.69 |
| Settled RSS (MiB) | 112.50 / 112.71 | 49.97 / 50.01 | 47.34 / 47.35 |
| Settled PSS (MiB) | 54.12 / 54.31 | 23.46 / 23.47 | 22.67 / 22.69 |

Median settled PSS fell 56.7%, clearing the 30% memory target. Cold initialization p95 rose 6.5%, exceeding the 5% regression limit. The first set also showed 54.07 versus 23.42 MiB median settled PSS and 89.68 versus 95.53 ms p95 initialization. Reduce bootstrap cost and measure representative local commands and concurrency before reconsidering rollout. No live shared relays appeared in the read-only baseline snapshots.

#### Bundled Linux rollout

[ADR 0263](../decisions/0263-bundled-linux-shared-relay.md) changes selection for new local bindings. The Node reader defers transport and OAuth initialization. Run the relay benchmark above with `MEW_RELAY_BENCH_CONCURRENCY=1` or `3` and optionally `MEW_RELAY_BENCH_SDK=1` for a local MCP SDK server. Each group starts together, waits for all warm batches, then samples all process trees before shutdown. Startup and first list use the slowest binding from group start. Peak memory sums per-binding maxima, which can occur at different times.

The isolated Linux x64 comparison used Node 24.16.0, a temporary bundle and the existing Rust binary. Each row covers 30 groups per variant. Pairs give Node / Rust. Memory includes commands.

| Command | Count | Startup p95 ms | First list p95 ms | Settled median PSS MiB |
| --- | ---: | ---: | ---: | ---: |
| Lightweight | 1 | 93.47 / 86.42 | 95.16 / 87.13 | 49.16 / 19.50 |
| Lightweight | 3 | 104.80 / 103.53 | 107.19 / 105.17 | 126.84 / 48.13 |
| SDK | 1 | 199.80 / 173.71 | 205.18 / 177.06 | 69.76 / 40.24 |
| SDK | 3 | 221.57 / 211.56 | 228.63 / 215.06 | 186.71 / 108.38 |

Settled median PSS fell 42–62%. Other measured latency and memory regressions stayed under 5%. These isolated commands do not establish deployment-wide savings. See [runtime limits and rollback](../development/shared-mcp.md#local-rust-relay-trial).

### 3. Reduce History indexing costs

The [Linux parser trial](../development/agent-sessions.md#history-search) stays **off**. Run `node server/history-index-benchmark.mjs` with the helper installed. On Linux WSL2 and Node 24.16.0, 30 alternating trials per variant produced matching result digests for both providers. Each source contains 600 tool and message pairs. The append and malformed cases reindex the changed file. Other tests ran during part of this sample.

| Metric (p50 / p95) | Node | Rust helper |
| --- | --- | --- |
| Codex initial import (ms) | 86.97 / 143.33 | 99.58 / 158.48 |
| Codex append (ms) | 47.25 / 76.91 | 57.94 / 75.58 |
| Codex malformed (ms) | 46.99 / 65.80 | 58.21 / 69.44 |
| Codex warm (ms) | 2.95 / 7.16 | 2.63 / 4.76 |
| Claude initial import (ms) | 84.13 / 133.54 | 93.38 / 139.27 |
| Claude append (ms) | 48.13 / 78.87 | 58.68 / 71.71 |
| Claude malformed (ms) | 46.53 / 69.20 | 57.78 / 71.28 |
| Claude warm (ms) | 2.96 / 7.63 | 3.01 / 4.75 |
| Full fixture including startup and shutdown (ms) | 824.92 / 1134.34 | 887.98 / 1135.39 |
| Sampled peak PSS (MiB) | 118.31 / 120.62 | 118.40 / 121.45 |
| Settled PSS (MiB) | 101.34 / 102.97 | 104.83 / 107.93 |

Median full duration increased 7.6%. Warm queries do not invoke the parser. The Worker remains resident in both cases until idle shutdown. Avoid expanding this trial until profiling isolates a workload that pays for startup and copying.

### 4. Reassess the supervisor and server

The ten hibernating source sessions in phase 0 retained 629.4 MiB PSS. This justified an isolated single-owner prototype under [ADR 0262](../decisions/0262-history-and-supervisor-trials.md). Run `cargo test --locked --manifest-path native/supervisor-trial/Cargo.toml` with Node on PATH. The harness spawns a stub, disconnects and reattaches a client, approves once, cancels another turn, releases and reloads the child, then restores display events after losing an owner with a pending request. It rejects a second writer and stale approvals even when adapter IDs repeat.

The harness uses a reduced protocol and explicit idle transitions. It excludes real tools, production IPC, provider credentials and the production transcript database. No production supervisor or HTTP routing changed. A comparable memory estimate requires the full protocol and bundled host baseline.

#### Claude ACP initialization

The [initialization benchmark](../development/process-memory.md#process-counts-and-tab-states) extended the isolated trial to the installed Claude ACP adapter. The Rust example requires a matching JSON-RPC ID, protocol v1 and session loading support. It limits the reply to one MiB, rejects prompts and leaves the journal empty. The Node comparison uses the bundled AgentSession with session creation deferred.

Linux x64, Node 24.16.0, 30 alternating samples per owner. Values give p50 / p95. Other checks ran during part of the comparison.

| Owner | Ready ms | Owner PSS MiB | Adapter PSS MiB |
| --- | ---: | ---: | ---: |
| Bundled Node | 381.45 / 530.86 | 41.04 / 45.49 | 67.70 / 72.30 |
| Rust debug example | 201.13 / 292.10 | 0.91 / 0.94 | 67.91 / 73.04 |

These figures describe initialization only. Node also prepares account and runtime settings. The example does not implement those policies, authenticated host IPC, live sessions, tools or durable conversation recovery. No credentials or prompts were supplied. Keep production ownership in Node under [ADR 0262](../decisions/0262-history-and-supervisor-trials.md). Verify the full lifecycle and review ownership separately before switching.

## Conditional savings

The following scenarios test whether an experiment is worth running. The following hypothetical budgets are independent of the measured phase 2 fixture.

- **Latency.** For elapsed time T, movable fraction f, local speedup s and added overhead H, new time is T × (1 − f + f/s) + H. With a 2× faster component and 10 ms overhead, the 1,370 ms scan takes 1,243 ms at 20% movable work or 832 ms at 80% (9–39% less time). This requires support for the benchmark pattern. If only one in ten requests scans and the others take 4.12 ms, the latter scenario saves about 54 ms per request on average. The median stays at 4.12 ms in that model.
- **Memory.** Use the [recorded RSS baselines](../development/process-memory.md#current-measurements) in MB. A 15 MB replacement for a 75 MB shared relay saves 60 MB per live process, or 180 MB for three. A 25 MB supervisor replacing a 68 MB idle supervisor saves 43 MB per live tab, or 215 MB for five. These are summed RSS differences. Subtract any new persistent process costs and verify PSS separately. Released tabs contribute zero. Provider memory and model response time remain outside these estimates.

## Release gates

1. Run existing search, pattern, indexing, shared MCP and History tests for the affected phase against both paths. Add differential fixtures for permission changes, Unicode, missing binaries, protocol mismatch, crashes and timeouts. Require identical visible results and zero unauthorized reads.
2. Alternate variants on the same host for at least 30 runs per workload. Report cold and warm p50/p95, first result, completion, CPU time, event-loop delay, peak and settled process-tree memory. Include startup, copies and shutdown. Compare against the best equivalent Node implementation.
3. Proposed threshold for rollout is at least 20% lower target p95 or 30% lower target process-group PSS, with no more than 5% regression in other latency and memory measures. Repeat noisy comparisons. Reject a change that fails parity regardless of speed.
4. Start with opt-in synthetic trials, then enable one supported platform at a time. Provide a per-feature disable switch. Fall back before output starts. After partial output, terminate the request cleanly to avoid duplicates. Drain stateful sessions before switching implementations. Record results and update the owning contracts before changing defaults.

## Verification record

On 2026-12-17 the resumed work passed 101 targeted Node tests with the trials disabled and 101 with parallel reads, parallel index preparation, Rust shared MCP and Rust History enabled. The suites cover workload privacy, search and index parity, local relay faults, History fallback and background sessions. Five Rust tests passed across the relay, parser and supervisor crates. The replay test includes permission ID reuse after hibernation and recovery. Both TypeScript checks, Rust formatting, Clippy and documentation checks passed. Lint reported warnings outside the changed files. The runs used existing helper binaries. No application build, deployment or Mew service restart took place during this verification.

The Linux rollout checks passed 105 targeted Node tests with search and relay switches disabled and 105 with both search switches and the Rust relay enabled. All 20 stdio tests also passed with a current isolated bridge bundle, including automatic selection, rollback and failure handling. Both relay Rust tests, both TypeScript checks and documentation checks passed. Lint reported warnings outside the changed files. No project build, deployment or service restart ran.

Both supervisor Rust tests passed, including wrong-ID rejection and the no-session check. Formatting and Clippy passed for the supervisor crate. The comparison used an isolated temporary host bundle.
