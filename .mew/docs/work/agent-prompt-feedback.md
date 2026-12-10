---
title: "Immediate agent message and reply feedback"
description: "Records fixes for delayed sent questions and duplicate waiting replies during history updates, along with local verification results."
created: "2026-10-30"
updated: "2026-12-10"
---

Removed the wait for a server echo before showing an idle agent submission. The local question and a response bubble with the shared three-dot indicator appear immediately. The indicator continues through server confirmation and ends when answer text, completion, cancellation, approval waiting, or failure arrives. Closed or failing socket sends preserve the draft and attachments.

The current behavior belongs to [agent conversations](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#immediate-message-and-reply-feedback), and the display-only state boundary belongs to [conversation storage](../development/conversation-storage.md#incremental-screen-updates). Local feedback does not modify provider prompts, stored transcripts, history cursors, or queue execution.

Verification results:

- `node --test server/agent-prompt-feedback-ui.test.ts server/agent-control-latency-ui.test.ts server/agent-work-details-ui.test.ts src/utils/agentFold.test.ts src/utils/agent-event-state.test.ts src/utils/agent-startup-queue.test.ts`: All 31 tests passed, with none skipped. The new isolated Chromium regression covers immediate display before any server response, echo handoff, repeated identical prompts, rapid queue acknowledgment, expanded waiting replies, cancellation, errors, startup waiting, and draft retention after socket send failure. Desktop dark and mobile light captures at 1100/390px showed visible dots and no clipping.
- `npx tsc -b`: Passed.
- Targeted `oxlint` for the changed TypeScript files: Completed without errors; React warnings remain in `AgentPanel.tsx`.
- `npm run check:docs`: Passed description and local-link checks.
- Broader existing UI checks in `agent-command-ui.test.ts` and `agent-connection-ui.test.ts` failed on an old `.mew/assets` upload expectation and the removed `세션 ID` field. Both failures also reproduced using the pre-change `HEAD` version of `AgentPanel` in temporary isolated fixtures. Those tests and the live source were not changed for the baseline check; temporary fixtures were removed.

No app build, deployment, server startup, or restart was performed. Actual provider latency and physical-device behavior remain unverified; the user must build and apply the source changes.

## Duplicate waiting reply during history updates

Loading older messages or applying fetched work details could display a real reply before the browser cleared its temporary waiting bubble. The fix accounts for buffered live events in both paths. The [conversation contract](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#immediate-message-and-reply-feedback) defines the visible behavior.

Chromium regressions reproduced an extra reply when a history page or requested work details arrived in the same frame as the start of the answer. After the fix, desktop and mobile tests counted one reply per question in both cases and during streaming without an explicit start event. All 63 focused tests passed. The build and lint passed with warnings. A separate keyboard navigation test failed its Shift+Tab focus assertion on both the previous commit and the updated code. The documentation check validated 812 descriptions and reported 38 link errors outside the changed pages. Verification used local test fixtures.

## Indicator placement in expanded replies

An expanded waiting reply showed the dots in the bubble body. They now sit in the header bar after the elapsed time, and an otherwise empty body takes no space. `node --test server/agent-prompt-feedback-ui.test.ts server/agent-work-details-ui.test.ts` and `npx tsc -b` passed. Targeted `oxlint` reported only existing `AgentPanel.tsx` warnings. No app build or restart was performed.

## Missing live work feed on a running reply

A running reply restored with deferred work showed only the **Task details** line until details were expanded and collapsed again, because only that expansion filled the deferred records. An expanded unfinished reply now fills them on display. `server/agent-work-details-ui.test.ts` covers the feed appearing without expanding details. No app build or restart was performed.
