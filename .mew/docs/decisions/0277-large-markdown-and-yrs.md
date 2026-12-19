---
title: "Large Markdown opening and native collaboration rooms"
description: "Records the Plain default for large Markdown, the cost of full Hotview initialization, and native Yrs selection for collaboration room state."
created: 2026-12-19
status: superseded
---

# Large Markdown opening and native collaboration rooms

Superseded by [ADR 0278](0278-paged-hotview.md).

## Context

Hotview constructs the full ProseMirror document before windowing blocks. One placeholder per block and a large single table can both delay input. Changing the collaboration backend alone cannot remove that work.

## Decision

Use [Plain for large Markdown](../development/hotview-rendering.md) on load, with source slicing for edits. Keep Hotview available on request. Prefer [Yrs room state](../development/collaboration.md) where installed, revising the opt-in default in [ADR 0035](../history/decisions/0035-mew-collab-rooms-rust-yrs.md).

## Alternatives and consequences

Partial ProseMirror documents would need new selection, undo and synchronization semantics. Plain keeps complete editable source and bounds line DOM, but displays Markdown syntax and lacks live Markdown collaboration. Hotview retains full initialization costs. Native room state keeps the existing wire protocol and browser bindings. Installations without the native binary retain the JS backend.
