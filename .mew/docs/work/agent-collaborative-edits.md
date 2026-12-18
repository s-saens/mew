---
description: Implementation and local verification of checked agent text edits, Antigravity approval and document database reads and cell updates through mew-edit.
---

# Agent collaborative edits

The checked edit service provides a shared-workspace editing path for agent sessions. Its contract is in [collaboration](../development/collaboration.md#checked-agent-edits) and its design in [ADR 0240](../decisions/0240-mediated-agent-text-edits.md).

Local checks passed for the MCP relay, checked replacements, and active collaboration room synchronization. Oxlint passed on the changed server modules. The server TypeScript check reported existing errors in `server/agent-background-tasks.test.ts` lines 40 and 41. Build, deployment, and live provider sessions were not run.

The initial implementation required full access for interactive project-root sessions. Native tools and shell writes do not pass through it. Additional runtime integration and broader editing operations remain possible follow-up work.

## Integration into main

The merge keeps the bundled host startup and the collaborative edit permission check. The collaboration decision became ADR 0240 because the bundled host decision already used ADR 0239 on main.

The merged source passed the focused edit, collaboration, and agent host tests, TypeScript checks, and lint. The documentation check validated 828 descriptions and reported the same 36 missing links as the pre-merge check. Verification was local.

## Antigravity approval on 2026-12-18

The host rejected every mode offered by Antigravity and the relay reported a misleading expiration error. [ADR 0271](../decisions/0271-antigravity-edit-approval.md) adds one-time approval in Default and recognizes Antigravity's two workspace edit modes. The tool now distinguishes connection, permission, and text conflicts.

All 53 tests across the edit, ACP, host, relay, and collaboration suites passed locally. The adapter fixture verified permission prompts, denial, cancellation, disconnection, a mode change, and isolation from Codex Auto. A disjoint save during approval survived the replacement. An overlapping save caused a conflict. Server TypeScript, targeted Oxlint, and repository documentation checks passed. No build, deployment, server restart, or live provider verification took place. The updated server and a new agent host must both be running for the fix to apply.

## Document databases on 2026-12-18

Agents can now [read a saved database block and update existing cells](../development/collaboration.md#document-database-tools) through the database service. The private relay test paged through seven example rows, translated their descriptions together and verified cache invalidation, cell events and linked page synchronization. A concurrent edit to the last cell rolled back the entire batch. The test also covered a reference becoming read-only during approval, access restrictions and cross-workspace isolation.

All 14 focused agent, relay, database and public page tests passed locally, along with TypeScript and targeted lint. No build, deployment, server restart, live provider session or change to user data took place. The running server needs updated code and the agent runtime must discover the new tools.
