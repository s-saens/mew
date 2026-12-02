---
title: "0234 — Delete a linked page with its database row"
description: "Defines when deleting a database row also removes its Markdown page. Supersedes the page-retention rule in ADR 0012 for individual rows in page mode."
created: "2026-12-02"
updated: "2026-12-02"
status: "accepted"
---

## Context

Under [ADR 0012](0012-database-row-pages.md), deleting a row kept its page body. Users who removed a page-type row from a table then had to find and delete its document separately.

## Decision

Deleting an individual row while the primary column has the page type also deletes its linked Markdown document. The database and row UUIDs identify the page across title changes and file moves. For a folder page, only its representative file belongs to the row. Child documents and attachments have independent lifetimes. The [row-page contract](../development/database-row-pages.md) describes how Mew identifies the file.

## Alternatives and consequences

Keeping every page would leave the original two-step deletion in place. Deleting a whole folder would also remove content outside the row. The chosen rule makes the row’s own body part of the deletion, so the row confirmation names that consequence.

Switching the primary column to text provides a way to detach pages and keep their bodies before deleting rows. Removing the whole database, including removal of its last document reference, retains row-page files under the [reference lifecycle decision](0148-database-document-references.md).
