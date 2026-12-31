---
title: "Store agent conversation attachments in the device-local Mew data directory"
description: "Moves new agent conversation attachments from project .mew/temp/assets/ folders to the device-local DATA_DIR/agent-attachments/ directory under the mew-attachment token scope so cross-project agent sessions can attach, preview, edit, and deliver files without workspace mismatches."
created: "2026-12-28"
updated: "2026-12-28"
status: "accepted"
applicationStatus: "Implemented and verified locally with targeted unit, API, and UI checks on 2026-12-28. Project build was skipped per request and running servers were not restarted."
partiallySupersedes:
  - 0055-project-temp-attachments.md
---

## Context

Previously, agent conversation attachments were uploaded through `/api/upload-into` into the active workspace's `.mew/temp/assets/` folder and referenced with `[[.workspace:.mew/temp/assets/...]]`. That endpoint rejects requests whose `projectRoot` differs from the active server workspace root (`409`), and `buildAgentPromptContentBlocks` resolves legacy tokens against the agent session's own workspace root. When viewing or messaging an agent belonging to another project (for example, opening `mew-link`'s agent from `mew-ide`), attaching a photo could fail or become unreadable to that agent.

## Decision

Store new agent conversation attachments in the device-local Mew data directory at `<DATA_DIR>/agent-attachments/<uuid>/<filename>` instead of inside any project directory.

1. Expose dedicated device-local endpoints at `/api/agent/attachments` (`POST /`, `POST /chunk`, `DELETE /chunk`, and `GET /file?path=...`), mounted before workspace-scope middleware so cross-project sessions can upload, read, and atomically replace PNG, JPEG, and WebP images without workspace-root mismatch errors. Require authenticated `agent` feature access and enforce path-traversal and symlink containment.
2. Reference new attachments with `[[mew-attachment:<uuid>/<filename>]]` (`AGENT_ATTACHMENT_PROJECT = 'mew-attachment'`). Each upload receives a unique UUID v4 directory so original sanitized filenames are preserved without collisions across projects.
3. Resolve `mew-attachment` tokens directly from `<DATA_DIR>/agent-attachments/` in `buildAgentPromptContentBlocks` regardless of the agent session's `workspaceRoot`.
4. Continue reading, previewing, copying, and delivering historical `.mew/temp/assets/`, `.mew/assets/`, and `.mew/files/` references from their original project paths without moving or deleting existing files.

This partially supersedes [ADR 0055](0055-project-temp-attachments.md) for agent conversation attachments only. Drawing board editable SVG history (`.mew/temp/drawings/`) and project document attachments ([ADR 0233](0233-portable-document-attachments.md)) retain their existing locations.

## Alternatives

- **Upload into the target agent's project folder:** Keeps generated files inside repositories and still fails when the workspace root is unavailable, read-only, or switched during upload.
- **Mirror attachments into both workspaces:** Duplicates files on disk and complicates in-place image replacement and cleanup.

## Consequences

Agent attachments never pollute project working trees or Git status and work uniformly across projects on the same device. Legacy project-scoped attachments continue to work where they already live. Automatic expiration or deletion is not added.

The [agent input and attachments contract](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md) owns the current storage and retrieval rules.
