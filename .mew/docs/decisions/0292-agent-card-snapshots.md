---
title: "Read live agent session cards before opening conversations"
description: "Adds a batch of read-only supervisor snapshots to the agent session grid. Preserves independent saved previews, idle shutdown, and conversation authority."
created: "2026-12-25"
updated: "2026-12-25"
status: "accepted"
extends:
  - 0141-agent-tab-history-previews.md
  - 0291-agent-session-grid.md
---

## Context

After a reload, the [grid](0291-agent-session-grid.md) reconnects the last active conversation. Other cards relied on [saved transcript previews](0141-agent-tab-history-previews.md). A delayed or missing read could leave a card empty until the user opened it. Saved text also cannot report current approvals or background work.

## Decision

Read compact snapshots from existing supervisors in a single account-scoped batch as soon as the grid has a confirmed tab list. Refresh active cards while the grid is visible. Continue preparing saved previews independently. A synchronized conversation supplies its own card.

## Alternatives and rationale

Opening every conversation would start absent runtimes and keep idle sessions attached. Increasing transcript concurrency would add workers without retrieving current status. A one-shot supervisor read supplies the latest exchange and status while retaining the idle lifecycle and the existing transcript limits.

## Consequences

The visible grid incurs periodic requests. Older supervisors need a short history subscription, so the browser skips periodic reads of idle legacy sessions. The [storage contract](../development/conversation-storage.md#saved-previews-for-unopened-tabs) defines access checks, deadlines, and fallback behavior. Snapshots are for display only. The running server must load the new route before clients can retrieve them.
