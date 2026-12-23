---
title: "0285 — Desktop project dropdown"
description: "Replaces the desktop project sidebar panel with a header ActionMenu dropdown containing the searchable project catalog and the Add project plus button as the last item. Partially supersedes ADR 0082 while keeping the mobile full-screen panel from ADR 0102."
created: "2026-12-21"
status: adopted
applicationStatus: "Implemented locally; build and server deployment not run unless explicitly requested."
partiallySupersedes:
  - 0082-desktop-project-sidebar.md
related:
  - 0019-project-selector.md
  - 0102-mobile-project-panel.md
---

## Context

Under [ADR 0082](0082-desktop-project-sidebar.md), clicking the header project switcher on desktop opened a persistent resizable sidebar panel to the left of the file explorer. The user requested that desktop project selection open as a plain header dropdown instead of a separate sidebar panel, with the **+** (Add project) button placed as the last item.

## Decision

In the main workspace (`src/App.tsx`), do not mount the desktop project sidebar host or enable `ProjectSwitcher`'s sidebar mode. Always keep the header `CommandButtonMenu` visible on desktop alongside the project switcher trigger.

When `ProjectSwitcher` opens on desktop (`!sidebarEnabled && !mobile`), render the shared header `ActionMenu` with `data-project-menu` (`width: min(308px, 90vw)` matching the command dropdown), containing the searchable `ProjectCatalogPanel` followed by a separator and the **+** Add project button pinned as the last item (`.mew-project-menu-add`).

Selecting a project from the desktop dropdown closes the dropdown and restores focus to the header trigger. Keyboard handling keeps caret keys (`ArrowLeft`, `ArrowRight`, `Home`, `End`, `Space`, `Enter`) inside the search input, moves from search to the first project on `ArrowDown`, and navigates project rows through the final **+** button with `ArrowDown`, `ArrowUp`, `Home`, and `End`. Mobile (`< 768px`) retains the full-screen `DialogFrame` project panel from [ADR 0102](0102-mobile-project-panel.md), and compact multi-project panels retain `ProjectSelectionFrame`.

## Alternatives and rationale

- Keeping the persistent sidebar preserves always-visible project rows and per-row command buttons but adds extra workspace chrome contrary to the user's request.
- Removing `sidebarEnabled` support from `ProjectSwitcher` altogether would force unnecessary churn across isolated sidebar regression fixtures; disabling it in `App.tsx` keeps the change focused while updating the real application behavior.
- Leaving `ActionMenu`'s default 220px width cramps the reorder handle, icon, project name, path suffix, and favorite star; matching the command menu's `min(308px, 90vw)` preserves readability and visual consistency.

## Impact and limitations

Desktop workspaces reclaim the horizontal space previously used by the project sidebar and always show the header command button next to the project switcher. Existing `mew:project-sidebar-open` and `mew:project-sidebar-width` browser storage keys are no longer read by `App.tsx`. The dropdown keeps existing catalog caching, reordering, favorite toggling, context menus, `Alt+P`, `Alt+1…9`, and Add project dialog flows.

Current behavior belongs to [UI project navigation](../development/ui-project-navigation.md#header-project-switcher), [UI overlays](../development/ui-overlays.md#dropdowns-and-selection-components), and [Opening, Selecting, and Switching Projects](../features/projects-files-search/opening-projects-tabs-and-groups.md).

## Decision notes

- Partially supersedes [0082 — Desktop project sidebar](0082-desktop-project-sidebar.md): replaces the desktop workspace sidebar panel in `App.tsx` with the header dropdown. Per-project command targeting (`workspacePath`) and root session isolation remain unchanged.
- Preserves [0102 — Mobile project panel](0102-mobile-project-panel.md) and aligns desktop selection with [0019 — Header Project Selector](0019-project-selector.md).
