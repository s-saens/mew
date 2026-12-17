---
title: "Scheduled messages hold queue slots; usage limits schedule a continuation"
description: "Scheduled agent messages occupy reorderable slots in the tab's work queue, so later messages wait for them. A usage-limit failure with a named reset time schedules a continuation at the front of the queue instead of holding the queue until the user sends again."
created: "2026-12-17"
updated: "2026-12-17"
status: accepted
---

## Context

Scheduled messages ([ADR 0091](../history/decisions/0091-mew-agent-tab-scheduled-prompts.md)) were kept apart from the work queue and appended to it only at their send time. A message sent while a schedule was pending started at once, so "do K at 5 PM, then Q" could not be expressed.

When a subscription usage limit stopped a turn, Codex's `usageLimitExceeded` error ("You've hit your usage limit … try again at 5:20 PM") did not match the quota pattern. The queue kept going and each queued message failed against the same limit. Where the limit was recognized, the queue stayed held until the user sent a new message.

## Decision

- Each pending schedule of a tab holds a `scheduled` slot in the agent host's queue. Nothing behind a slot runs until the server sends that message at its time; the message then runs in the slot's position. Slots can be dragged like other queue items, so a message moved above a slot runs as soon as the agent is free.
- The schedule file stays the durable source. The server's timer sends the message with its schedule ID, rereads the file at least once a minute, and tells a running host to resync after creating, editing or cancelling a schedule. A host rebuilds slots from the file when its session starts. Removing a slot cancels the schedule.
- Codex's `usageLimitExceeded`, "hit your (usage) limit", "N-hour limit reached" and "weekly limit reached" count as `quota_exhausted`. A Claude-style limit line that ends an answer is treated the same way.
- When a quota failure names a reset time (a clock time, a date and time, a relative duration, or Claude's epoch suffix), the host schedules a continuation message one minute after that time at the front of the queue. Queued messages follow it. Without a reset time the previous manual hold remains.

## Alternatives

- Keeping schedules in the host's memory only would lose them when the host or machine restarts. Moving the timer into each host would need one supervisor per pending schedule. The file plus slot mirror keeps durability with a small sync.
- Holding the queue and asking the user to resend remains the fallback, but it requires someone to be present when the limit resets.

## Consequences

- An idle tab with a pending schedule now queues new messages behind it, including `/clear`. Users reorder to send sooner.
- Host-added continuations are picked up by the server within a minute. Clock times without a time zone are read in the server's local time; a named zone such as `(Asia/Seoul)` is ignored.
- The server and hosts write the schedule file without a lock. Lost updates are possible only when both write in the same few milliseconds.
