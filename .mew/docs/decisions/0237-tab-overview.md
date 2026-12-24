---
title: "Panel-Covering Tab Overview"
description: "Adopts a shared tab-bar button that covers its panel with numbered, reorderable rows for every editor, agent, terminal, and memo tab, adding agent question and answer excerpts with answer-bubble status dots. Records the host, layering, and data-source choices."
created: "2026-12-10"
updated: "2026-12-10"
status: partially-superseded
partiallySupersededBy:
  - 0291-agent-session-grid.md
---

[ADR 0291](0291-agent-session-grid.md) replaces agent tabs and their overview rows with a session grid. The overview remains for editor, terminal, and memo tabs.

## Background

Horizontal tab bars show only the tabs that fit, and agent tab names rarely reveal where each conversation stands. The user asked for a button at the left edge of every tab bar that covers the panel, tab bar included, and lists all tabs like the agent runtime picker, with agent tabs adding the latest question, the end of the latest answer, and the answer bubble's status color.

## Decision

Tab bars place the shared `TabOverview` button outside `TabScrollArea`, right of the panel handle. The overview portals into its Dock panel (or an explicit `data-tab-overview-host`) instead of rendering inside the tab bar. While it is open, CSS raises the non-floating Dock panel above sibling bodies.

Agent rows reuse the existing answer-bubble state colors. Opened sessions publish their current items to a ref map without re-rendering the panel; tabs not opened in this view fold the saved history preview the panel already prefetches. No new API or agent connection is added.

## Alternatives

- **Render inside the tab bar and rely on its positioned ancestor.** Rejected: agent tab bars are positioned, unfocused editor bars are dimmed, and floating panels treat tab-bar presses as window drags.
- **Portal to the Dock host with copied panel geometry.** Rejected: it would duplicate desktop, maximized, floating, and mobile visibility rules.
- **Push live summaries through panel state.** Rejected: streaming answers would re-render the whole agent panel on every chunk.
- **Hide portaled bodies while the overview is open.** Rejected: it would toggle session activity and focus behavior that the picker path already owns.

## Rationale and Impact

One component gives every tab bar the same placement, keyboard, reorder, and dismissal behavior. Status dots stay consistent with conversation bubbles because they share one color table. Live answer text in an open overview refreshes when the panel next re-renders, such as on a status change, rather than on every streamed chunk.

The [tab overview contract](../development/ui-workspace-layout.md#tab-overview) owns current behavior.
