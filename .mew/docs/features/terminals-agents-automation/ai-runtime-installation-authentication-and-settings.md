---
id: "mew-agents-runtimes"
parent: "mew-agents"
title: "AI runtime installation, authentication, and execution settings"
status: "implemented"
created: "2026-09-18"
updated: "2026-12-17"
status_hash: "ce50d3fa70fce93520dfd200e419db9b718cebd2b370a52a9250e624fc80aed1"
files: ["src/components/RuntimeInstallProgress.tsx", "src/components/runtime-update-actions.tsx", "src/components/runtime-issue-tip.tsx", "src/hooks/use-runtime-install.ts", "src/components/AgentPanel.tsx", "src/components/RuntimeSettingsModal.tsx", "src/components/RuntimeLaunchSettings.tsx", "src/components/agentRuntimes.tsx", "server/agentRuntimes.ts", "server/agentRuntimeInstall.ts", "server/agentDefaults.ts"]
commits: []
description: "Independent ACP updates, handling of malformed adapter responses, runtime sign-in layout, picker warnings, installation output, hc agent update sessions and completion status, process review, settings loading placeholders and transitions, and provider installation, recovery, and removal."
상위파일:
  - "MOC.md"
  - "_terminals-agents-automation.md"
---

## Settings dialog

While runtime, account, or launch settings load, the active panel shows a placeholder. The dialog eases to the new content height as data arrives or tabs change. With reduced motion enabled, the content appears immediately.

## Runtime sign-in

The sign-in panel shows the selected runtime’s icon and name above its available methods. During browser approval, the panel groups the verification code, browser link, and any required input together.

## Requirements

- Select a supported agent runtime and manage the settings required to run it.
- Actual output and failure causes during installation are available in the selector and settings dialog.

### Scope

- Provides runtime selection, supported installation/removal, login/logout, execution settings, and defaults for models, reasoning, and permissions.
- The Codex panel lists each model once, with its effort level selected from the adjacent Thinking dropdown.

### Boundaries and limitations

- ACP chat and official CLI terminal interfaces, along with installation and authentication support, vary by runtime.
- Do not infer and display settings or authentication features that the provider does not offer.

### Detailed contracts

- [Runtime settings](../../../../docs/configuration/agent-runtimes.md) · [Panel and login display contract](agent-conversations-queue-and-restoration.md)

<!-- mew:implementation:start -->
## Implementation details

- The runtime picker renders before its update check finishes. Installed agents offer an update when available. The terminal action shows live output while the worker runs. On success, the row shows no update or terminal action until a new update is available. On failure, the issue control shows the saved error. [Update contract](../appearance-accounts-operations/application-updates-and-operations.md#execution-and-session-viewing).
- When an update action becomes a terminal action, its button keeps the update label's width and aligns the terminal icon with the label's right edge. The button height and right padding stay the same.

- Installation starts a server-side command and replaces the install action with a terminal button. The read-only popup polls output approximately once per second, follows new output, and preserves the scroll position while the user reads earlier output. Closing it leaves the attempt running. The picker stays open after installation so the user can inspect the result or select the installed runtime. Failed attempts retain their output and offer a retry.
- The server acknowledges background starts independently of installer completion. Attempt-specific reads return the outcome of the accepted installation even if a client connection is interrupted. The server keeps the latest attempt and its last 12,000 characters per runtime in memory. A retry replaces that attempt. See [ADR 0188](../../decisions/0188-agent-runtime-installation-attempts.md).
- Runtime rows show warnings and errors as inline exclamation icons. Activate the orange warning or red error icon to open its details. Presence checks follow the executable selected for launch. When the configured path is missing and the installer cannot supply it, the warning directs the user to the execution settings or host environment. Saving or resetting settings refreshes the open runtime list. The [runtime guide](../../../../docs/configuration/agent-runtimes.md) lists provider and host prerequisites.

- Runtime settings open on **Overview**, which shows installation status and available actions to install the runtime and access its provider account. Codex and Claude distinguish the bundled connector from the CLI that runs sessions. Supported account queries show the identity and plan directly. Login and logout actions reflect the reported authentication state.
- **Advanced execution settings** holds editable launch options. Switching tabs preserves edits while the dialog is open. Save becomes available after an edit and applies changes to new sessions. Clearing an executable or arguments restores the default. Removing an environment variable preserves the other masked values.
- **Management** provides separate confirmations for resetting execution settings and uninstalling the runtime. Reset clears account-scoped launch options and preserves model defaults and provider login. All nine AI runtimes support removal for the whole Mew installation. Before confirming, users see whether Mew can delete verified host files or will disconnect the runtime and preserve the executable. A changed removal target requires another confirmation. The dialog polls the accepted removal attempt and refreshes open pickers when it finishes.
- **Install** reconnects a usable preserved installation or invokes the provider installer on a supported platform. The header shows the runtime’s availability in Mew. The Claude and Codex component rows show the detected files, including retained connectors. See the [removal and reinstallation matrix](../../../../docs/configuration/agent-runtimes.md#remove-or-reinstall-an-agent-runtime) and [ADR 0226](../../decisions/0226-agent-runtime-removal.md).
- The shared `DialogFrame` opens runtime settings above the picker. Below 640 CSS pixels, the sheet spans the viewport width and anchors to the bottom, with space for device insets. Wider viewports center the dialog around its current content. The header and tabs stay visible while long content scrolls, and the advanced form keeps Save in view. Closing the dialog restores focus to the picker.

- The input row has no Save button. Changing the model, effort, or permission in the composer saves that runtime's defaults immediately (not while editing a queued message or in CLI mode), so a new tab opens with the last choice for its runtime. The defaults API remains available to session initialization.

- The composer settings row saves the selected model, effort, permission, Build, and Deploy as one account- and runtime-specific default. New tabs use the saved execution choices; existing tab-local choices remain intact. Session initialization applies the saved model, effort, and permission. The separate prompt button manages saved drafts.
- `AgentPanel` groups Codex's composite model list by base model. `AgentSession` synchronizes supported effort levels and actual model IDs on model changes, Thinking changes, and ACP configuration updates ([display contract](agent-conversations-queue-and-restoration.md#model-and-effort-selection)).
- Claude ACP configuration options provide the model and permission lists and supported effort levels on new or restored sessions and on later updates. Model changes use the advertised configuration option; queued message settings use the same interface. Older adapters that provide legacy model state continue to use the legacy model request.
- Claude advertises aliases (`opus`, `default`) whose names omit the version. `AgentSession` adds the family and version from each option's description to the label (`Opus 5.5`, `Sonnet 5 (1M context)`, `Default (recommended) · Opus 5.5`) while keeping the alias as the model ID. Codex and Antigravity names already carry versions and stay unchanged.
- Claude ACP, Codex ACP, and Antigravity ACP can be installed and updated independently of Mew releases under `MEW_DATA_DIR/runtimes`. `RuntimeUpdateAction` tracks both the CLI (`cli:<id>`) and ACP adapter (`agent:<id>`) for Claude and Codex, and `AgentSession` guards `sessionUpdate`, `configOptions`, model/mode/thinking updates, and stderr parsing so upstream payload drift logs a warning and degrades gracefully without crashing active sessions ([ADR 0256](../../decisions/0256-independent-acp-adapter-management.md)).

<!-- mew:implementation:end -->

<!-- mew:validation:start -->
## Verification

- 2026-12-17 — [Independent adapter management](../../decisions/0256-independent-acp-adapter-management.md). Local tests covered update selection in Chromium, npm connector precedence, archive checksum failure, legacy migration, malformed ACP responses, and continued prompting. The runtime and update suite passed 96 tests. A further 48 focused checks passed after simplifying connector lookup. Type checks and documentation checks passed. No live provider upgrade or deployment was performed.

- Use isolated installation commands to test stdout/stderr visibility before installation completes, rejection of duplicate installations, retention of failure logs, reset on retry, and success detection. Do not run actual provider installations.
- Verify that logs do not overflow horizontally on small screens, retain position when reading earlier logs, and stop polling after completion.

- Verify that the runtime list's settings dialog is not obscured by the list and remains open when interacting with input, save, and delete/logout confirmation dialogs.

- Verify that the prompt Save icon matches the height and centerline of the model, effort, and permission dropdowns.

- The following items are user verification criteria, not results of tests run during this documentation cleanup:
  - Review whether supported runtime selection, authentication status, and model defaults match the actual selections and whether failure causes are available.
  - Verify that the Codex model list has no duplicates by effort level and that the Thinking list and selected value match the supported range after changing models. Changing effort must preserve the model name.

- 2026-09-29: Passed a total of 32 mock ACP connection, model grouping, and isolated Chromium UI tests. Verified model deduplication, search selection, separate Thinking selection, and disabling when only one model is available at 1100px in dark mode and 390px in light mode. Also verified effort retention on model changes, supported-range changes, preservation of previous values on errors, and ACP configuration updates. Lint had only existing warnings, and documentation checks passed. The full type check failed due to 2 existing `document` reference errors in `server/agent-guidance-ui.test.ts`. Actual provider requests, deployment builds, and server restarts were not performed.

<!-- mew:validation:end -->
