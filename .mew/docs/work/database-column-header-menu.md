---
title: "Database column type menus on headers"
description: "Records column type menus, inline renaming, and deletion from header and data-cell context menus. Covers page-type row deletion, regression checks, and local verification."
created: "2026-10-30"
updated: "2026-12-02"
---

Moved column type changes to column headers so users can change the primary column between text and page from the title header, including when the table has no rows. Current behavior is owned by the [database feature contract](../features/document-databases/document-databases-and-catalog.md); user instructions are in the [database guide](../../../docs/guides/database.md#changing-column-types).

Headers open the shared type menu on right-click, ContextMenu, or Shift+F10. Type-icon clicks, primary-column restrictions, regular-column choices, and document-level conversion to a Markdown table are preserved. Data cells no longer open type menus. Read-only and busy headers block type changes.

The updated regression test failed against the previous implementation because Shift+F10 in a data cell still opened the type menu. After the change, `node --test server/database-table-ui.test.ts server/editor-table-database-ui.test.ts` passed all 5 tests with no skips. Isolated Chromium covered 390px and 1100px layouts, header and SVG right-clicks, keyboard activation and focus restoration, text↔page conversion, empty tables, read-only/busy restrictions, page opening, failed cell saves, and editor conversion with regular and collaborative undo/redo. Existing compact table layout and selection-option checks also passed. The fixture bundler emitted existing dependency `use client` warnings.

Reviewed header menu captures at both screen widths. These use in-memory fixtures and touch emulation, not a physical mobile device. `npx tsc -b`, targeted `npx oxlint` for the three changed code/test files, and `git diff --check` passed. The initial `npm run check:docs` passed. A final rerun passed all descriptions but found one unrelated link from `agent-input-mentions-skills-and-attachments.md` to the missing `work/agent-settings-keyboard.md` in concurrent changes. No link errors were reported for this task's documents.

No app build, deployment, server launch, or restart was performed. Postgres integration was not run; browser fixtures use in-memory data. The user builds and applies the changes to the running instance.

## Inline column rename

Renaming a column used to replace the entire header with an input and could collapse the column. The input now occupies the name button’s space. The type and sort controls and the regular column’s delete button stay visible while the user types.

The Chromium regression failed on the missing type button before the fix. At 390px and 1100px in light and dark themes, it verified that a long draft keeps the header dimensions and control positions stable. It also covered saving, reopening by tap or click, and canceling with Escape. All seven tests across the database table, database layout, and editor table conversion suites passed. The local build passed, and lint completed with warnings. Documentation descriptions passed validation. The link checker reported the same 39 errors as before the documentation edits.

## Context-menu column deletion

On 2026-11-28, column deletion moved from the inline × button to the header context menu. The regression test first found two inline buttons on the editable regular columns. At 390px and 1100px, Chromium then verified that right-clicking a regular column and choosing **Delete column** removes just that column. Shift+F10 offered the same action. The primary column and the type-icon menu omitted it.

All seven database table, layout, and editor conversion browser tests passed with in-memory data. The local production build passed, and lint completed with warnings. Documentation validation passed for all 798 descriptions and reported 39 existing link errors outside the changed documents. Deployment was disabled.

## Data-cell deletion actions

On 2026-12-02, the table gained row and column deletion at the selected cell. Row deletion now includes the linked document when the primary column has the page type. The confirmation describes that consequence whether opened from the table or the item details. The [database guide](../../../docs/guides/database.md#deleting-rows-and-columns) describes the controls. [ADR 0234](../decisions/0234-delete-linked-page-with-row.md) records the change in page lifetime.

All 10 tests in five focused Chromium suites passed, including closing the open tab for a deleted row page. Across the focused backend and page-mutation tests, 19 passed and three Postgres integration suites skipped because the environment had no isolated test database URL.

The local production build, including TypeScript checks, passed. Lint completed with warnings. Documentation validation accepted all 814 descriptions and reported 38 link errors outside these documents. Deployment was off.

Broader checks found three existing issues. A DB test disagreed with the current `.git` exclusion behavior. The Plain clipboard test expected Markdown and read an empty string, including with the previous UI sources. The repository-wide localization scan reported 527 Korean literals outside the new labels and confirmation. All five shared locale dictionary tests passed.
