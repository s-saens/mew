---
id: "mew-agents-scheduled-messages"
parent: "mew-agents"
title: "Agent Scheduled Messages"
status: "implemented"
created: "2026-09-18"
updated: "2026-12-18"
status_hash: "333669f522d259fe25acbfd4326c1e55deca98f9f89df6cb5443d61057d19e0a"
files: ["src/components/AgentPanel.tsx", "src/components/agent-schedule-input.tsx", "src/hooks/use-scheduled-prompts.ts", "src/utils/agent-scheduled-cache.ts", "server/agentScheduledPrompts.ts", "server/agent-scheduled-store.ts", "server/agent-usage-limit.ts", "server/agentAcp.ts", "server/api.ts"]
commits: []
description: "One-time agent messages scheduled through hours and minutes fields above the composer clock, with reduced-motion support, mobile keyboard behavior on dismissal, cancellation, and text and time edits. Covers reorderable queue slots that hold later messages until the send time, automatic continuation after a usage limit resets, document tags, linked replies, device list restoration, execution in the original session, and cancellation with a warning when the tab closes."
상위파일:
  - "MOC.md"
  - "_terminals-agents-automation.md"
---

## Requirements

- Schedule a message to be sent once to the current agent session later.
- When the browser is reopened, display the device-stored list for the same account and tab before querying the server.

### Scope

- Provide scheduled time and message creation, content/time editing and deletion, and queued execution in the original session.
- Hold a slot in the work queue for each pending schedule so later messages wait for it, and schedule a continuation when a usage limit stops work ([ADR 0265](../../decisions/0265-scheduled-queue-slots-and-usage-limit-continuation.md)).
- Provide early display of device-stored lists and synchronization with the server list on reconnection.

### Boundaries and limitations

- This differs from cron scheduled tasks that repeatedly execute independent work.
- At execution time, restore the original session and run the message in its queue slot, after any work ahead of it.
- Scheduled messages belong to their agent tab. Closing the tab cancels them; closing the panel or browser does not.

### Related documents

- [Terminal and agent usage](../../../../docs/guides/terminal-agents.md)

## Detailed behavior

Click the clock beside Send to open the hours and minutes fields directly above it. The form aligns with the clock’s right edge and keeps the clock and settings visible in their original positions. Check and X sit to the right of the fields.

The delay starts at 5 hours and 0 minutes. Hours accept whole numbers from 0 to 999; minutes accept 0 to 59, with a positive total required. Check or Enter schedules the current input, including attachment references, relative to the confirmation time. There is no separate date/time picker.

Click the clock again, click X, or press Escape to close the form without changing the draft. On touch devices, keep the keyboard open if it was visible and leave it closed otherwise. A focused field alone does not mean the keyboard is visible. On desktop, return focus to the draft.

Opening the form reveals it from the clock side over 240ms with a short leftward movement and fade. With reduced motion enabled, use a 100ms fade without movement or clipping. Fields are immediately interactive; closing cancels any remaining animation, and reopening plays a fresh entrance. Browsers without the Web Animations API show the form immediately.

While registration is pending, lock the fields and both actions to prevent duplicate requests. On failure, retain the entered duration and draft and show the error beside the form for retry. Only successful creation clears the input draft and attachment display. Existing session, CLI, upload, and queue-edit restrictions remain. Floating controls wrap within narrow panels; their measured height updates editor clearance without adding a separate footer.

### Queue slots

Each unexecuted scheduled message occupies a slot in the **pending queue list** directly above the input bar, with its send time on the right. A slot holds the queue: messages behind it, including ones sent while the agent is idle, wait until the scheduled message is sent at its time and finishes. Drag a slot or use the up and down arrow keys on its handle like other queue items; a message moved above a slot runs as soon as the agent is free. New schedules take a slot at the end of the queue. The X on a slot cancels the schedule. Scheduled messages whose slot the connected session has not reported yet appear in a separate list after the queue, ordered by send time.

### Continuation after a usage limit

When a subscription usage limit stops a turn and the provider names a reset time, Mew schedules `사용량 한도 때문에 중단된 작업을 이어서 진행하세요…` for one minute after that time and puts its slot at the front of the queue. Messages that were queued follow it, so they are not sent into the exhausted limit. The error message shows the scheduled time. Recognized forms include Codex's `try again at 5:20 PM`, `try again at Dec 18th, 2026 5:20 PM` and `try again in 2 hours 5 minutes`, and Claude's `resets 5pm` and `usage limit reached|<epoch>`. Clock times without a date are the next such time in the server's local time zone; a named zone is ignored. Without a reset time, the queue stays held until a new message is sent ([conversation contract](agent-conversations-queue-and-restoration.md#connected-accounts-subscriptions-and-usage-limits)). The continuation can be edited, moved or cancelled like any scheduled message.

### Editing

Click a separate-list message body, or a slot's pencil, to edit it in place. Like the input, pending and scheduled message editors can be resized by dragging the top border up or down, or with the up and down arrow keys when the border has keyboard focus. Click the date/time text to open the same fields above the composer clock and update that message's send time. Initialize them from the remaining time, rounding partial minutes up and using at least one minute for elapsed times. A time edit preserves the message body and current composer draft. Scheduled messages can also be deleted. Regular pending messages lock queue execution until editing is completed or canceled ([ADR 0118](../../history/decisions/0118-mew-agent-queue-edit-lock.md)).

Display ordinary document references as compact document tags in the scheduled list and its inline editor. Preview tags are passive parts of the message edit button, so clicking the body still starts editing. The editor supports `@` candidates, filename actions, and atomic reference removal and undo through the shared [agent input contract](agent-input-mentions-skills-and-attachments.md). Saving preserves exact scoped reference strings, including repeated references; changing the presentation does not alter scheduled payloads.

A scheduled reply keeps its source reference in the original conversation. Changing its text or send time preserves the reference. [Reply behavior](agent-conversations-queue-and-restoration.md#reply-to-a-message).

Scheduled messages remain in the server data folder. At the scheduled time, the original ACP session is reconnected to send the message, which runs in its slot. If the agent host restarted and lost the slot, the message joins the end of the queue. Separate cron-based [scheduled tasks](../../../../docs/guides/commands.md) are independent agent tasks and do not appear in this list. Storage and session restoration follow [ADR 0091](../../history/decisions/0091-mew-agent-tab-scheduled-prompts.md).

### Closing the Tab

- Closing an agent tab with `×` or the close shortcut first asks the server how many scheduled messages remain for that tab ID, across every runtime and working path the tab used.
- If any remain, a confirmation names the count and states that closing cancels them. A busy tab shows the existing working-tab confirmation with the cancellation count added to its detail.
- Confirming the close deletes every scheduled message for the tab on the server (`DELETE /api/agent/scheduled-prompts/tabs/:tab`). Reopening a closed tab does not restore them.
- If the count query fails, the tab closes without the warning, and the close still requests cancellation.

### Browser List Restoration

- As with conversation history, asynchronously store a display list in IndexedDB. Isolate the `lists` store in the `mew-agent-scheduled-prompts` database by account, runtime, tab ID, and cwd, and display that tab's list first after checking the server tab ledger. This is independent of conversation transcript storage and its budget.
- Start the server list query at the same time as the cache read. Display the last device list until server confirmation, then replace the entire list with the successful response. If execution or cancellation has emptied the server list, save an empty list locally as well. If the query fails, retain the last displayed and stored list.
- When an API call to create, edit content/time, or cancel succeeds, immediately apply the response to the screen and cache. Do not report a subsequent query failure as a change failure, and do not allow earlier queries or late cache reads to revert the change. After switching to another account, tab, runtime, or cwd, or closing the screen, do not apply previous requests to the new screen.
- Query the server list again on WebSocket connection or reconnection, browser window focus return, and return online. Use the local list only for display before querying; do not treat a scheduled time having passed as cancellation or execute scheduled messages locally.
- Only display fields are stored; ACP session IDs and skill payloads are not retained. Storage is limited to 7 days, 128 scopes, and approximately 4 MiB total, with the oldest scopes cleaned up first. Storage failures or capacity limits do not block server queries or schedule operations. If the cache is missing or expired, the list is displayed after querying the server.

<!-- mew:implementation:start -->
## Implementation details

- `agent-scheduled-store.ts` owns the schedule file. The server timer in `agentScheduledPrompts.ts` sends due messages with their schedule ID, rereads the file at least once a minute for host-added jobs, and asks a running host to resync after create, edit and cancel. `AgentSession` mirrors the tab's schedules as `scheduled` queue items (`queuedKinds`, `queuedScheduled` in session meta), stops draining at a slot, and replaces the slot with the sent message. `agent-usage-limit.ts` detects limit notices and parses reset times.
- `AgentScheduleInput` owns the floating relative-time form. `AgentPanel` anchors it above the clock, submits absolute ISO timestamps through the existing schedule API, and measures wrapped controls for editor clearance.
- Display lists are stored in IndexedDB by account, runtime, tab, and working path. Successful creation, modification, and cancellation operations and server query results are reflected immediately, and the server list is rechecked on reconnection, return to the window, or return online.
- `AgentPanel.closeTab` reads `GET /api/agent/scheduled-prompts/tabs/:tab` before closing an agent tab and `finishCloseTab` sends the matching `DELETE`. `countAgentTabScheduledPrompts` and `cancelAgentTabScheduledPrompts` match by tab ID and account only, so schedules made before a runtime or cwd change are included ([tab close contract](#closing-the-tab)).
- Query failures do not clear the cache, and late cache results or earlier query responses do not overwrite the latest server results or changes. The server owns actual scheduled execution and restoration ([display cache contract](#browser-list-restoration)).

<!-- mew:implementation:end -->

<!-- mew:validation:start -->
## Verification

- 2026-12-17: `agent-usage-limit.test.ts` covers reset-time parsing for Codex and Claude forms, quota classification, slot gating of an idle send, moving a message above a slot, in-place execution, cancellation through the slot, and a Codex `usageLimitExceeded` failure that schedules a front continuation and runs B and C after it. `agent-scheduled-queue-ui.test.ts` checks slot rendering, reorder, edit and cancel in isolated Chromium at 1100/390px in both themes. Related scheduling, capacity, account, ACP and queue tests and type checks passed. No build, server restart or real provider limit was exercised.

- The [composer work record](../../work/agent-composer-actions.md#follow-up-inline-relative-scheduling) records the inline scheduling checks and remaining browser-verification limits.

- 2026-09-30: Isolated Chromium tests in `agent-scheduled-cache-ui.test.ts` (1100/390px, both themes) verified cache-first display during delayed server queries; persistence after refresh following creation, modification, and cancellation during query failures; protection against overwrites by late cache and server responses; account, runtime, tab, and cwd isolation; and unavailable storage and quota failures. The existing `agent-history-ui.test.ts` also passed.
- 2026-12-17: `agentScheduledPrompts.test.ts` verified tab-wide counting and cancellation across runtimes while other tabs keep their schedules. `agent-close-ui.test.ts` gained the scheduled-close warning and `DELETE` assertions; an isolated run passed them at 1100/390px in both themes, but the full test still fails intermittently at its existing busy-pulse step, which also fails without this change.
- User verification criteria: Reopen the browser and confirm that the last schedule list appears while waiting for the server query, then updates to reflect executed, modified, and canceled states after the query completes.
- The following items are user verification criteria, not results of tests run during this documentation cleanup:
  - Confirm that schedules persist after closing and returning to the browser, modifications and cancellations are reflected, and messages are delivered to the original session.

<!-- mew:validation:end -->
