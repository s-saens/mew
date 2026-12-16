---
title: "Multi-project mode"
description: "Desktop multi-project mode with independent responsive workspaces, panel arrangement, a stable shared header during project selection, and error recovery. Covers shared notes, read-only embedded database views, and linked-page body saves."
status: implemented
created: "2026-11-06"
updated: "2026-12-01"
---

# Multi-project mode

This document owns the feature's current behavior and acceptance criteria. [ADR 0152](../../decisions/0152-multi-project-workspace-sessions.md) explains the architecture. The [work record](../../work/multi-project-mode.md) separates the original plan, local implementation evidence, and remaining verification limits. See the [user guide](../../../../docs/guides/projects.md#desktop-workspace-modes) for controls.

## Purpose and terminology

Desktop users can work in several projects at once. Each project occupies an independent workspace. Narrow panels use the compact mobile-style tool view; panels at least 768 CSS pixels wide use the desktop docking layout and can show several tools at once. Different project panels can show different tools at the same time.

| Term | Meaning |
| --- | --- |
| Single-project mode (`싱글프로젝트모드`) | The existing desktop workspace and its tool docking layout. |
| Multi-project mode (`멀티프로젝트모드`) | An optional desktop layout containing several independent project panels. |
| Project panel (`프로젝트 패널`) | One project's header, current tool surface, and Dock within the multi-project workspace. |
| Project selection panel (`프로젝트 선택패널`) | The existing My/All project list used to choose, create, import, or manage projects. This replaces its former name, project panel. |
| Tool panel | The editor, agent, terminal, Git, tasks, or another tool inside a project workspace. |

Existing My Projects shortcuts and the set of open project panels serve different purposes. Opening or closing a project panel does not add or remove a personal shortcut unless the user invokes the existing import or shortcut action.

## Required behavior

### Modes and initial state

- The desktop Layout control offers both modes. Single-project mode remains the initial mode for existing installations; its saved layouts and presets remain valid.
- The server must advertise the supported workspace-scope version before multi-project controls or saved board views mount. With older server code, Mew keeps the existing single screen until the operator loads the updated server code; rebuilding browser assets alone does not enable concurrent requests.
- First entry into multi-project mode opens the current project as one narrow, full-height panel at the left. The remaining workspace shows the shared background, as in the supplied one-panel reference.
- Additional panels can occupy multiple columns and rows, as in the supplied multi-panel reference. The reference's repeated project and agent screens are examples of placement; real panels can show different projects and tools.
- The actual mobile viewport continues to show one mobile workspace. Each desktop project panel switches between compact and docked presentation at 768 CSS pixels of its own width, retaining its workspace and drafts while resized.
- Mode selection and each mode's layout are remembered separately for the account, Mew instance, and browser device. Changing modes must not overwrite the other mode's layout or the mobile layout.

### Shared and local controls

The app header owns resources, runtime controls where available, active sessions, Layout, fullscreen, and the hamburger menu. Render these controls once above the project board. Account settings, notifications, and Mewpet also have one app-level owner.

Each project panel contains its project icon/name, existing project command action immediately after the name when permitted, and an X button at the right edge. The name has a compact rounded hover surface around its content; the command and close buttons use matching 24px rounded hover surfaces. Long names truncate to keep the controls visible. The X closes that project panel. It is distinct from closing a tool or a document tab. Project-specific actions target that panel's working root.

Each project panel has its own tool selection and Dock. For example, project A can show an agent while project B shows Git and project C shows a document. Changing tools or projects in one panel leaves the others' selections and work intact. Opening a local web result creates a browser tab for that app and keeps the project panel selected.

Use the existing themed panel surfaces and separators. Paint the page background or gradient once behind the board; individual panels must not restart the gradient. Preserve opaque popup surfaces, theme contrast, translated accessible names, and shared tooltips under the [UI foundations](../../development/ui-foundations.md) and [overlay rules](../../development/ui-overlays.md).

### Project selection, movement, and resizing

The existing project selection panel retains My/All browsing and project management. Clicking a project-panel name opens that selector over the entire named panel, including its header. Other project panels remain visible and interactive; activating one closes the selector. The board's compact plus action immediately opens a new panel containing the same My/All project selector and project setup action. The new panel occupies its eventual board slot; selecting a project opens it there. Closing the selector discards the unselected panel, and choosing an already-open project discards it and focuses that project's panel. Unselected panels are temporary and are not restored after reload or a mode change. Other panels remain usable while the selector is open. Selecting an All catalog entry retains the existing import-to-My action; closing a panel never removes that shortcut. The plus inside the existing selector retains its create/import meaning.

Move a project panel using its dedicated six-dot handle, as confirmed after the initial design. Clicking the project name selects a project; it never starts movement. Commands, X, and other controls never start movement. On the handle, arrow keys move between rows or columns. Dragging supports mouse and touch. The dragged panel follows the pointer, and the other panels animate into their preview positions as the target changes. Releasing the panel commits the preview; Esc or pointer cancellation restores the original arrangement. Keyboard moves animate as well. Respect reduced-motion preferences while retaining direct pointer tracking. Keyboard-focusable boundary separators resize columns and adjacent rows.

Project panels support column and row arrangement, boundary resizing, and keyboard-accessible movement. Movement changes layout only. It does not reopen a project, reconnect an agent, or transfer document tabs to another project. Initial placement and minimum geometry follow the design defaults below.

### Closing, switching, and recovery

- Clicking or focusing a panel makes it the target of project-scoped shortcuts and global actions that operate on a project. Opening a global modal preserves that target until the action completes.
- Switching a panel prepares and validates the destination before replacing its session. Only the latest selection can complete the handoff. Failed selection retains the previous usable project and shows an error in the affected panel.
- The shared header and its Layout control stay visible while a project switch is pending and while the new panel loads its tabs. The board keeps its vertical position throughout the switch.
- A delayed save or mutation retains the project and working root captured when it began. Pending drafts and save failures remain recoverable. A project switch, panel close, or mode change cannot silently discard them.
- Closing a project panel removes its view and releases view subscriptions after the save boundary. Running agents and terminals follow their existing lifecycle; closing the panel does not issue a stop command or delete their shared tabs.
- Switching from multi to single displays the active project's session. Returning restores the board and each panel's tool selection. Mode changes preserve editor state and agent input; they must not restart running sessions.
- An unavailable or deleted project, lost permission, or failed lazy module affects the relevant panel. Retain a local recovery surface and the ability to choose another project or close the panel. Project view errors display a centered, scrollable recovery card with project selection and manual page refresh; refresh reloads the whole browser workspace. Never silently substitute another root for a failed explicit scope.
- Account changes dispose the prior account's mounted views, subscriptions, and identity-sensitive caches. Preserve its saved board under its account key, following the storage contract. Existing file, feature, and role permissions remain authoritative.

## Layout choices

These choices fill gaps in the visual references and keep geometry independent of project tools.

| Topic | Initial choice and reason |
| --- | --- |
| First panel width | Start at 400 CSS pixels, clamped to available width. A sole panel does not expand across the whole screen. Minimum column width is 280px and minimum row height is 240px; the board scrolls when needed. |
| Arrangement | Columns with adjustable widths; rows within each column divide its height by weights. This supports the reference's rows and columns without extending tool docking into a new general window manager. |
| Adding | Place a new panel in remaining horizontal space; otherwise add a row in the active column. Minimum dimensions take precedence over fitting every panel on screen; the board can scroll. |
| Duplicate project | In the first version, selecting an already-open logical project focuses its panel. Avoid two local writers for the existing account/project tab ledger. Independent views of the same logical project require a later view-state decision. |
| Worktrees | One logical project's panel can switch its working root using the existing worktree action. Its tab identity stays with the logical project. Simultaneous independent worktrees of the same logical project are outside the first version. |
| Empty board | Closing the last panel leaves the background and a compact add-project-panel action. It does not recreate a closed panel or replace the account's personal project list. |
| Shared tools | Notes retain their existing shared data ownership. [App previews](../../development/app-preview.md) open on the viewing device. |
| Initial scope | Arrange project panels; use compact or docked tools according to panel width. Cross-project document-tab dragging, floating project windows, and arbitrary nested project docking are outside this first version. |

## Current limitation

A project panel can display a read-only snapshot of a database referenced by a saved Markdown document. Open the document in Hotview or follow its database block in Plain. Use single-project mode to browse the catalog, edit the table or linked-page properties, or receive live database updates. Body edits to an existing linked page save in the panel and preserve its current properties and linkage. The [scoped workspace contract](../../development/workspace-sessions.md#current-postgres-restriction) defines permissions for current and legacy databases.

Automated browser fixtures establish the recorded local behavior; they do not establish live agent-provider execution, physical-device IME behavior, or production Mewlink recovery. The [work record](../../work/multi-project-mode.md) lists those limits separately from passing checks.

## Acceptance criteria

1. Existing single-project layouts and presets restore unchanged; the desktop mode control can enter and leave multi-project mode.
2. First entry shows one compact panel at the left and unused shared background at the right. Restoring an intentionally empty board keeps it empty.
3. At least three different projects can show different tools concurrently. The 5-column, 2-row reference arrangement can be represented when the viewport supports usable panel sizes.
4. A header command, shortcut, file operation, or tool selection affects its intended panel. Pointer and keyboard focus route actions consistently; global dialogs retain normal Esc/Back and focus behavior.
5. Two projects containing the same relative filename can load, edit, autosave, upload, and display images without cross-project data or events. Root switches and worktree switches retain the same guarantee.
6. Reordering, resizing, project changes, and single/multi round trips preserve unsent agent text, editor changes, and live execution sessions. Closing a panel does not terminate its sessions.
7. Background gradients remain continuous; resources, notifications, active-session accounting, settings, and Mewpet are owned once per browser workspace.
8. Desktop compact and docked panels work with mouse, touch, external keyboards, IME, and accessible labels. Actual mobile layout and its restoration remain independent.
9. Reload, remote reconnect, permission changes, project deletion, corrupt local layout data, and failed saves have explicit recovery paths. Local and Mewlink transports preserve the same project boundary.
10. Body edits to linked row pages save in their panel's actual working root and preserve newer properties. A changed binding or conflicting body edit triggers save conflict recovery.
11. Opening a saved database block reads the authorized table for that panel. A copied block in another root cannot open a table bound to the original root.

Implementation evidence belongs in the [work record](../../work/multi-project-mode.md). These criteria are requirements, not claims of passing checks.

The project command button follows the title in each panel header, while the close button stays at the right edge. The workspace application browser test checks the position across three project panels. Local TypeScript and lint checks passed. The documentation check reported 36 existing missing links. No build or deployment was run.
