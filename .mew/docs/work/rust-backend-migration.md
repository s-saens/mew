---
title: "Rust backend migration plan"
description: "Ranks Rust experiments for project search, shared MCP, History and agent supervisors. Includes local latency and memory measurements, conditional savings, parity tests, rollout and rollback."
created: "2026-12-17"
updated: "2026-12-17"
---

# Rust backend migration plan

**Proposed on 2026-12-17.** [ADR 0259](../decisions/0259-incremental-rust-backend.md) describes the boundary. Start with search if full scans are frequent. If idle RAM is the priority, count live local shared MCP relays first and move phase 2 ahead of phase 1 when several run together. Skip phases that lack a measurable workload.

## Local baseline

Measured at `d9bb8879` on Linux x86-64, WSL2, Node 24.16.0 and SQLite 3.53.0. These isolated checks exclude browser rendering, network delays and live server load.

| Workload | Observed time | Interpretation |
| --- | ---: | --- |
| Initial index, 4,000 small files | 2,302 ms, one build | Measure repeated rebuilds before choosing a target |
| Progressive full scan, one match in the last file | 1,370 ms | Includes sequential reads, matching and yielding |
| Same wildcard, ready index, one candidate | 4.12 ms | Preserve this path and avoid helper startup |
| Warm visibility, 5,000 files, showAll false | 178.52 ms scalar, 54.30 ms batched | Use the batched baseline for future comparisons |

Run `node server/search-performance-benchmark.mjs` and `node server/catalog-performance-benchmark.ts 5000 7`. Search and visibility report medians of five and seven rounds respectively. Both check equivalent output. See the [fixture design](../research/search-catalog-performance.md). All timings above use the existing implementation.

For the [built-in MCP relay](../decisions/0248-native-mcp-line-relay.md), run each executable separately with `/missing.sock`, keep stdin open without requests, sample Linux `/proc/<pid>/smaps_rollup` after two seconds and close stdin. Median of five fresh processes per variant, KiB divided by 1,024.

| Existing command | RSS (MiB) | PSS (MiB) |
| --- | ---: | ---: |
| `node server/mcp-line-relay.mjs` | 47.10 | 19.00 |
| `native/mcp-relay/mew-mcp-relay` (local binary SHA-256 prefix `4d6f9f3d6876`) | 1.96 | 0.45 |

The Rust relay used about 96% less idle RSS. PSS apportions shared pages and depends on other running processes. Measure the whole process tree together before claiming machine-wide savings. Installations already using Rust gain **zero** from this switch.

## Migration sequence

### 0. Establish workload frequency

Record aggregate counts for indexed searches, fallback scans, cancellations, changed files and concurrent processes by role. Separate active, hibernating and detached tabs at 1, 5 and 10 tabs. Use [process memory](../development/process-memory.md) for lifecycle and existing measurements. Profile file reads, matching, SQLite, queueing and IPC separately. Exclude file contents, paths and prompts from telemetry.

### 1. Accelerate fallback search

Compare bounded concurrent reads in Node against a Rust batch scanner for `searchInProjectProgressively` in `server/search.ts`. Start with case-sensitive literals. Let Node resolve and open authorized files, stream bounded chunks and keep preview generation. Extend to the benchmark wildcard only after proving equivalent semantics. Route unsupported patterns through Node. Preserve ordering, UTF-16 offsets, split Unicode characters, NUL handling, truncation, cancellation and [search permissions](../features/projects-files-search/filename-content-search-and-replacement.md).

If reads dominate, improve index availability and stop the scanner experiment. For slow rebuilds, profile `prepareIndexChange` in `server/searchCatalog.ts` before moving any preprocessing. Retain generation checks, deletion handling and the SQLite writer. Test cold builds, unchanged files and 1% churn separately.

### 2. Replace a local shared MCP relay process

Target only local command definitions in `server/shared-mcp-stdio.ts`. Compare with direct local launch where equivalent. A Rust relay saves runtime overhead only if the bundled Node relay exits or never starts. Keep remote OAuth in Node. Verify environment expansion, cwd, initialization, notifications, server requests, failure reporting and child cleanup against `server/shared-mcp-stdio.test.ts`. The built-in one-response relay cannot handle this bidirectional contract unchanged.

### 3. Reduce History indexing costs

Benchmark changed Codex and Claude JSONL files in `indexSource` in `server/agent-runtime-history-search.ts`. Stream extracted records in batches. Keep account and cwd filters, sidechain exclusions, partial failures and [cross-runtime History](../decisions/0258-history-across-runtimes.md) intact. Compare first import, append, malformed lines and warm queries. Preserve the 60-second idle stop. A parser alone leaves the measured 66 MB Worker overhead in place. Evaluate replacing the Worker only if the entire search job can leave it.

### 4. Reassess the supervisor and server

Prototype a replacement for one `agentHost` only if per-tab cost still dominates. Replay disconnect, resume, tool approval, cancellation, transcript recovery and [hibernation](../decisions/0252-idle-adapter-hibernation.md) with stub adapters. Pin each session to one owner until it exits. Never replay live tool calls. Keep provider CLIs, third-party ACP adapters, Git commands and terminal backends outside the estimate. Revisit HTTP and WebSocket routing only if profiling points to the main server after these changes.

## Conditional savings

The following scenarios test whether an experiment is worth running. The Rust timings and memory budgets are assumptions. No new port was benchmarked.

- **Latency.** For elapsed time T, movable fraction f, local speedup s and added overhead H, new time is T × (1 − f + f/s) + H. With a 2× faster component and 10 ms overhead, the 1,370 ms scan takes 1,243 ms at 20% movable work or 832 ms at 80% (9–39% less time). This requires support for the benchmark pattern. If only one in ten requests scans and the others take 4.12 ms, the latter scenario saves about 54 ms per request on average. The median stays at 4.12 ms in that model.
- **Memory.** Use the [recorded RSS baselines](../development/process-memory.md#current-measurements) in MB. A 15 MB replacement for a 75 MB shared relay saves 60 MB per live process, or 180 MB for three. A 25 MB supervisor replacing a 68 MB idle supervisor saves 43 MB per live tab, or 215 MB for five. These are summed RSS differences. Subtract any new persistent process costs and verify PSS separately. Released tabs contribute zero. Provider memory and model response time remain outside these estimates.

## Release gates

1. Run existing search, pattern, indexing, shared MCP and History tests for the affected phase against both paths. Add differential fixtures for permission changes, Unicode, missing binaries, protocol mismatch, crashes and timeouts. Require identical visible results and zero unauthorized reads.
2. Alternate variants on the same host for at least 30 runs per workload. Report cold and warm p50/p95, first result, completion, CPU time, event-loop delay, peak and settled process-tree memory. Include startup, copies and shutdown. Compare against the best equivalent Node implementation.
3. Proposed threshold for rollout is at least 20% lower target p95 or 30% lower target process-group PSS, with no more than 5% regression in other latency and memory measures. Repeat noisy comparisons. Reject a change that fails parity regardless of speed.
4. Start with opt-in synthetic trials, then enable one supported platform at a time. Provide a per-feature disable switch. Fall back before output starts. After partial output, terminate the request cleanly to avoid duplicates. Drain stateful sessions before switching implementations. Record results and update the owning contracts before changing defaults.

## Verification record

The two synthetic benchmarks and idle relay sampling completed locally. This planning change introduced no helper, server lifecycle change or deployment. Production workload frequency, other platforms and all proposed replacements remain unverified.
