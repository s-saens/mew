---
title: "Browser Yrs replicas and paged Markdown collaboration"
description: "Uses Yrs for live file synchronization and negotiates a full-source text representation for paged Hotview while retaining editor binding compatibility."
created: 2026-12-20
status: accepted
---

# Browser Yrs replicas and paged Markdown collaboration

## Context

[ADR 0278](0278-paged-hotview.md) excluded paged documents from collaboration because the visible Tiptap fragment covers only one page. Peers can have different page boundaries. Sending that fragment as the entire document would lose content.

## Decision

Use the same update protocol and room identity as [file collaboration](../development/collaboration.md). Use a browser Yrs replica to produce and apply file synchronization messages. Bind [paged Hotview](../development/hotview-rendering.md) to the complete source as Yrs text, and send range changes in source coordinates. Require format agreement before seeding. Preserve XML bindings for ordinary rich documents.

## Alternatives and consequences

A room per page would split history and lose edits when boundaries move. Mirroring an entire rich document would repeat the initial parsing cost. Source replicas avoid both, but still store all text and transfer an initial snapshot. Different representations cannot join the same room simultaneously. Paged editors retain local selection, search and undo. Ordinary rich and code bindings need an additional Yjs projection until native Yrs bindings replace them.
