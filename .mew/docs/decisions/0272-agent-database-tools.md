---
title: "0272 — Checked database cells for project agents"
description: "Records the decision to expose document-scoped reads and atomic cell updates through mew-edit with host approval and expected-value checks."
created: "2026-12-18"
status: accepted
related:
  - "0240-mediated-agent-text-edits.md"
  - "0271-antigravity-edit-approval.md"
---

## Context

Markdown stores a database reference and layout. The [checked text tool](0240-mediated-agent-text-edits.md) can change the surrounding prose but cannot translate the rows. Direct SQLite writes bypass row-page synchronization, cache invalidation and editor notifications.

## Decision

Expose [document database tools](../development/collaboration.md#document-database-tools) over the existing project agent connection. Require a saved embed and matching workspace and file roots. Use a read-only snapshot for inspection. Send each cell batch through [host edit authorization](0271-antigravity-edit-approval.md) and compare expected values within the managed database transaction.

## Alternatives and consequences

Giving the runtime a browser session would expose unrelated APIs. Repeating single-cell edits would allow a partial translation when a later cell conflicts. A batch uses one approval and commits together. Agents must reread after a conflict. The tools cover existing cells only and confer no public write access.
