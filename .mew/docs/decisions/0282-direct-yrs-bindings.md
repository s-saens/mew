---
title: "Direct Yrs editor and awareness bindings"
description: "Replaces the Yjs editor projection with Yrs XML and text bindings for live files, memos, the disk bridge and demo while preserving saved updates and synchronization frames."
created: 2026-12-20
status: accepted
---

# Direct Yrs editor and awareness bindings

## Context

[ADR 0281](0281-browser-yrs.md) introduced browser Yrs replicas. Ordinary rich and code editors still maintained a second document for JavaScript bindings. This duplicated updates and left the bridge and memos on separate implementations.

## Decision

Use Yrs for all [collaboration](../development/collaboration.md#direct-editor-bindings) documents, undo managers and awareness maps. Keep the XML fragment and text keys, v1 updates, room lineage and paged source negotiation. This supersedes the temporary editor projection in ADR 0281. Keep reference clients in interoperability tests.

## Alternatives and rationale

Keeping the projection would retain two copies of document state. Converting every room to Markdown text would change durable memo storage and lose structured merge identities. Direct bindings preserve the existing data model and let the editor and transport share one store.

## Consequences

Mew owns the mapping of rich nodes, marks, cursors and undo history. The application must deliver editor notifications after WebAssembly transactions finish. A room still needs an initial snapshot. [Paged Hotview](../development/hotview-rendering.md) still keeps the full source and limits parsing to the selected page. Its search and undo remain page-local.
