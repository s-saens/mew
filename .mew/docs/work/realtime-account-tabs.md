---
title: "Real-time account tab synchronization"
description: "Records the November 4 implementation of account-shared editor, agent, and terminal tabs, migration, concurrency safeguards, and the December fixes for inherited editor tabs on project creation, path reuse, and restoration on another device. Separates automated checks from application to the running server and physical-device validation."
created: "2026-11-04"
updated: "2026-12-02"
---

## Purpose and result

Share open tabs and selection between devices using the same account. Editor metadata now has a separate account ledger and live invalidation. Agent and terminal tabs subscribe to live account changes and merge local deltas without deleting concurrent additions. Panel geometry remains device-local. The [current contract](../development/account-tabs.md) owns API, migration, preservation, and recovery behavior; [ADR 0133](../decisions/0133-realtime-account-tabs.md) records the ownership change.

## Verification

- Passed 60 tests across `server/agent-tab-state.test.ts`, `server/userUiState.test.ts`, `server/user-ui-routes.test.ts`, `server/editor-tabs-sync-ui.test.ts`, the account/agent/editor tab state utilities, device layout, editor navigation/files, and demo client contracts. The hook integration uses React StrictMode and happy-dom without starting an application or browser service. It checks authoritative restoration against stale device caches, workspace migration, live open/select/close without echo writes, successful and failed draft saves during a remote close, hydration recovery, and scope filtering.
- Passed 2 focused demo transport tests for independent editor-tab storage and existing workspace settings. The complete `src/demo/transport.test.ts` run passed 17 tests and failed its existing pet sprite test (`Cannot read properties of undefined (reading 'width')`). Running that same test from the unchanged HEAD source reproduced the failure.
- `npm run build` passed, including TypeScript project checks. Vite reported its existing large-chunk warning.
- Targeted `oxlint` passed with no errors. Existing App/AgentPanel React warnings remain; the new synchronization modules and editor hook pass without warnings.
- `npm run check:docs` passed description validation but failed link validation. Other concurrent work renamed/deleted documentation entrypoints, leaving unresolved incoming links, including the root README/AGENTS decision-index link. These unrelated documentation changes were preserved. New account-tab contract, decision, and work-record links were inspected against existing targets.
- `git diff --check` passed for this task's changes.

## Application boundary

No deployment, launcher execution, or server start, stop, or restart is performed. The user must apply server-side changes through the project's normal lifecycle. Physical A/B-device behavior is not yet verified. Builds update `dist/` assets served by the existing instance and do not reload server code.

## Other projects’ tabs after project creation — 2026-12-02

A browser fixture reproduced the problem by seeding an old Documents tab, opening another project, and creating a project from the multi-project board. The old client saved the unrelated path in the new project’s editor ledger. The [editor tab contract](../development/account-tabs.md#editor-tabs) defines which records can initialize a project and when an older saved list can be repaired.

All 11 multi-project browser tests passed, including creation and reload with a copied legacy tab. The account and workspace suites passed 45 checks. Another 21 checks covered tab recovery, synchronization, and cache behavior. An isolated HTTP fixture confirmed that the same Documents path returns 200 in its owning project and 404 in the new project. The wider editor-pane fixture timed out waiting for the mobile HTML preview link. Running that fixture on commit `1e50a96` also failed, during its unsupported-file checks.

The project build passed locally, as did lint with warnings. Documentation validation accepted 812 descriptions and reported 37 existing broken links outside the changed documents. Verification used temporary data and browser fixtures. Deployment was off.

## Cross-device recovery and reused project paths — 2026-12-02

A phone-sized browser fixture opened a project with a saved four-tab list and no legacy browser history. Loading its active Markdown file returned 404. The editor checked the remaining saved paths, persisted an empty list, and reloaded without requesting the missing files again. Two-device tests also covered mixed results, files opened during repair, and direct attempts to open a missing file. Registry tests covered creating and cloning at a reused directory and linking an existing directory. The [editor tab contract](../development/account-tabs.md#editor-tabs) defines both initialization and recovery.

The focused registry, editor, synchronization, and browser suites passed 98 checks. Direct project creation and desktop project switching also passed. The linked-worktree UI fixture timed out selecting the worktree as a separate project, at the same step on the pre-change commit `4c788a2`. The build passed its TypeScript and Vite steps. Lint completed with warnings. Documentation validation found 38 link issues outside these changes and accepted all wiki descriptions. Verification used local fixtures and a mobile viewport. Deployment was off.
