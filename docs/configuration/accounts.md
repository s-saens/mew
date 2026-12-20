---
title: "Accounts, permissions, and Mewlink identity linking"
description: "Set up and recover the installation owner, manage the owner profile and Mewlink login, and upgrade a server with existing accounts."
created: 2026-10-22
updated: "2026-12-20"
상위파일: "MOC.md"
---

# Installation owner

## First administrator

Open the private setup link on the host, enter your email, and choose a password of at least 10 characters. Mew signs you in. Use the same owner account to open the workspace on another device. A fresh installation needs no Mewlink or GitHub account.

If the setup link expires, reopen the installer or run `npm run users -- setup --json` locally while setup is pending. Keep the token private. [Setup and recovery](../../.mew/docs/development/first-owner-setup.md).

## My account and account management

Open the menu and click the profile card to change your display name, photo, or password, manage your Mewlink login, or sign out. Changing the password invalidates existing password sessions on other devices. To let a visitor read your work, [publish a file or folder](../guides/collaboration.md#public-file-and-folder-links).

### Linking Mewlink to an Existing Email Account

The Mewlink account that registered the device is linked automatically. Because that account can open the workspace, register a passkey or an authenticator app in Mewlink account settings. Until you do, Mewlink recommends it after each sign-in and shows a yellow **!** on the account button. Open `link.mew.run/<username>/<device>` while signed in to that account, and the workspace opens without the local login screen. When you open Mew directly, choose **Sign in with Mewlink** on the login screen. Sign in on the Mewlink page, check the destination address, and choose **Continue**. Mew opens signed in. If your owner account already has a different Mewlink link, that link stays, and the registering account cannot sign in until you remove it.

To link a different Mewlink account instead, go to your device address, verify your Mewlink identity and sign in with your local owner password on the same connection. Complete any required password change. Open **My account**, check the identity, and link it. Subsequent connections can sign in with that identity. You can disconnect a link in **My account**. Device registration and the local workspace login serve separate purposes. [Mewlink authentication](../../.mew/docs/development/remote-access.md#approved-mewlink-account-login).

## Upgrading an existing installation

An installation with one owner keeps that owner's login, project selection, private memos, AI conversations, and GitHub connection. Former members and managers lose workspace access, including through saved browser sessions. Their records remain in storage under their original IDs. Group and direct chat history stays on disk if present. A rollback to a multi-account version can restore the previous access model. Existing owner-created public links become read-only. Links created by inactive accounts stop serving content.

An installation with multiple owner accounts requires a local selection. Until an owner is selected, password login returns the ordinary invalid-email-or-password error for every owner, even with the correct password. Legacy test accounts with the owner role also count. Run these commands in the source installation on the host, using the installation's normal data directory.

```sh
npm run users -- list
npm run users -- select-owner <existing-owner-id>
```

Choose the owner whose existing workspace and credentials you want to use. Selection preserves existing passwords and account data. The running host rereads the account directory after the CLI saves it; refresh the login page and retry with the existing password. No server restart or password reset is required. If repeated attempts have triggered the login limit, wait for the displayed 15-minute window.

If that owner has multiple legacy Mewlink identities, password login still works. Run `list` to see the links, then use `npm run users -- unlink-mewlink <owner-link-id>` to remove unwanted links until one remains.

## User management (on the host)

- To recover the owner's password, run `npm run users -- reset <owner-email>`. Use the temporary password locally and choose a new one when prompted.
- If an existing account directory contains no owner, run `npm run users -- recover-owner <new-email>`. Choose a new address. This creates a fresh owner and preserves the previous accounts.
- If the initialized directory is missing or empty, restore a known-good backup to recover the original owner. To start with a fresh recovery login, run `npm run users -- recover-owner` on the host. It prints the generated login and temporary password. A corrupt directory requires repair or restoration. Keep the setup closure marker.

Owner-specific feature and file restrictions from older installations still apply, including to published folders. Their storage and scope are described in the [access control contract](../../.mew/docs/development/access-control.md#storage-and-paths).
