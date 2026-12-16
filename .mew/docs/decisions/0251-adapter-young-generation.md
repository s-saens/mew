---
title: "Adapter young generation"
description: "Starts agent supervisors and the pinned Node ACP adapters (Claude, Codex) with a 4 MB V8 semispace through NODE_OPTIONS and a preload that removes the flag before the adapter starts children, so runtime CLIs, tools, and user builds keep Node's defaults. Records measurements and limits."
created: "2026-12-16"
updated: "2026-12-16"
status: adopted
---

## Background

Each Claude or Codex agent tab runs the pinned `@agentclientprotocol` adapter as its own Node process. Mew cannot change the adapter code or the npm shim that starts it, and `AgentSession` launches the shim as the command. Node reads V8 heap flags only at startup, from the command line or `NODE_OPTIONS`, and child processes inherit `NODE_OPTIONS`. The adapters start the runtime CLI, which runs tools and user builds that must keep Node's defaults.

## Decision

- When the spawn command is the `claude-agent-acp` or `codex-acp` shim, `AgentSession` appends `--max-semi-space-size=4` and `--import=server/adapter-heap-preload.mjs` to the adapter's `NODE_OPTIONS`.
- The preload removes both tokens from `process.env.NODE_OPTIONS` before adapter code runs, keeping the user's own options and the Claude background-task preload's own self-removal.
- The server starts every agent supervisor with the same two tokens. The supervisor's command line is unchanged, so process discovery still finds the script in its usual position, and the preload keeps the cap from reaching the adapter or CLI the supervisor starts.
- Other runtimes and overridden adapter commands are unchanged, because their command may not be Node.

## Alternatives

- **Start `node <flag> <adapter script>` instead of the shim.** Rejected: launch, installation checks, and update-process discovery identify adapters by the shim or script position, including on Windows.
- **Pass the flag through `NODE_OPTIONS` alone.** Rejected: every descendant would inherit it.

## Rationale and Impact

Idle RSS on Linux, Node 24.16: Claude adapter 112 MB, 104 MB with a 4 MB semispace; Codex adapter 101 MB, 93 MB. An import-only supervisor showed no difference; supervisors and adapters grow their young generation under streaming load, where the cap saves more. That was not measured.

Limits:

- Adapters started before this change keep their settings until restarted.
- An identical `--max-semi-space-size=4` token in the user's own `NODE_OPTIONS` is also removed for descendants.

## Decision notes

Applies [ADR 0249](0249-bundled-server-and-young-generation.md)'s semispace cap to agent supervisors, which that record deferred, and to the third-party adapters.
