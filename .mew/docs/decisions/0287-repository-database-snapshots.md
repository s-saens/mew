---
title: "0287 — Store portable snapshots of managed document databases"
description: "Records the decision to publish one JSONL snapshot per managed database alongside Markdown, retain SQLite transactions, recover pending writes and reject divergent files."
created: "2026-12-22"
updated: "2026-12-22"
status: accepted
preserves:
  - 0028-database-multiple-views.md
---

## Context

Markdown references a database by UUID and stores each view independently under [ADR 0028](0028-database-multiple-views.md). A clone has no access to the original server's SQLite catalog. Copying the whole catalog would disclose other projects and machine-specific paths.

## Decision

Keep SQLite for editing and queries. Publish one versioned JSONL file per managed database in the workspace. Commit a pending flag with each local change. Verify the last shared digest before replacing a file and reconcile clean external changes on access. Require explicit enrollment of pre-existing data. The [storage contract](../development/repository-databases.md) defines recovery and scope.

## Alternatives and consequences

Tracking a binary SQLite file makes reviews and merges difficult. Editing JSON directly loses transactional queries. Separate schema and row files can expose mismatched versions after a crash. A single file permits atomic replacement and readable row diffs, at the cost of rewriting the database on each changed transaction. Conflicts require manual review. Repository readers can see exported data, including hidden fields.
