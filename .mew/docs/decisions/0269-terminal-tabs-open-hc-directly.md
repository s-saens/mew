---
title: "0269 — Open terminal tabs on hc without a backend picker"
description: "Records why new terminal tabs open herdr-core directly, install it on demand or fall back to the system shell, and show only position and close controls. Partially supersedes ADR 0170's per-tab picker."
created: "2026-12-17"
updated: "2026-12-17"
status: accepted
partiallySupersedes:
  - 0170-terminal-backends.md
---

## Context

[ADR 0235](0235-herdr-core-and-command-history.md) made herdr-core (`hc`) the default, but every new terminal still passed through the per-tab backend picker from [ADR 0170](0170-terminal-backends.md). Terminal tabs also showed the backend name and an identical terminal icon, while agent tabs show only their position and close button.

## Decision

- `+`, the new-tab shortcuts, and opening an empty terminal panel create an `hc` tab immediately. A missing but installable hc is installed first; a host without hc opens the system shell.
- Closing the last terminal tab closes the terminal panel, so an empty panel does not create a new tab by itself. Terminal swipes wrap like agent swipes.
- Terminal tabs hide default backend names and the runtime icon. They show the position and close button; a user-assigned name still appears.

## Alternatives and rationale

Keeping the picker with Enter selecting hc still costs a step for the common case. Hiding the picker only when hc is installed leaves two creation flows. Saved tabs keep their runtime, so existing shell, Zellij, Screen, and tmux tabs still restore.

## Consequences

Users can no longer choose Zellij, GNU Screen, or the system shell for a new tab from the UI. `GET /api/terminal-backends` and the hc install endpoint stay in use by the launcher. The [terminal contract](../features/terminals-agents-automation/tmux-shell-terminals.md) owns the behavior.
