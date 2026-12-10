---
description: Implementation and local verification of checked agent edits through collaboration rooms.
---

# Agent collaborative edits

The checked edit service provides a shared-workspace editing path for agent sessions. Its contract is in [collaboration](../development/collaboration.md#checked-agent-edits) and its design in [ADR 0240](../decisions/0240-mediated-agent-text-edits.md).

Local checks passed for the MCP relay, checked replacements, and active collaboration room synchronization. Oxlint passed on the changed server modules. The server TypeScript check reported existing errors in `server/agent-background-tasks.test.ts` lines 40 and 41. Build, deployment, and live provider sessions were not run.

The MCP tool is available to interactive project-root sessions with full access. Native tools and shell writes do not pass through it. Additional runtime integration and broader editing operations remain possible follow-up work.

## Integration into main

The merge keeps the bundled host startup and the collaborative edit permission check. The collaboration decision became ADR 0240 because the bundled host decision already used ADR 0239 on main.

The merged source passed the focused edit, collaboration, and agent host tests, TypeScript checks, and lint. The documentation check validated 828 descriptions and reported the same 36 missing links as the pre-merge check. Verification was local.
