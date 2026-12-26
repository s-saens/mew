---
title: "Agent session grid"
description: "Dismissible session startup errors and agent panel grid and tab views, including the outlined tab and grid icons and focus on the last session opened in the current project. Covers session cards, usage and tools, live previews, queues, popups and centered context controls, the floating composer, inline conversations, titles, and number keys for composing messages."
created: "2026-12-24"
updated: "2026-12-26"
상위파일: "ui-contracts.md"
---

The docked agent panel defaults to a card grid and provides an icon toggle right of the desktop panel handle to switch between **Grid view** and the revived **Tab view**. A session is one entry of the [account tab ledger](account-tabs.md#agent-and-terminal-tabs), so code, APIs, and older documents still call it an agent tab. [ADR 0291](../decisions/0291-agent-session-grid.md) records the session grid rationale. Terminal groups keep their tab bar.

`AgentPanel.tsx` owns the panel, its popups, and the revived `AgentTabBar`. `agent-session-grid.tsx` draws the cards. `agent-session-items.ts` holds each opened session's current conversation, so a streamed chunk updates subscribed cards without rendering the panel again.

## View toggle and tab view

The toggle button (`data-agent-view-toggle`) sits immediately to the right of the desktop panel handle (or at the start of the bar on phones). Its icon shows the destination view. **Tab view** shows a wide left tab that joins the panel outline, with two smaller tabs behind it. **Grid view** shows four squares. The toggle stores the device-local preference in `mew:agent-panel-view` (`grid` or `tabs`). Switching views keeps mounted sessions connected in place, preserving live streams and composer drafts, and clears any open grid popup or floating composer.

Switching to **Tab view** selects and focuses the last session you opened in the current project, even after you dismiss its popup, select a terminal, or change the active tab on another device. If that session is unavailable, the panel uses the account's active agent session or the first remaining agent tab.

The agent tab strip skips the [tab overview button](ui-workspace-layout.md#tab-overview). It shows draggable numbered tabs (runtime icon with working pulse, awaiting-approval and background-task dots, manual or agent-written title with inline F2/double-click rename, close button, and context menu), and a trailing `+` button. The active conversation fills the panel inline with its own toolbar (context count, **Clear conversation**, Skills, MCP, and agent instructions) and composer quota battery instead of a popup or backdrop. Opening `+` (or having no open tabs) shows the runtime picker inline with History and toolbar controls.

## Top bar

In **Grid view**, the bar holds the desktop panel handle, the view toggle, the new-session button (`+`), the [runtime usage summary](../features/terminals-agents-automation/linked-accounts-subscriptions-and-usage.md), the Skills, MCP, and agent instructions buttons, and the panel close button. Those three tools do not depend on a runtime, so they stay in the bar whichever popup is open and the popups do not repeat them. While a conversation is open, it supplies the Skills and MCP buttons with its own working directory and loaded servers, which keeps **Apply to current conversation** available. The bar shows no panel name or icon. The bar keeps the `data-agent-tab-bar="agent"` attribute that shortcuts and focus handling use.

## Session cards

| Part | Behavior |
| --- | --- |
| Runtime icon | Identifies the runtime. It pulses while working, turns orange when awaiting approval, and turns red after a failed turn. A separate dot appears while only background tasks run. |
| Title | Pressing it opens an inline text field. Enter or leaving the field saves; Esc cancels. |
| Number | The 1-based position in the grid, left of the close button. It is derived while rendering and never saved. |
| Close button | Follows the [close confirmation contract](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#confirmation-when-closing-a-working-tab). |
| Last question | One line in a bubble on the right. Document and file references show as [tags](#reference-tags). |
| Last answer | Up to two lines in a bubble on the left. A state label replaces missing text, and **Awaiting approval** always takes precedence. |
| Clock button | Left of the message button. Opens the [waiting-messages popup](#waiting-messages-popup). |
| Message button | Toggles the [composer mode](#composer-mode) for this session. |

Phones always show at least two cards per row. Wider panels add columns as space allows, and a narrow desktop panel can drop to one.

Pressing the rest of the card opens its conversation. Dragging a card reorders the sessions through the same saved order as before. An empty grid offers a new-session button; the panel does not create a session by itself.

As soon as the account confirms the session list, the visible grid requests [supervisor snapshots and saved previews](conversation-storage.md#saved-previews-for-unopened-tabs) in parallel. Cards show the latest question, answer, and activity without opening the conversation or starting a runtime. A running supervisor takes priority over saved text. Its status also counts toward running sessions and close confirmation. Once a conversation synchronizes, its own stream takes over.

## Waiting-messages popup

The clock button lists the session's queued and scheduled messages without opening the session or starting an agent. Queue items come first in execution order, followed by schedules that hold no queue slot. Each row shows the send time or **Queued**, and pressing its text expands it. The list is read-only; edit or cancel items in the conversation.

A session connected in this view shows its live queue. For the others, `GET /api/user-ui/agent-tabs/queue?workspace=<root>&tab=<id>` returns `{queue}`. The server resolves the tab from the signed-in account's ledger, as for [saved previews](conversation-storage.md#saved-previews-for-unopened-tabs), and asks its running supervisor. It never starts one: `queue` is `null` when no supervisor runs, because the queue exists only in that process. A failed read shows an error instead of an empty list. Schedules come from the [scheduled message](../features/terminals-agents-automation/agent-scheduled-messages.md) list of the same tab.

## Conversation popup

The popup covers the grid inside the panel and shows the full conversation view as two separate cards: the toolbar, messages, and queue above, and the composer below. The gap between them holds the composer's resize handle. The popup scales up from 90% and fades in over 200 ms, as does the new-session popup. Reduced motion skips this. Its toolbar shows the runtime icon and editable title in place of History, followed by session information, and a close button. The rounded context pill holds the context count and clear action at the top center of the conversation, over the sticky answer header. The scroll-to-bottom button sits at the bottom center. The close button, the backdrop, Esc while focus is inside, and mobile Back close it. Closing hides the conversation without disconnecting it, and focus returns to its card.

Which session is open is local to the device and starts closed after a reload. The ledger still shares the last active session, and only that session connects behind the grid on load.

Render `AgentPopupLayer` before its popup. It registers the popup in the shared overlay stack first, so dialogs inside the conversation stay above it when a hidden panel returns.

## Composer mode

The message button adds a soft glow in the theme’s accent color around the card, keeps its normal border, and floats only the composer over the lower edge of the panel, without a border or backdrop. The grid stays usable. When the composer opens or the keyboard changes the available space, the grid adjusts its bottom padding and scrolls just enough to show the selected card above the composer. If the card cannot fit, its title stays in view. Pressing the button again, Esc in the composer, or Back closes it. Drafts are shared with the conversation popup because both show the same mounted composer. A session that needs sign-in opens its conversation popup instead.

## New-session popup

Closing a session startup error clears the notice without retrying or closing the picker.

`+`, the empty grid's button, and new-tab shortcuts open the [runtime picker](../features/terminals-agents-automation/agent-sets-and-tab-creation.md) in a popup. Its toolbar holds History and the close button. History is available only here; choosing a past session opens it as a new card. The session appears in the grid after a runtime is selected and the working directory is validated.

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

## Shortcuts and gestures

- `Ctrl/Cmd+1`–`9` opens the session with that number. With grid focus, plain `1`–`9` activates the numbered card’s message button. Only the floating composer appears, and that card glows in the accent color.
- Next and previous tab shortcuts and mobile body swipes move between conversations while one is open.
- Close shortcuts act on what is showing: the new-session popup, the open session, or the focused card.
- `Ctrl/Cmd+Shift+T` reopens the last closed session.

## Dock

All sessions share one dock group. Saved layouts with several agent groups merge into one group at the position of the first. Double-clicking the panel handle maximizes the panel.

`AgentPanel` without a dock, as in **Create with AI**, shows a single conversation without the grid or popups.

## Verification

- `server/agent-tab-view-toggle-ui.test.ts` covers toggling between grid view and tab view, live socket and draft preservation, the absence of the overview button, local session focus after a remote selection, F2 renaming, inline new-tab picker, closing to empty, and reload persistence at 1100px and 390px.
- `server/agent-session-grid-ui.test.ts` covers cards, popups, dismissal, composer mode, drafts, titles, history, dragging, closing, and the empty grid at 1100px and 390px.
- `server/agent-tab-preview-ui.test.ts` checks that unopened cards update while saved reads wait. `server/agent-tab-cards.test.ts` and `server/agentHost.test.ts` cover account isolation, older supervisors, and one-shot reads.
- `server/agent-history-preview-ui.test.ts` covers history search, claims, and read-only restoration.
- `server/theme-workspace-ui.test.ts` covers gradient themes.
- `server/agent-edit-mcp.test.ts` and `server/agent-edit-permission.test.ts` cover the title tool.
- These checks use Chromium with simulated agents. No real provider session, build, server restart, or deployment was part of this change.
