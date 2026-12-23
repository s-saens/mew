---
title: "Shared Rust agent daemon design and plan"
description: "Architecture, wire protocol, security boundaries, phased rollout plan, and Phase 1 verification record for Mew's opt-in shared Rust agent daemon (`native/agent-daemon`) and Node client bridge (`server/agent-daemon-client.ts`)."
created: "2026-12-22"
updated: "2026-12-22"
---

# Shared Rust agent daemon design and plan

**Status:** Phase 1 prototype implemented (opt-in, not wired as the default path for `server/agentHost.ts`). Decision record: [ADR 0288](../decisions/0288-shared-rust-agent-daemon.md). Related baselines: [Process memory](../development/process-memory.md), [Rust backend migration plan](rust-backend-migration.md).

## 1. Goals and non-goals

**Goals:**

- Collapse per-tab Node supervisors into one lightweight, non-blocking Rust daemon (`mew-agent-daemon`).
- Pool official pinned ACP adapters (`claude-agent-acp`, `codex-acp`) by `(runtime, account/env)` key instead of spawning one adapter per tab.
- Preserve Mew's separation between server restarts and live agent sessions, plus Mew's existing memory safeguards (hibernation, display-form retention, read-only history).
- Reuse `mew-private-ipc-1` mutual HMAC-SHA256 authentication (`server/platform/common/ipc-auth.cjs`).

**Non-goals for Phase 1:**

- Rewriting Mew's Node policy stack (accounts, permissions, MCP/OAuth, skills, prompt guidance, full SQLite transcripts) in Rust.
- Rewriting vendor ACP adapters (`claude-agent-acp`, `codex-acp`) in Rust.
- Replacing `server/agentHost.ts` as the production default before parity and live-account gates pass.
- Windows Named Pipe transport in Phase 1 (POSIX Unix-domain sockets first; Windows parity scheduled in Phase 4).

## 2. Architecture

```text
Mew Server (Node.js)
  │  Policy: auth, env fingerprint, MCP/OAuth, skills, SQLite transcript
  │  Transport: single Unix socket + mew-private-ipc-1 HMAC-SHA256 auth
  ▼
mew-agent-daemon (native/agent-daemon, Rust)
  ├─ ipc_auth.rs   Mutual HMAC-SHA256 handshake (matches ipc-auth.cjs)
  ├─ protocol.rs   Bounded NDJSON reader and protocol types
  ├─ session.rs    Session registry, display ring buffer, monotonic permission handles
  ├─ pool.rs       Adapter pool map keyed by poolKey (runtime + account/env key)
  │                  ├─ Dedicated stdout reader thread per pool
  │                  ├─ Serialized stdin writer + monotonic JSON-RPC IDs
  │                  ├─ Own process group (setsid) + SIGTERM/SIGKILL reaper
  │                  └─ Crash isolation scoped to sessions in that pool
  └─ lib.rs        Daemon core, idle hibernation sweeper, client multiplexer
        │
        ├─ poolKey "claude:<acctA>" ── 1× claude-agent-acp (Node) ── N× claude CLI
        └─ poolKey "codex:<acctA>"  ── 1× codex-acp (Node)        ── 1× codex app-server
```

## 3. Wire protocol (post-auth NDJSON)

All messages are UTF-8 JSON lines bounded to 8 MiB (`MAX_LINE_BYTES`).

### Client requests

| `op` | Key fields | Behavior | Wakes adapter? |
| --- | --- | --- | --- |
| `status` | — | Daemon PID, active pools, and session summaries (never exposes `adapterEnv`) | Never |
| `list_sessions` | — | Summaries for all registered tabs | Never |
| `history` | `tabId`, `offset`, `limit` | Slice of bounded display-form ring buffer | Never |
| `subscribe` | optional `tabIds` | Subscribes connection to pushed `event` frames | Never |
| `open_session` | `tabId`, `poolKey`, `runtime`, `cwd`, `adapterCmd`, `adapterEnv`, `sessionId` | Registers tab; starts/reuses pool and calls `session/new` or `session/load` | Yes |
| `prompt` | `tabId`, `prompt` | Wakes hibernated session via `session/load`, forwards `session/prompt` | Yes |
| `cancel` | `tabId` | Sends `session/cancel` notification for that session only | Never |
| `resolve_permission` | `tabId`, `handle`, `optionId` | Validates single-use monotonic `(tabId, handle)` and replies to adapter | Never |
| `hibernate_session` | `tabId` | Refuses when busy or permission pending; marks `hibernated`; drains pool if zero active sessions | Never |
| `close_session` | `tabId` | Removes session, invalidates handles, sends best-effort `session/close`, drains empty pool | Never |
| `shutdown` | — | Drains all pools, terminates child groups, stops listener | Never |

### Daemon pushes

| `type` | Key fields | Meaning |
| --- | --- | --- |
| `event` | `tabId`, `event` | `session_update`, `permission_request`, `session_hibernated`, `adapter_exited`, `session_closed` |

### Key invariants

1. **Permission isolation:** Every adapter `session/request_permission` request receives a daemon-global monotonic `handle: u64` that never resets across wakes. A reply succeeds only if both `tabId` and `handle` match an open pending entry. Closing, hibernating, or losing a pool invalidates its handles immediately.
2. **Session ID validation:** A woken session rejects any `session/load` reply whose returned `sessionId` differs from the stored `sessionId`.
3. **No read-triggered wakes:** `status`, `list_sessions`, and `history` read only daemon memory and never start or resume an adapter.
4. **Pool draining and orphan cleanup:** Each adapter launches in a fresh process group (`setsid`). When a pool's active session count hits zero, the daemon sends `SIGTERM` to `-pgid`, waits up to a short grace period, escalates to `SIGKILL`, and calls `wait()`.
5. **No secret leakage:** `adapterEnv` is passed only to child spawn and is omitted from logs, `status`, `list_sessions`, and events.
6. **Key and socket hardening:** Reject symlink `.ipc-key`, enforce `0o600` on `.ipc-key` and Unix socket, and verify mutual HMAC-SHA256 using constant-time comparison.

## 4. Phased rollout plan

| Phase | Scope | Exit gate |
| --- | --- | --- |
| **Phase 1 (this task)** | `native/agent-daemon` core + `server/agent-daemon-client.ts` + Rust & Node integration tests + 20-tab stub measurement | `cargo test` passes, Node ↔ Rust HMAC + 20-tab pooling test passes, memory measured |
| **Phase 2** | Real `claude-agent-acp` / `codex-acp` multi-session verification (same-account concurrent turns, `session/load` wake, `claude-acp-background-tasks` tagged by `sessionId`, per-session teardown without killing siblings) | Zero cross-tab event/permission leaks; zero orphan CLI processes after hibernation |
| **Phase 3** | Opt-in server bridge (`MEW_AGENT_DAEMON_RUST=1`) behind `agentHost.ts` interface, injecting resolved env/MCP/settings from Node and mirroring events to SQLite transcript | Existing `agentAcp`/`agentHost`/`agentWs` suites pass; clean rollback to per-tab `agentHost` |
| **Phase 4** | Crash recovery journal on disk, pool sharding option (max `K` sessions per adapter), Windows Named Pipe transport, release packaging | Recovery replay tests pass; Linux/macOS/Windows CI checks pass |
| **Phase 5** | Default rollout for supported platforms after 20-tab PSS, latency p95, and soak verification | >= 50% reduction in Mew-layer PSS vs per-tab baseline with <= 5% latency regression |

## 5. Phase 1 verification record

Verified locally on 2026-12-22 on Linux (x86-64, Node `v24.16.0`, Rust `1.99.1`):

- `cargo test --offline --manifest-path native/agent-daemon/Cargo.toml`: **6 passed, 0 failed** (2 unit tests for RFC 4231 HMAC-SHA256 and `mew-private-ipc-1` proof format; 4 integration tests covering invalid HMAC rejection, 20 concurrent tabs sharing 1 adapter + drain on hibernate + non-waking read-only `status`/`history` + `session/load` wake, cross-pool crash isolation + single-use permission handle isolation across duplicate adapter IDs, and mismatched `sessionId` rejection on `session/load`).
- `cargo build --release --offline --manifest-path native/agent-daemon/Cargo.toml`: succeeded, producing a **628 KB** `native/agent-daemon/target/release/mew-agent-daemon` binary.
- `node --test server/agent-daemon-client.test.ts`: **1 passed, 0 failed** (130 ms test body). Authenticated against the compiled release daemon via `server/platform/common/ipc-auth.cjs`, opened 20 concurrent sessions over 1 shared stub adapter, delivered 20 `session_update` events, drained on last hibernation, confirmed `history` did not wake the adapter, and woke a session with `session/load`.
  - Sampled Linux `smaps_rollup` with 20 active stub tabs:
    - `mew-agent-daemon`: **3.16 MiB RSS / 1.18 MiB PSS**
    - Shared stub adapter (1 process for 20 tabs): **46.94 MiB RSS / 14.10 MiB PSS**
  - **Evidence boundary:** These measurements use a minimal Node stub adapter and exclude real `claude-agent-acp`/`codex-acp` adapters, provider CLIs, Mew server, browser, and live account workloads.

Not run in Phase 1: `npm run build` (excluded to avoid building unrelated uncommitted UI changes present in the checkout), live provider sessions, and Mew server restart/lifecycle operations.
