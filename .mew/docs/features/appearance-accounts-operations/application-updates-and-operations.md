---
id: "mew-settings-updates"
parent: "mew-settings"
title: "App updates and operations access"
status: "implemented"
created: "2026-09-18"
updated: "2026-12-24"
status_hash: "24b9ec9b4721cf44a384c60d727d8f59e62a1ffb0c0e48aad1304d2d19c99816"
files: ["server/mewUpdate.ts", "server/mewReleaseUpdate.ts", "server/runMewUpdate.ts", "server/supervisedUpdate.ts", "server/cli-host.ts", "apps/cli/src/runtime.mjs", "apps/cli/src/launcher.mjs", "server/updates.ts", "server/updateSessions.ts", "server/runUpdates.ts", "server/updateProcess.ts", "src/components/updates-modal.tsx", "src/components/mew-update-popup.tsx", "src/components/runtime-issue-tip.tsx", "shared/updates.ts"]
commits: []
description: "Defines update checks and actions for Mew, CLIs, independent ACP adapters, and tools, including parallel updates across distinct agent runtimes with sequential same-runtime CLI/ACP and shared npm prefix lanes, the non-blocking bottom-right Mew update popup with live in-place download progress across platforms and explicit Refresh, multi-runtime process review, live hc sessions, automatic terminal cleanup, and persisted per-lane status or failure details."
상위파일:
  - "MOC.md"
  - "_appearance-accounts-operations.md"
---

## Requirements

- On each connection, check for updates to installed Mew-related dependencies and agent runtimes, and notify the user through Mewcat.
- When a Mew release update is available, display a compact non-blocking bottom-right popup (`MewUpdatePopup`) respecting safe areas. Clicking **Update** replaces that button in place with a live progress gauge (`role="progressbar"`) while leaving the workspace fully usable. When the update completes (including after a server restart), the gauge turns into an explicit **Refresh** button with no automatic reload. Dismissing the popup remembers only the current version and reappears for newer versions or active jobs.
- Provide current and latest versions, per-item execution and session viewing, and batch updates under **Updates** in the hamburger menu.
- Users with `system` permission can also open the same screen with **Ctrl/Cmd+U**. The shortcut works even when an editor, input field, or terminal has focus, and does not reopen the screen on key repeat or during IME composition. Screens with dedicated keyboard input enabled give that input priority.

### Scope

- Display Mew, installed standalone agent CLIs, independently managed ACP adapters (`Claude ACP`, `Codex ACP`, `Antigravity ACP`), and system tools in the unified update screen.
- Update distinct agent runtimes in parallel while keeping CLI and ACP updates for the same runtime sequential, and keeping agents that share the same npm prefix sequential in one lane. Run system tool batch updates sequentially in their own lane. If any selected agent installation is in use, let the operator review all blocking processes across the selected runtimes before proceeding. Show progress, failure reasons, and retry actions per item.
- For installation methods that cannot be updated automatically, display the reason and exclude them from batch updates.
- For Codex CLI installed through the official standalone installer, resolve the launcher to the active release and verify that the CLI supports `update`. Compare against the OpenAI stable channel, with GitHub Releases as a fallback, and run `codex update` through the selected launcher. Identified npm installations continue to use their npm prefix and the npm registry.
- For Claude ACP and Codex ACP, compare the active connector version (preferring a newer managed copy under `MEW_DATA_DIR/runtimes/npm/<id>` over the bundled fallback) against npm `@latest` and install updates into the private runtime prefix. For Antigravity ACP, query the official ACP Registry manifest and install versioned releases under `MEW_DATA_DIR/runtimes/antigravity-acp` with atomic pointer swaps. See [ADR 0256](../../decisions/0256-independent-acp-adapter-management.md).
- Run the Mew update last, after all dependency tasks succeed.

- Source Mew, agent, and tool updates use dedicated hc terminals and continue after the update screen closes. Packaged Mew updates use the launcher supervisor.
- From a terminal on any supported host, `mew update` (or `./mew update` for source and Termux installs) runs the same channel-appropriate update: packaged CLI installs stream download/verify/extract/switch progress over the running daemon's private control socket (or stage directly into `current-runtime.json` when stopped), Termux installs delegate to `server/runMewUpdate.ts`, and Git source installs pull, install dependencies, build, and restart.
- Git-based Mew updates run pull, dependency installation, build, and restart in order. On build failure, keep the running server and provide failure status, logs, and a retry option.
- Even if an update fails after pull, retries are not blocked merely because the Git commit is up to date. Reopening the page restores the job state and access to the session.

### Boundaries and limitations

- App npm dependencies are excluded from latest-version checks, notifications, and individual and batch updates. Mew updates install the lockfile combination from the commit, and legacy `npm:*` API requests are also rejected. Bundled ACP connector fallbacks are never modified in place; adapter updates install into `MEW_DATA_DIR/runtimes` and reject auto-updates when an external custom executable override is configured.

- The deployment documentation is the detailed canonical source for execution, configuration, HTTPS, and backups.

### Detailed contracts

- [Running and updating](../../../../docs/guides/getting-started-en.md#running-and-updating) · [Deployment and backups](../../../../docs/deployment/native.md) · [Execution and verification](../../development/getting-started.md)
- [Update Terminal Session Decision](../../decisions/0022-update-terminal-sessions.md)

### Mew version checks by installation method

The Mew row checks the channel that supplied the running app. Git installations compare `HEAD` with the clone's configured `origin/main`. The source update button remains available on `main` when the built-in launcher manages the running server.

| Installation method | Version source | GUI Update behavior |
| --- | --- | --- |
| curl, including curl inside WSL | Published stable `vX.Y.Z` releases (with legacy `mew-cli-vX.Y.Z` compatibility) containing the installer, standalone launcher, checksum manifest, and the runtime archive for the host | One-click launcher-supervised hot-swap with automatic rollback (`MEW_SUPERVISED_UPDATE=1`) |
| Native PowerShell installer | Published stable `vX.Y.Z` releases (with legacy `mew-cli-vX.Y.Z` compatibility) containing `install.ps1`, the standalone CLI, Windows x64 runtime, and checksum manifest | One-click launcher-supervised hot-swap with automatic rollback (`MEW_SUPERVISED_UPDATE=1`) |
| Windows setup wizard | Published stable `mew-windows-vX.Y.Z` releases with the installer EXE and its checksum | One-click launcher-supervised hot-swap when supervised, or manual installer link |
| Termux installer | Published `vX.Y.Z` releases (with legacy `mew-termux-vX.Y.Z` compatibility) containing `install-termux.sh` and `mew-source.tar.gz` | One-click sibling-build swap with automatic rollback |
| Container (`MEW_INSTALL_CHANNEL=container`) | Published stable `vX.Y.Z` releases containing `SHA256SUMS` and `mew-runtime-linux-<arch>.tar.gz` | Manual OCI image pull/recreate (`docker compose pull && docker compose up -d`) shown in the `!` popover |

The app compares release version numbers within each channel (preferring unified `vX.Y.Z` tags on a version tie). When it finds a newer version, it shows both versions in **Updates** and notifies the user through Mewcat. Launcher-supervised packaged installations (`curl`, `powershell`, `windows`) and Termux installations perform GUI one-click updates with automatic rollback ([ADR 0231](../../decisions/0231-unified-release-and-self-update-architecture.md)). Container deployments (`MEW_INSTALL_CHANNEL=container`) and unsupervised packaged installs display a disabled **Manual update** button, reveal image pull or installer guidance in the `!` popover, and are excluded from **Update All**; the server rejects automated Mew update API calls for them with channel-specific guidance. Standalone agent CLIs installed under `/data` remain independently updatable in containers.

If installation metadata is missing or a lookup fails, the screen shows that the check is unavailable. An unrecognized packaged installation keeps the original-installer guidance. The check stays outside the Git repository and its source update state. [Installation channel decision](../../decisions/0212-installation-channel-updates.md)

### Agent process review

When a user with `system` permission requests one or more agent updates, Mew checks for processes using the selected installations under the server's OS account. This includes Mew-managed sessions and external CLI sessions. A similarly named daemon from another installation does not qualify.

If all selected installations are idle, the updates can start immediately. Otherwise, both the runtime picker and the Updates screen list each blocking process across the selected runtimes by label and PID. Cancel dismisses the review. The red checkmark authorizes Mew to stop the reviewed processes and continue the requested updates. Confirmation applies to that exact target and process list. A new or replaced process requires another review. Mew starts the updates only after a fresh check finds all selected installations idle. An inspection error or a surviving process prevents execution. While Mew stops the processes and runs each runtime's update lane, reconnecting tabs wait to start a new supervisor only for runtimes currently preparing or updating.

This flow applies to individual and batched agent updates. System tool batches run through the `system` lane. Agent removal keeps its separate idle-process check and [removal confirmation](../terminals-agents-automation/ai-runtime-installation-authentication-and-settings.md). [Process review decision](../../decisions/0227-agent-update-process-review.md)

### Execution and Session Viewing

- The update screen and update execution follow the existing `system` permission. Viewing sessions also requires the `terminal` permission; the terminal icon is hidden without this permission.
- The Update button starts a job. The terminal icon opens live output and is unavailable after the terminal exits. A successful agent update displays completion. A failed update exposes its saved error and offers a retry when available.
- Each update lane runs in its own hc session (`mewcmd-update-<hash>` for a single item or a multi-item agent/prefix lane, and `mewcmd-updates-system` for multi-item system tool batches). Different lanes run concurrently and save status independently.
- Closing the popup leaves the worker running. Its terminal is removed at process exit. Update popups provide no force-stop action.
- Each lane records its own job state and bounded error per item. Distinct runtimes remain clickable while another runtime's lane is running.
- When Mew restarts, the browser's terminal connection may disconnect. Update jobs and sessions continue outside the server process, and the same session can be opened after reconnecting to Mew.
| Platform / channel | Progress source | Popup action |
| --- | --- | --- |
| curl (Linux, macOS, WSL), native PowerShell (Windows x64), supervised Windows wizard | Byte/percent download stream + `verifying`/`extracting`/`switching`/`restarting` from `apps/cli/src/runtime.mjs` → launcher IPC (`mew-update-progress`) → `update-job.json` | **Update** → live progress gauge → **Refresh** |
| Termux (`termux`) | Streaming download (`content-length` + SHA-256) + `extracting`/`installing`/`building`/`restarting` written directly to `update-job.json` | **Update** → live progress gauge → **Refresh** |
| Source Git (`git`) | Parsed `./mew update` stages (`checking`, `installing`, `building`, `restarting`) written to `update-job.json` | **Update** → live progress gauge → **Refresh** |
| Container (`container`) / unsupervised packaged installs | Not self-replaceable inside the app | **View guide** button opening the Updates modal with pull/reinstall instructions |

- Once a Mew update is confirmed successful, a **Refresh** icon/button is provided in the bottom-right popup, update screen header, and Mew terminal popup. The user clicks it to reload the browser; there is no automatic refresh. This button does not start another update job or server restart.

<!-- mew:implementation:start -->
## Implementation details

- Display Mew, installed standalone agent CLIs, and system tools in the unified update screen.
- The runtime picker and the Updates screen use the same [process review](#agent-process-review) for individual agent updates.
- For installation methods that cannot be updated automatically, check failures, manual release instructions, and per-item job failures, keep the table rows compact and reveal the reason, guidance, and any validated GitHub release download link on demand via a clickable warning or error `!` button (`RuntimeIssueTip`) matching the agent runtime picker. Unavailable version cells display `—`, and packaged manual updates display a disabled **Manual update** button and are excluded from batch updates.
- Run the Mew update last, after all dependency tasks succeed.

- Each update lane worker starts directly in hc with its lane key passed as an argument (`server/runUpdates.ts <lane>`). It saves status and bounded failure details to its own `dependency-update-jobs/<hash>.json` file before exit (avoiding concurrent writes across parallel runtimes while still reading legacy `dependency-update-job.json`), and hc removes the terminal automatically. [ADR 0235](../../decisions/0235-herdr-core-and-command-history.md).
- Distinct agent runtimes run in separate parallel lanes (`runtime:<id>`), while CLI and ACP pairs for the same runtime share one sequential lane and npm agents sharing the same `installPrefix` share a sequential `prefix:<hash>` lane. State is restored after the Mew server stops or restarts; if a previously running worker has disappeared, remaining queued and running items in that lane are marked as failed.
- Startup failures and job interruptions are recorded as failures, and the screen provides error logs and retries. Jobs that fail after pull can also rerun the entire update.

<!-- mew:implementation:end -->

<!-- mew:validation:start -->
## Verification

- The following items are user verification criteria, not results of tests run during this documentation cleanup:
  - Verify that update notifications appear on connection and that they navigate to the unified screen.
  - Verify that individual and batch updates display versions, job progress, and failure reasons.
  - Verify that items that cannot be updated automatically display a disabled button and the reason.
- 2026-09-30: Isolated tests verified version comparison, ID validation, sequential execution failure handling, individual and batch execution in desktop and mobile UIs, state retention after closing the window, deferring Mew on failure, and running it last on success. No actual update commands, builds, or server restarts were run.

- 2026-09-30: Passed 5 update tests covering rejection of legacy ID requests for app dependencies and bundled ACP, allowance of standalone CLIs, and exclusion from desktop and mobile batch updates, along with `npx tsc -b` and oxlint checks on changed update files. No actual installation, build, or restart was run.

- 2026-10-01: Passed 8 server tests and 1 desktop and mobile UI tests covering queries to Prime's official distribution channel, detection of an installed actual executable, exclusion from agent batch updates, API blocking, and running-process identification. Type checking, oxlint on changed files, and the UI detector also passed. No actual update, build, or restart was run.

- 2026-10-03: Isolated tests with actual commands replaced verified the update order and that subsequent steps stop when pull, installation, build, or restart fails. Passed 16 update-related server tests, 1 desktop and mobile UI tests, type checking, oxlint on changed update files, the UI detector, and shell syntax checks. Verified retries with Git up to date after a build failure and mobile display of long logs. No actual installation, build, or restart was run. Documentation link checks passed, while documentation boundary checks failed due to an existing missing `todo/docs` registration.

- 2026-10-14: Isolated API tests verified that prebuilt installs do not run source management commands. The tests did not perform a source update, application restart, or deployment.

- 2026-10-19: Passed 22 update-related server tests. In isolated tmux sessions using harmless commands, verified independent worker execution after the launching process exited, success of the next batch item after the first item failed, session log retention, restoration of disk state by a new process, `0600` permissions on the state file, and dead-worker detection.

- 2026-10-19: Passed 1 isolated Chromium tests using mock update state and terminals at 1100px and 390px. Verified per-item session access and output, reopening after closing, hidden session buttons for users without `terminal` permission, absence of a Force Quit button, explicit refresh and session retention after Mew succeeds, failure retries, and horizontal overflow. Type checking, global lint, the targeted UI detector, 3 translation dictionary tests, and `npm run check:docs` also passed. Global lint has existing warnings, and the global UI text check failed due to 361 existing missing translations; this update screen had 0 new missing translations. No actual update installation, build, or server restart was run.

- 2026-11-23: The project build and lint passed. Thirty-five focused tests covered release selection, Git update behavior, API guards, runtime packaging, and desktop and mobile update views. The CLI suite passed 80 tests and skipped the optional live PostgreSQL test. Five portable Windows installer tests passed. The five PowerShell tests could not complete because WSL interop timed out. Live read-only queries found downloadable curl and Termux releases. The documentation checker reported no description errors and 39 existing link errors. No installers were published and no running Mew instance was restarted.

- 2026-12-02: Passed 28 tests across isolated Chromium update UI suites (`server/updates-ui.test.ts`, `server/runtime-update-actions-ui.test.ts`), translation dictionary tests (`packages/ui/src/i18n.test.ts`), and theme contrast tests (`src/utils/theme-color.test.ts`), verifying at 1100px and 390px that long inline explanations stay out of the table, clicking warning/error `!` icons reveals reasons, manual instructions, and validated GitHub release download links (while hiding invalid URLs), and `Escape` dismisses the popover without closing the modal. `npm run build`, `npx tsc -b`, and targeted `oxlint` passed (0 errors; 1 pre-existing warning in `src/components/updates-modal.tsx`). `npm run check:docs` reported 0 description errors and 0 link errors in this document (37 pre-existing link errors in unrelated documents). No running Mew instance was started, stopped, or restarted.

- 2026-12-24: Added parallel update lanes across distinct agent runtimes while keeping same-runtime CLI/ACP pairs and shared npm prefixes sequential, per-lane state files, multi-runtime process review, and per-lane UI busy states. Verification results are recorded in the task summary.

<!-- mew:validation:end -->

### Node Runtime and Notification Dismissal (2026-10-06)

The update worker starts with the running server's `process.execPath` and passes it to the Bash launcher as a fallback. Source setup saves the selected executable in `MEW_NODE`. The launcher loads that setting before an update and puts the Node directory first on `PATH` for dependency installation and builds. It validates the executable before stopping the server for a restart. See the [source setup guide](../../../../docs/guides/getting-started-en.md#finish-setup).

The X, Clear All, and Open Updates actions in Mewcat update notifications store the displayed app remote hash or channel and release version, along with the latest tool versions. The browser suppresses dismissed versions on reconnect and reports newly discovered versions. A shorter list after an update does not trigger a notification. The update screen remains accessible from the menu.

Validation (2026-10-06): Ran related server and isolated Chromium tests, TypeScript, and targeted lint. No actual update installation, build, or server restart was performed.

### Prebuilt CLI operations

The prebuilt CLI also blocks individual updates of bundled tmux. External standalone agents keep their individual-update rules and running-process checks. See the [CLI distribution contract](../../development/cli-distribution.md).
