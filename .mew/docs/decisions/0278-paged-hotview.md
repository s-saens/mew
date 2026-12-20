---
title: "Page large Hotview documents and use Yrs for file rooms"
description: "Replaces automatic Plain routing with paged Tiptap editing and replaces the JS file room fallback with Yrs WebAssembly."
created: 2026-12-19
status: partially superseded
---

# Page large Hotview documents and use Yrs for file rooms

[ADR 0281](0281-browser-yrs.md) supersedes the exclusion of paged documents from live collaboration.

## Context

[ADR 0277](0277-large-markdown-and-yrs.md) reduced input latency by switching to Plain. The performance requirement applies to rendered Hotview editing.

## Decision

Retain the selected mode. Index large Markdown into source ranges and mount only the active page in [Hotview](../development/hotview-rendering.md). Use [Yrs for file rooms](../development/collaboration.md) on both native and WebAssembly installations.

## Alternatives and consequences

Full-document parsing still delayed first input after optimizing table widths and initial synchronization. Paging limits the initial model but sacrifices continuous scrolling, cross-page undo and live collaboration for large files. A single large block can exceed the page target. A page must never replace the full room fragment. Browser collaboration for ordinary files retains its Yjs bindings and wire compatibility.
