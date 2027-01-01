---
title: "Grouped MCP management"
description: "Defines service-group metadata, common/project usage resolution, owner boundaries, private summaries, safe scoped registration, onboarding forms, session sync indicators, and two-step Cloudflare consolidation. Links saved readiness, ACP application, external source editing, and verification."
created: "2026-11-05"
updated: "2027-01-01"
---

## Responsibilities and storage

[ADR 0141](../decisions/0141-grouped-mcp-management.md) adds a management layer over the [existing common registry and authentication](shared-mcp.md). `server/mcp-management.ts` owns grouping and usage; `server/mcp-management-routes.ts` adds authorization and saved readiness. `shared/mcp-management.ts` contains browser-safe types. The default UI is `src/components/mcp-manager.tsx`, with the service list and draft forms (`src/components/mcp-manager-fields.tsx`), the shared **Use in** choice (`src/components/agent-usage-select.tsx`), and localized copy (`src/components/mcp-manager-copy.ts`) in adjacent files. The list uses the [shared agent settings popup](ui-overlays.md#agent-settings-popups). [ADR 0311](../decisions/0311-task-first-skill-mcp-management.md) removed groups, scope tabs, and Cloudflare consolidation from the interface; the stored data and API below remain. It does not scan native source trees to render the managed list.

| Data | Canonical location |
| --- | --- |
| Connection definitions and secrets | Existing `<DATA_DIR>/mcp/servers.json` |
| Group names, assignments, common usage | `<DATA_DIR>/mcp/management.json` |
| Project server/group overrides | `<project>/.mew/mcp-usage.json` |
| Authentication and readiness | Existing private common MCP credential/status store |

`server/project-settings-root.ts` resolves the nearest ancestor containing `.mew` or `.git`, falling back to the supplied working directory. Skills and MCP usage share this boundary. Project files contain usage booleans only; definitions and credentials are not duplicated into them.

## Groups and usage

Each server has at most one group. Custom groups support creation, rename, assignment, explicit ungrouping, and removal. Remote definitions under `mcp.cloudflare.com` or its subdomains infer the Cloudflare group unless an explicit assignment overrides it. Lookalike suffixes and names alone do not establish service identity. Reads never create groups, connections, or files.

For a server and its group, resolve the common preference and then any project override. The old source `enabled` field supplies the server's common default. A server is selected only when its resolved preference and its group's resolved gate are on. Group toggles retain member preferences; removing a group keeps sources/authentication and lets their individual preferences apply. The confirmation states that consequence. Clearing a project preference restores common inheritance. Turning on a server whose group gate is off opens the gate in the same scope and turns off the members that were ineffective. A new Cloudflare connection is left ungrouped when that gate is off.

The inventory distinguishes requested server usage from effective group-gated usage. Each group reports both `enabledCount` and `readyCount` (enabled members whose saved status is `connected`), and each server connection summary includes saved `status`, optional `toolCount`, and `checkedAt` without treating saved readiness as continuous health monitoring. JSON, environment variables, headers, and URL paths/queries are excluded from summaries. Safe endpoint labels contain only origins or the `stdio` transport label.

## Onboarding and session visibility

The list has three sections: **Connection needed** (used here but not connected), **In use**, and **Not in use**. Rows that need work show **Connect**, **Log in**, or **Reconnect** to owners. The row switch changes this project when it has its own choice or the user is not an owner; otherwise it changes all projects.

**Add connection** lists remote services first. Choosing one creates the server and starts connecting; a service already registered at the same origin opens instead. Below it, owners can enter a web address, a command (line-separated arguments, optional working directory, and `KEY=VALUE` lines), or JSON, then choose **Add and connect** or **Add only**. New connections default to this project only.

**Use in** maps to the saved common and project values: all projects (on, none), this project only (off, on), all except this project (on, off), and off (off, none). Nonowners see only the choices that keep the common value.

During sign-in, the callback address field is expanded unless the page itself is open on a loopback address.

When opened from an active agent panel, the MCP Manager compares `SessionMeta.mcpServers` with the current enabled and connected common servers. When they differ, it shows a bar. For runtimes that can reload, the bar says the change applies with the next message and offers **Apply now**; for others it offers a new conversation. Native imports in the external harness modal preserve the source file and offer **Connect now** and an optional **Delete original**. **Edit or delete settings** in a connection's details opens the same editor at that connection.

## Mutations and access

All endpoints require authentication and `agent` permission and return `Cache-Control: no-store`. Owners manage common usage, definitions, groups, assignments, consolidation, and authentication. Agent-enabled nonowners may change project usage only. Raw source editing and imports retain the [native harness contract](agent-harness.md).

| Endpoint | Contract |
| --- | --- |
| `GET /api/agent/mcp-management?cwd=...` | Safe connections/groups, common/project usage, saved readiness (`status`, `toolCount`, `checkedAt`), group `enabledCount`/`readyCount`, revision tokens, and Cloudflare preview |
| `POST /api/agent/mcp-management` | Typed usage, create-server, group creation/rename/removal, assignment, and Cloudflare consolidation |

Every mutation carries registry, common metadata, and project metadata revisions. Stale edits fail without overwriting originals. Writes use same-directory temporary files, reject symlink destinations, and enforce the 2 MiB read limit on the complete UTF-8 output before writing. A source is written before its usage sidecars; partial completion produces an explicit error. Project-only registration writes a disabled source default and common-off/project-on usage, preventing activation in other projects even if a sidecar write fails. Explicit use changes preserve definition bytes and authentication identity.

## Cloudflare consolidation

This operation is available through the API only. It uses `https://mcp.cloudflare.com/mcp`. It displays the chosen existing unified connection by name or adds a new one. It never merges authentication merely because endpoints share a host. The owner first adds/prepares the unified connection, then verifies its tools and selects dedicated registered Mew connections to stop using. The API rejects nonempty retirement selections until the unified connection's saved state is `connected`.

Only explicitly selected dedicated common connections are disabled. Their definitions and credentials remain. A project-only new connection starts off elsewhere; an existing unified connection keeps its group membership. Consolidation enables that server and its actual group gate in the selected scope. A project transition preserves other projects' preferences and effective usage. No provider login, network connection, or native edit occurs just by opening, grouping, or changing usage. Authentication still requires the existing explicit Connect flow.

## Runtime and verification boundaries

`resolveMcpUsage()` is the shared selector. ACP new/load/clear combines selected names with saved readiness before constructing common bindings and exposes the bound names in `SessionMeta.mcpServers`. Internal debugger and Mewpet bindings keep their own rules. The bridge and authentication controller no longer treat the old source flag as a hard credential gate: users can prepare authentication while use is off, and a use toggle does not invalidate approval. An active conversation applies changes before its next prompt under the [runtime application rules](shared-mcp.md#runtime-application).

External runtime definitions remain independent and may expose duplicate tools even after import. Group switches govern Mew common connections only. No provider-native suppression, filesystem isolation, or live tool-list reload is claimed. The [work record](../work/grouped-mcp-management.md) records isolated store, HTTP, ACP, stdio, authentication, and desktop/mobile browser checks separately from operational application.
