---
title: "0271 — Authorize checked edits in Antigravity"
description: "Explains one-time approval for Antigravity Default and the runtime-specific workspace edit modes supported by mew-edit."
created: "2026-12-18"
status: accepted
extends: "0240-mediated-agent-text-edits.md"
---

## Context

The Antigravity adapter offered Default, Accept edits, Auto, and Plan. The full-access check rejected all four before [checked replacements](0240-mediated-agent-text-edits.md) reached the collaboration room. The tool reported an expired connection even when the session was active.

## Decision

The agent host uses the existing permission prompt for each Default request. Approval belongs to one pending call in one prompt attempt. Antigravity's advertised Accept edits and Auto modes authorize workspace edits directly. Plan stays blocked. The [collaboration contract](../development/collaboration.md#checked-agent-edits) defines the checks before persistence.

## Alternatives and consequences

Treating every Default request as approved would skip the user's choice. Adding Auto to the global full-access list would affect unrelated runtimes and could change their initial mode. A runtime-specific rule preserves those defaults. A user may see an additional prompt if the adapter also asks for permission. Editing may still fail after approval when the file or session changes.
