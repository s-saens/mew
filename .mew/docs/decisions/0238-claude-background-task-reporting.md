---
title: "Claude Background Task Reporting Through an Adapter Preload"
description: "Adopts a Mew-owned NODE_OPTIONS preload for the pinned Claude ACP adapter that forwards the SDK's background task set and run state as `_mew/*` extension notifications. Mew lists running tasks, mirrors runtime-started follow-up turns as busy turns, delays idle shutdown, and confirms before user actions that end the runtime."
created: "2026-12-10"
updated: "2026-12-10"
---

## Status

Adopted.

## Background

Claude Code can run shell commands, subagents, and monitors in the background. When one finishes, the SDK wakes the model and starts a follow-up turn on its own. The pinned `@agentclientprotocol/claude-agent-acp` 0.65.0 adapter streams that follow-up's output between turns but keeps the task lifecycle internal: `background_tasks_changed` and `session_state_changed` never reach the ACP client.

Mew therefore could not show running background work, treated a self-started follow-up as idle, could dispatch queued prompts into it, and could end the runtime through idle shutdown, `새 대화`, or tab close without warning. A killed runtime takes its background tasks with it.

## Decision

`AgentSession` starts the Claude adapter with `NODE_OPTIONS=--import=<server/claude-acp-background-tasks.mjs>`. The preload:

- Runs only when the process entry resolves to `claude-agent-acp/dist/index.js` without `--cli`, and removes itself from `NODE_OPTIONS` so the SDK's Claude CLI child does not inherit it.
- Wraps `ClaudeAcpAgent.prototype.ensureConsumer`, where the adapter starts draining `session.query`, and observes each SDK message without changing it.
- Forwards `background_tasks_changed` as `_mew/background_tasks` (full set, replace semantics) and `session_state_changed` as `_mew/session_state`.
- Turns any adapter shape mismatch or reporting failure into a disabled feature, never a failed launch.

Mew validates both notifications. Current-session tasks appear in `SessionMeta.backgroundTasks`. A `running` state without a Mew prompt becomes a follow-up turn that sets `busy`, emits `turn_start`/`turn_end`, and holds the FIFO queue. Any live task blocks idle shutdown. The UI lists tasks above the queue and confirms tab close and `새 대화` while tasks run.

## Alternatives

- **Send Mew's own follow-up prompt when a task ends.** Rejected: the SDK already wakes the model, so a second prompt would duplicate the follow-up.
- **Infer tasks from `tool_call` input (`run_in_background`) and result text.** Rejected: the result text has no stable contract and offers no completion signal.
- **Wrap the adapter with a Mew entry script that re-implements `index.js`.** Rejected: it would duplicate the adapter's environment and shutdown setup and break the managed-connector and `--cli` paths.
- **Patch or fork the installed adapter package.** Rejected: it conflicts with the pinned bundled and managed installs ([ADR 0034](../history/decisions/0034-mew-agent-panel-acp-reintroduction.md)).

## Rationale and Impact

The preload reads only the SDK's documented level signals and leaves the adapter's turn handling untouched. Tests check that the pinned adapter still exposes `ensureConsumer`, so a connector upgrade that removes it fails CI rather than silently disabling the feature.

Limits:

- Only the Claude runtime reports tasks; Codex and other runtimes are unchanged.
- The task set is per process. A runtime restart or OS memory kill ends the tasks, and the exit error states how many were running.
- Elapsed time uses the server's start time and the browser clock, so clock skew offsets the display.
- A follow-up that starts in the gap between a Mew prompt's last update and its completion still streams, but it is not marked busy.

The [session contract](../development/agent-sessions.md#runtime-background-tasks-and-follow-up-turns) owns current behavior.
