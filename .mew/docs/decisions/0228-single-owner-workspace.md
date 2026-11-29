---
title: "0228 — One workspace owner per installation"
description: "Adopts a single local owner, preserves stable account identities during upgrades, and limits visitor access to read-only publication."
status: accepted
created: "2026-11-29"
updated: "2026-11-29"
---

## Context

Mew terminals and AI agents run with the server OS user's permissions. Hosting multiple workspace users under that identity required separate Git credential selection, account administration, and file policies while sharing the same OS execution privileges. The owner still needs access from several devices and a way to share work with readers.

## Decision

Admit one local owner per installation across password, Mewlink, and trusted-browser sessions. Keep owner identity keys and the existing authentication methods. A single historical owner remains active. A host operator must choose among multiple owners or recover an ownerless installation locally. Preserve inactive account data and credentials in place. Retain restrictions on the active owner's published files. Visitors can read a published resource through its existing capability URL. Retire anonymous workspace grants and public writes.

## Alternatives and consequences

An optional team mode would retain two account models and their administration surfaces. Removing login entirely would give anyone reaching the host access to the owner's shell and agents. The single-owner model preserves device synchronization and AI conversations and ends separate workspace logins for collaborators. Existing shared project files, comments, and installation-wide settings retain their original shared scope.

This decision revises the multi-account portions of [account permissions](../history/decisions/0150-mew-account-feature-and-file-permissions.md), [Mewlink self-linking](0007-mewlink-self-service-linking.md), [account resets](0100-owner-password-reset.md), and [public file and folder links](0097-public-file-folder-links.md). It extends [workspace login](0224-require-workspace-login.md) to former local accounts and guest file requests. [Member chat retirement](0215-remove-member-chat.md) continues to apply. [Owner upgrade instructions](../../../docs/configuration/accounts.md#upgrading-an-existing-installation).
