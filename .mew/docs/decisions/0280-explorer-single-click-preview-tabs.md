---
title: "Open explorer items with a single click into preview tabs"
description: "Makes a plain click open project explorer files and Documents pages in the pane's italic preview tab, a double click pin that tab, Ctrl/Cmd+click always open a separate tab, and a plain Files folder click toggle expansion. Supersedes the click-selects-only rules of ADRs 0107 and 0113."
created: "2026-12-20"
updated: "2026-12-20"
status: accepted
partiallySupersedes:
  - 0107-explorer-selection-and-opening.md
  - 0113-explicit-folder-expansion.md
---

## Context

Opening a file, page, or folder required a double click. The user requested VS Code-style navigation: a single click opens the item, and only a double click keeps its tab from being replaced.

## Decision

A plain click selects the row and opens files and Documents pages with `preview: true`. Each pane keeps at most one preview tab, shown in italics; the next plain click replaces it. A double click opens the item with `preview: false`, which pins the tab. Ctrl/Cmd+click always opens a separate tab, or activates the tab that already shows the item. Explorer clicks no longer replace the active pinned tab in place. A plain click on a Files folder toggles its expansion; a double click toggles it once. Enter still opens a pinned tab, and Alt/Option, Shift, and Ctrl/Cmd+Shift clicks still only change selection.

## Alternatives and rationale

Keeping double-click opening preserved selection without editor changes, but made ordinary navigation slower than the editor users know. Replacing the active tab on every click, as Documents did, discarded the user's choice of which tabs to keep. Preview tabs reuse the existing `useTabs` preview flag and `TabBar` italics, so no new tab state is needed.

## Consequences

Selecting files for bulk actions with a plain click now also opens them; Alt/Option+click remains the selection-only gesture. Editing a preview tab pins it through the existing tab rules. See the [explorer contract](../features/projects-files-search/file-folder-exploration-and-operations.md#selection-opening-and-context-menus).

## Decision notes

Supersedes plain-click selection without opening in [ADR 0107](0107-explorer-selection-and-opening.md) and plain-click folder selection without expansion in [ADR 0113](0113-explicit-folder-expansion.md).
