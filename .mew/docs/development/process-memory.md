---
title: "Process memory"
description: "Resident-memory contract for Mew's server, agent supervisors, ACP adapters, and stdio MCP relays: which process runs which code form, the measurement method, current measurements, and links to the decisions that reduced each cost."
created: "2026-12-16"
updated: "2026-12-16"
---

Mew's memory use grows with agent tabs, because each tab runs several processes. This page owns the per-process inventory and how to measure it. Kernel limits for agent children follow [Memory Protection](agent-sessions.md#memory-protection).

## Processes per agent tab

| Process | Code form | Owner |
| --- | --- | --- |
| Supervisor (`agentHost`) | `server/agentHost.bundle.mjs` when current, else TypeScript source | [ADR 0239](../decisions/0239-bundled-agent-host.md) |
| ACP adapter (Claude, Codex) | Third-party JavaScript under `node_modules` | [Runtime registry](agent-sessions.md) |
| Built-in stdio MCP relay, one per binding | `native/mcp-relay/mew-mcp-relay` when built, else `server/mcp-line-relay.mjs` | [ADR 0248](../decisions/0248-native-mcp-line-relay.md) |
| Provider CLI (`claude`, `codex`) | Provider binary; outside Mew's control | — |

Node runs TypeScript files by stripping types, which costs about 27 MB per process on Node 24 before any Mew code runs. Prefer plain JavaScript or a bundle for any process that Mew starts once per session.

## Measuring

Measure an idle process with stdin held open, after it has settled, on the same machine for every compared variant:

```bash
exec 3< <(sleep 600); node server/mcp-line-relay.mjs /missing.sock <&3 & sleep 2; grep VmRSS /proc/$!/status; kill $!
```

Repeat each measurement at least twice. Record the platform and Node version with the result.

## Current measurements

Linux (WSL2), Node 24.16, idle:

| Process | Before | After |
| --- | --- | --- |
| Bare `node` | 43 MB | — |
| Built-in MCP relay | 70 MB (TypeScript) | 49 MB (script), 2 MB (Rust) |
| Supervisor, stub adapter (ADR 0239) | 130 MB (source) | 91 MB (bundle) |
