---
title: "0268 — Compact ACP guidance with scoped reading"
description: "Records why Mew sends a short per-request index and keeps detailed instructions in a private turn file. Covers revision reuse, request isolation, fallback and token accounting."
created: "2026-12-17"
updated: "2026-12-17"
status: accepted
---

## Context

Repeating account defaults, project paths, recorder instructions and the full skill catalog consumes input tokens even when the task needs only a few rules. Queued requests must still use the settings and skill inventory in effect when execution starts.

## Decision

Keep immediate preferences and operating limits in the ACP context. Resolve the full instructions once per turn and expose required reading by line range in a private file. Use a content revision to allow reuse of previously read ranges. Give simultaneous turns separate files and keep the same file through retries. Fall back to full inline delivery on write failure. The [guidance contract](../development/agent-guidance.md#context-delivery-and-session-pinning) owns the details.

## Alternatives and rationale

Sending instructions only on the first turn depends on retained history and misses later edits. Truncation can drop exceptions and custom rules. A single mutable file can change under a running request. Scoped reading keeps the original rules available and lets the agent skip unrelated sections.

## Consequences

Direct prompt size falls. Total input still depends on which sections the runtime reads, what it retains and the cost of tool calls. Local file access is required for compact delivery. A provider can fail to read a file or ignore guidance. A process crash may interrupt cleanup. The [local measurement](../work/project-agent-context.md#compact-guidance) covers prompt size and simulated ACP sessions.
