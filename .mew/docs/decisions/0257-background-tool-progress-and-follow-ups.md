---
title: "Track background tools and runtime follow-ups across ACP adapters"
description: "Extends Claude task reporting with ACP tool tracking, progress fields and inferred follow-up turns. Explains queue boundaries and the limits of automatic continuation."
created: "2026-12-16"
updated: "2026-12-16"
status: adopted
---

## Context

[ADR 0238](0238-claude-background-task-reporting.md) covers the Claude task registry. Other adapters may stream tool updates or replies between prompts without reporting a registry or a session state. Treating every prompt boundary as the end of all tools can hide live commands and allow idle shutdown.

## Decision

Prefer runtime task snapshots. Until one arrives, infer concurrent work from ACP tool calls. Preserve open Antigravity commands across a clean turn boundary with the optional `activeBackgroundToolIds` field on `turn_end`. Show available progress in session metadata.

Accept a runtime follow-up as soon as the previous turn ends. When the adapter streams an answer without a run state, group it into a turn until 2.5 seconds of silence. An explicit running signal takes over until idle. See the [session contract](../development/agent-sessions.md).

## Alternatives and consequences

Sending a synthetic prompt after each completion could duplicate a runtime reply or restart unrelated work. Mew instead asks agents to collect required results in the current turn. A terminal tool update alone closes the task. Adapters that stop streaming between prompts cannot wake Mew this way.

The quiet window keeps queued messages moving even if a command stays open. Long pauses can split a reply into multiple bubbles. Tracking ends when the adapter exits.
