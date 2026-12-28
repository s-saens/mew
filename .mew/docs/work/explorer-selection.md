---
title: "Explorer selection and double-click opening"
description: "Records icon opening, Ctrl/Cmd+click tabs, explorer selection, bulk operations, folder expansion and rendering performance, document self-drop handling, and revealing a Wiki item in Files. Covers local verification and deployment and physical-device limits."
created: "2026-11-01"
updated: "2026-12-28"
---

## Purpose and resulting behavior

File clicks previously opened documents immediately. The project explorer now separates selection from opening: single clicks select, double-click or Enter opens, Ctrl/Cmd+Enter opens a separate tab, and Space selects. Ctrl/Cmd toggles items, Shift selects a range across the displayed hierarchy, and Ctrl/Cmd+Shift adds ranges. Offscreen virtualized rows participate in range selection and Select All; collapsing or filtering removes hidden items from selection. Documents folders without a representative select on click and expand on double-click or Enter without changing the editor.

Item menus require explicit selection. Right-clicking a selected row retains the group; right-clicking an unselected row clears selection and uses the root menu and destination. Touch long press selects its target before showing the menu. Copy, Cut, Delete, and dragging apply to the selected group, with descendants deduplicated beneath selected ancestors and single-item actions hidden for multiple selections. Invalid and read-only drag destinations reject the drop without redirecting it to an ancestor or root.

The current contracts are [explorer selection and operations](../features/projects-files-search/file-folder-exploration-and-operations.md#selection-opening-and-context-menus), [Documents navigation](../development/document-pages.md#navigation-and-editing), and [ADR 0107](../decisions/0107-explorer-selection-and-opening.md). The [project guide](../../../docs/guides/projects.md#file-and-folder-management) describes user controls.

## Verification

- `npm run build` passed, including `tsc -b` and Vite. Vite reported the existing large-chunk warnings.
- The combined targeted test run reported 32 passes and 1 failure across 33 tests. All 27 feature-related tests passed, including 12 selection unit cases, explorer-search utility checks, and browser regressions across 12 test files.
- A later run of the new selection unit and browser tests passed 13/13. Coverage includes selection across 600 virtualized rows, bulk copy and deletion, cut retry after partial failure, grouped dragging, read-only and self-drop rejection, duplication after focus moves away from the selected item, hover states, and touch interaction.
- The expanded selection browser fixture passed 1/1 with targeted lint clean. It also verifies that repeated Ctrl/Cmd+V does not repeat an in-progress paste, copying a newer selection during a pending cut preserves the new clipboard, and dropping external files into Documents retains root upload behavior.
- The failure came from the unchanged `treePersistence` fixture: happy-dom rejects a Node `CustomEvent` passed to `dispatchEvent`. Rerunning that file reproduced 5 passes and 1 failure. `git diff HEAD` confirmed that `treePersistence.ts` and its test were unchanged. This fixture failure remains a verification limitation.
- `npm run lint` exited successfully with existing warnings outside the changed source. Targeted oxlint checks were clean. The manual Impeccable detector returned no findings (`[]`) for `FileTree.tsx`.
- The final `npm run check:docs` passed description and local-link validation.
- Desktop screenshots in dark and light themes and Chromium touch screenshots were inspected in two bounded rounds. These checks cover isolated browser behavior and appearance; they do not establish physical-device behavior.

## Explicit Files folder expansion (2026-11-02)

Folder names and row space now select without changing expansion. Double-clicking the row, clicking its folder or custom project icon, or pressing Enter toggles children. Icon double-clicks toggle once, and selection modifiers suppress toggling. This applies to ordinary Files folders, subprojects, and the linked Documents folder. Documents page navigation, independent root/scope arrows, and shared server browsing retain their existing behavior. See [ADR 0113](../decisions/0113-explicit-folder-expansion.md) and the [current feature contract](../features/projects-files-search/file-folder-exploration-and-operations.md#selection-opening-and-context-menus).

- Selection, subproject, and touch browser regressions passed (3/3), including single-click selection, icon activation, double-click expansion/collapse, modified clicks, double-tap expansion, custom project icons, linked Documents folders, and independent navigation arrows.
- Documents page, virtualized explorer, sticky ancestor, tab-reveal browser regressions and selection unit tests passed (16/16). Existing expansion actions in fixtures now use double-clicks.
- `npm run lint` passed with existing warnings outside the changed files. The manual Impeccable detector returned no findings (`[]`).
- Desktop light and mobile dark fixture screenshots were inspected; existing row spacing and icons remain intact. These are isolated Chromium checks, not physical-device verification.
- `npm run build` passed, including TypeScript and Vite, with the existing chunk-size warning. `npm run check:docs` passed (633 descriptions, no metadata or local-link errors); `git diff --check` passed.

## Application boundary

No deployment, launcher execution, or server start, stop, or restart was performed. Physical-device verification remains outside this task.

## Document self-drop (2026-11-16)

Dropping a leaf document onto itself previously sent a move request and showed an error. The explorer now rejects that destination before moving any selected item, as specified in the [Documents contract](../features/projects-files-search/documents-and-document-map-management.md). The isolated explorer browser regression passed for single and grouped selections. `npm run build` passed, including TypeScript, with a chunk-size warning; `npm run lint` passed with warnings. `npm run check:docs` validated descriptions but reported 39 existing repository link errors. No deployment or server lifecycle operation was performed; physical-device behavior was not checked.

## Reveal a Wiki item in Files (2026-12-02)

Wiki users can locate a selected item in the project's file tree while keeping their editor tabs open. See the [explorer contract](../features/projects-files-search/file-folder-exploration-and-operations.md#selection-opening-and-context-menus).

The isolated Chromium workspace test verified the Wiki home file, a folder, and a nested search result. It checked the selected path in Files, the cleared search field, the open editor tabs, and menu visibility for different selections. The explorer selection and tab reveal browser regressions also passed.

TypeScript, lint, and the production build passed. Lint reported warnings. The documentation check validated 812 descriptions and reported 37 missing link targets outside the changed pages. The running local server returned HTTP 200 for the new entry script and both bundles containing the menu key. All three responses matched the built files byte for byte.

## 2026-12-16 — Open files and pages in separate tabs

To keep the current editor available, Ctrl/Cmd+click now opens a separate tab and shows a hand cursor while the key is held. Alt/Option+click toggles individual rows. [ADR 0255](../decisions/0255-explorer-new-tab-click.md) revises the original selection rule.

Local checks passed for all 14 tests in the explorer selection, document pages, and tree selection suites, including Chromium cursor and tab checks. Targeted lint passed with warnings. The repository type check reported errors in unrelated runtime code. No build, deployment, or server restart ran.

## 2026-12-16 — Open from an icon

A single click on a file, page, or map icon opens the item directly. Names still support selection. The [explorer contract](../features/projects-files-search/file-folder-exploration-and-operations.md#selection-opening-and-context-menus) covers modifiers and double-clicks.

All 14 local explorer selection, document page, and tree selection tests passed, including icon clicks, double-clicks, and modifiers in Chromium. Targeted lint passed. The repository type check reported errors in unrelated agent and runtime files. No build or deployment ran.

## 2026-12-28 — Reduce work when opening folders and child files

The [explorer](../features/projects-files-search/file-folder-exploration-and-operations.md#navigation-and-operations) now windows mid-sized lists, reuses unchanged rows, and displays the first child as soon as the listing arrives. [Fallback cache writes](../development/browser-storage.md#explorer-restoration-and-virtual-rows) run after the opening motion. The [row title measurements](database-row-title-renames.md#2026-12-28--read-short-headers-in-one-pass) cover server work separately.

A local headless Chromium fixture used production React, a 480 px panel, and a cached folder with 150 Markdown children. The table shows medians over seven repetitions after warmup. The fixture timed synthetic clicks through the first child or active-row DOM update and a layout read. It excluded network, editor loading and animation completion.

| Interaction | Files before | Files after | Documents before | Documents after |
| --- | ---: | ---: | ---: | ---: |
| Reopen folder | 10.7 ms | 5.3 ms | 16.7 ms | 5.5 ms |
| Select first child | 2.7 ms | 1.2 ms | 3.6 ms | 1.2 ms |

Both scopes mounted 35 of 150 children in this viewport. Row view renders fell from 302 to 36 on reopen and from 152 to 3 on selection. These counts exclude the lightweight parent components that supply row props.

All 37 focused browser and unit tests passed, including first-row visibility, cache flushing, virtual navigation, selection, touch, sticky headers, and title synchronization. TypeScript and documentation checks passed. Lint passed with warnings outside the changed files. The separate `server/search-panel-ui.test.ts` keyboard focus outline assertion failed with both the original and updated tree code. No physical-device test, application build, deployment or server restart ran.
