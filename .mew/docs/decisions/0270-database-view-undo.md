---
title: "0270 — Undo database view edits through server-side inverse operations"
description: "Records why database view edits get their own undo/redo history of server inverse calls (restore row/column, reverse moves, previous values), routed to Ctrl/Cmd+Z only while the view is the user's working area, instead of joining the document editor's history."
created: "2026-12-18"
updated: "2026-12-18"
status: accepted
---

## Context

Database rows, columns, cells and order live in the server catalog, not in the Markdown document that embeds the view. The editor's ProseMirror/Yjs history therefore never saw them: deleting a column by mistake and pressing Ctrl+Z did nothing, or undid unrelated document text.

## Decision

- Each database view controller keeps its own history (100 steps). Every successful edit records a pair of server calls: an inverse and a replay. Undo and redo run one step at a time, then reload the view. A step that fails is dropped and its error shown.
- Inverses reuse existing endpoints where they are exact (previous cell value, previous name or title, reverse row/column move, primary text↔page type change). Destructive column edits (delete, type change, option changes) snapshot the column definition with every row's value from a fresh full read and undo through `POST /api/db/:id/columns/restore`. Row deletion undoes through `POST /api/db/:id/rows/restore`, which re-creates the same id at the same place; for page databases `DELETE` returns the removed page body and the restore writes it back into the re-created page.
- Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z and Ctrl/Cmd+Y go to a view after pointer or focus inside it, including its menus and dialogs, until the user moves into another editable area. A cell input with uncommitted typing keeps the browser's text undo.

## Alternatives and rationale

Recording database edits in the document's history would mix server-persisted, collaboratively shared state with one editor's local document steps; undoing document text could silently reverse a database change made long before. Whole-database snapshots would make every cell edit cost a full copy and overwrite collaborators' concurrent changes; per-operation inverses touch only what the user changed. A server-side history log was more work without clear benefit for a single user's in-view undo.

## Consequences

History lasts while the view is mounted and covers only this view's own edits; collaborators' edits are not undone. An undo can fail when its target changed underneath (for example, a collaborator renamed a restored title to a duplicate). The mobile key bar's undo button still controls the document only. The [database contract](../features/document-databases/document-databases-and-catalog.md#undo-and-redo) owns the behavior.
