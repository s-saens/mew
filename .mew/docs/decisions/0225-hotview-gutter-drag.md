---
title: "0225 — Drag Hotview blocks by their line numbers"
description: "Replaces the Hotview gutter's timed drag gesture with immediate pointer dragging and a single undoable block move."
created: "2026-11-28"
updated: "2026-11-28"
status: "accepted"
---

## Context

Clicking a Markdown line number selected its block. Dragging the number scrolled the document unless the user first held the native drag handle still for 700 ms. The requested gesture uses that same visible number for direct block movement.

## Decision

Use pointer capture on the editable body gutter. A small movement threshold distinguishes a click from a drag for mouse, pen, and touch. Show the proposed insertion point locally. On release, move the selected unit in one editor transaction. Respect the user's reduced-motion preference for the insertion marker and drop animation. [Editor package contract](../development/packages.md#source-lines-and-document-structure).

## Alternatives and consequences

Retaining the timer would keep scrolling available from the numbers but delay every move. A separate grip would consume more space beside each line. Using the number lets the user start either action from one target. Touch users can scroll from the body, and a drag near the editor's top or bottom edge scrolls to further drop positions.
