---
title: "Choose a runtime before creating an agent tab manually"
description: "Restores the in-panel runtime picker for the agent plus button and new-tab shortcuts, superseding the manual creation part of ADR 0242."
status: "accepted"
extendedBy:
  - 0291-agent-session-grid.md
---

[ADR 0242](0242-agent-tabs-open-default-runtime.md) made manual tab creation open a conversation with the default runtime. Using a different runtime then required switching the newly opened conversation through the composer.

Show the existing runtime picker in the focused panel when the user presses `+` or uses a new-tab shortcut. Create the tab after the user chooses an installed runtime and the working directory is validated. Keep the automatic default for empty agent panels and external requests that omit a runtime.

Keeping immediate creation would save a click when reusing the default. Showing the picker lets users choose before any agent session starts and gives the button and shortcut the same behavior.

The [agent tab creation contract](../features/terminals-agents-automation/agent-sets-and-tab-creation.md) describes the resulting flow.
