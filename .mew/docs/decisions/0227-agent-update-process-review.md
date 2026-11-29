---
title: "Review running agent processes before an update"
description: "Extends ADR 0022 with confirmation to stop processes using the selected agent installation before continuing its individual update."
created: "2026-11-29"
updated: "2026-11-29"
---

# Review running agent processes before an update

Status: Accepted.

## Context

An individual agent update could stop with a message that the agent was running. The operator needed to identify the blocking processes outside Mew. A host can also run several installations of the same CLI.

## Decision

Keep the idle check from [ADR 0022](0022-update-terminal-sessions.md). Let the operator review processes using the selected installation, confirm their termination, and continue the update from either the runtime picker or the Updates screen. Bind confirmation to the processes reviewed. Ask again when a new or replaced process would need to stop.

## Alternatives and consequences

A plain refusal leaves the operator to match processes manually. Automatic termination risks interrupting active work before the operator knows which sessions will end. Showing a label and PID lets the operator finish work or authorize termination. The server must verify process identity at confirmation and check again before the update can run. [Update contract](../features/appearance-accounts-operations/application-updates-and-operations.md#agent-process-review)
