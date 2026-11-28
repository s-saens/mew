---
title: "0223 — Read embedded databases in scoped workspaces"
description: "Allows read-only snapshots of databases referenced by saved Markdown in explicit workspaces. Defines ownership checks for new entries and restricted access to legacy entries. Partially supersedes ADR 0152."
created: "2026-11-28"
updated: "2026-11-28"
status: "accepted"
---

## Context

[ADR 0152](0152-multi-project-workspace-sessions.md) blocked explicit Postgres access because different roots can share project names, relative paths, and copied database IDs. This prevented a user from reading a table embedded in a document on the project board. The existing managed table read can also synchronize linked Markdown files.

## Decision

Allow a dedicated read-only snapshot for a database referenced by a saved Markdown block in the requested workspace. Check the caller's database and file permissions, the stored block, and the catalog entry's workspace and file-project directories before reading rows. Record both canonical directories when creating managed tables and external attachments. Keep mutations, catalog browsing, row synchronization, and database subscriptions in the single-project workflow.

Only an installation owner who can read files across workspaces can use the legacy exception for catalog entries without ownership metadata. Reading a legacy entry leaves it unassigned and omits its file paths. The [workspace contract](../development/workspace-sessions.md#current-postgres-restriction) specifies the permission checks.

## Alternatives and consequences

Using the existing managed read could write linked files while rendering a table. Inferring ownership from the first document to present a database ID could assign the table to a copied project. The read-only transaction and stored ownership avoid both side effects.

The board can display table data from the authorized root. Its snapshot reflects one transaction and receives no live database updates. Accounts outside the legacy exception can still use single-project mode for older tables.
