---
title: "0224 — Require login to open the workspace"
description: "Requires a signed-in session and completion of any mandatory password change before opening the browser workspace. Covers direct and Mewlink entry, session expiry, and public file and folder links."
created: "2026-11-28"
updated: "2026-11-28"
status: "accepted"
---

## Context

On direct connections, a signed-out visitor could dismiss the login dialog and enter a guest workspace. The requested entry flow makes login the only screen available until the user can open the workspace.

## Decision

Require a signed-in session and completion of any required password change before loading or displaying the browser workspace. Use the same full-screen login page on direct and Mewlink entry. Return to it when the user logs out or their session expires. Fresh installations start with first-owner setup.

A visitor with a published file or folder URL can open that resource through the dedicated sharing route. Direct file requests continue to use the server's existing permission rules. [Browser startup contract](../development/browser-startup.md#runtime-authentication-and-storage-scope) · [Public capability links](0097-public-file-folder-links.md).

## Alternatives and consequences

A dismissible login prompt preserved guest workspace navigation, which conflicts with the requested login requirement. Removing the server's guest file permissions would also change access for direct file requests. This decision governs the browser workspace. For account-free browser sharing, publish the file or folder and give the visitor its link.
