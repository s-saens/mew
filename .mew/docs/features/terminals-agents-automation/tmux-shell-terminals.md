---
id: "mew-agents-terminal"
parent: "mew-agents"
title: "Shell terminals and multiplexers"
status: "implemented"
created: "2026-09-18"
updated: "2026-12-28"
status_hash: "b19a2771f0bfb2f727bc14539350c69b524d222b67a2322b322f359fefd6a804"
files: ["src/components/AgentPanel.tsx", "src/components/TerminalLauncher.tsx", "src/components/TermButtonBar.tsx", "src/components/CommandButtonMenu.tsx", "src/components/SessionTerminalPopup.tsx", "server/termButtons.ts", "packages/tmux-term/src/TmuxTerminal.tsx", "packages/tmux-term/src/terminalBuffer.ts", "packages/tmux-term/src/pendingEcho.ts", "packages/tmux-term/src/server/tmuxWs.ts", "packages/tmux-term/src/server/direct-terminal.ts", "packages/tmux-term/src/server/herdr-core.ts", "server/agentTerminal.ts"]
commits: []
description: "Direct herdr-core terminal tabs without a backend picker, number-only terminal tabs, auto-removed CLI jobs, on-demand hc installation with system-shell fallback, legacy tmux reattachment, full-session terminal text copying across regular shells and popups, terminal connection behavior, and smooth Hangul input, resizing, and scrolling."
상위파일:
  - "MOC.md"
  - "_terminals-agents-automation.md"
---

## Requirements

- Open a shell for project work and maintain its connection.

### Scope

- The terminal's default background is transparent, allowing the panel background to show through. Text, cursors, the ANSI palette, and the selection-mode screen follow mew's light and dark themes.

- Shell tabs show only their current one-based position in muted gray and the close button, following the shared [tab position contract](agent-sets-and-tab-creation.md#scope). Default backend names and the terminal icon are hidden; a name the user assigns is shown.
- New terminal tabs open herdr-core (`hc`) directly, without a backend picker. If hc is missing on a supported platform, Mew installs it first; otherwise the tab opens the system shell. Saved system shell, Zellij, GNU Screen, and tmux tabs still restore. Closing the last terminal tab closes the panel. [ADR 0269](../../decisions/0269-terminal-tabs-open-hc-directly.md).
- Detects localhost TCP listening ports opened by project commands and opens the app from the same command row.
- Unifies the input area's background, input field, and send button design with the agent panel.

### Boundaries and limitations

- Regular shells and official agent TUIs belong to different panels.
- Closing a panel differs from terminating a session; execution uses the server's OS permissions.

### Detailed contracts

- [Terminal and agent usage](../../../../docs/guides/terminal-agents.md) · [Commands and scheduled tasks](../../../../docs/guides/commands.md)

<!-- mew:implementation:start -->
## Implementation details

- The agent panel prepares `TmuxTerminal` through `DeferredAgentTerminal` only when a terminal session surface renders. Restoring background agent metadata does not download xterm. While code loads, display the shared busy indicator and retain current session props. Canceling the surface cannot attach its old session after loading completes; reopening reuses the downloaded module. Backend session creation, restoration, authorization, and termination retain their existing owners. The [startup contract](../../development/browser-startup.md#workspace-initialization) defines the module boundary.

- `GET /api/terminal-backends` reports availability and automatic installation support. `POST /api/terminal-backends/hc/install` invokes the official user-space installer under terminal permissions and update locks. Packaged runtimes include hc. Account tabs retain their selected runtime. A saved tmux tab reconnects to its existing session and starts on hc when it next needs a new session. [Account tab contract](../../development/account-tabs.md).

- Selecting a loopback link in terminal output opens the running app on the viewing device through the workspace app preview. Shells start with their normal environment. [Project app tabs](../../development/app-preview.md).

- The system shell uses a server-owned PTY. It survives browser disconnection while the server is running. hc, Zellij, and GNU Screen can reconnect after a Mew restart while their host sessions remain available. Closing a tab terminates its session, while closing the panel or browser leaves it running. hc uses an installation-scoped core and removes its terminals at process exit. The existing WebSocket path also reattaches to legacy tmux or psmux sessions. [ADR 0235](../../decisions/0235-herdr-core-and-command-history.md).

- The command menu is wider to show more of each name, with smaller text, spacing, and control widths. Specific dimensions follow the [shared UI contract](../../development/ui-overlays.md#dropdowns-and-selection-components).


- `Ctrl/Cmd+N/T` and `Alt+N` use the same new-terminal flow as the group's `+` through focus registration for the regular shell tab bar and body. The shared terminal panel opens the same hc tab. The keys are not sent to the PTY or used to create a new file, and key repeats, IME input, and modals do not trigger creation. Browser-reserved key conditions, tab closing, and cycling follow the [Shared Keyboard Shortcut Contract](../../development/ui-editor-input.md#focus-based-tab-shortcuts).

- `Ctrl/Cmd+Shift+T` reopens tabs in the current root's terminal panel, starting with the most recently closed. It preserves tab names, terminal types, working directories, and order, and starts terminated shells as new sessions. It does nothing if there is no closed-tab history. Actions that only hide the panel are not recorded, and the history is cleared on refresh or root/account changes. Up to 50 closed agent and terminal tabs combined are kept in memory, with the most recent entry selected by panel type.

- Double-clicking the title, icon, or tab padding in the shared `AgentTabBar` (double-tapping on mobile) edits that tab's name. F2 opens the same input, while double-clicking the close button or name input does not reopen editing. On desktop, double-clicking the panel drag handle maximizes or restores the panel.

- Right-clicking the shared `AgentTabBar` or pressing Shift+F10 opens a menu with Rename, Close Tab, and, on desktop, Maximize Tab/Restore Original Size. Maximizing selects the target tab and expands its panel; closing uses the existing session termination and confirmation flow. The maximize item is not shown on mobile. Menu appearance, positioning, and dismissal use `ActionMenu`, shared with the file explorer, and each item displays an Iconoir icon and translated text.

- Initial connection and automatic reconnection show only the shared three-dot loading indicator at the body's upper right, with a translated loading name for assistive technology. The indicator disappears when the socket opens. Preserve the shell display, composer draft, and focus while reconnecting; the indicator does not shift or resize the body or command button bar. Terminal opening and explicit run/stop failures retain their existing error notices. Presentation follows the [shared UI contract](../../development/ui-contracts.md).

- xterm enables `allowTransparency` and sets the default background to fully transparent (`#00000000`). The body container and padding also have no background color, and `terminal.css` removes the xterm viewport's default black background. Text snapshots in selection mode retain the existing theme background for readability and to obscure the output beneath them. Initial text and cursor colors read app tokens, and root theme changes update only the colors of existing terminals. Light mode uses an ANSI palette for light backgrounds. Global tmux settings and explicit RGB/256-color settings in programs running inside it are not changed.

- Like the agent composer, the input area exposes the panel background and uses a top divider, 8px padding, and an 8px gap between the input and send button. The input uses a borderless `surface` background, slightly rounded corners, 14px text, 8px horizontal and 6px vertical padding, and retains a monospace font for shell commands. The send button is a 32px upward-arrow button in the same accent color. The command input has an accessible name and retains its single-line initial height, automatic expansion up to 160px, drafts, history, and Ctrl/Cmd+Enter submission.

- The mobile auxiliary keys were placed above the text input, and Home, End, and Ctrl+C were added so that 11 keys fill the horizontal width in a single row.
- The auxiliary key bar grows to fit its buttons, padding, and borders, preventing vertical scrolling and clipped buttons.
- Existing drafts, focus, keyboard locking, and arrow-key history navigation are preserved.
- Detailed contracts and verification follow [Shared Packages](../../development/packages.md).

- Provides regular shell tab creation, reconnection, input, session termination, full-session text copying, and terminal command buttons.
- The toolbar copy button in `TmuxTerminal` copies the entire serialized active terminal buffer (`serializeTerminalBuffer`, rejoining soft-wrapped rows and trimming trailing empty lines) across regular shell tabs and live `SessionTerminalPopup` surfaces (command buttons, updates, scheduled tasks, agent CLI commands, and runtime login). When mobile selection mode is active with an active text selection, it copies that selection first and falls back to the full buffer.
- `SessionTerminalPopup` (when showing saved/completed output for command buttons, agent CLI commands, or scheduled tasks) and `SessionTerminalOutputPopup` (for runtime installation logs) provide a header copy icon button with shared `HoverTipLayer` tooltips and clipboard fallback (`copyText`).

- Committed Hangul stays in place until the server echoes it. Theme updates, resizing, and touch and wheel scrolling follow the [terminal smoothness contract](../../development/packages.md#terminal-smoothness).

<!-- mew:implementation:end -->

<!-- mew:validation:start -->
## Verification

- 2026-12-28: `server/terminal-smoothness-ui.test.ts` checks Hangul composition with a withheld echo, removal of local text by echo, control key, and timeout, theme reapplication, resize message count, touch dragging and gliding, and wheel animation in isolated Chromium. `packages/tmux-term/src/pendingEcho.test.ts` covers echo matching. Chromium's composition protocol stood in for an OS IME; physical devices, real PTY round trips, the project build, and the running server were not verified.

- 2026-12-17: Removed the terminal backend picker. `server/terminal-launcher-ui.test.ts` covers installed hc, on-demand installation, and system-shell fallback; `server/terminal-panel-launcher-ui.test.ts` covers direct hc creation, number-and-close-only tabs, restoration, and panel closing after the last tab; `server/agent-new-tab-ui.test.ts` covers wrapping terminal swipes and shortcut creation. Frontend/Node type checks and targeted `oxlint` passed. Project build was skipped; live server verification was not run.

- `src/components/deferred-agent-terminal.browser.test.ts` holds the real terminal module, verifies cancellation without an old socket, and checks current-session attachment, command input, and cleanup after reopening. The editor startup graph also rejects xterm in the background agent panel's static closure.

- 2026-12-17: Verified full-session buffer serialization (`packages/tmux-term/src/terminalBuffer.test.ts`), live terminal full-copy and selection-mode copy (`server/terminal-keybar-ui.test.ts`), saved command-button output copy (`server/command-button-result-popup-ui.test.ts`), runtime installation log copy (`server/agent-install-progress-ui.test.ts`), shared translations (`packages/ui/src/i18n.test.ts`), frontend type checks, targeted `oxlint`, and `npm run check:docs`. Project build was skipped per request settings; live server/device verification was not run.

- `server/terminal-keybar-ui.test.ts` checks indicator-only initial connection and automatic recovery, removal after the socket opens, preserved input drafts, and the existing auxiliary-key input, focus, responsive layout, and transparent-background behavior.

- 2026-10-27: Verified IPv4/IPv6, multiple listening ports, termination, and isolation from other sessions for actual Linux descendant processes; permissions and retrieval failures for command list GET/PUT; and port button placement, keyboard operation, horizontal scrolling, new-tab URLs, and prevention of command reruns at 1100/390px in both themes. The checks performed and OS and production application limitations are recorded in the [work record](../../work/command-port-previews.md).

- 2026-10-26: Added the missing shared translation key for the command input's default accessible name, resolving the type error.

- 2026-10-26: Matched the input area's background and spacing to the agent composer. Auxiliary key, draft, and focus regression checks in `server/terminal-keybar-ui.test.ts` at 320/390/767px in both themes passed, along with TypeScript and documentation checks. Targeted linting left only 1 existing ref access warning. Isolated screenshots were reviewed; the app was not built and the changes were not applied to the server.

- 2026-10-20: In `server/terminal-keybar-ui.test.ts`, verified transparent backgrounds for xterm, the viewport, scroll area, and body padding at 320/390/767px after light/dark theme switches, along with auxiliary key input and preservation of drafts and focus. In `server/dockWorkspaceUi.test.ts`, checked regressions for solid-color split boundaries, resizing, and tab movement. TypeScript, lint, and documentation checks passed, with existing lint warnings remaining. Actual tmux program output, builds, and application to the server were not verified.

- 2026-10-14: In `server/agent-new-tab-ui.test.ts`, verified the Ctrl/Cmd+T agent picker, close cancellation, recency order, empty panels, and ACP conversation ID restoration on desktop and mobile in both themes. Also verified terminal creation from the tab bar and body and empty-panel restoration on desktop in both themes. A total of 8 tests, including shared shortcut and focus regressions, passed, along with frontend type, targeted lint, and documentation checks. PTY/ACP used test doubles; actual OS-reserved keys, runtime restoration, builds, and application to the server were not verified.

- 2026-10-07: In `agent-new-tab-ui.test.ts`, sent Ctrl+N with focus on the tab bar and body of an actual regular shell group and verified that a terminal tab was added without falling back to file creation. The PTY was replaced with test input; actual OS key interception was not checked.

- 2026-10-07: In `server/dock-maximize-ui.test.ts`, verified icons, renaming, maximizing/restoring, and tab closing in agent and terminal context menus; Shift+F10, arrow keys, and Esc; and omission of the maximize item and viewport boundaries on mobile. File explorer touch-menu regression checks in `server/sidebar-touch-ui.test.ts` also passed, along with type, targeted lint, and documentation checks.

- 2026-10-06: 2 connection and command UI regression checks passed, along with type, targeted lint, documentation boundary, and link checks. For shared notifications, verified the translucent background, maximum width and height, scrolling of long errors, and body clicks outside notifications in isolated Chromium at 1100/390px in both themes. No build or server restart was performed.

- Verify that terminals first opened in light mode and selection mode appear light, and that switching between light and dark immediately updates colors while preserving sessions, input, and scrollback.

- The following items are user verification criteria, not results of tests run during this documentation cleanup:
  - Verify that the shell persists when the connection is reopened and that command buttons send input only to the current tab.

<!-- mew:validation:end -->
