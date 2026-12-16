---
title: "Idle adapter hibernation"
description: "Stops a quiet agent session's ACP adapter, runtime CLI, and MCP relays after 20 minutes even while a window is attached, keeps the supervisor, conversation, and controls, and restarts with session/load and the window's model, effort, and mode on the next ACP request. Records conditions, the MEW_AGENT_HIBERNATE_MS setting, alternatives, and limits."
created: "2026-12-16"
updated: "2026-12-16"
status: adopted
---

## Background

An agent tab keeps its supervisor, ACP adapter, runtime CLI, and MCP relays alive as long as a browser window is attached, even when nobody has used it for hours. On the author's machine the adapter and CLI alone held about 100 MB and 180 MB per Claude tab. The supervisor already holds the conversation and every control the window shows, and the provider keeps the conversation for `session/load`.

## Decision

- After 20 minutes without work, `AgentSession` stops the adapter process group, which ends the CLI and its MCP relays. The supervisor, its transcript, queue, controls, and window connections stay.
- It hibernates only when the runtime supports `session/load`, a session exists, and nothing would be lost: no prompt, CLI task, queue item, permission or elicitation request, background task, follow-up turn, capacity retry, memory hold, authentication, session load, or pending setting change.
- The next prompt, `/clear`, session load, provider session listing, or model, effort, or mode change restarts the adapter, initializes it, loads the current session with the current MCP bindings, discards the adapter's replay, and applies the window's model, effort, and mode. A Codex `/clear` replaces the adapter anyway and skips the reload.
- A wake first waits for the stop to finish and refuses to start while the previous process group is alive, so one adapter runs at a time. Authentication and its retry also wake the adapter, without reloading the session.
- If waking fails, the session stays hibernated and the request reports the error; the next request retries. A wake fails when the adapter exits during startup or `session/load`, or the load takes longer than 120 seconds.
- `MEW_AGENT_HIBERNATE_MS` sets the delay in milliseconds for new supervisors; `0` turns hibernation off.

## Alternatives

- **Dispose the whole session, as the detached-window shutdown does.** Rejected: the window would lose its live connection, queue, and controls.
- **Keep the adapter and stop only the CLI.** Rejected: the adapters own the CLI and offer no ACP operation to release it.
- **Hibernate after the existing 30 minutes.** Rejected in favor of 20 minutes, below the detached-window shutdown, so an attached tab releases memory sooner. The value is a judgment call; the setting adjusts it.

## Rationale and Impact

An idle attached Claude tab releases the adapter, CLI, and relays: about 280 MB on the author's machine, leaving the supervisor.

Limits:

- The first prompt after hibernation waits for the adapter to start and the provider to load the conversation, which grows with conversation length.
- Runtime state that `session/load` does not restore, such as a CLI's in-memory caches, is lost.
- No real provider account was used to verify waking; `agentAcp.test.ts` covers it with a stub adapter.

## Decision notes

Narrows the 30-minute idle shutdown in [Agent sessions](../development/agent-sessions.md), which applies only after every window detaches.
