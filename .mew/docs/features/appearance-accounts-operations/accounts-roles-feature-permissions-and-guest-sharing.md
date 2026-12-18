---
id: "mew-settings-accounts-access"
parent: "mew-settings"
title: "Owner access and public sharing"
status: "implemented"
created: "2026-09-18"
updated: "2026-12-18"
status_hash: "65b2a28fe6a84c2ae5140eff868f32aefcd8cd25f5aabc3ea17d470b8cd0ec3d"
files: ["server/auth.ts", "server/authRoutes.ts", "server/public-shares.ts", "server/public-pages.ts", "server/public-page-ids.ts", "src/components/public-page.tsx", "src/components/public-share-controls.tsx", "server/reqAuth.ts", "server/usersCli.ts", "src/components/FirstOwnerSetup.tsx", "src/components/AccountSettingsModal.tsx", "src/components/LoginPage.tsx"]
commits: []
description: "Defines owner-only workspace access, owner profile and recovery, cross-device sessions, and private/view/edit publication at `/{projectId}/{path}`, including live document updates and read-only embedded databases."
상위파일:
  - "MOC.md"
  - "_appearance-accounts-operations.md"
---

## Requirements

One owner opens the workspace from any number of authenticated browsers. The owner can edit their profile, change their password, link a verified Mewlink identity and revoke sessions. Account creation through the local first-owner setup is available only on a fresh installation. [First-owner setup](../../development/first-owner-setup.md).

Old manager and member records remain inactive. If multiple owners exist, the host operator selects one. The selected ID continues to own its private records and connections. The upgrade preserves the other accounts' data and excludes it from the owner's profile. [Upgrade and recovery](../../../../docs/configuration/accounts.md#upgrading-an-existing-installation).

### Public file and folder links

The owner publishes a file or folder from the explorer context menu. **Publishing** expands in place into three icon-only choices: private (crossed-out eye), allow viewing (eye) and allow editing (pencil). The choices, an **Apply to all nested items** switch for folders and pages with subpages, and **Copy public link** sit together in one framed panel. Turning the switch on applies the current choice to the whole subtree immediately, and later choices also cover it: nested items lose their own settings and follow this one. Published items show an eye or pencil badge; nested items that follow a parent show no badge of their own.

The address is `{mew address}/{project ID}/{project-relative path}`, for example `/saens/.mew/wiki/Tasks.md`. The project ID is the registered project name; a later project with the same name becomes `saens-1`, then `saens-2`. Mewlink uses `https://link.mew.run/{user}/{device}/{project ID}/{path}`. A private or missing path shows a 404 page.

The page shows only the editor, without panels, dock, menus, line numbers or the mobile key bar. Like the workspace, it sizes itself to the measured visible viewport (`--app-height`), so mobile browser toolbars cannot clip its bottom. A published folder covers its subpages. A published Markdown document shows the images it references and read-only snapshots of databases it embeds in the same workspace. Edit access lets anyone with the address change existing text documents with conflict detection. The databases remain read-only. Inline AI, the full database view, uploads, new files and database row pages stay unavailable.

Visible pages follow saved text changes in place. Older read-only capability links also follow their open file. Path-addressed pages refresh embedded databases when Mew publishes database events. Hidden tabs catch up when visible. A visitor's pending, failed or conflicting save suspends incoming replacements. Successful saves resume updates from the acknowledged version.

Each request checks the publication, its original creator, and the current path and file permissions. Links belonging to an inactive creator stay unavailable. [Public capability contract](../../development/access-control.md#public-capability-links) · [Live updates](../../development/access-control.md#live-public-file-updates) · [ADR 0267](../../decisions/0267-path-addressed-public-pages.md).

## Verification

Check fresh setup and owner recovery, login from multiple browsers, rejection of former accounts and their sessions, remote identity revocation, private memo isolation, and owner versus inactive-creator public links. [Implementation and verification record](../../work/single-owner-workspace.md).
