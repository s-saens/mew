---
id: "mew-settings-accounts-access"
parent: "mew-settings"
title: "Owner access and public sharing"
status: "implemented"
created: "2026-09-18"
updated: "2026-11-29"
status_hash: "65b2a28fe6a84c2ae5140eff868f32aefcd8cd25f5aabc3ea17d470b8cd0ec3d"
files: ["server/auth.ts", "server/authRoutes.ts", "server/public-shares.ts", "server/reqAuth.ts", "server/usersCli.ts", "src/components/FirstOwnerSetup.tsx", "src/components/AccountSettingsModal.tsx", "src/components/LoginPage.tsx"]
commits: []
description: "Defines owner-only workspace access, owner profile and recovery, cross-device sessions, and anonymous read-only publication of a file or folder."
상위파일:
  - "MOC.md"
  - "_appearance-accounts-operations.md"
---

## Requirements

One owner opens the workspace from any number of authenticated browsers. The owner can edit their profile, change their password, link a verified Mewlink identity and revoke sessions. Account creation through the local first-owner setup is available only on a fresh installation. [First-owner setup](../../development/first-owner-setup.md).

Old manager and member records remain inactive. If multiple owners exist, the host operator selects one. The selected ID continues to own its private records and connections. The upgrade preserves the other accounts' data and excludes it from the owner's profile. [Upgrade and recovery](../../../../docs/configuration/accounts.md#upgrading-an-existing-installation).

### Public file and folder links

The owner can publish a read-only link to a file or folder. Each read checks the capability, its original creator, and the current path and file permissions. Previously editable owner links keep their URLs and allow reads. Links belonging to an inactive creator stay unavailable. Republishing uses a new capability in that case. [Public capability contract](../../development/access-control.md#public-capability-links).

## Verification

Check fresh setup and owner recovery, login from multiple browsers, rejection of former accounts and their sessions, remote identity revocation, private memo isolation, and owner versus inactive-creator public links. [Implementation and verification record](../../work/single-owner-workspace.md).
