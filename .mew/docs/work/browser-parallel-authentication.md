---
title: "Parallel browser startup authentication"
description: "Records parallel local authentication, the initial dismissible login prompt, and its replacement with required full-screen login. Covers regression checks and local verification limits."
created: "2026-11-12"
updated: "2026-11-28"
---

The ordinary workspace entry previously waited for the bootstrap module and its React effect before requesting authentication. It now starts the authentication request alongside the bootstrap import and passes the result into the existing identity and permission setup. The [startup contract](../development/browser-startup.md) describes the route and failure boundaries.

The browser regression held the bootstrap download and confirmed that authentication started before its release. It also exercised the existing guest fallback, remote authentication, and workspace loading gates. `npm run build` passed, including TypeScript; `npm run lint` passed with warnings. The complete startup test file also reported a workspace chunk-graph assertion for `recovery-policy.ts`; the same assertion failed with the original entry file in the current working tree. `npm run check:docs` found 39 existing local link errors, while the description check passed.

These checks do not measure the reported device or network. The build updates `dist/`, which a running server can serve; no server lifecycle operation or deployment was performed. Actual connection time and the contribution of authentication, asset transfer, and workspace initialization remain unmeasured.

## Signed-out workspace entry, 2026-11-28

A signed-out visitor previously had to select **Log in** in the workspace header. The initial change opened the login dialog on direct entry before downloading the workspace. The visitor could sign in or close the dialog to continue with guest permissions. See the [startup contract](../development/browser-startup.md#runtime-authentication-and-storage-scope).

The cold-start browser regression failed before the fix and passed after it. The tests exercised automatic login, dismissal and reopening, successful login, saved sessions, Mewlink, first-owner setup, and public-share and unknown routes. Of 18 focused tests, 17 passed. The remaining bundle dependency test reported the same five unexpected UI modules on the pre-change commit.

The local build passed, including TypeScript checks. Lint passed with warnings. Documentation checks validated all 798 descriptions and reported the same 39 link errors before and after the change. Verification used local fixtures and a build. Deployment and live-session testing were outside its scope.

## Required login, 2026-11-28

The user clarified that the ordinary workspace should be available only after login. The browser now shows the full-screen login page until authentication and any required password change succeed. Logout and session expiry return users to that page. Visitors with a published file or folder link continue to open its standalone share screen. [Workspace login decision](../decisions/0224-require-workspace-login.md).

The final browser run passed 34 of 35 tests across eight files. It covered desktop and mobile login, required password changes, logout, public share links, multi-project workspaces, and session expiry during a pending workspace import. The remaining test reported the same pre-existing authentication bundle dependency failure recorded above.

The first working-directory build and TypeScript checks passed. A later build encountered missing `HTMLElement` types in concurrent editor changes. An isolated export of the staged login changes passed `npm run build`, including TypeScript. Lint passed with warnings. Documentation checks validated 800 descriptions and reported the same 39 link errors as before this change. Verification covered local fixtures and build output.
