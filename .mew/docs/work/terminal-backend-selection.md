---
title: "Terminal backend selection"
description: "Records per-tab default shell, tmux, Zellij, GNU Screen, and herdr-core (hc) selection, its 2026-12-17 replacement by direct hc tabs, on-demand hc installation, local verification, and remaining runtime and deployment limits."
created: "2026-11-12"
updated: "2026-12-17"
---

## Purpose and result

Allow a project terminal tab to use the default shell or a selected multiplexer (`tmux`, `zellij`, `screen`, or `hc` / `herdr-core`). The terminal panel's `+` opens a picker, unavailable executables are disabled, `hc` exposes an on-demand **Install** action backed by `POST /api/terminal-backends/:id/install`, and the chosen type is retained with account tab metadata. Existing tmux tabs retain their session path. The [terminal contract](../features/terminals-agents-automation/tmux-shell-terminals.md) defines selection, session lifetimes, recovery, and input; [ADR 0170](../decisions/0170-terminal-backends.md) records the design choice.

On 2026-12-17 [ADR 0269](../decisions/0269-terminal-tabs-open-hc-directly.md) removed the picker: `TerminalLauncher` opens hc directly, installs it when possible, and otherwise opens the system shell.

## Local verification

- 2026-12-10 (`herdr-core` / `hc` addition):
  - `node --test packages/tmux-term/src/server/direct-terminal.test.ts server/agentTerminal.test.ts server/terminal-picker-ui.test.ts server/terminal-panel-picker-ui.test.ts`: 20 tests passed. Covers `hc` name normalization (`<= 32` chars), platform/arch installer specs, executable discovery, create/reattach/PTY/kill+rm lifecycle with a stub `herdr-core` script, Git bootstrap argv passing, installer allowlist rejection, in-UI `Install` button flow (`POST /api/terminal-backends/hc/install`), keyboard selection (`5`), and tab creation/restoration.
  - `npx tsc -b --noEmit` and targeted `npx oxlint` on all 13 changed files passed with 0 errors and 0 warnings.
  - `server/agent-new-tab-ui.test.ts` failed during an unrelated agent-tab transition on pre-existing `AgentPanel.tsx` working-tree edits.
  - A real `herdr-core` binary was not installed on this host, so live `hc` daemon behavior and network download via `releases.herdr.dev` were verified through stubs/unit specs rather than a live install.
- 2026-11-12 (initial backend selection):
  - `node --test packages/tmux-term/src/server/direct-terminal.test.ts server/agentTerminal.test.ts`: 11 tests passed (real default shell + GNU Screen; Zellij not installed).
  - `node --test server/terminal-picker-ui.test.ts server/terminal-keybar-ui.test.ts server/terminal-panel-picker-ui.test.ts`: passed.

## Application boundary

No build, deployment, launcher, or server start, stop, or restart was performed. Direct-shell sessions end when the server stops; raw replay is bounded and may not reconstruct a truncated control sequence or alternate screen exactly. Physical-device behavior and live Zellij and `herdr-core` binaries remain to be verified on hosts with those tools installed.
