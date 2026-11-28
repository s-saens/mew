---
title: "0225 — Drag Hotview blocks by their line numbers"
description: "Records why Hotview uses the line-number gutter to preview block order during a drag and commits one undoable move on release."
created: "2026-11-28"
updated: "2026-11-28"
status: "accepted"
---

## Context

Clicking a Markdown line number selected its block. Dragging the number scrolled the document unless the user first held the native drag handle still for 700 ms. The requested gesture uses that same visible number for direct block movement.

## Decision

Use pointer capture on the editable body gutter. A small movement threshold distinguishes a click from a drag for mouse, pen, and touch. Preview the proposed order locally as the pointer crosses block boundaries. Move the grabbed block and the rows that make room for it during the gesture. Apply the same preview immediately for users who prefer reduced motion. On release, commit the final order in one undoable document change. [Editor package contract](../development/packages.md#source-lines-and-document-structure).

## Alternatives and consequences

Retaining the timer would keep scrolling available from the numbers but delay every move. A separate grip would consume more space beside each line. Using the number lets the user start either action from one target. Touch users can scroll from the body, and a drag near the editor's top or bottom edge scrolls to further drop positions.

The first implementation animated an insertion line during the drag and moved the block on release. Showing the rows in their proposed order lets the user see each placement and reverse direction before committing it. Keeping this feedback local also keeps intermediate positions out of undo history and collaborative edits.
