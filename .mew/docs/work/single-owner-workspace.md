---
title: "Single-owner workspace transition"
description: "Implementation and local verification of owner-only access, migration of existing installations, and read-only public links. Records recovery of a legacy multi-owner login lockout through local owner selection."
created: "2026-11-29"
updated: "2026-12-01"
---

The workspace now uses one owner. The host preserves existing account IDs and data and requires explicit local selection when several owners exist. Browser entry, Mewlink, stored sessions, account management, the demo, and published links follow the [access decision](../decisions/0228-single-owner-workspace.md). [Upgrade and recovery](../../../docs/configuration/accounts.md#upgrading-an-existing-installation).

Group chat and DMs were already removed. The transition retains the owner's AI conversations, document comments, private memo tabs, GitHub credentials and multi-device editing.

## Verification

- `npm run build` passed the TypeScript and production UI build. `npm run lint` exited successfully with warnings.
- An isolated 18-file integration run passed all 83 tests covering CLI recovery, setup, owner sessions, archived members, Mewlink, public links, Git credentials, agent settings, scheduled prompts, memos and device access. The scheduled-prompt suite also passed its six tests separately, including the legacy cron runner guard.
- A broader 100-file run reported 391 passes, four failures, one timeout cancellation and one skip. The tmux command suite passed all five tests on an isolated rerun. An unmodified HEAD snapshot reproduced the remaining results in the advanced debugger, server-data-path and demo-pet fixtures and the Mewcat WebSocket timeout. The separate demo browser flow also requires a pinned repository snapshot absent from this checkout.
- Wiki descriptions validated. The repository-wide link check found 38 existing errors, including 37 in the unmodified HEAD snapshot and one in a pre-existing untracked task. No new broken targets appeared.
- The verification used local test stores. Production data, remote services, and the running server were not migrated or restarted. The new backend takes effect when the operator updates the running host.

## Legacy owner login recovery — December 1, 2026

The host account directory contained four owner records, including a legacy test account, and no selected `ownerId`. The owner-only lookup therefore rejected the original owner's login before password verification. The user identified the original account, and the documented local `select-owner` command selected that existing ID.

A private copy of `users.json` was retained in the installation data directory before selection. Comparing the parsed directory before and after confirmed that only `ownerId` changed; profiles, password credentials, and Mewlink bindings remained intact. An account lookup recognized the selected owner and rejected the other stored accounts. The running host's authentication status endpoint returned HTTP 200. No server lifecycle operation or password reset was performed. Successful browser sign-in with the user's password remains for the user to confirm.

`node --test server/users-cli-identity.test.ts` passed, including cross-process owner selection and reloading an already cached directory. `npm run check:docs` validated all 807 descriptions and reported 37 existing broken links outside the changed documents. No application code changed, so no application build was required.
