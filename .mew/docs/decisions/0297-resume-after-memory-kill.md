---
title: "Resume agent work after a kernel memory kill"
description: "Why a supervisor keeps its session and continues the interrupted turn once when the kernel kills the adapter for memory, instead of saving an error and closing."
created: "2026-12-26"
updated: "2026-12-26"
status: "accepted"
applicationStatus: "Implemented and tested locally on 2026-12-26. Supervisors started before this change keep the earlier behavior."
partiallySupersedes:
  - ../history/decisions/0192-mew-agent-memory-auto-resume.md
---

## Context

[ADR 0192](../history/decisions/0192-mew-agent-memory-auto-resume.md) resumes work after Mew itself pauses for low memory. It left out the case where the kernel kills the adapter. On 2026-12-26 two agents hit the same shortage. Both supervisors detected it and announced automatic continuation. The kernel then killed one adapter before its cancellation finished. That supervisor saved an error and closed, which also discarded the continuation and the queue. Only the other agent resumed.

## Decision

A memory kill no longer closes the session. The supervisor stays outside the killed scope, so it still holds the conversation, the queue, and the continuation.

1. The supervisor treats the session as hibernated. The existing wake path starts a new adapter and reloads the conversation.
2. The interrupted turn ends as `cancelled`. The continuation and the queue wait for the same recovery headroom as an ordinary pause.
3. If the continuation is itself killed for memory, it is not started again. The session and its queue remain available.
4. `SIGKILL` counts as a memory kill only while Mew has paused the session for memory, or if the `oom_kill` count of `mew-agents.slice` rose since the adapter started. Any other `SIGKILL` closes the session as before.

## Alternatives

- **Save the continuation to disk and start a new supervisor.** This needs a second restore path and would also have to save the queue. The supervisor survives the kill, so neither is necessary.
- **Continue without a limit.** Work that needs more memory than the machine has would be killed and restarted forever, and could end other agents each time.
- **Treat every `SIGKILL` as a memory kill.** This would restart an agent that a person ended on purpose.

## Consequences

Background tasks of the killed adapter are lost, and the conversation says how many. Runtimes that cannot reload a conversation still close with the error. A kill during login, session loading, or a settings change also closes the session.

[Memory Protection Operations](../../../docs/operations/agent-memory.md) owns the current contract.
