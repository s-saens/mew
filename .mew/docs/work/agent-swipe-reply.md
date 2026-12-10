---
title: "Agent message swipe reply"
created: "2026-11-17"
updated: "2026-12-01"
description: "Records agent reply gestures, composer and mobile keyboard fixes, linked replies, and the change from fixed icon gaps to centered message action buttons. Includes local checks and application limits."
---

Agent conversations now let users swipe a text-bearing question or answer left, or choose its Reply button, to add an editable Markdown quote to the composer. This provides context for a follow-up without replacing the existing draft or introducing a separate message transport. The [conversation contract](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#reply-to-a-message) owns the current behavior.

The reply gesture and mobile panel swipe regression tests passed locally. `npm run build` and `npm run lint` passed; lint reported warnings. `npm run check:docs` validated 844 descriptions but failed on 39 existing broken or invalid links. The build updated the local `dist/` assets served by a running instance; no deployment or server lifecycle operation was performed. Physical-device interaction has not been verified.

## Composer preview (2026-11-18)

The original interaction placed the quote in the editable draft as soon as the user selected a message. Mew now shows the selected source and an excerpt above the editor and adds the quote when the user submits. The [conversation contract](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#reply-to-a-message) describes cancellation and submission.

Isolated Chromium tests passed at desktop and mobile widths in light and dark themes. They exercised mouse and emulated touch swipes, keyboard selection, focus, cancellation, and the submitted quote. The gesture, mobile panel swipe, and shared translation tests passed. The existing connection test failed on automatic tab switching, and the repository localization scan flagged untranslated literals. Both failures also reproduced against the previous commit. The build and lint passed with warnings. The documentation check passed description validation and reported 39 existing link errors.

The local build updated `dist/`. This change was not deployed or tested on a physical phone.

## Reply buttons (2026-11-18)

Reply swipes competed with mobile tab navigation. Mew removed the reply gesture and its exception in tab swipe handling, so the existing tab gesture also starts on message bubbles. Reply buttons remain visible on collapsed and expanded text messages. The [conversation contract](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#reply-to-a-message) owns button behavior and the preview.

Isolated Chromium checks passed for touch and mouse gestures over a message, tapping Reply, keyboard activation on a collapsed answer, and replying to an expanded answer without changing its collapse state. The mobile gesture suite and listener test passed. Physical-device testing and deployment were outside this change.

## Preview styling and keyboard (2026-11-18)

The preview uses a compact card with a reply icon and a separate close control. Dismissing it on mobile preserves the keyboard state. A closed keyboard can leave stale focus in the editor, so the close button releases that focus before a touch can reopen the keyboard. The preview tracks keyboard geometry even before a reply is selected.

The Chromium reply regression passed at desktop and mobile widths in light and dark themes. It covered a closed keyboard with and without editor focus and a keyboard already open before the preview appeared. The conversation history UI test passed. These checks use viewport simulation and do not establish physical phone behavior.

## Linked replies (2026-11-18)

Long quoted replies duplicated entire answers in the transcript and provided no way to jump to the source. New replies retain a compact source reference and the user's message. Selecting the reference opens its source, including older messages outside the current range. [Reply behavior](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#reply-to-a-message).

The 112 focused Node tests passed. They covered transcript and provider replay, WebSocket range retrieval, queue edits, scheduling, and reply display data. Chromium passed linked-reply and conversation history checks at desktop and mobile widths in both themes, including a jump that skipped intervening history and returned to the retained latest messages. Prompt feedback, scroll controls, and execution-option regressions also passed.

`npm run build` and `npm run lint` passed with warnings. Documentation descriptions and new heading anchors passed local checks. The repository link checker reported the same 39 link errors before and after the documentation changes. Verification used a local build and browser viewport emulation. The new reply protocol takes effect when the updated server and supervisor code is loaded.

## Question button placement (2026-11-18)

Group Copy and Reply together on the left of a question in both disclosure states. Use the same content column for the question and its reply reference. [Bubble display contract](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#task-bubble-status).

Three Chromium tests passed at desktop and mobile widths in both themes. They verified button alignment, copying, reply selection, and navigation from the reference. The local build and lint passed. Documentation descriptions and the contract anchor passed inspection. The link checker reported the same 39 existing errors.

### Compact question spacing

Halved the horizontal gaps and left indentation to give the question bubble 22px more width when both buttons are visible. Three Chromium tests passed at desktop and mobile widths in both themes. They checked the new dimensions, original hit areas, and reply interaction. The local build and lint passed. The documentation checker validated descriptions and reported the same 39 existing link errors.

## Collapsed answer buttons (2026-11-28)

Moving the actions below a collapsed answer gives its summary the full bubble width. Copy and Reply are available there once the answer has text. Running tasks also offer Stop. Expanded answers keep their actions in the sticky header. [Bubble display contract](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#task-bubble-status).

Chromium tests at 1100px and 390px in both themes checked button placement, copying multi-part and streaming answers, keyboard replies, stopping a collapsed turn, and copying from a read-only history preview. Prompt feedback and scroll controls also passed. The local build and lint passed with warnings. Documentation descriptions passed, and the link checker reported the same 39 errors as before the change. Verification used emulated viewports and a mock agent connection.

## Question button gap (2026-11-28)

Removed the 5px gap between the Copy and Reply buttons to bring their icons closer together. Their 24px and 32px hit areas now meet edge to edge in both question states. [Bubble display contract](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#task-bubble-status).

Two Chromium tests passed at 390px and 1100px in both themes. They covered button spacing, target sizes, copying, and reply selection. The local build and lint passed with warnings. Documentation descriptions passed, and all 39 link errors matched the baseline.

### Spacing between the icons

The edge-to-edge buttons still left 14px between the icon boxes. Moving each icon toward the shared edge reduced that distance to 4px in both question states. The Copy and Reply targets keep their original sizes and positions.

Two Chromium tests passed at 390px and 1100px in both themes, including the measured icon gap, target sizes, copying, and reply selection. The local build and lint passed with warnings. The documentation check validated the descriptions and reported the same 39 link errors as before the change.

### Matching question and answer icon spacing

Questions now use an 8px gap between Copy and Reply. The same gap separates adjacent icons below a collapsed answer, including Stop and Copy during a running turn. The expanded answer header keeps its centered icons. [Bubble display contract](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#task-bubble-status).

Three Chromium tests passed at 390px and 1100px in both themes. They measured icon spacing in both question states, under completed and running answers, and in the expanded answer header. They also exercised Copy, Reply, Stop, and read-only history. The local build and lint passed with warnings. Documentation descriptions passed, and the link checker reported the same 39 errors as before the change.

## Centered action buttons (2026-12-01)

The fixed 8px icon gap pushed Stop and Reply toward opposite edges of their hover backgrounds. Both now use the same square button as Copy, with the icon centered on both axes. [Button sizes and placement](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#task-bubble-status).

Three Chromium tests passed with mouse and emulated touch at 1100px and 390px in both themes. They covered button geometry, stopping a running answer, copying text, and replying from a bubble. The local build and lint passed with warnings. Documentation descriptions passed, and the link checker reported the same 37 errors as before the change. Verification used a local build.

## Compact reply tag (2026-12-10)

The full-width reply cards repeated a source label and up to a full line of the quoted message. Composer, sent, queued, and scheduled replies now share one small tag with the reply icon and the first five words; it sits inside the input or bubble. [Reply feature contract](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#reply-to-a-message).

Type check and the tag text test passed. Two attachment expectations in the agent history and connection UI tests were out of date: audio attachments open a preview instead of linking, and uploads wait for the media preparation dialog. After updating the tests, all eight passed. No build was run.
