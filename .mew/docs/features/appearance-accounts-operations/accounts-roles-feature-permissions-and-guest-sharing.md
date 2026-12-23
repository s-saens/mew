---
id: "mew-settings-accounts-access"
parent: "mew-settings"
title: "Owner access and public sharing"
status: "implemented"
created: "2026-09-18"
updated: "2026-12-22"
status_hash: "65b2a28fe6a84c2ae5140eff868f32aefcd8cd25f5aabc3ea17d470b8cd0ec3d"
files: ["server/auth.ts", "server/authRoutes.ts", "server/mfa.ts", "server/mewlink-owner-login.ts", "server/public-shares.ts", "server/public-pages.ts", "server/public-page-ids.ts", "src/components/public-page.tsx", "src/components/public-share-controls.tsx", "server/reqAuth.ts", "server/usersCli.ts", "src/components/FirstOwnerSetup.tsx", "src/components/AccountSettingsModal.tsx", "src/components/LoginPage.tsx", "src/components/two-factor-settings.tsx", "src/components/signed-in-devices.tsx"]
commits: []
description: "Defines owner-only workspace access, token-gated onboarding with non-email IDs and Mewlink login, optional TOTP 2FA, signed-in device management, owner profile and recovery, and public publishing at short `/{code}` or custom-name addresses."
상위파일:
  - "MOC.md"
  - "_appearance-accounts-operations.md"
---

## Requirements

One owner opens the workspace from any number of authenticated browsers. The owner can sign in with a local login ID (or email) and password or with a linked Mewlink identity, manage optional TOTP two-factor authentication (with recovery codes) for local accounts, view and revoke individual signed-in devices, edit their profile, change their password, and link or unlink a verified Mewlink identity. Account creation through the token-gated first-owner setup (supporting `mew token` rotation) is available only on a fresh installation. [First-owner setup](../../development/first-owner-setup.md).

Old manager and member records remain inactive. If multiple owners exist, the host operator selects one. The selected ID continues to own its private records and connections. The upgrade preserves the other accounts' data and excludes it from the owner's profile. [Upgrade and recovery](../../../../docs/configuration/accounts.md#upgrading-an-existing-installation).

### Public file and folder links

The owner can open **Publishing** with the eye on the [editor toolbar](../document-code-media-editing/markdown-hotview-source-and-properties.md). The popup shows the current file's own setting. For a published file it also shows the full public URL. Select the URL to copy it or use the pencil to change the name. Save with the check mark or Enter. This control only changes the open file. A published parent folder can still grant access to it. Both the editor and the explorer send publishing requests in the workspace that owns the panel.

The owner can also publish a file or folder from the explorer context menu. **Publishing** is the menu's first entry and expands in place into three icon-only choices: private (crossed-out eye), allow viewing (eye) and allow editing (pencil). The choices, an **Apply to all nested items** switch for folders and pages with subpages, and **Copy public link** sit together in one framed panel. The copy row shows the current address; its pencil opens an inline name field (Enter saves, Escape cancels). Turning the switch on applies the current choice to the whole subtree immediately, and later choices also cover it: nested items lose their own settings and follow this one. Published items show an eye or pencil badge; nested items that follow a parent show no badge of their own.

The address is `{mew address}/{code}`, for example `/aZ3kP9qx`. When the owner requests a link or lists publications, Mew assigns and saves missing codes for active publications in that project. Existing `/share/f/` and `/share/d/` links remain valid. The code is 8 random characters without look-alike characters (`0`, `O`, `1`, `l`, `I`). The owner can replace it with a custom name of 2–64 lowercase letters, digits, Korean and single hyphens, such as `/작업-목록`. All-digit names, host route names and names already in use are rejected. Clearing the name returns to the code. Edit-allowed items warn that a custom name is guessable. Pages inside a published folder add their path: `/{name or code}/child.md`. Mewlink uses `https://link.mew.run/{user}/{device}/{name or code}`. Switching between view and edit keeps the address. Making an item private retires the code; publishing it again draws a new code and keeps the custom name. A private or missing address shows a 404 page.

For a published file, the short address opens the file directly. The client sends an empty relative path and uses the published filename to choose the viewer. Only a folder with a null entry opens a directory listing.

The page shows only the editor, without panels, dock, menus, line numbers or the mobile key bar. Like the workspace, it sizes itself to the measured visible viewport (`--app-height`), so mobile browser toolbars cannot clip its bottom. Public pages and legacy share links localize UI copy from the visitor's browser language (`ko`, `en`, `zh-CN`, `ja`, falling back to `en`) without reading or overwriting `mew:locale`, and update on `languagechange`. A published folder covers its subpages. A published Markdown document shows the images it references and read-only snapshots of databases it embeds in the same workspace. Edit access lets anyone with the address change existing text documents with conflict detection. The databases remain read-only. Inline AI, the full database view, uploads, new files and database row pages stay unavailable.

Visible pages follow saved text changes in place. Older read-only capability links also follow their open file. Path-addressed pages refresh embedded databases when Mew publishes database events. Hidden tabs catch up when visible. A visitor's pending, failed or conflicting save suspends incoming replacements. Successful saves resume updates from the acknowledged version.

Each request checks the publication, its original creator, and the current path and file permissions. Links belonging to an inactive creator stay unavailable. [Public capability contract](../../development/access-control.md#public-capability-links) · [Live updates](../../development/access-control.md#live-public-file-updates) · [ADR 0267](../../decisions/0267-path-addressed-public-pages.md) · [ADR 0275](../../decisions/0275-short-public-page-addresses.md).

## Verification

Check fresh setup and owner recovery, login from multiple browsers, rejection of former accounts and their sessions, remote identity revocation, private memo isolation, and owner versus inactive-creator public links. [Implementation and verification record](../../work/single-owner-workspace.md).
