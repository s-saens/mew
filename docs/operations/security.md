---
title: "Security operations guidelines"
description: "Owner authentication, terminal and agent privileges, public viewing links, browser revocation and stored account data."
created: 2026-10-22
updated: "2026-11-30"
상위파일: "MOC.md"
---

# Security operations guidelines

Before providing an instance to others, review this document to determine which features to allow and what to expose and retain. The [access model](access-model.md) owns operating locations and ports, [deployment operations](deployment.md) owns checks before and after public exposure, and the [access control contract](../../.mew/docs/development/access-control.md) owns server permission decisions, storage, and real-time revocation.

## Roles

One Mew installation has one workspace owner. Sign in with the owner's local account from each device. Terminals and agents run with the host OS user's permissions. Anyone using an owner session can operate the owner's tools. Use a separate installation and OS user for another person's development environment.

### Per-file permissions

Workspace file operations validate paths and protect server account data, including through aliases and symbolic links. The server file explorer and shell use the host user's OS permissions. A previous installation's file and feature restrictions for the active owner remain effective. [Access control](../../.mew/docs/development/access-control.md).

### Git operations and external account connections

The owner's GitHub connection keeps its existing account ID, encrypted credentials, and author settings. Retired accounts' credentials stay under their original IDs. [Git connection contract](../../.mew/docs/development/git-connections.md).

## Guest boundaries

Give visitors a [read-only link to a file or folder](../guides/collaboration.md#public-file-and-folder-links). Disabling the link revokes future reads. A visitor can retain a copy already downloaded. Old anonymous workspace file grants no longer authorize direct requests.

## Mewlink device access

Sign in to the host with the owner's password or the owner's linked Mewlink identity. Device registration alone grants no workspace access. Other people cannot request or receive a local account from a Mewlink address. [Owner identity linking](../configuration/accounts.md#linking-mewlink-to-an-existing-email-account).

### Keeping browser logins and revoking access

If a logged-in user consents to **Stay signed in on this browser → Remember** in the central parent, the login is retained and bound to the current local account, authentication method, and host-specific browser key. It expires after 90 days of inactivity, and its lifetime is renewed during valid use. Password changes, external connection revocation, account deletion, and current permission checks also apply. Restoring a connection does not automatically replay previous saves or commands.

The central device owner can disconnect all tabs for a specific key and block reconnection through **Manage Connected Browsers → Revoke Access** on the dashboard. This does not apply to other browsers or hosts. **Unregister** is a separate revocation for the entire host.

A lost device with a persistent login can continue using server control permissions. Preventing browser key extraction does not prevent same-origin XSS, malicious extensions, or OS compromise from using the key. Someone who clears browser data and creates a new key may also authenticate again with a valid password or approved external account. If authentication methods have also been compromised, change the password and revoke external connections.

Reauthentication is required after expiration or security revocation. Connections are not guaranteed to remain active during sleep or recover from every network transition. Key and token storage and lifetimes follow the [browser storage contract](../../.mew/docs/development/browser-storage.md#storage-scope-for-remote-local-account-connections), and the design rationale follows the [browser trust decision](../../.mew/docs/decisions/0015-trusted-browser-access.md).

## Authentication

A fresh installation creates its owner through a private, locally issued setup link. An initialized installation stays closed to enrollment. Password resets revoke previous password sessions and require a new password at next sign-in. See [upgrade and recovery](../configuration/accounts.md#upgrading-an-existing-installation) for ambiguous or missing owner accounts.

## Agent window

Agent file tools and commands run with the permissions of the OS user running the server. They can access files outside the workspace, and there is no separate OS-level isolation. Switching the project being viewed does not isolate execution permissions.

**The default permission mode is “Allow All,” which runs without approval and applies to agent windows and scheduled tasks.** If prompt injection from an untrusted document or webpage succeeds, commands may run without intermediate confirmation. Change the mode for each session in the window or adjust the server default. Runtime installation also runs with the server OS user's permissions. Mode and installation settings follow [agent runtimes](../configuration/agent-runtimes.md), and session and execution contracts follow [agent sessions](../../.mew/docs/development/agent-sessions.md).

## Virtual login screens and localhost apps

The general internal DOM browser has been removed. OAuth and account management use a separate login video screen on Linux/WSL, isolated from the host desktop's input and clipboard. Input, screen content, and authentication codes are not saved or logged. CPU/GPU resources and server OS permissions are shared, so this is not a file sandbox.

A login screen belongs to the account that created it and the feature permissions for its authentication task. Agent authentication checks agent permission, while GitHub connections check Git or file editing permission; no separate general browser permission is required. Users can view, provide input to, and close only their own screens. Support conditions, shutdown lifetimes, and the scope of verification of actual authentication follow the [virtual login screen contract](../../.mew/docs/development/login-desktop.md).

`/<port>` app access requires login and permission for the localhost app access feature. Targets are allowed loopback HTTP(S) ports; Mew's own port and bypasses to other targets are denied. Development app JavaScript runs on the connecting device. Apps do not share an origin with the Mew session or full API permissions, and the host's provider credentials, Mew cookies, and visitor IP are not forwarded to the app upstream. Isolation, proxying, and storage standards follow the [localhost app preview contract](../../.mew/docs/development/port-preview.md).

## Settings for external access

The default listening address is loopback (`127.0.0.1`). Check the exposure scope when changing the listening address for direct LAN access. For public installations, retain the loopback bind and public entry point according to [deployment operations](deployment.md).

- Use Mewlink or an HTTPS proxy, tunnel, or VPN instead of exposing the Mew port directly to the internet.
- Use HTTPS. The proxy must forward the original Host and whether the request used HTTPS, and relay WebSocket upgrades.
- Keep the owner login private. For read-only browser access without an account, share a [public viewing link](../guides/collaboration.md#public-file-and-folder-links).
- Do not expose the development server externally, because it serves source code and assets before building.

The current distribution does not support running the app in a container. Do not expose it on the assumption that a container isolates shell access. Installation and application of changes follow [native server deployment](../deployment/native.md), and boundaries for each connection type follow the [access model](access-model.md).

## Stored data

Earlier installations may still have a plaintext `chat.json` in `MEW_DATA_DIR`. Mew leaves that file in place when it removes member chat. Restrict access to the file and its backups because they may contain private messages. See the [member-chat removal decision](../../.mew/docs/decisions/0215-remove-member-chat.md).

Restrict access to server data and backups, including accounts, sessions, permission rules, and conversations, and do not commit them to the repository. Locations and settings follow [environment configuration](../configuration/environment.md), and backup and recovery scope follows [server deployment](../deployment/native.md#4-updates-backups-and-failure-checks). OS user access must be restricted separately from file permissions.

Do not store provider OAuth bearer tokens in the Mew UI or runtime settings. Any such keys remaining from earlier installations are removed at startup. There is also no feature for the server to request arbitrary URLs to retrieve external link titles and descriptions.

The contents of recently opened documents may remain on the browser device. The new persistent content cache uses IndexedDB scoped by account and root; only valid entries from the existing localStorage cache are migrated, and their originals are deleted after successful migration. Logging out or switching accounts also invalidates previous cache operations still in progress. Retroactive revocation of downloaded data is not guaranteed, so log out after using a shared device. Cache lifetimes, cleanup, and the distinction from unsent drafts follow the [file content cache](../../.mew/docs/development/file-loading.md) and [browser storage contract](../../.mew/docs/development/browser-storage.md).

### Project file uploads

The signed-in owner can upload files to writable project locations without a fixed per-file size limit. The server stages incoming data on temporary disk and counts up to 20 upload attempts per account in 15 minutes. A transfer split across multiple requests counts as one upload. Available disk space on the host limits how much it can store. The workspace asks for confirmation before sending a [large file](../guides/editor.md#uploading-large-files).

## Reporting vulnerabilities

Please report vulnerabilities privately through this repository's GitHub Security Advisories instead of public issues. Include reproduction steps and the output of `./mew status`.
