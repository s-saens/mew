---
title: "Parallel browser startup authentication"
description: "Records parallel local authentication and the automatic login prompt on signed-out workspace entry. Covers regression checks and local verification limits."
created: "2026-11-12"
updated: "2026-11-28"
---

The ordinary workspace entry previously waited for the bootstrap module and its React effect before requesting authentication. It now starts the authentication request alongside the bootstrap import and passes the result into the existing identity and permission setup. The [startup contract](../development/browser-startup.md) describes the route and failure boundaries.

The browser regression held the bootstrap download and confirmed that authentication started before its release. It also exercised the existing guest fallback, remote authentication, and workspace loading gates. `npm run build` passed, including TypeScript; `npm run lint` passed with warnings. The complete startup test file also reported a workspace chunk-graph assertion for `recovery-policy.ts`; the same assertion failed with the original entry file in the current working tree. `npm run check:docs` found 39 existing local link errors, while the description check passed.

These checks do not measure the reported device or network. The build updates `dist/`, which a running server can serve; no server lifecycle operation or deployment was performed. Actual connection time and the contribution of authentication, asset transfer, and workspace initialization remain unmeasured.

## Signed-out workspace entry, 2026-11-28

A signed-out visitor previously had to select **Log in** in the workspace header. On direct entry, Mew now opens the login dialog before downloading the workspace. The visitor can sign in or close the dialog to continue with guest permissions. See the [startup contract](../development/browser-startup.md#runtime-authentication-and-storage-scope).

The cold-start browser regression failed before the fix and passed after it. The tests exercised automatic login, dismissal and reopening, successful login, saved sessions, Mewlink, first-owner setup, and public-share and unknown routes. Of 18 focused tests, 17 passed. The remaining bundle dependency test reported the same five unexpected UI modules on the pre-change commit.

The local build passed, including TypeScript checks. Lint passed with warnings. Documentation checks validated all 798 descriptions and reported the same 39 link errors before and after the change. Verification used local fixtures and a build. Deployment and live-session testing were outside its scope.
