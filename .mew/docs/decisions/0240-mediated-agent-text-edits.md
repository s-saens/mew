---
title: "Mediate agent text edits in the workspace"
description: "Defines checked text replacements for coding agents, live room coordination, persistence, and the limits of shared checkout editing."
status: "accepted"
extendedBy: "0271-antigravity-edit-approval.md"
---

Concurrent agents can read the same file before either writes it. The existing Markdown watcher observes the resulting disk contents after the write. It cannot recover overwritten edits.

Offer interactive project agents a local MCP tool for existing UTF-8 text files. The request identifies a unique expected passage and its replacement. Validate it against current text in a single server operation. An ambiguous or changed passage requires a new read. Preserve disjoint edits and report success without echoing the file. Use the active collaboration document when one exists. Persist successful edits even if the browser closes.

This extends the [room contract](../development/collaboration.md). A worktree remains useful for independent implementations. For shared work, a checked replacement avoids a branch merge. Replacing the entire file, replaying unchecked line numbers, or interpreting a filesystem watcher event as an edit request can discard newer text. Shell commands and native runtime writes can still bypass mediation. Text agreement does not establish program correctness.

[ADR 0271](0271-antigravity-edit-approval.md) extends authorization for Antigravity sessions.
