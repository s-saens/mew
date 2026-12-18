---
title: "Workspace authorization and file permissions"
created: "2026-09-16"
updated: "2026-12-18"
description: "Defines owner-only workspace authorization, file and feature restrictions, live public file updates and read-only database snapshots, server-data boundaries and session revalidation."
상위파일: "MOC.md"
---

[Security operations](../../../docs/operations/security.md) · [Single-owner decision](../decisions/0228-single-owner-workspace.md).

## First administrator

The [local setup contract](first-owner-setup.md) creates one owner. Old installations keep the unique owner, or require the host operator to select one. Login, session validation and account-bound credentials resolve the active owner by stable ID.

## Mewlink local login

The host accepts its owner's password or the single verified Mewlink identity linked to that owner. Local login is required for work HTTP, presence and collaboration. The remote bootstrap and exact read-only public capability paths have separate admission. Active remote requests and trusted browser sessions revalidate their authority. [Remote authentication](remote-access.md#approved-mewlink-account-login).

## Owner-issued password resets

Use the host CLI for owner password recovery. The workspace has no other user accounts to administer. [Owner recovery](../../../docs/configuration/accounts.md#user-management-on-the-host).

## Public capability links

The owner sets a file or directory to private, view or edit in its original workspace. The record authorizes requests under that path through two addresses: a random capability (`/api/public-shares/{f|d}/{id}`, read-only) and a page address (`/api/public-shares/pages/{name or code}/…?path=`, with `path` inside the addressed publication). `server/public-addresses.ts` draws 8-character codes from an alphabet without confusable characters and validates custom names (2–64 lowercase Latin, digits, Hangul, single inner hyphens; all-digit and host route names reserved). `PUT /api/public-shares/name` sets or clears a name and answers `name-invalid`, `name-reserved`, `name-taken` or `not-published`. `server/public-pages.ts` finds the publication by name or code and then the most specific live publication inside it that covers the requested path. View and edit changes keep the code; `off` retires it and keeps a named record as a private placeholder so republishing restores the name with a new code. [ADR 0275](../decisions/0275-short-public-page-addresses.md).

Each request checks the creator's stable ID and creation time, the workspace and target roots, and the creator's current permissions. Secret files, symbolic links, server data and traversal are excluded, and uncovered paths return 404. Raw responses receive sandbox and cache protections. A management request with `descendants: true` also deletes publications nested under the target in the same workspace (named ones become private placeholders), so the subtree follows the target's setting. Records without `access` predate editing and stay view-only; legacy `mode: edit` records still need edit permission over their scope. Links from retired accounts cannot be reused by republishing.

Path pages add three narrow grants. Edit publications accept `PUT …/file` for existing text files with a matching version tag, rejecting database row pages and changes to embedded database references. `…/raw?from=&src=` serves media outside the publication only when the published Markdown document `from` contains the reference `src`, resolved against that document.

`…/db/{id}?from=` returns a read-only snapshot only if the published Markdown file embeds that database. `withShare` resolves an explicit workspace from the stored publication. The publisher must retain database access and unrestricted read access to the file project. The catalog must match the workspace and file root, including a permitted Files or Wiki alias. Unbound legacy records stay inaccessible. The response omits the owner path and linked row pages. [Feature contract](../features/appearance-accounts-operations/accounts-roles-feature-permissions-and-guest-sharing.md#public-file-and-folder-links).

### Live public file updates

Both public `GET …/file` routes accept the last file tag in `since` and the optional `databaseRevision` in `databases`. A matching request waits up to 12 seconds for a file or database change. The server repeats publication and path checks before returning a fresh snapshot or JSON `null` for an unchanged file. Readers of the same file share an OS watcher. A disconnected reader releases its subscriptions.

The server derives database subscriptions from saved Markdown blocks in the publication's workspace. The opaque revision signals that the editor should fetch fresh snapshots through the authorized public database endpoint. Private event payloads, workspace sockets and collaboration rooms remain unavailable. See [ADR 0273](../decisions/0273-live-public-files.md).

## Storage and paths

Existing feature and file restrictions in `MEW_DATA_DIR/access-policy.json` still apply to the owner's ID. Workspace rules use canonical roots and paths. Anonymous HTTP requests cannot use a historical guest grant to read or modify workspace files. Keep this file with instance backups. Removing an owner restriction can also restore access through links in the affected subtree. Review published links before changing an old policy on the host.

Documents, subprojects, root aliases, and symbolic links are evaluated by their actual paths, so restrictions cannot be bypassed through another alias. Paths outside the workspace and blocked paths are rejected. Recursive moves, copies, and deletions are rejected upon encountering a directory symbolic link to prevent scope escapes and cycles.

Authenticated file access to `.git` follows ordinary file permissions, including recursive deletion of a containing folder. Guest access and public capability links still block Git metadata. The default hidden list may hide `.git`, but it is not a fixed API restriction. Git metadata can contain credentials and hooks; grant file access accordingly. See [ADR 0174](../decisions/0174-git-metadata-file-access.md).

The general file boundary always rejects not only folders named `.data` but also the actual `DATA_DIR` and all descendants. This applies even when renamed through `MEW_DATA_DIR` or when the default XDG data folder is inside the workspace. File and folder symbolic links and descendant paths that do not yet exist are also checked using their actual parent paths. Neither owner nor explicit file allow rules can lift this block. These paths are also hidden from project lists, trees, and catalogs.

APIs requiring project-wide permissions, such as Git, DB, tasks, and feature lists, also require the current `serverFiles` permission if the data folder is included. This permission already allows access to OS files through the separate server file explorer and is enabled by default for the owner. Therefore, an existing `.data/` in the Mew repository does not cause a blanket block on normal owner project work. Exceptions are not granted by role name alone; revoking `serverFiles` or restricting explicit file permissions still applies the corresponding checks. Data path blocking in general file APIs remains in effect.

When `MEW_DATA_DIR` is explicitly configured as an ancestor of the fixed managed-project root, general project-file APIs allow the `~/.mew/projects` subtree. They continue to deny instance state outside it and reject symbolic-link escapes from it. This keeps managed projects usable without exposing the YAML registry, accounts, sessions, or other server data.

## Server boundaries

The feature middleware and WS authorize in `server/reqAuth.ts` are the actual boundaries. Trees and searches return only permitted items, and raw content, downloads, PDFs, history, comments, table widths, and attachments also check file permissions. Folder moves, deletions, and copies check descendant block rules as well. Upload destinations are checked again after multipart parsing, and link propagation from document title changes applies only to editable files.

`/api/raw`, `/api/asset`, and the server file explorer's `/api/fs/raw` block script execution with CSP sandbox to prevent user files such as HTML and SVG from executing with the privileges of the Mew origin.

Terminal, agent, collaborative editing, DB, presence, and live WebSockets compare the scheme, host, and port of the browser-sent `Origin` against the request origin. Different ports on the same host, subdomains, `null`, and invalid Origins are rejected. Compatibility is retained for non-browser clients without Origin; because browser WebSockets send Origin, this exception cannot allow pages from other origins to use cookie authentication. Mewlink, which uses the central origin, permits an exception only for a live P2P context verified and linked by the server, while retaining existing authentication, feature, and revocation checks. The same policy applies to production and development servers.

Attachment `/api/asset` cannot be viewed merely by knowing its UUID. View permission for the corresponding `.mew/assets/` file is required, and responses are not cached. Publish the containing folder to share a document and its assets.

Opening a host-loopback project app requires an authenticated session with terminal access. Provider sign-in checks the corresponding agent, GitHub or MCP job permission. [App preview sessions](app-preview.md) and [provider sign-in jobs](login-desktop.md).


File rules apply to the **mew file API**. Server control features such as agents, terminal, native browser and server file explorer operate with OS permissions and are not sandboxed by file rules.

## External debugger

The [external DAP debugger](../features/terminals-agents-automation/external-dap-debugger.md) requires terminal feature permission for the owner and project-wide file read and edit permissions for the current project. Adapter installation and execution and debug targets operate with server OS permissions and are not sandboxed by file ACLs. Permissions are checked on every debugger HTTP request, and running sessions are revalidated on policy changes and every 5 seconds. Requests with mismatched accounts, projects, or sessions are not executed. Independent sessions, child connections, threads, and references for each pause revision are checked, and the same permissions apply to memory and value writes. Since the internal DOM browser was removed, analysis connections that select a general Mew browser tab are not provided. The external DAP debugger and analysis file import are retained.

The optional `mew-debugger` agent MCP requires the `agent` feature and per-account, per-project `agentBridge` activation in addition to debugger permissions. It rechecks every call, on policy changes, and every 5 seconds through a private Unix socket bound to the account and project, and closes connections when sharing is disabled, permissions are revoked, or the project changes. Commands require the exact session, connection, and pause revision and use the same allowlist as HTTP. Tool installation, arbitrary DAP/CDP, and other accounts' targets are not exposed.

[Mew common MCP](shared-mcp.md) requires the authenticated account's `agent` permission for inventory, status, and ACP runtime use. Its definitions and OAuth credentials are shared installation data under `DATA_DIR/mcp`. Raw definition details, definition mutations, imports, and authentication changes additionally require the owner role. APIs cannot select an arbitrary registry or credential path. Existing private registries are preserved without automatic promotion or fallback.

Connection jobs and login desktops remain bound to the initiating account and revalidate its live session/access and the shared configuration while approval is pending. One pending job per shared registry/server name prevents competing approvals across accounts; only the initiator receives its login stream. Cancellation and disconnect close temporary callbacks and transports. Account deletion cancels that account's jobs and retains the existing cleanup of its legacy private MCP directory, while preserving shared definitions and credentials. Credential epochs block delayed writes from restoring explicitly cleared tokens. Native global source files continue to belong to the server OS user. MCP commands execute with server OS permissions and do not add process isolation.

## Permission changes during active connections

On save, `accessChanges` revalidates existing connections. Agent, terminal, collaborative editing, remote screen, and browser sockets disconnect unauthorized connections and also check input and output. DB subscriptions check feature and project access. Idle socket authentication is rechecked every 5 seconds.

presence sends a content-free `permissions` signal, and the client reloads `/auth/me`, the tree, and open file permissions. Unauthorized windows and files are closed, and files with only edit permission revoked become read-only. Content caches are discarded, and revalidation also occurs on reconnection. Data users have already downloaded and processes running on the server are not retroactively deleted or terminated.

## Verification

Account and transport tests use temporary stores to exercise legacy directories, CLI recovery, saved sessions and Mewlink connections. The [work record](../work/single-owner-workspace.md) lists the checks performed for the transition.

`server/server-data-path.test.ts` checks that arbitrarily named data folders inside the workspace and file/folder aliases are blocked in general file GET/PUT, ACL, trees, and catalogs while safe sibling paths remain accessible. It also checks Git, task, and feature list access for accounts with server file permissions, permission revocation, and file rule enforcement. `server/websocket-origin.test.ts` checks rejection of different ports, schemes, and Origins for each WebSocket type, same-origin and non-browser compatibility, and the lifetime of verified P2P contexts. This security fixture prohibits PTY creation.

## Task panel

The object list `/api/task-list` requires login and view permission for the entire current root; writes also check full edit permission. The request root and account are checked against the current session so that requests made just before switching are not saved to another project or account. Accounts with read-only access can retrieve the list. This follows the [input and storage contract](task-list.md).

## Mewpet global skins

List and image reads in `/api/mewpet/skins` are public display data like built-in skins and are allowed for all roles. Adding, editing, and deleting are instance-wide changes and are owner-only. Global skins are not filtered by the active project's or Documents file ACLs. The server checks the actual image format, size, frame count, and manifest and rejects paths outside the folder and symbolic links. Uploads are limited to 4 MiB per image, 24 MiB per skin, and a maximum of 16 actions, and existing valid files are preserved on failure. Skin lists are shared across other accounts and projects on the same server, but selection preferences remain within the existing browser scope.
