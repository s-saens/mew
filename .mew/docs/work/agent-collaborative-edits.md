---
description: Implementation and local verification of checked agent edits through collaboration rooms.
---

# Agent collaborative edits

The checked edit service provides a shared-workspace editing path for agent sessions. Its contract is in [collaboration](../development/collaboration.md#checked-agent-edits) and its design in [ADR 0239](../decisions/0239-mediated-agent-text-edits.md).

Local checks passed for the MCP relay, checked replacements, and active collaboration room synchronization. Oxlint passed on the changed server modules. The server TypeScript check reported existing errors in `server/agent-background-tasks.test.ts` lines 40 and 41. Build, deployment, and live provider sessions were not run.

The MCP tool is available to interactive project-root sessions with full access. Native tools and shell writes do not pass through it. Additional runtime integration and broader editing operations remain possible follow-up work.
