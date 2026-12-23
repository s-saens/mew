---
title: "0288. Shared Rust agent daemon with pooled ACP adapters"
description: "Proposes a shared Rust agent daemon that multiplexes tabs over a single authenticated IPC socket and pools ACP adapters per runtime and account/environment key. Keeps policy, auth, MCP, and SQLite ownership in Node during Phase 1 opt-in rollout; extends ADR 0259 and ADR 0262."
created: "2026-12-22"
updated: "2026-12-22"
status: "proposed"
extends:
  - 0259-incremental-rust-backend.md
  - 0262-history-and-supervisor-trials.md
---

## Context

Mew currently launches one Node supervisor (`agentHost`) and one Node ACP adapter (`claude-agent-acp` or `codex-acp`) per active Claude or Codex tab, plus the provider CLI ([Process memory](../development/process-memory.md)). At 20 concurrently active tabs on the same account, the supervisor and adapter layers alone add roughly 2.2 GiB PSS on top of the provider CLIs.

The installed official adapters already support multiple sessions over a single stdio connection (`this.sessions` in `claude-agent-acp` 0.65.0; `activeSessions` over one `codex app-server` in `codex-acp` 1.6.0). However, both read configuration and credentials from `process.env`, and Mew currently relies on per-tab process-group termination for hibernation ([ADR 0252](0252-idle-adapter-hibernation.md)), cancellation, and crash isolation.

[ADR 0262](0262-history-and-supervisor-trials.md) kept production session ownership in Node because the isolated supervisor trial lacked authenticated IPC, durable recovery, policy handling, and lifecycle parity. Rewriting all ~14,900 lines of Mew's shared TypeScript supervisor graph in Rust would duplicate account, access-policy, MCP, OAuth, skill, and SQLite logic that the server already owns.

## Decision

Introduce an **opt-in Phase 1 shared Rust agent daemon** (`native/agent-daemon`, binary `mew-agent-daemon`) and a paired Node client (`server/agent-daemon-client.ts`) with a narrow responsibility split:

- **Rust daemon owns transport and process mechanics:**
  - Single private Unix-domain socket authenticated with the existing `mew-private-ipc-1` mutual HMAC-SHA256 handshake (`server/platform/common/ipc-auth.cjs`).
  - Tab-multiplexed NDJSON framing with strict line-size bounds and per-client writer queues.
  - Session registry (`tabId` -> state, pool key, ACP `sessionId`, monotonic single-use permission handles, bounded display-event ring buffer).
  - Shared ACP adapter pool keyed by `poolKey` (for example `(runtime, account/env fingerprint)`). One adapter process per active `poolKey` runs in its own process group (`setsid`), completes `initialize` once, and multiplexes concurrent `session/new`, `session/load`, `session/prompt`, `session/cancel`, `session/update`, and `session/request_permission` messages using monotonic daemon-assigned JSON-RPC IDs.
  - Per-session idle hibernation and automatic pool draining: when all sessions in a pool hibernate or close, the daemon terminates and reaps the adapter process group.
  - Read-only inspection contract: `status`, `list_sessions`, and `history` never wake a hibernated session or spawn an adapter.
  - Per-pool crash isolation: unexpected exit of one adapter pool notifies only the tabs bound to that pool; other pools and the daemon stay live.
- **Node server retains policy and persistence:** account/auth resolution, access policies, MCP/OAuth setup, skill injection, prompt guidance, full SQLite transcripts, and UI formatting stay in Node.
- **Adapters remain the official pinned Node packages:** Mew does not fork or reimplement `claude-agent-acp` or `codex-acp` in Rust.
- **Production default is unchanged in Phase 1:** `server/agentHost.ts` continues to own live sessions until subsequent phases pass parity, crash-isolation, and 20-tab workload gates.

## Alternatives

- **Full Rust rewrite of `agentHost` and `agentAcp`.** Rejected for now: duplicates ~14,900 lines shared with `server/` and splits policy maintenance across two languages.
- **Rewrite `claude-agent-acp` / `codex-acp` in Rust.** Rejected: both wrap fast-moving vendor SDK/app-server protocols (8,074 lines in `claude-agent-acp` dist JS; 32,929 lines bundled in `codex-acp`). Upstream maintenance would fall entirely on Mew.
- **Go daemon.** Rejected: Mew already builds and ships Rust crates under `native/` (`mcp-relay`, `shared-mcp-relay`, `history-parser`). Adding Go would introduce a third language toolchain with no material RAM or latency win.
- **Rattle daemon.** Rejected: Anthropic's December 2026 release is an unmaintained x86-64 Linux research preview without production ecosystem support.
- **Node-only shared daemon.** Viable fallback and lower rewrite cost; kept open if Phase 2/3 parity work shows the IPC boundary between Node policy and the Rust daemon is too wide.

## Rationale and Impact

Separating mechanics (Rust) from policy (Node) captures most of the 20-tab memory win while avoiding dual-language policy drift:

- For 20 active same-account Claude tabs, pooling supervisors (20 -> 1 Rust daemon) and official adapters (20 -> 1 Node adapter) cuts Mew's layer from roughly 2.2 GiB PSS to roughly 75–125 MiB PSS (provider CLIs remain separate).
- For Codex, pooling `codex-acp` also shares a single `codex app-server` per pool key.
- Multi-threaded pool readers prevent a single slow or large session stream from stalling other tabs or control requests.
- Trade-offs: a shared adapter pool expands crash blast radius within the same `(runtime, account/env)` key; process-group termination can no longer hibernate a single tab while siblings stay active in the same pool, so Phase 3 must verify per-session teardown (`session/close` / `query.close()` / `threadUnsubscribe`) and orphan child reaping before enabling production traffic.

## Decision notes

- Phase 1 implementation details, protocol schema, rollout phases, and verification measurements live in [Shared Rust agent daemon plan](../work/shared-rust-agent-daemon.md).
- Production switching requires a separate accepted ADR after Phase 2–4 verification gates pass.
