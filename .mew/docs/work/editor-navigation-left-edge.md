---
title: "Editor Navigation at the Left Edge"
description: "Records the upper-left placement of editor navigation, direct parent opening from documents and database rows, and browser regression checks."
created: "2026-11-01"
updated: "2026-11-27"
---

## Purpose and behavior

Back and Forward previously sat immediately before the upper-right file tools. They now stay at the upper-left edge of each editor body, with the existing 12px inset and button styling. When shown, Open File Explorer follows Forward without moving the navigation buttons. File tools keep their right inset.

The current contracts are [editor document navigation](../development/ui-editor-input.md#editor-tab-visits-and-document-navigation) and [links and references](../features/document-code-media-editing/links-file-references-and-attachments.md). The [editing guide](../../../docs/guides/editor.md#links-and-attachments) describes the new location.

## Verification

- The updated `server/editor-tab-navigation-ui.test.ts` first failed against the prior implementation because navigation remained inside the right toolbar. It then passed with the new layout at 1280px in dark mode and 390px in light mode. Checks cover the left and right insets, alignment, separation when the explorer button appears, disabled states, tab-local history, branching, modified clicks, duplicate document tabs, and horizontal overflow. Both viewport captures were inspected.
- Scoped lint passed with existing React ref, effect, and memoization warnings. The Impeccable detector reported no findings for `EditorPane.tsx`.
- `npm run build` passed, including TypeScript compilation; Vite reported its large-chunk warning. `npm run check:docs` passed description and local-link checks, and `git diff --check` passed.

## Application boundary

Browser verification used isolated fixtures with mocked file APIs. No deployment, launcher execution, or server lifecycle operation was performed. Physical-device verification remains outside this task.

## Parent and backlink navigation on 2026-11-27

The [Markdown editor](../features/document-code-media-editing/markdown-hotview-source-and-properties.md) places Parent File and Backlinks after Forward. The title row now contains the title field. Markdown documents without parent metadata still show Backlinks.

Three focused tests passed. Chromium checks at 1280px and 390px verified navigation order, parent visibility, same-tab parent navigation, history traversal, popup placement and dismissal, and cross-project targets with mocked APIs. The build passed, and lint completed with warnings. The browser checks used test-owned Chromium and the server lifecycle was untouched.

The follow-up removes the parent lookup dialog and opens the first accessible parent in declaration order. Three focused checks passed, including delayed lookups, multiple parents, cancellations, and notices when no parent opens. The build passed and lint completed with warnings. The application server was not restarted.

## Returning from a database row on 2026-11-27

Parent File used to wait for a workspace backlink scan even when a row already declared its DB owner. The editor now checks that one file. The [row-page contract](../development/database-row-pages.md#shared-fields-and-save-baselines) defines target resolution.

The editor navigation regression first reproduced the failure to return from a page cell. It then passed with a mouse at 1280px and a touch tap at 390px. It opened the row from an embedded DB, kept the row visible when access was denied, opened the readable owner in the same tab, and returned to the row with Back. The fixture used a moved row, a quoted owner path containing spaces, `#`, and `%`, and mocked file and database responses. It recorded no backlink request from the row.

All 27 focused editor, row layout, permission, and frontmatter tests passed. The demo file transport check also passed. The full demo transport suite had one unrelated failure from missing pet sprite entries in the shipped manifest. The build and lint completed, and the documentation check reported the same 39 broken links as before the change. Verification used isolated fixtures and a local build.
