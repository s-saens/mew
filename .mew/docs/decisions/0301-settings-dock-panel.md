---
title: "Desktop Settings as a dock panel"
description: "Opens the full Settings screen as a dock panel on desktop, with its placement in the saved layout and its open state unsaved, and keeps a full-screen popup on phones."
created: "2026-12-28"
updated: "2026-12-28"
status: accepted
applicationStatus: "Applied to source; app not rebuilt or restarted"
---

# Desktop Settings as a dock panel

## Context

Settings covered the app as a modal popup. Users could not see a theme, font, or Dock change in the workspace while choosing it. The user asked on 2026-12-28 for the full Settings screen to be a panel instead of a popup, and for phones to keep full-screen popups.

## Decision

- Add a `settings` dock kind and render the existing settings component in it on desktop. It docks, moves, resizes, and maximizes like other panels.
- Save its position and size with the dock layout. Do not save whether it is open, and leave it out of the Dock, the mobile panel stack, and layout presets.
- Choose one or two columns from the panel's own width.
- Keep the popup on phones and where no project workspace is open, because no dock host exists there.

## Alternatives and rationale

A full workspace panel ID would add Settings to the Dock icons, mobile swipe order, presets, and saved open state. Settings is opened occasionally from the menu or `Ctrl+,`, so those entries would add controls without a use. A floating window would keep Settings above the work it changes.

## Consequences

Opening Settings beside several panels narrows them until it closes. Esc no longer closes Settings on desktop. An older client that reads a layout containing the `settings` group drops the group and keeps the other panels.
