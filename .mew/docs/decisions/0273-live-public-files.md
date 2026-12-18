---
title: "0273 — Follow saved changes on public links"
description: "Explains conditional long polling for open public documents, database snapshot refresh, publication revalidation and draft protection on direct and Mewlink connections."
created: "2026-12-18"
status: accepted
related:
  - "0097-public-file-folder-links.md"
  - "0267-path-addressed-public-pages.md"
---

## Context

Open [public pages](0267-path-addressed-public-pages.md) periodically checked publication status but kept the first file and database snapshots. Visitors had to reload to see a save. The [anonymous transport](../development/remote-access.md#public-file-and-folder-links) admits a narrow set of HTTP operations.

## Decision

Use [conditional long polling](../development/access-control.md#live-public-file-updates) on the existing public file routes. Wake waiting readers on a file change or an embedded database event. Revalidate access and return a saved snapshot. A database revision change triggers a separate authorized read. Pause replacements while the visitor has an unsaved draft.

## Alternatives and consequences

Frequent full downloads would repeatedly transfer unchanged documents. Joining workspace collaboration rooms would expose unsaved state and require new anonymous transport permissions. One bounded request per visible document works over both direct HTTP and Mewlink. A missed notification delays refresh until the next check. External database writes outside Mew do not emit Mew events.
