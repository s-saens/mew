---
title: "Open explorer files and pages with Ctrl/Cmd+click"
description: "Assigns Ctrl/Cmd+click to separate editor tabs and Alt/Option+click to individual selection in the project explorer."
created: "2026-12-16"
updated: "2026-12-16"
status: accepted
partiallySupersedes:
  - 0107-explorer-selection-and-opening.md
---

## Context

Ctrl/Cmd+click toggled explorer selection. Users expect the same gesture that opens internal links in separate tabs to work on document names.

## Decision

Use Ctrl/Cmd+click to open project files and pages in separate tabs. Show a pointer while the gesture is available. Use Alt/Option+click to toggle individual rows.

## Alternatives and rationale

Keeping Ctrl/Cmd+Enter as the only shortcut requires keyboard focus. Combining opening with selection would change the targets of subsequent bulk actions.

## Consequences

Existing mouse users need the new selection shortcut for disjoint files. Range selection and ordinary folder controls keep their bindings. See the [explorer contract](../features/projects-files-search/file-folder-exploration-and-operations.md#selection-opening-and-context-menus).

## Decision notes

Supersedes the file and page modifier-click rule in [ADR 0107](0107-explorer-selection-and-opening.md).
