---
title: "Agent session grid"
description: "Dismissible session startup errors and agent panel grid, list, and tab views, including the floating Back button, title clicks, long-press editing, popup recovery during project switches and popup tabs that show only the open session's title and close button and end with a new-session button, the outlined tab and grid icons and focus on the last session opened in the current project. Covers the centered grid/list view toggle and the open session's project name in the top bar, compact borderless single-line list rows, file mentions scoped to that project, automatic expansion of the current project even when it has no sessions, project groups with an accent-colored divider for the current project, session cards with single-line previews and card footers showing working folders and line counts, default worktree reservation on prompt submission, slot updates before prompts, reservation failures and conflict badges, team ownership, verified automatic landing, and Local Merge Train, usage and tools, live previews, queues, the popup context controls above the input, the floating composer, cards that open the conversation popup on click, inline conversations, titles and when Tab view shows them, and number keys for composing messages."
created: "2026-12-24"
updated: "2027-01-02"
상위파일: "ui-contracts.md"
---

The docked agent panel defaults to a card grid and provides an icon toggle right of the desktop panel handle to switch between **Grid view** and the revived **Tab view**. A session is one entry of the [account tab ledger](account-tabs.md#agent-and-terminal-tabs), so code, APIs, and older documents still call it an agent tab. [ADR 0291](../decisions/0291-agent-session-grid.md) records the session grid rationale. Terminal groups keep their tab bar.

`AgentPanel.tsx` owns the panel, its popups, and the revived `AgentTabBar`. `agent-session-grid.tsx` draws the cards. The chat popup labels its tab list “Agent session tabs” in the current language. Only the open tab shows its title (double-click it to rename inline) and a close (`×`) button; pressing it ends that session through the same [close confirmation contract](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#confirmation-when-closing-a-working-tab) as the grid card, keeping the popup open on the right neighbor (or the left neighbor if it was last) and closing the popup only when the last session ends. The other tabs show only their runtime icon and number, with the title in a tooltip and the accessible name, and the tab bar ends with a `+` button instead of a popup-dismiss button. Pressing `+` creates a session in the open session's project with the [default runtime](../features/terminals-agents-automation/agent-sets-and-tab-creation.md#default-runtime) and slides to it as the new last tab. Revealing the last tab also reveals `+`. Individual tab pills omit redundant `backdrop-filter` blur (the full-panel backdrop already blurs the grid) and transition measured pixel widths with `cubic-bezier(0.22, 1, 0.36, 1)` over 200 ms (or instantly with reduced motion), measured without workspace zoom so long titles end in an ellipsis at any zoom, while the bar [keeps the open tab in view](ui-workspace-layout.md#active-tab-auto-scrolling). `agent-session-items.ts` holds each opened session's current conversation, so a streamed chunk updates subscribed cards without rendering the panel again.

## View toggle and tab view

The toggle button (`data-agent-view-toggle`) sits immediately to the right of the desktop panel handle (or at the start of the bar on phones). Its icon shows the destination view. **Tab view** shows a wide left tab that joins the panel outline, with two smaller tabs behind it. **Grid view** shows four squares. The toggle stores the device-local preference in `mew:agent-panel-view` (`grid` or `tabs`). Switching views keeps mounted sessions connected in place, preserving live streams and composer drafts, and clears any open grid popup or floating composer.

Switching to **Tab view** selects and focuses the last session you opened in the current project, even after you dismiss its popup, select a terminal, or change the active tab on another device. If that session is unavailable, the panel uses the account's active agent session or the first remaining agent tab.

The agent tab strip skips the [tab overview button](ui-workspace-layout.md#tab-overview). It shows draggable numbered tabs (runtime icon with working pulse, awaiting-approval and background-task dots, manual or agent-written title with inline F2/double-click rename, close button, and context menu), and a trailing `+` button. The active conversation fills the panel inline with its own toolbar (context count, **Clear conversation**, Skills, MCP, and agent instructions) and composer quota battery instead of a popup or backdrop. Opening `+` (or having no open tabs) shows the runtime picker inline with History and toolbar controls.

Only the open tab shows its title. Another tab shows its title while the mouse points at it, its context menu is open, or it has keyboard focus. Titles slide open and closed in 200ms, or at once with reduced motion, and hidden titles stay in the tab's accessible name. Tabs that move under a resting mouse stay closed. While the mouse is on a scroll arrow or `+`, the last title stays open so the button does not move away. The strip [keeps the pointed tab in view](ui-workspace-layout.md#active-tab-auto-scrolling) and returns to the open tab when the mouse leaves. On touch, only the open tab has a close button, because taps on a tab without its title can land on that button.

## Top bar

In **Grid view**, the bar places the desktop panel handle and the [runtime usage summary](../features/terminals-agents-automation/linked-accounts-subscriptions-and-usage.md) on the left, and the Skills, MCP, agent instructions, and panel close buttons on the right. The center of the bar holds the [grid/list view toggle](#grid-and-list-views). While a conversation popup is open, the center shows instead the folder name of the project that owns the session, including sessions from other projects, and its tooltip shows the full path. A long name ends in an ellipsis instead of pushing the buttons away. The grid and the floating composer omit it because the grid's dividers already name each project. An open, connected chat popup with messages shows the context count and Clear button centered together in the toggle row above the input and an X button that clears the conversation at its right end. Closing it, opening the composer alone, or switching to an empty session hides them. Skills, MCP, and agent instructions do not depend on a runtime, so they stay in the bar whichever popup is open and the popups do not repeat them. While a conversation is open, it supplies the Skills and MCP buttons with its own working directory and loaded servers, which keeps **Apply to current conversation** available. While switching tabs, only the incoming session supplies them. The bar omits the new-session `+` button (it lives in the grid), panel name, and panel icon. Both views keep the `data-agent-tab-bar="agent"` attribute that shortcuts and focus handling use.

## Session cards

| Part | Behavior |
| --- | --- |
| Runtime icon | Identifies the runtime. It pulses while working, turns orange when awaiting approval, and turns red after a failed turn. A separate dot appears while only background tasks run. |
| Title | In grid and list views, click the title to open the session in tab view. Hold for 500 ms to rename it. Enter or loss of focus saves the name. Esc cancels. |
| Number | The 1-based position across expanded cards in the grid, at the bottom left. It is derived while rendering and never saved. |
| Close button | Follows the [close confirmation contract](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#confirmation-when-closing-a-working-tab). |
| Last question | One line in a bubble on the right in grid view. Omitted in [list view](#grid-and-list-views). Document and file references show as [tags](#reference-tags). |
| Last answer | One line in a bubble on the left in grid view, or inline muted text in [list view](#grid-and-list-views). A state label replaces missing text, and **Awaiting approval** always takes precedence. |
| Working folder | Beside the number in grid view (or before the action buttons in list view), the folder badge shows the session directory name and any added or removed line counts reported by tools in the latest turn. |
| Clock button | Left of the message button. Opens the [waiting-messages popup](#waiting-messages-popup). |
| Message button | Toggles the [composer mode](#composer-mode) for this session. Dots inside its bubble mark unsent text in this session's composer on this device. |

In grid view, phones always show at least two cards per row. Wider panels add columns as space allows, and a narrow desktop panel can drop to one.

Pressing the rest of the card opens its [conversation popup](#conversation-popup) directly without expanding the card. From the keyboard, Enter on a card opens its conversation. Dragging a card (immediately with a mouse, or after a long press on touch) lifts a zoom-aware inert clone outside the grid scroll container, leaves a dashed accent placeholder in the grid, auto-scrolls near the vertical edges, and animates neighboring cards into their previewed positions over 180 ms (`cubic-bezier(0.22, 1, 0.36, 1)`) using layout coordinates (`reorderLayoutRect`) to prevent flicker. The lifted clone and the other cards show the numbers of the previewed order. Release commits the reordered sessions within their own project once through the same saved order as before; `Esc`, blur, or cancellation animates cards back to their original order, and reduced motion skips the animations. A non-draggable dashed `+` cell follows each project's last card. When Agent Teams are enabled, that cell splits vertically into two halves inside the same card: **Agent** (`data-agent-session-add`, preserving `aria-pressed` and `aria-label` without dismissing composer mode behind the popup) and **Agent Team** (`data-agent-team-add`, opening a panel-internal Team Picker directly over the blurred `mew-popup-backdrop` with saved teams, a `+` team builder button, and a shortcut to Agent Settings). Picking a team immediately creates a unified **Team Session** (`AgentTab` with `teamId` and `teamIcon`) in that project and opens it in the same conversation popup and pill tab bar (`AgentPopupTabs`) as single-agent sessions, using `AgentTeamSessionView` to display live multi-agent collaboration (connected pipeline stage nodes with inline approval bars, or coordinator head-and-parallel-worker activity cards) above a matching composer and floating composer mode ([ADR 0302](../decisions/0302-agent-teams-orchestration.md)). Legacy or headless team runs without a session tab still appear as compact team cards (`data-agent-team-card`) before the `+` cell. When only the current project is shown and it has no sessions or team runs, the grid omits that cell and offers **New session** and **Agent Team** buttons instead; the panel does not create a session by itself.

### Grid and list views

The two-button toggle in the center of the top bar (`data-agent-grid-layout-toggle`) switches the session overview between **Grid view** (`data-agent-grid-layout="grid"`) and **List view** (`data-agent-grid-layout="list"`). `src/utils/agent-grid-layout.ts` owns the preference, stores it per device in `mew:agent-grid-layout`, and defaults to `grid`. Only the toggle and the overview subscribe to it, so switching views does not re-render the entire agent panel.

- **Grid view**: shows fixed-height (`9.25rem`) session cards in a responsive multi-column grid with single-line question and answer bubbles.
- **List view**: shows one session per row as a compact, single-line item without a card container fill, border, or divider lines (matching history rows). Each row omits the question bubble and keeps every other card control in left-to-right order: runtime icon (with state color and background-task dot), session number, inline-editable title, truncated answer text (or empty-conversation placeholder), worktree slot and working-folder badges, waiting-messages clock button, message composer button, and close button. Team runs and the trailing add controls also collapse to compact single-line rows.

While the floating composer is open, switching between grid and list views scrolls the highlighted item back above the composer.

### Project sections

In **Grid view**, when the workspace has other open projects (from the project bar) or other projects with saved non-terminal sessions (`GET /api/user-ui/agent-tabs/workspaces`), the grid shows every project, with the current open project pinned at the top regardless of the saved order. When the grid opens or the current project changes, the grid expands the current project and keeps the other groups’ saved states. If the current project has no sessions, its `+` button is visible immediately. You can still collapse the current project manually. The current project's divider stands out from the others: its chevron, semibold name, and rule use the accent color, and its toggle has `aria-current`. Each project is preceded by a full-width header containing a clickable divider toggle (chevron, project name, and session count when non-zero), an open-project icon button (`ArrowUpRight`, `data-agent-project-open`; omitted on the current project, which is already open) and the same project command menu button (`CommandButtonMenu`, `data-agent-project-commands`) immediately to the right of the title, and a horizontal rule filling the remaining width. Clicking either button does not toggle collapse or dismiss the floating composer. Pressing the divider toggle collapses or expands that project's cards and `+` cell and stores the collapsed paths locally in `mew:agent-grid-collapsed-projects`. The cards slide and fade over 200 ms while the chevron rotates; reduced motion skips this.

Drag any other project's divider (immediately with a mouse, after a long press on touch) or press Up or Down while it has focus to reorder the non-active projects below the current one. The current project always stays first and cannot be dragged below another project. The order of the remaining projects is stored locally in `mew:agent-grid-project-order` and drives card numbering; unsaved non-active projects trail. A collapsed divider shows an orange dot when a session awaits approval or a pulsing accent dot when a session is running.

If a project refresh removes the open session, the panel returns to the grid. Restoring the same tab in the session list keeps the grid visible until you open the session again. The popup tabs and backdrop appear only when the panel can display the conversation.

Each non-active project syncs its own `/api/user-ui/agent-tabs` ledger, saved previews, live card snapshots, and waiting-messages popup without writing an empty ledger or starting idle supervisors on load. Opening a session or its floating composer prepares that project's [file mentions](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#composer-input). Hidden sessions keep their drafts and hide their suggestion menus. Opening a non-active project's `+` cell displays its project name in the new-session popup and creates the session in that project's ledger and working directory (without worktree slot isolation). **Tab view** continues to display only the current project's sessions.

When only one project is present, the grid omits the divider header.

As soon as the account confirms the session list, the visible grid requests [supervisor snapshots and saved previews](conversation-storage.md#saved-previews-for-unopened-tabs) in parallel. Cards show the latest question, answer, and activity without opening the conversation or starting a runtime. A running supervisor takes priority over saved text. Its status also counts toward running sessions and close confirmation. Once a conversation synchronizes, its own stream takes over.

## Waiting-messages popup

The clock button lists the session's queued and scheduled messages without opening the session or starting an agent. Queue items come first in execution order, followed by schedules that hold no queue slot. Each row shows the send time or **Queued**, and pressing its text expands it. The list is read-only; edit or cancel items in the conversation.

A session connected in this view shows its live queue. For the others, `GET /api/user-ui/agent-tabs/queue?workspace=<root>&tab=<id>` returns `{queue}`. The server resolves the tab from the signed-in account's ledger, as for [saved previews](conversation-storage.md#saved-previews-for-unopened-tabs), and asks its running supervisor. It never starts one: `queue` is `null` when no supervisor runs, because the queue exists only in that process. A failed read shows an error instead of an empty list. Schedules come from the [scheduled message](../features/terminals-agents-automation/agent-scheduled-messages.md) list of the same tab.

## Conversation popup

The Back button floats just below the left end of the tab bar. It dismisses the conversation and returns to the previous grid or list layout without closing the session.

The popup covers the grid inside the panel over a single full-panel blurred backdrop (`mew-popup-backdrop`, shared with the new-session popup; see [Popups](ui-style.md#popups)), so the gap between the cards and the surrounding margins share the same continuous blur. It shows the full conversation view as two separate cards without per-card backdrop blur: the messages, bottom-centered scroll-to-bottom button (with extra bottom scroll padding when messages exist), and queue above, and the composer below. The conversation area omits its border, corner radius, background fill, and blur so it sits directly on the panel backdrop, while the composer keeps its 1px outline and 75% opacity. Background tasks and queues use [translucent cards](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#pending-card-style) aligned with the composer. The top edge of the input box, between its rounded corners, is the composer's resize handle; it turns the accent color on hover or keyboard focus. Opening a session card from the grid scales up from 90% and fades in over 200 ms from the card's center (clamped to the panel bounds, falling back to center when no card is rendered), and closing reverses back toward the card's current position, as does the new-session popup on open. Switching between tabs inside an already-open popup keeps the backdrop still and slides horizontally instead: moving to a higher tab index (for example, 1 to 4) slides the outgoing session out to the left and the incoming session in from the right, and moving to a lower index reverses the direction (`data-slide="next"` / `"prev"`, 200 ms `cubic-bezier(0.22, 1, 0.36, 1)`). Reduced motion skips both animations. Returning to the agent panel from another hidden panel keeps any open popup, backdrop, tab bar, or floating composer in place without replaying its enter animation. The backdrop, empty space inside the conversation area (including the empty-conversation state and the space beside the floating controls), Esc while focus is in the conversation or tab bar, and mobile Back close it. Closing hides the conversation without disconnecting it, and focus returns to its card.

Which session is open is local to the device and starts closed after a reload. The ledger still shares the last active session, and only that session connects behind the grid on load.

Render `AgentPopupLayer` before its popup. It registers the popup in the shared overlay stack first, so dialogs inside the conversation stay above it when a hidden panel returns.

## Composer mode

Pressing a card's message button or its number with grid focus opens composer mode. This adds a soft glow in the theme’s accent color around the card, keeps its normal border and size, and floats only the composer over the lower edge of the panel, without a border or backdrop. It slides up and fades in over 200 ms like a toast when opening, and slides down and fades out over 200 ms when closing. Reduced motion skips this. The grid stays usable.

When the composer opens or the keyboard changes the available space, the grid adjusts its bottom padding and scrolls just enough to show the selected card above the composer. If the card cannot fit, its title stays in view. Pressing the message button again, empty grid space outside the composer and cards, Esc in the composer, or Back closes it and clears the message button selection. Drafts are shared with the conversation popup because both show the same mounted composer. A session that needs sign-in opens its conversation popup instead.

<a id="new-session-popup"></a>
## New-session creation

Closing a session startup error clears the notice without retrying or closing the fallback picker.

The grid's `+` cell, the empty grid's button, and new-tab shortcuts create and open a new session immediately with the default installed runtime (`preferredRuntime`), without showing the runtime picker popup. Only when no ACP runtime is installed does Mew show the [runtime picker](../features/terminals-agents-automation/agent-sets-and-tab-creation.md) popup so the user can install one.

## Isolated worktree slots

A slot is an implementation detail. Users start work, and the server puts the finished result on the primary branch ([ADR 0296](../decisions/0296-automatic-worktree-landing.md)).

### Starting separate work

The composer enables **Worktree isolation** by default for agent conversations at the primary root of a Git repository with a commit and access to automatic landing ([ADR 0315](../decisions/0315-isolate-agent-prompts-by-default.md)). This applies to new and restored sessions, including other projects in the grid. The first prompt waits for pool discovery, any running turn, and an isolated slot. The panel preserves queued prompts through retries and continues the conversation through `continueFrom`. Opening a tab alone consumes no slot.

`POST /api/git/worktree-pool/acquire` with `mode: "isolated"` reserves a detached checkout at the latest committed revision. Retries from the same account and tab reuse its reservation. A busy primary checkout also requires isolation for legacy lazy requests, even with uncommitted changes. The server serializes acquisition with landing.

While a reservation is pending, the composer shows a status line (`data-slot-wait`). Temporary failures retry with backoff, and sooner when the pool changes. The codes `no_space`, `no_permission`, and `setup` stop the retries and offer **Retry** and, unless the project enforces isolation, **Send from main folder**. The message stays queued throughout.

### Keeping a slot current

Before an idle session's prompt reaches the agent, `syncSlotForPrompt` moves a slot without work to current `main` ([ADR 0316](../decisions/0316-worktree-upkeep-without-user-action.md)). The agent is told once which files others changed. Mew leaves that note out before slash commands and delivers it with the next ordinary message. Unfinished work keeps its base.

Use the composer toggle to work with uncommitted primary edits. Turning isolation off before sending opts that tab out until reload. Turning it off in a clean slot releases the slot. Pending changes open the review dialog. Verified projects lock isolation on. Other working folders and repositories without commits keep their current location.

### Automatic landing

`server/worktree-auto-land.ts` decides when to land, and `server/worktree-slot-landing.ts` performs the Git work.

- A completed turn with an empty queue lands. Running, cancelled, failed, approval-pending turns and sessions with live background tasks stay in their slots. Team runs own their slots across approval pauses. The tab sweep and tab adoption skip them, including older synthetic `team-run-` IDs. Slot reservation resolves the default base after acquiring the repository lock. A 60-second sweep retries waiting work.
- Slot commits keep their messages and authors. Uncommitted files become one commit named after the session title. Untracked temporary files stay in the slot.
- Uncommitted edits on `main` remain uncommitted, including edits to the same file when they merge cleanly.
- For a conflict with commits on `main`, the slot's agent receives a repair prompt, at most twice per landing. The conversation hides that prompt and shows its turn as a status line between rules (`data-agent-landing-repair`), such as **Merging into main…**; pressing the line opens the answer. The session card shows the same status. `shared/landing-repair.ts` recognizes the prompt by its text, so saved conversations look the same.
- Any other obstacle changes neither checkout and is recorded as `blocked` on the slot.
- Closing a session lands work from its completed turn and recycles the slot. Interrupted work stays.
- A reopened session takes its slot back unless another open session uses it.

### Work that could not land

`WorktreeSlotBadge` (`data-worktree-slot-badge`) renders nothing for a slot that lands by itself. It shows **Waiting to merge** on the card, conversation toolbar, and panel bar only while a landing is blocked. It shows **Conflict likely** (`data-worktree-conflicting`) while two checkouts hold edits that would not merge; `server/worktree-overlap.ts` decides this for the pool status. Slots that hold work but lost their session appear at the right end of their project's divider (`data-agent-project-orphans`), or above the cards when the grid has no dividers. An embedded panel without a grid shows them in the picker. Slots from a server without `autoLand` always show the badge.

Closing a session in a slot first calls `POST /api/git/worktree-pool/land`, which lands finished work and returns what is left. If changes remain, a confirmation states why they could not land and how many files stay behind. After five seconds without an answer, the last known pool status decides.

Active slots are watched by `server/worktree-pool-watcher.ts`, which sends `worktree-pool` signals over `/api/presence` (`mew:worktree-pool-changed`) to refresh the badge. Pressing it opens `WorktreeSlotDialog`, which shows overlaps, per-file selection, the diff, an optional verification command, and three actions:

- **Apply to `main`:** lands the selected files by hand. After a conflict or failed verification, `main` is unchanged and **Ask agent to repair** sends the relevant hunk or error to the session.
- **Save PR branch:** creates a local branch at the slot's `HEAD`. A blank name generates `work/<slotId>-<YYYYMMDD>-<hex4>`.
- **Reset:** discards the slot's work after confirmation and returns the slot to the pool. Idle slots beyond two are removed after one hour, and all of them after ten minutes when less than 5 GiB is free.

### Verified automatic landing (enrolled projects)

Repositories enrolled in `DATA_DIR/worktree-landing.json` enable verified automatic landing ([ADR 0303](../decisions/0303-verified-worktree-landing.md), [implementation record](../work/verified-worktree-landing-plan.md)).

- **Reservation on first message:** the composer's worktree toggle locks to automatic isolation (`automatic: true`). Submitting a prompt from a primary-checkout session reserves an isolated slot before dispatch, holding the message in the startup queue with backoff retry and a status notice when the pool is full. View-only opens reserve no slot.
- **Server-owned leases and completion:** `server/worktree-landing-store.ts` and `server/worktree-writer.ts` issue per-acquisition opaque leases and durable jobs keyed to the canonical repository root and installation. `AgentSession`, scheduled runners, and `AgentTeamEngine` record explicit completion receipts; failed or cancelled team runs mark their job `interrupted` while approval-paused runs stay protected across restarts.
- **Independent verification and bounded repair:** `server/verified-landing.ts`, `server/worktree-verification.ts`, and `server/worktree-repair.ts` replay pinned changes onto the current target outside `withRepoLock`, verify the exact combined commit in a disposable checkout using the trusted project policy, and run at most two bounded patch-only repair attempts (escalating to a Head Agent when the worker is unavailable or the first attempt fails). Other jobs can verify and land while one repairs, and stale candidates replan immediately against the newer tip.
- **Status, dialog, and close behavior:** `WorktreeSlotBadge` and team run cards display the landing phase (`data-worktree-landing`, `data-team-landing`), distinguishing agent completion from integration. `WorktreeSlotDialog` shows passed checks, repair count, landed commit, and locked required project checks, pins the inspected lease, keeps active and partial-publication `recovery` jobs locked, and allows lease-bound branch export or confirmed reset for `interrupted` and non-recovery `attention` jobs. Pool routes filter slots by owner account. Closing a finished tab with a queued or active verified landing closes without waiting for a model while the server finishes landing and recycles the slot.

Slot sessions bind `mew-edit` in `titleOnly` mode, so `set_session_title` works but `replace_text` cannot edit the primary checkout. Measurements are in the [worktree pool work record](../work/adaptive-warm-worktree-pool.md).

## Titles

The displayed title is the first available of these:

1. The name the user typed (`renamed`)
2. The title the agent chose (`title`)
3. The name taken from the restored session or first question
4. The runtime name

Clearing a typed name returns naming to the agent. Starting a different conversation in the same session drops the agent's title.

The agent sets its title with the `set_session_title` tool of the `mew-edit` MCP server, once per reply before the final answer. The server trims it to 60 characters, writes it to the ledger entry bound to that connection, and notifies the account's other screens. The tool needs agent access only, so it is available to members who cannot use the file tools. Mew approves its permission request automatically and hides the call from work details. The [guidance contract](agent-guidance.md) adds the instruction only to sessions that receive `mew-edit`, which are interactive sessions started in the workspace root. Other sessions keep the automatic name.

### Reference tags

`AgentMessageTags` replaces document and uploaded-file references in titles, last questions, and the waiting-messages popup with small passive tags. Documents show an icon and title. Images, video, audio, and other files show only their type icon, with the file name as the tooltip. The title field and accessible names use words only: document titles stay and uploaded files are left out.

A name taken from the first question uses its first line with words, up to 24 characters, so a line that holds only an image does not become the name. References stay whole within the ledger's 200-character limit. Names that older versions saved with a cut reference are derived again from the conversation; until it is available, a file icon replaces the cut part.

A reconnecting view restores only the latest turns, so its first visible question may not be the conversation's first. Such a view (`usersBefore > 0`) names a tab only while it still carries the runtime name; a view with the whole conversation sets the actual first question. Otherwise two screens with different ranges would keep overwriting each other's name in the account ledger.

## Shortcuts and gestures

- `Ctrl/Cmd+1`–`9` opens the session with that number. With grid focus, plain `1`–`9` activates the numbered card’s message button. Only the floating composer appears, and that card glows in the accent color.
- Next and previous tab shortcuts and mobile body swipes move between conversations while one is open.
- Close shortcuts act on what is showing: the new-session popup, the open session, or the focused card. Closing an open chat popup via shortcut matches the popup tab's `×` button: it keeps the popup open on the right neighbor (or the left neighbor if it was last) and closes the popup only when the last session in that project ends.
- `Ctrl/Cmd+Shift+T` reopens the last closed session.

## Dock

All sessions share one dock group. Saved layouts with several agent groups merge into one group at the position of the first. Double-clicking the panel handle maximizes the panel.

`AgentPanel` without a dock, as in **Create with AI**, shows a single conversation without the grid or popups.

## Verification

- `server/verified-landing.test.ts`, `server/worktree-slot-landing.test.ts`, and `server/worktree-auto-land.test.ts` cover verified automatic landing, team-slot protection, bounded repair, and legacy automatic landing. `server/worktree-pool-ui.test.ts` covers the composer toggle, enrolled reservation retries, badge phases, and dialog at 1100px and 390px.
- `server/agent-grid-layout-ui.test.ts` covers toggling between grid cards and compact borderless single-line list rows, omitting question bubbles while preserving all other controls, inline rename/actions, team and add rows, and reload persistence at 1100px and 390px.
- `server/agent-session-grid-ui.test.ts` covers cards, popups, dismissal, composer mode, drafts, titles, history, dragging, closing, and the empty grid at 1100px and 390px.
- `server/agent-session-expand-ui.test.ts` covers opening the conversation popup on card click without expanding, and keeping the card size while composer mode scrolls it above the composer at 1100px and 390px.
- `server/agent-session-grid-projects-ui.test.ts` covers cross-project sections, collapsible project dividers, collapsed persistence and activity dots, divider reordering, per-project `+` session creation, opening/renaming/closing another project's card, keyboard numbering, project-specific popup tabs, restoring a removed session during project navigation, and `@` suggestions and delivery in another project at 1100px and 390px.
- `server/user-ui-routes.test.ts` covers account isolation, guest rejection, and capability checks for `GET /api/user-ui/agent-tabs/workspaces`.
- `server/agent-tab-view-toggle-ui.test.ts` covers toggling between grid view and tab view, live socket and draft preservation, the absence of the overview button, titles that open under the mouse or keyboard focus, close buttons on touch, local session focus after a remote selection, F2 renaming, inline new-tab picker, closing to empty, and reload persistence at 1100px and 390px.
- `server/agent-tab-preview-ui.test.ts` checks that unopened cards update while saved reads wait. `server/agent-tab-cards.test.ts` and `server/agentHost.test.ts` cover account isolation, older supervisors, and one-shot reads.
- `server/agent-teams.test.ts` and `server/agent-teams-ui.test.ts` cover Agent Team storage (icons, roles, multi-turn `tabId` sessions, live activity tracking, and session clearing), sequential pipelines with approval resume, coordinator `mew-team` MCP dispatch and guardrails, the split `Agent` / `Agent Team` `+` cell, the panel-internal Team Picker, the visual topology editor, unified Team Session cards and multi-turn conversation popups with floating composer mode, and the Agent Teams tab in Agent Settings at 1100px and 390px.
- `server/agent-history-preview-ui.test.ts` covers history search, claims, and read-only restoration.
- `server/theme-workspace-ui.test.ts` covers gradient themes.
- `server/worktree-prompt-sync.test.ts` covers slot updates, message order, and a closed window between sending and delivery.
- `server/git-worktree-pool.test.ts` and `server/worktree-pool-ui.test.ts` cover concurrent reservations, queued retries, warm slot reuse, `.gitignore` gating, Touch-Zone overlap detection, the Local Merge Train, on-demand branch publishing, HTTP API routes, and desktop/mobile slot dialog controls.
- `server/agent-edit-mcp.test.ts` and `server/agent-edit-permission.test.ts` cover the title tool and `titleOnly` managed slot bindings.
- These checks use Chromium with simulated agents. No real provider session, build, server restart, or deployment was part of this change.
