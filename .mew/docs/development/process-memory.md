---
title: "Process memory"
description: "Resident-memory contract for Mew's server, agent supervisors, ACP adapters, stdio MCP relays, and opt-in Rust helpers: code forms, idle and hidden-tab release, lazy packages, supervisor imports, rejected V8 flags, Linux role counts, and links to consolidated empirical benchmarks."
created: "2026-12-16"
updated: "2026-12-24"
---

Mew's memory use grows with agent tabs, because each tab runs several processes. This page owns the per-process inventory and how to measure it. Kernel limits for agent children follow [Memory Protection](agent-sessions.md#memory-protection).

## Processes

| Process | Code form | Owner |
| --- | --- | --- |
| Server, one per installation | `server/serve.bundle.mjs` when current, else `serve.ts`; `--max-semi-space-size=4` | [ADR 0249](../decisions/0249-bundled-server-and-young-generation.md) |
| Supervisor (`agentHost`) | `server/agentHost.bundle.mjs` when current, else TypeScript source; 4 MB semispace | [ADR 0239](../decisions/0239-bundled-agent-host.md), [ADR 0251](../decisions/0251-adapter-young-generation.md) |
| ACP adapter (Claude, Codex) | Third-party JavaScript under `node_modules`, 4 MB semispace | [ADR 0251](../decisions/0251-adapter-young-generation.md) |
| Built-in stdio MCP relay, one per binding | `native/mcp-relay/mew-mcp-relay` when built, else `server/mcp-line-relay.mjs` | [ADR 0248](../decisions/0248-native-mcp-line-relay.md) |
| Shared MCP relay, one per shared definition | Rust for local commands on Linux x64 with a current bridge bundle and compatible binary. Node bundle or source otherwise | [ADR 0249](../decisions/0249-bundled-server-and-young-generation.md), [ADR 0263](../decisions/0263-bundled-linux-shared-relay.md) |
| Provider CLI (`claude`, `codex`) | Provider binary; outside Mew's control | — |

A long-lived Node process also keeps a young generation of up to 16 MB per semispace after allocation bursts. Cap it with `--max-semi-space-size` on the command line, never through `NODE_OPTIONS`, which child processes inherit.

Node runs TypeScript files by stripping types, which costs about 27 MB per process on Node 24 before any Mew code runs. Prefer plain JavaScript or a bundle for any process that Mew starts once per session.

## Idle tabs

Sessions shown only as [cards](agent-session-grid.md) that this device has not opened start no process. An attached but quiet agent tab stops its adapter, CLI, and relays after 20 minutes and keeps only the supervisor ([ADR 0252](../decisions/0252-idle-adapter-hibernation.md)).

## Hidden tabs

A window keeps every opened conversation tab mounted, so a supervisor stays attached as long as its tab is open somewhere. `AgentPanel` unmounts a conversation tab that has been hidden and idle for 30 minutes, which closes its socket; the supervisor then stops after the 30-minute detached idle time and releases about 68 MB plus the tab's DOM in the browser. Selecting the tab reconnects to the supervisor or restores the conversation. The input draft survives in browser storage. `agent-hidden-tab-release-ui.test.ts` checks the release, a busy hidden tab, and the reconnect.

## Supervisor imports

Every tab runs a supervisor, so its module graph is paid once per tab. Import package internals by file path when the package entry also exports routers or servers: `@mew/tmux-term/server` pulls Express and `ws` into a bundle, and importing `terminal-manager.ts` directly cut an idle supervisor from 83 MB to 68 MB (bare Node: 42 MB). Check `server/agentHost.bundle.inputs.json` after adding an import.

## Optional packages

Load a package that only an optional feature uses on first use, with `createRequire`, so neither the bundle nor the source server imports it at boot. `pg` serves only external Postgres tables and the one-time migration, so `server/db/pool.ts` loads it through `pg()`. Port preview loads `acorn`, `eslint-scope`, `tough-cookie`, and `es-module-lexer` with its wasm on its first session or document. Measured on top of Express, the two groups together saved about 6 MB of RSS; a package measured alone overstates its cost, because the first package also pays for Node's module loader.

## Rejected V8 flags

- `--lite-mode` saved about 13 MB per idle adapter and 7 MB per supervisor, but it disables WebAssembly on Node 24: `fetch` fails with `WebAssembly is not defined` and TypeScript sources cannot be stripped. Node also refuses it in `NODE_OPTIONS`. `--jitless` has the same WebAssembly limit.
- `--max-lazy` and `--no-flush-bytecode` made no difference to an idle supervisor.

## Supervisor history

A supervisor keeps the current conversation's events in memory, in display form once the transcript holds them ([ADR 0250](../decisions/0250-display-form-supervisor-history.md)). Raw tool bodies were about 95% of long transcripts: 59.4 MB of event JSON fell to 2.6 MB for the largest measured conversation.

## Worker threads

A Worker loads its own copy of every module it imports, TypeScript stripping included. The history-search Worker measured 66 MB on top of the server, so it stops after 60 seconds idle ([History Search](agent-sessions.md#history-search)). Setting `MEW_HISTORY_SEARCH_RUST=1` replaces the entire Worker with `native/history-search/mew-history-search` (~0.75 MiB idle PSS) under [ADR 0289](../decisions/0289-rust-backend-core-subsystems.md). Other opt-in Rust helpers (`MEW_COLLAB_BRIDGE_RUST=1`, `MEW_WATCHER_RUST=1`, `MEW_SEARCH_INDEX_RUST=1`) and consolidated empirical measurements are tracked in [Rust migration empirical benchmarks](../work/rust-migration-benchmarks.md). Give any new long-lived Worker an idle stop or a reason to stay.

## Measuring

Measure an idle process with stdin held open, after it has settled, on the same machine for every compared variant:

```bash
exec 3< <(sleep 600); node server/mcp-line-relay.mjs /missing.sock <&3 & sleep 2; grep VmRSS /proc/$!/status; kill $!
```

Repeat each measurement at least twice. Record the platform and Node version with the result.

### Process counts and tab states

Run `node server/workload-processes.ts` for a read-only Linux snapshot. It matches this checkout's server, supervisor and relay entry points against accessible same-user processes and emits counts only. It recognizes direct Claude and Codex ACP children of supervisors and direct native provider children of those adapters. Wrappers, short-lived processes and inaccessible rows can escape detection. The `sharedRust` count excludes version probes. The Node counts `sharedWithChild` and `sharedWithoutChild` exclude the private configuration and failure processes. A Node relay with a visible child suggests a local command. A missing child does not prove a remote connection. Repeat during representative work. Process counts alone cannot identify tab state.

For an isolated Claude ACP initialization comparison on Linux, use a current agent host bundle, run `cargo test --locked --manifest-path native/supervisor-trial/Cargo.toml` to compile the debug example, then run `node server/supervisor-initialize-benchmark.mjs`. The driver alternates 30 fresh processes per owner, with temporary homes and a 15-second timeout. It exposes the bundled AgentSession class in memory without opening the host listener. Both drivers invoke the installed Claude ACP entry through Node and expect session loading support. They sample owner and adapter PSS separately 250 ms after initialization. See [scope and results](../work/rust-backend-migration.md#claude-acp-initialization).

Run `node server/shared-mcp-relay-benchmark.mjs` after a Linux build with Cargo for the [local relay comparison](../work/rust-backend-migration.md#2-replace-a-local-shared-mcp-relay-process). Its memory totals include the fixture command. The historical shared relay row below measures only the bridge.

Run `node server/workload-tabs-benchmark.mjs` on Linux for 1, 5 and 10 concurrent isolated sessions. Each source-mode harness loads `AgentSession` with a stub adapter. It samples attached sessions with live adapters, newly detached sessions before idle expiry, and reattached sessions after forced hibernation and verified adapter exit. It waits two seconds at each state and sums RSS and PSS from `smaps_rollup` by role in KiB. The harness excludes the app server, supervisor socket, MCP relays, provider CLIs and browser. Compare these samples only within this fixture. See the [phase 0 results](../work/rust-backend-migration.md#0-establish-workload-frequency).

## Current measurements

Linux (WSL2), Node 24.16, idle:

| Process | Before | After |
| --- | --- | --- |
| Bare `node` | 43 MB | — |
| Built-in MCP relay | 70 MB (TypeScript) | 49 MB (script), 2 MB (Rust) |
| Supervisor, stub adapter (ADR 0239) | 130 MB (source) | 91 MB (bundle) |
| Server modules imported, not listening | 185 MB (source) | 137 MB (bundle), 103 MB (bundle, 4 MB semispace) |
| Shared MCP relay | 101 MB (source) | 75 MB (bundle) |
| Claude ACP adapter, idle | 112 MB | 104 MB (4 MB semispace) |
| Codex ACP adapter, idle | 101 MB | 93 MB (4 MB semispace) |
