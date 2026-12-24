---
title: "Open agent tabs with the default runtime and switch runtimes from the composer"
description: "Replaces the runtime/agent set picker shown before every new agent tab with an immediate conversation using the last-chosen installed runtime, and moves runtime and agent set choice to a vendor icon in the composer that switches the same tab."
status: "partially-superseded"
partiallySupersededBy:
  - 0291-agent-session-grid.md
---

> [ADR 0291](0291-agent-session-grid.md) replaces the automatic conversation in an empty panel with an empty session grid.

> [ADR 0245](0245-restore-new-agent-tab-runtime-picker.md) restores the runtime picker for manual tab creation.

> [ADR 0244](0244-remove-agent-sets.md) removed agent sets; the composer picker now offers runtimes only.

Every new agent tab (`+`, new-tab shortcuts, task and setup requests without a runtime, an empty panel) used to stop at the runtime/agent set picker. Most users reopen the same runtime, so the extra step cost a click each time and delayed the composer.

Open the conversation immediately. The default runtime is the last one chosen in this browser if it is still installed, otherwise the first installed runtime in the saved picker order. The picker still appears in the panel when no ACP runtime is installed, for terminal groups, and for explicit picker requests such as Mewcat.

The composer shows the current runtime's vendor icon left of the model selector. It opens the same picker in a modal. Choosing a runtime switches the current tab instead of opening another: the old host is closed, the tab keeps its per-runtime conversation pointer, so switching back resumes that runtime's conversation, and the choice becomes the next default. Choosing an agent set applies its runtime and preset.

Alternatives:

- Keep the picker and preselect the last runtime: still one extra step.
- Open a new tab when another runtime is chosen in the composer: duplicates the `+` behavior and leaves an unused tab behind.

Impact: closing the last agent tab opens a fresh conversation. Agent swipes no longer stop at a `+` position. A task request opens its tab directly; switching runtime afterward keeps its draft. This supersedes the "no tab before selection" part of the earlier tab-selector decisions in [decision history](../history/decisions/README.md); [Agent sets and tab creation](../features/terminals-agents-automation/agent-sets-and-tab-creation.md) owns the current contract.

[ADR 0243](0243-continue-conversation-across-runtimes.md) supersedes the runtime-switching behavior: switching no longer resumes the target runtime's earlier conversation.
