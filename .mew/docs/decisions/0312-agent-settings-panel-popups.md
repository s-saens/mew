---
title: "0312 — Open agent settings inside their panel"
description: "Opens agent guidance, Skills, MCP, and external connections as popups inside the agent panel instead of above the whole app, with a layout that follows the panel's width."
created: "2027-01-02"
status: accepted
---

## Context

Agent guidance, Skills, and MCP opened above the whole app even though their buttons belong to one agent panel. The editor and other panels were blocked while the owner checked a skill or connected a service.

## Decision

- Open these screens as panel popups in the agent panel that holds their button. Other panels stay usable.
- Share one component for the portal, backdrop, focus, and dismissal instead of repeating them in each screen.
- Use the popup's width to choose between a list beside its details and one screen at a time.
- Ask to close when the panel changes to another conversation or screen, and keep the unsaved-draft confirmation.

## Alternatives

- **Keep app popups and change their size.** They would still block the rest of the workspace.
- **Make each screen a dock panel, like Settings.** These are short tasks tied to one agent panel, and extra panels would need their own layout state.

## Consequences

Each open agent panel can show its own popup. Esc pressed in another panel does not close it. Opening a conversation from outside the panel can unmount a popup opened from the session list without its draft confirmation, because the two views have separate settings buttons.
