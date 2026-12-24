---
title: "Show agent sessions as a grid instead of tabs"
description: "Replaces the agent tab bar with a numbered grid of session cards, a conversation popup, and a floating composer. Moves History to the new-session popup and lets agents write session titles through an MCP tool."
created: "2026-12-24"
updated: "2026-12-24"
status: "accepted"
partiallySupersedes:
  - 0169-on-demand-history-previews.md
  - 0237-tab-overview.md
  - 0242-agent-tabs-open-default-runtime.md
extends:
  - 0245-restore-new-agent-tab-runtime-picker.md
  - 0258-history-across-runtimes.md
---

## Context

Agent tabs showed one conversation at a time. The [tab overview](0237-tab-overview.md) listed the others with their latest question and answer, but it had to be opened first and covered the conversation. Tab names repeated the runtime or the first question and rarely described the current work. The user asked to remove agent tabs and make the overview the main view.

## Decision

The agent panel shows each session as a numbered card. Opening a card shows its conversation in a popup over the grid. A button on the card opens only the composer, so the user can write to one session while watching the rest. `+` opens the existing runtime picker in a popup.

History moves from the conversation toolbar to the new-session popup. A past session opens as another card instead of replacing the current conversation. Switching a session to another conversation, **New conversation** in History, and **Refresh current conversation** leave the interface. **Clear conversation** stays.

Agents name their own sessions with the `set_session_title` MCP tool once per reply. A name typed by the user takes precedence.

Sessions remain entries of the account tab ledger, and hidden conversations stay mounted and connected. The [session grid contract](../development/agent-session-grid.md) owns the current behavior.

## Alternatives

- **Keep tabs and open the overview by default.** This leaves two ways to switch sessions and spends a row on names that the cards already show.
- **Add a separate session store.** The ledger already synchronizes order, names, runtimes, and session pointers across devices. Another store would need migration and conflict handling.
- **Derive titles from the answer text.** The first line of an answer often describes a step rather than the conversation, and a separate summary request would cost another model call.
- **Ask agents to print a title marker in the answer.** Clients would have to remove it from streamed text and saved transcripts, and external CLIs would show it.
- **Keep several agent dock groups.** Each group would hold part of the sessions, so card numbers and the grid would no longer cover the project.

## Rationale

A grid shows the state of all sessions without an extra step. Reusing the ledger, the saved previews, and the mounted conversation view limits the change to presentation. An MCP tool gives the server the session identity from its connection, so the agent cannot name another session.

## Consequences

- Reading a conversation takes one press more than selecting a tab did.
- Each reply makes one extra tool call. Runtimes without MCP tools and sessions outside the workspace root keep the automatic name.
- Running servers must restart before agents receive the tool.
- Saved layouts with split agent groups merge into one group. Two agent conversations can no longer be shown side by side.
- An empty agent panel no longer creates a session. This replaces that part of [ADR 0242](0242-agent-tabs-open-default-runtime.md).
- The browser no longer requests previews of history results, which ends the behavior in [ADR 0169](0169-on-demand-history-previews.md). The server keeps accepting `list_sessions`, `preview_session`, and `load_session` for older clients.
- The shared tab overview remains for editor, terminal, and memo tabs.
