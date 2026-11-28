---
title: "Reorder Hotview blocks from the line-number gutter"
description: "Records direct Hotview gutter dragging and its live reorder preview, with mouse, touch, reduced-motion, undo, and long-document verification."
created: "2026-11-28"
updated: "2026-11-28"
---

The line-number handle and the fallback gutter handler previously interpreted a quick drag as scrolling. The editable gutter now uses one pointer gesture for click selection and block reordering. See the [Hotview contract](../features/document-code-media-editing/markdown-hotview-source-and-properties.md#scope) and [gesture decision](../decisions/0225-hotview-gutter-drag.md).

The model tests in `gutterBlockMove.test.ts` cover moves to both document edges, nested items, checklist state, ordered numbering, invalid drops, and undo.

All 223 tests under `packages/editor/src/editor/` passed, including undo and redo between adjacent typing operations in standalone and Yjs editors. The isolated Chromium gutter test passed with a mouse at 1280px and emulated touch at 390px. It checked click selection, a visible insertion marker before release, the saved Markdown and new line number after release, nested checklist movement, cancellation, undo, read-only behavior, and reduced motion. The existing line-number and pinch-zoom browser tests also passed. Physical-device touch was outside this run.

The separate virtual-block browser test timed out waiting for a table after restoring a source-line anchor. Running that fixture with the committed editor implementation and styles reproduced the same timeout. Repository lint completed with warnings. The documentation checker accepted all descriptions and reported 39 existing link errors, including the missing decisions README. The links and heading anchors added for this change resolved.

The final `npm run build` passed, including TypeScript checks. Verification used local builds and test-owned browsers. Deployment was disabled.

## Live reorder preview

The initial insertion line showed a destination, but the grabbed block stayed in place until release. The revised gesture shows the proposed order while the pointer is held. The grabbed block stays mounted when scrolling to a distant target. The [package contract](../development/packages.md#source-lines-and-document-structure) describes how the preview stays separate from the saved edit.

In local Chromium tests, the grabbed row and its neighbors changed places before release and reversed when the pointer moved back. Release emitted one edit. A heading and its surrounding paragraphs stayed within 1px of their preview positions on release. The tests also covered reduced-motion touch, checklist indentation, cancellation, and undo. Dragging paragraph 4 after paragraph 238 in a 240-paragraph document preserved the full Markdown.

The 223 editor tests, build, and lint passed. Lint reported warnings. The pinch-zoom test passed, and the line-number test passed on an isolated rerun after a timeout. The separate virtual-block table test timed out at the same assertion with both the revised and previously committed editor. The documentation check found no description errors and reported the same 39 existing link errors. Verification used local builds and test-owned browsers with emulated touch.
