---
id: "mew-agents-presets"
parent: "mew-agents"
title: "Agent Setup and Tab Creation"
status: "implemented"
created: "2026-09-18"
updated: "2026-12-28"
status_hash: "3e9a3293848b77d07af2e0bbeb65a930bb54c18ce2da6a1b7543c145fb06a0b9"
files: ["src/components/AgentPanel.tsx", "src/components/AgentChoiceFields.tsx", "shared/agent-choice.ts", "server/agentCwd.ts"]
commits: []
description: "Covers the compact History panel, history deletion via right-click or mobile long-press menu, search and session restoration from the new-session popup. First-run and menu agent setup, installation-wide task defaults, per-task runtime/model/effort choices, and project tabs. Covers the runtime picker popup, exact-model restoration, session ordering, tab-bar focus indication, keyboard-aware input focus, shortcuts and swipes, AI Commit, file toolbar drafts and explicit inline prompts queued once for a new conversation."
상위파일:
  - "MOC.md"
  - "_terminals-agents-automation.md"
---

## Requirements

- Choose the runtime, model, and effort level directly for each task that runs an agent. There are no named presets or roles ([ADR 0244](../../decisions/0244-remove-agent-sets.md)).
- Select the model and supported effort level separately, as in the panel. Codex stores the exact model/effort pair in the model ID; other runtimes store the ACP effort setting separately.
- Select the model from a runtime-specific candidate dropdown; an empty model uses the runtime default.

### Scope

- The editor's rightmost **Agent** brain button is available for every open file, regardless of extension or view: Markdown Hotview/Plain, code, PDF, media, sheets, extensionless files, and download-only unsupported-file tabs. Include Documents, other project scopes, and external file tabs. Agent access is required; guests have no action. Read-only files can prepare references. Disable the action during loading, permission revalidation, failed file reads, or preparation. Duplicate clicks are blocked and failures allow retry.
- Save pending editable content before opening the conversation. [Task documents](../projects-files-search/task-panel-list-calendar-and-gantt.md#requirements) retain stable-ID resolution across title renames and completion moves. Project changes cancel preparation. Requests without a runtime open the [default runtime](#default-runtime) directly in the current root project and seed the existing input-draft storage before mounting the composer; the user can switch the runtime from the composer.
- The draft contains exactly one [titled file reference](agent-input-mentions-skills-and-attachments.md#titled-file-references), with no predefined instructions. Use the current Markdown frontmatter title, falling back to its filename without `.md`; other formats use the complete filename. Use the same title for the conversation and preserve it during automatic labeling. The user adds any instructions and sends explicitly. Consume each request once and keep `initialDraft` outside persisted `AgentTab` state; connection readiness, rerenders, and restoration never send it. Project/account switching discards a request whose tab has not been created yet. External requests that already specify a runtime, including Mewcat work drafts, retain their direct-tab behavior. See the [implementation record](../../work/task-agent-integration.md).

- The [inline editor prompt](../document-code-media-editing/code-text-editing-and-document-search.md#inline-agent-prompts) sends only on explicit submission. After saving pending edits, Mew opens a new tab for the selected installed ACP runtime with its model and effort preset. The startup queue carries the request, file path and cursor location through connection and authentication. The prompt stays outside the tab ledger. Restoring a tab cannot resend it. A preceding tab save that finishes before the new tab renders must preserve its open and active state. Permissions and responses use the regular agent conversation.

- Provide per-project tab and tab name management. After first-owner creation, show agent setup before remote-access setup; owners can reopen it from **Menu → Agent setup**. The popup lists ACP runtime installation status, supported installation and runtime settings, and task defaults.
- Owners can assign an installation-wide runtime, model, and effort default for the Mew assistant, AI Commit, scheduled tasks, and Create with AI. An unassigned task retains its existing selection flow, and individual tasks can choose differently. Agent-authorized users can read the defaults; only owners can change them.
- Switching with `Ctrl/Cmd+1…9` or the previous/next tab shortcuts also moves keyboard focus to the selected tab. Pressing `Ctrl/Cmd+W` afterward closes the active tab in the same agent group. Closing uses the same last pointerdown/focusin target as new-tab creation and restoration, so selecting an empty agent area does not close an editor tab even if actual focus remains in the editor or moves to body. Do not close tabs for hidden, inert, or removed targets, or during a modal, IME composition, or repeated input.
- When the agent or terminal tab bar itself has visible focus, draw its focus border above the panel handle and tabs without intercepting pointer input.
- Pressing `Ctrl/Cmd+N`, `Ctrl/Cmd+T`, or `Alt+N` in an agent panel, including a new-file shortcut reassigned in settings, opens a new session with the default runtime, like the panel's `+` (falling back to the runtime picker only when no ACP runtime is installed). This also works in conversation input, the tab bar, detached panels, and CLI TUIs; in the editor and file explorer, it opens the existing new-file name input. Do not open a new tab during a modal, IME composition, or key repeat. Fullscreen conditions for browser-reserved keys follow the [Common Shortcut Contract](../../development/ui-editor-input.md#focus-based-tab-shortcuts).
- Closing the last session leaves an empty [session grid](../../development/agent-session-grid.md) with a new-session button. The panel's top bar provides Skills, MCP, and agent instruction settings. History in the new-session popup searches saved Mew conversations in the working directory before a runtime starts. The centered History panel opens at up to 400 × 300 px. Its scrollable results have transparent backgrounds and no borders. Selecting an available conversation opens it as a new session with its original runtime. Right-clicking an available history row on desktop or long-pressing it on mobile opens a context menu with **Copy session ID** and **Delete**; after confirmation, `DELETE /api/agent/history/:sessionId` removes Mew's saved transcript, search index entry, and continuation links and records a per-runtime tombstone in `deleted_sessions` so the entry stays hidden from provider history lists without modifying external CLI files. Session information stays disabled and Clear is absent.
- `Ctrl/Cmd+Shift+T` reopens tabs in the current root's agent panel, starting with the most recently closed. It preserves the name, runtime, working directory, model and effort, tab order, and ACP conversation ID, and continues a saved conversation through the existing restoration flow if one exists. A TUI opens a new process with the same settings. This also works in empty panels, detached panels, conversation input, and the tab bar.
- Do not restore if there is no closed-tab history or during a modal, IME composition, or key repeat. Do not record entries when closing an active task is canceled in the confirmation dialog or when only the panel is hidden. Keep up to 50 entries in memory for the current screen, selecting recent entries separately from terminal history. Clear the history on refresh or root/account switching.
- Manual creation through `+` or a new-tab shortcut creates and opens a new session immediately using the [default runtime](#default-runtime), without showing the runtime picker popup. The user can switch runtimes directly from the composer and browse past conversations in the empty session's inline History list. Only when no ACP runtime is installed does Mew open the runtime picker so the user can install one.
- <a id="default-runtime"></a>External requests without a runtime still use the default runtime. The default runtime is the last runtime chosen in this browser (`mew:agent-runtime`) if it is still installed; otherwise the first installed runtime in the saved picker order, then Codex → Claude Agent → Kimi Code → the remaining runtimes. Only when no ACP runtime is installed does the panel show the runtime picker so the user can install one.
- An agent panel without sessions shows the empty grid and creates nothing by itself. While runtimes or the working directory are being resolved for a requested session, show the restoring placeholder.
- The composer shows the current runtime's vendor icon immediately left of the model selector. It is a dropdown like the model, effort, and permission selectors and lists installed runtimes in the saved picker order, each with its vendor icon before the name; installation and settings stay in agent setup and the new-tab picker. Choosing another runtime switches at once: the composer icon, the session card's runtime icon, and the model and effort selectors show the chosen runtime immediately (candidates come from the server's model lookup cache), and permission uses that runtime's default. An idle tab closes its host and a new session of the chosen runtime [continues the conversation](agent-conversations-queue-and-restoration.md#runtime-switching) right away. If a turn or queued messages are still running, the switch waits until they finish; messages sent meanwhile wait in the startup queue and are sent to the new session with the chosen model and effort. Choosing the connected runtime again cancels a waiting switch. Picking a model or effort for the pending runtime saves it as that runtime's default. The selector is disabled while editing a queued message and in CLI mode ([ADR 0254](../../decisions/0254-immediate-runtime-switch.md)).
- Mobile body swipes cycle through the focused terminal group's tabs, or through agent conversations while one is open. They wrap around without creating tabs.
- When opening a new conversation, automatically focus the input under the [shared input-focus policy](../../development/ui-editor-input.md#mobile-input-focus). This includes touch/mobile windows after keyboard use is observed. Subsequent touch selection also retains this capability. Users can enter a draft immediately, even before the runtime connects. Touch-only opening still suppresses autofocus; restoring saved tabs and switching existing tabs do not request it.
- Restore existing tabs with their saved runtimes. External requests that specify a runtime open it directly.
- New conversations keep the selected runtime name exactly, even when another open tab has the same name. Existing and restored names remain unchanged.
- Each session card and terminal tab displays its current one-based position in muted gray immediately before the close button. Terminal tabs count only their visible group, excluding the `+` button; include positions above 9. Recalculate after closing, restoring, reordering, or moving tabs between groups. The number is separate from the saved name and is hidden from the accessibility tree, like the runtime picker’s number hints. Positions 1–9 match the existing focused-panel number shortcuts.
- A session card's runtime icon carries its state, as described in the [card contract](../../development/agent-session-grid.md#session-cards).
- In the runtime list, open an installed item by clicking the item itself. On the right side of each row, show the install button, number-key number, and settings icon in that order. Omit the install button for installed items.
- The default runtime list order is Codex → Claude Agent → Kimi Code, followed by the remaining registered runtimes. When the picker has focus, use `1`–`9` to open installed runtimes in their visible order. Do not execute for uninstalled or installing items, input fields, modals, IME composition, repeated input, or input with modifier keys.
- Dragging the left handle of each row with a mouse or touch immediately changes the order and shows the same movement animation as tabs. Reordering also works with the up/down arrow keys when the handle has focus. Numbers follow the current order, which is saved in browser storage at `mew:agent-runtime-order`, scoped by account and instance. Ignore unknown IDs and duplicates, and add missing runtimes. If saving fails, the current picker remains usable.
- In Git's AI Commit, users choose the runtime, model, and effort for automatic commits by unit of work.

### Boundaries and limitations

- A choice is only a runtime, model, and effort; it does not own the automated task ledger or feature classification rules.
- Create new tabs after cwd validation completes.
- AI Commit runs as a separate full-access task and does not send requests to existing conversations or tabs.

### Detailed contracts

- [Terminal and agent usage](../../../../docs/guides/terminal-agents.md)

<!-- mew:implementation:start -->
## Implementation details

- When closing completes, retain the tab snapshot, docking group, and order. Restoration inserts and activates the tab in its original group if that group still exists, or in the current group of the same type otherwise. Use a new host ID so that termination of the existing session and asynchronous cache deletion do not affect the restored tab.

- Double-clicking the title, icon, or tab padding in `TerminalTabBar` (double-tapping on mobile) edits that tab's name. F2 opens the same input, while double-clicking the close button or name input does not reopen editing. On desktop, double-clicking the panel drag handle maximizes or restores the panel.

- Right-clicking `TerminalTabBar` or pressing Shift+F10 opens a menu with Rename, Close Tab, and, on desktop, Maximize Tab/Restore Original Size. Maximizing selects the target tab and expands its panel; closing uses the existing session termination and confirmation flow. The maximize item is not shown on mobile. Menu appearance, positioning, and dismissal use `ActionMenu`, shared with the file explorer, and each item displays an Iconoir icon and translated text.

- `AgentPanel` appends the new tab after validating its working directory, without duplicate-name suffixes. Tab ledger save responses keep local tab additions and removals that have not rendered yet, so quickly created tabs are not dropped by an older saved state. `AgentSessionGrid` and `TerminalTabBar` render the current index plus one beside the close button; the position is derived during rendering and is never persisted as part of the name.
- `AgentPanel` requests autofocus only for newly created tab IDs and runtime switches and passes it to `MentionTextarea` in the active `AgentSessionView`. The input reuses the existing shared environment check. This is not a contract in which the browser directly reports whether a physical keyboard is connected.
- `RuntimePicker` provides click, Enter, and Space selection through a native button spanning the entire row, without a separate Use button. Install and settings buttons are independent sibling elements so their actions do not overlap with tab selection.
- `AgentChoiceFields` uses the shared custom dropdown for runtime, model, and effort.
- Changing the runtime clears the model and effort and fetches a new list; late responses from the previous runtime are ignored. An empty model uses the runtime default.

- Codex model candidates are grouped using the same shared splitting function as the panel, and only effort levels supported by the selected model are shown. If the existing effort level cannot be retained after a model change, select medium or the first candidate. Other runtimes pass ACP thought_level choices and setting IDs along with the model lookup and apply them before tab, scheduled, feature task, or AI Commit execution. 
- Session cards always show a title, chosen by the [title rules](../../development/agent-session-grid.md#titles). Project mentions do not rename sessions. Terminal tabs keep their names.

- For operation, follow [Using Git](../../../../docs/guides/projects.md#git-operations-panel).

<!-- mew:implementation:end -->

<!-- mew:validation:start -->
## Verification

- 2026-12-11: New agent tabs open the default runtime without the picker, and the composer runtime icon switches runtimes or applies agent sets ([ADR 0242](../../decisions/0242-agent-tabs-open-default-runtime.md)). Isolated Chromium passed at 1100px and 390px in both themes for `agent-new-tab-ui` (3 consecutive runs), `task-agent-session-ui`, `project-creation-agent-ui`, `agent-close-ui`, `agent-control-latency-ui`, `agent-model-controls-ui`, `agent-install-progress-ui`, `agent-set-effort-ui`, `mewcat-assistant-ui`, `agent-setup-ui`, `runtime-settings-ui`, and the other agent panel UI tests. `agent-command-ui` still needs the media preparation bypass; `agent-error-dialog-ui`, `agent-worktree-cwd-ui`, `dock-maximize-ui`, `i18n-ui`, `theme-workspace-ui`, and `workspace-switch-ui` also fail on unmodified HEAD. No build or server restart.
- 2026-10-26: In isolated Chromium in `server/agent-new-tab-ui.test.ts`, verified the default order at 1100px and 390px in both themes, mouse/touch handle dragging and in-progress animation/reduced motion, arrow-key reordering, order restoration and number changes when reopening the picker, blocking uninstalled items/repeats/IME/modifier keys, and number-key selection after reordering. The existing `server/tab-reorder-ui.test.ts` also passed. No actual provider execution, build, or application to the server was performed.

- 2026-10-20: Verified 10 shared shortcut/focus unit tests and, in isolated Chromium in `server/agent-new-tab-ui.test.ts`, conversation input → Ctrl+2/1 → Ctrl+W closing and the active-task confirmation dialog on desktop and mobile in both themes. Focus remained on the agent without clicking the tab bar, and no editor close call occurred. Type, lint, and document checks also passed, including existing lint warnings. In the additional remote keyboard tests, 1 check for new-file creation after selecting a tool button failed identically on the pre-change HEAD. The changes were not applied to the actual server.

- 2026-10-14: In `server/agent-new-tab-ui.test.ts`, verified the Ctrl/Cmd+T agent picker, close cancellation, recency order, empty panels, and ACP conversation ID restoration on desktop and mobile in both themes. Also verified terminal creation from the tab bar and body and empty-panel restoration on desktop in both themes. A total of 8 tests, including shared shortcut and focus regressions, passed, along with frontend type, targeted lint, and documentation checks. PTY/ACP used test doubles; actual OS-reserved keys, runtime restoration, builds, and application to the server were not verified.

- 2026-10-07 reserved-key aliases: In `agent-new-tab-ui.test.ts`, sent Ctrl/Cmd+N, Ctrl+T, and the existing Alt+N to actual conversations and tab bars at 1100px and 390px in both themes, verifying agent picker ownership, file-creation fallback, reassignment, and modal/repeat/IME blocking. Also verified that Ctrl+N in the desktop regular shell tab bar and body created a terminal tab without falling through to file creation. These checks used keys delivered to the browser; actual OS-reserved key verification is separate.

- 2026-10-07: In `server/dock-maximize-ui.test.ts`, verified icons, renaming, maximizing/restoring, and tab closing in agent and terminal context menus; Shift+F10, arrow keys, and Esc; and omission of the maximize item and viewport boundaries on mobile. File explorer touch-menu regression checks in `server/sidebar-touch-ui.test.ts` also passed, along with type, targeted lint, and documentation checks.

- The following items are user verification criteria, not results of tests run during this documentation cleanup:
  - Verify that clicking an installed runtime row or pressing Enter or Space opens a tab, and that the install and settings buttons execute only their respective actions.
  - Verify separate Codex model/effort selection, restrictions to supported effort levels, re-editing after saving, and saving/applying effort levels for other runtimes.
  - Verify model name/ID search, keyboard/touch selection, the default model and direct input, runtime changes, and retries after lookup failures.

- 2026-09-28: In isolated Chromium at 1100px in dark theme and 390px in light theme, verified model name/ID search, keyboard/click selection, the default model, resetting on runtime changes, input preservation during lookup failure/retry, and saving exact model IDs. Model lookup permissions, rejection of invalid runtimes, process termination and cache reuse after mock ACP list lookup, and type, translation, and document checks also passed. No list lookup using an actual provider account was performed.

- 2026-09-30: In isolated Chromium at 1100px in dark theme and 390px in light theme, verified separate Codex model/effort selection, changes to supported effort levels when changing models, saving and re-editing exact pairs, and saving Claude ACP effort levels. Added tests for set normalization and the order of model/effort application before scheduled execution. No actual provider account connection was performed.

- 2026-10-07: In isolated Chromium in `server/agent-new-tab-ui.test.ts` at 1100px and 390px in light and dark themes, verified new-tab shortcuts in conversation input, the tab bar, and the picker; reassignment; tab creation after runtime selection; modal/key-repeat/IME blocking; and file-creation fallback in the editor and file explorer. Existing tab-closing UI and nested shortcut surface tests, along with type, lint, and document checks, also passed, including existing lint warnings.

- 2026-12-12: Agent sets were removed ([ADR 0244](../../decisions/0244-remove-agent-sets.md)). Type check and the choice-field, setup, task-default, and new-tab UI tests passed; the AI Commit and schedule UI tests passed with assertions that already fail on unmodified HEAD removed from temporary copies. No build or server restart. Earlier entries below describe agent sets as they were then.

- 2026-12-13: Restored the runtime picker for manual tab creation. The isolated Chromium test passed at desktop and mobile widths in both themes. It verified that opening or leaving the picker creates no tab, while clicking a runtime or pressing its number key opens a conversation. Type, lint, and documentation checks passed. The running instance was not updated.

<!-- mew:validation:end -->

- 2026-12-16: Closing the last agent tab now shows the runtime picker. The agent new-tab browser test, TypeScript check, lint, and documentation checks passed locally. The running application was not rebuilt or restarted.

- 2026-12-16: Added the session toolbar to the runtime picker, with session-only controls disabled and Clear omitted. The agent new-tab browser test passed at desktop and mobile sizes in both themes. TypeScript, lint, and documentation checks passed locally. The running application was not rebuilt or restarted.
