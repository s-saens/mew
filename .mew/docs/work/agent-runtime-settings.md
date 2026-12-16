---
title: "Agent runtime settings improvements"
description: "Records settings loading and motion, the responsive layout, picker and update actions, provider sign-in recovery, Kimi login region selection, Codex device-code priority, and installation and removal checks for all nine AI runtimes."
created: "2026-11-17"
updated: "2026-12-12"
---

# Agent runtime settings improvements

The runtime settings dialog now groups installation and account actions separately from advanced execution settings. Claude and Codex describe the connector status and the distinct CLI and login requirements. Saved command and argument overrides can be cleared, and individual environment variables can be removed without replacing other masked values. New values are concealed during entry. See the [runtime settings contract](../../../docs/configuration/agent-runtimes.md).

Local verification covered settings merge, clearing and removal, asynchronous runtime status checks, and a 390px browser interaction with mocked runtime APIs. The project build and lint were run. The documentation checker found existing missing links across the repository, including the pre-existing MOC reference in the runtime guide. The settings screen does not check the host Codex CLI or install it; connector presence alone remains the selection criterion. Real provider installation and login were not exercised, and the server was not restarted or deployed.

## Removal and reset follow-up

The management section exposes execution-settings reset and runtime removal with separate confirmation and explicit scope. Automatic removal remains disabled where no fixed safe uninstall command is registered, including the Claude and Codex connectors bundled as Mew dependencies. No provider runtime was actually removed.

Local checks: the settings browser test exercised reset cancellation and confirmation, unavailable removal, and a supported removal using mocked APIs; settings storage regressions also passed. Lint completed with warnings. The documentation checker reported 39 pre-existing link errors. The project build was run locally. No running server was restarted and no deployment was performed.

## Runtime list refresh after removal

Runtime settings now publish the refreshed runtime list after installation or removal so open selectors and agent setup update their actions. A mocked browser regression reproduced the missing Install button after removal and passed after the fix; it also checks the existing settings dialog. The two targeted browser tests and the project build passed; lint passed with warnings. The documentation check still reports 39 existing link errors. No provider runtime was removed, no server was restarted, and no deployment was performed.

## Runtime settings navigation on 2026-11-18

The previous dialog put install, login, reset, and uninstall actions on the same screen, with a Save button even when no execution settings had changed. The dialog now opens on the installation and account overview. Launch options and management actions each have a dedicated view. The [runtime guide](../../../docs/configuration/agent-runtimes.md#installation-login-and-subscriptions) lists the tasks available in each view.

All 20 focused tests passed. Browser checks at 360px and 1100px covered keyboard navigation, stable tab positions, pending edits across tabs, reset and uninstall confirmations, and the separate Codex connector and CLI statuses. At 360px the Save button stayed within the viewport after ten environment rows were added. The suite also covered account actions, installation progress, updates, settings storage, and shared translations. The browser tests used mocked provider APIs.

The local build passed, including TypeScript, and lint passed with warnings. The project-wide localization check flagged Korean UI literals outside the runtime settings changes. The documentation checker validated descriptions and reported the same 39 broken links as before the edits. Live provider operations and physical-device checks remain unverified.

## Runtime picker notices and terminal actions on 2026-11-25

Warnings and errors now open from colored exclamation icons in the runtime row, keeping long messages from changing the list height. When a new update is available, the picker offers the update action first. The terminal button becomes usable once the job has a session. See the [runtime picker contract](../features/terminals-agents-automation/ai-runtime-installation-authentication-and-settings.md#implementation-details).

An isolated copy of committed main with the task changes passed `npm run build`, including TypeScript. The 11 focused tests passed, covering desktop and mobile warnings, update and install transitions, terminal access, settings, and translations using mocked APIs. Lint passed with existing warnings. Additional new-tab shortcut, Kimi registry, and repository-wide localization checks also failed on the baseline. The documentation checker validated the wiki descriptions and reported 39 existing link errors in the shared checkout. Whitespace validation passed.

The running Mew instance at `127.0.0.1:5000` served the new UI entry point and the reachable agent panel and runtime settings bundles. All returned HTTP 200 and matched local `dist` assets by SHA-256. The server process stayed running throughout the check. Provider installations and physical-device checks remain unverified.

The follow-up removes the picker terminal action on update success. An open popup shows the result, and the Updates screen retains access to the session. Six Chromium tests passed across the picker, installation, and Updates screen with mocked APIs. TypeScript and the production build passed. Lint reported existing warnings. The documentation checker validated descriptions and reported 39 existing link errors. The running instance served the new entry assets and AgentPanel bundle with HTTP 200 and matching SHA-256 checksums. No provider update was run for verification.

## Kimi Code sign-in recovery on 2026-11-26

Kimi Code 2.7.3 rejected a saved `--debug` launch argument. Removing the argument restored ACP initialization. The new session requested authentication, and independent CLI checks obtained device authorization URLs for both regions. The account holder still needs to approve the login.

The [agent login screen](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#login-screen) now restores the sign-in choices after consecutive status request failures. The focused suite passed 11 checks, including a mobile Chromium regression for retry and provider error display. The wider browser suite reproduced a tab-switching assertion failure on both the previous and changed versions. The project build passed, lint completed with warnings, and the documentation checker validated descriptions and reported 39 existing broken links. No server restart or deployment was performed.

## Hermes removal ownership on 2026-11-26

Mew reported an executable from a Hermes source installation as installed, then called uv to remove a package outside uv's tool store. The removal action now checks ownership before running uv. It directs users of external installations to the original installation method. See the [runtime guide](../../../docs/configuration/agent-runtimes.md#installation-login-and-subscriptions).

The build and all 16 focused tests passed with isolated data. A local uv smoke test installed and removed a synthetic package in a temporary tool store. The host's source executable returned the intended guidance, and the provider's dry run identified service and shell changes. The host installation and active gateway were preserved. The Windows launcher comparison was unverified on a native host. Lint passed with warnings, and documentation validation reported existing broken links. Server rollout remains pending.


## User-browser agent sign-in on 2026-11-26

Reviewed all entries in the runtime registry. Codex, Claude Code, both Kimi Code regions, and Cursor now default to the user's browser. Codex and Claude also offer a host-browser path. The pinned Antigravity ACP 1.1.1 advertised Google OAuth, Enterprise, API key, and Agent Platform in an isolated initialize probe. Google OAuth remains on the host browser. Hermes, OpenCode, OpenClaw, and Prime keep their provider-directed terminal flows. The tmux entry opens a shell. The [runtime guide](../../../docs/configuration/agent-runtimes.md) lists the paths, and [ADR 0221](../decisions/0221-agent-sign-in-in-user-browser.md) records the decision.

The 55 focused server checks and the narrow Chromium login scenario passed. They covered allowlisted links and codes, duplicate starts, account and project scope, cancellation, the live Claude code prompt in an isolated tmux pane, interrupted terminal jobs, and host-viewer cleanup. The mobile-size browser fixture covered retry, code entry, approval status, and continuing after a host-browser error. Registry and ACP checks also passed with isolated runtime settings and executable discovery. The production build passed, including TypeScript. Lint completed with warnings. The docs check found zero description errors and the same 39 unresolved links as before the change.

Provider documentation, local CLI inspection and fixtures established the available methods. Live provider account approvals and native Windows login remain unverified. The existing Mew server process was not restarted or deployed.


## Claude authentication before conversation startup on 2026-11-27

Claude's ACP adapter can create an empty session while signed out and reject the first prompt with Authentication required. Opening a fresh Claude tab now checks the official CLI's authentication status before creating a session. Explicit signed-out status opens the existing login choices without sending a prompt. The UI shows a sign-in status indicator and hides the fresh conversation and composer until authentication and session preparation complete.

The status query uses the session's selected CLI, environment, and cwd, accepts the CLI's signed-out exit code, and has a three-second deadline. The startup probe requests neither model output nor subscription usage. API-key and cloud authentication follow the CLI's reported status. Failed or unsupported status queries retain the ACP authentication fallback. A stored conversation that needs login keeps its original restoration target and resumes it after authentication. See the [session contract](../development/agent-sessions.md#cli-tools-and-process-environment) and [login display contract](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#login-screen).

Local verification passed 23 server tests and two focused browser scenarios. The server fixtures allow unauthenticated session creation to reproduce the reported adapter behavior, then verify that Mew opens login before any session or prompt request, permits authenticated/API-key/cloud sessions, handles unsupported status, and restores the saved conversation after login. Browser checks at 390px and 1100px in both themes verify the hidden composer, login choices without a sent message, and waiting for session readiness after authentication. The second scenario verifies the existing external-browser sign-in flow.

The production build passed, including TypeScript, and lint completed with warnings. Documentation metadata validation passed and link checking reported the same 39 baseline errors. The checks used isolated CLI/ACP and browser fixtures. Live account approval, deployment, and server restart were outside the verification.

## Canceling a browser sign-in on 2026-11-27

The mobile Claude login panel stayed on the approval form when an older host returned HTTP 404 for cancellation. A Chromium regression reproduced the disabled login choices before the fix. Cancel now pauses polling and returns to the choices on success or when the cancellation route is unavailable. The latter case explains that the host could not confirm cancellation. See the [login screen contract](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#login-screen).

A separate Mewlink regression reproduced a missing JSON body on a streamed DELETE. The host now supplies HTTP framing for that request, preserving the tab ID used to identify the login attempt. See the [P2P access contract](../development/remote-access.md).

Two Chromium sign-in scenarios passed. The Claude fixture ran at desktop and mobile widths in both themes. It covered successful cancellation, HTTP 404 and 405, retry after a permission error, and a late success response after dismissal. All 15 focused route, transport and locale tests passed on a serial run. The native P2P browser test timed out once during a parallel run. The production build, including TypeScript, passed. Lint finished with warnings. Documentation metadata passed and the link check reported the same 39 existing errors. Verification used fixtures without live Claude approval, deployment or a server restart.

## Removal and reinstallation for all nine AI runtimes on 2026-11-28

Antigravity, Codex, and Claude could appear installed while their removal buttons stayed disabled. All nine AI runtimes now offer removal. The confirmation identifies whether Mew will remove verified installation files or disconnect an externally managed executable. Install restores the runtime in either case. The [runtime guide](../../../docs/configuration/agent-runtimes.md#remove-or-reinstall-an-agent-runtime) lists the supported installation layouts. [ADR 0226](../decisions/0226-agent-runtime-removal.md) records the ownership and availability rules.

Isolated tests exercised installation, removal, and reinstallation across the nine providers. They used local npm packages, a temporary uv tool store, and native installer fixtures. Chromium checks at 360px and 1100px covered cancellation, confirmation, and the refreshed Install action. A read-only check on the development host identified removable installations for Antigravity, Codex, and Claude and a source checkout for Hermes. Live provider installations and native Windows and macOS execution were outside the verification.

The local production build passed, including TypeScript. Lint completed with warnings. Of 186 tests across the selected suites, 185 passed. The demo pet sprite test also failed on the unchanged revision. Documentation validation found no description errors. Repairing the runtime guide’s parent link reduced the existing unresolved links from 39 to 38. The running Mew server and the host’s provider installations were left in place. No deployment was performed.

## Mobile settings layout on 2026-11-29

The settings dialog used a fixed top offset, which left short tabs floating above the middle of tall screens. Runtime settings now open as a bottom sheet on phones and a centered dialog on wider screens. The header shows installation status across all three tabs. Overview groups connector and CLI details separately from the account and its actions. See the [runtime settings guide](../../../docs/configuration/agent-runtimes.md#installation-login-and-subscriptions).

Local Chromium checks covered the 639px and 640px boundary, all three tabs at 360px and 1100px, and a long environment-variable form with visible Close and Save controls. Light and dark captures included the signed-out Claude screen. Account and runtime actions used mocked provider responses. All 12 focused browser and localization tests passed. The production build passed, including TypeScript, and lint completed with warnings. Documentation metadata passed. The link checker reported the same 38 unresolved links as before the change. Physical-device testing and deployment were outside this verification.

## Kimi login region selection on 2026-12-01

The `.com` login started Kimi Code 2.8.1 without a region flag. The CLI issued a `.ai` approval link, which Mew correctly filtered out for the selected method. The panel kept showing its preparation message. Both buttons now pass the selected region to the CLI. See the [runtime matrix](../../../docs/configuration/agent-runtimes.md#model-and-permission-defaults-and-runtime-selection).

The regression test failed against the previous command and passed after the fix. All 56 focused tests passed, including checks for both regions, the host login command, and device-link parsing. The production build and type check passed. Lint completed with warnings. Documentation metadata passed, and the link checker reported the same 37 missing targets as before the change. Live approval with a mainland account remains unverified.

## Codex login method order on 2026-12-10

The Codex connector’s API key appeared above ChatGPT device-code sign-in. Mew now sends its registered device-code method first when it supplies that method. See the [login screen contract](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#login-screen).

The login-order regression failed before the fix and passed afterward. All 55 focused server tests and the Chromium sign-in scenario passed. TypeScript and lint on both changed TypeScript files passed. Documentation metadata passed. The link checker reported the same 37 missing targets as before the change. Verification used fixtures. The project build, live provider approval, server restart, and deployment were outside this verification.

## Runtime sign-in layout

The runtime icon and title identify the account connection panel throughout sign-in. The approval area groups the provider code with its copy action and browser link. The sign-in and Claude authentication browser tests passed locally, as did the app type check. Scoped lint completed with warnings, and the documentation check reported 36 missing link targets elsewhere. Build and deployment were skipped.

## Loading and resizing the settings dialog

Loading placeholders reserve space for runtime status, account details, and launch settings. The dialog animates changes in content height and fades in new sections. The runtime settings browser test covered delayed status, reduced motion, mobile and desktop placement, and scrolling lengthy forms with the save action in view. App and Node type checks passed. Scoped lint reported one existing warning. The documentation check reported 36 existing missing link targets. Build and deployment were skipped.

## New agent tab opens without waiting on 2026-12-12

Pressing `+` showed the restoring view until `/api/agent-cwd` answered, and a new Claude tab hid its composer until the authentication check and `session/new` finished. The panel now reuses the working path the server already resolved, reads the runtime list when it mounts, and shows the Claude composer immediately. This supersedes the hidden composer described in the 2026-11-27 entry; the server-side authentication check is unchanged. Messages sent during preparation use the existing initialization queue.

Verification: `server/agent-connection-ui.test.ts` and `server/agent-new-tab-ui.test.ts` browser tests, `tsc -b`, and oxlint (warnings only). No build, deployment, or server restart.

## Agent tabs without default names on 2026-12-12

The agent tab row now hides names that come from the runtime or agent set, leaving the runtime icon and position number; manual renames still appear and terminal tabs are unchanged. Project mentions no longer rename a tab. Stored labels are unchanged, so confirmation dialogs and the tab overview still identify tabs. Existing tabs previously named after a mentioned project keep that name.

Verification: `agent-new-tab-ui`, `agent-close-ui`, and `agentTabs` tests and `tsc -b`. No build, deployment, or server restart.

- 2026-12-12: Removed agent sets. Task defaults, scheduled jobs, AI Commit, the assistant, and Create with AI use a runtime, model, and effort choice ([ADR 0244](../decisions/0244-remove-agent-sets.md)).
