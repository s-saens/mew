---
title: "Agent composer action row"
created: "2026-11-02"
updated: "2026-12-27"
description: "Covers saved speed icons above questions, Codex Fast and Ultra speeds, Claude Fast mode, compact reasoning labels, the content-hugging model selector, shared composer background, scrollbar insets, scrolling content mask, runtime and model selector spacing, the two-line minimum, automatic sizing, manual resizing of long drafts, and the Add button beside Send. Records moving the agent composer actions into the input surface, the rounder right-pointing Send button, aligned hover tooltips, transparent editor and control backgrounds, the correction from a reserved footer row to floating controls and the later return to a controls row below a bottom-faded editor, responsive and keyboard regression checks, and local build verification. Also records replacement of the schedule picker with inline relative-time fields, component checks, the fixed-width schedule button column, Schedule moving beside Send, the first-line scroll-margin cap, entrance animation, reduced motion, and browser checks for the form above the clock and mobile keyboard state on dismissal. Includes immediate clearing of idle conversations, plain context controls above the popup input and standalone toolbar and the quota battery beside the model selector. Distinguishes local checks from physical-device and server lifecycle verification."
---

## Saved speed above questions (2026-12-27)

The [conversation divider](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md) uses the composer lightning icon for each recorded speed. Focused desktop and mobile tests verified Off, Fast, Ultra and unchanged speeds. The full Codex and Antigravity tests stopped at the separate Build button count check. No build or deployment ran.

## Context controls above the input (2026-12-27)

The [chat popup](../development/agent-session-grid.md) places the token count and **Clear** opposite the worktree, build and deploy toggles. Local desktop and mobile checks passed for alignment, appearance and clearing. The full tests timed out waiting for card removal after closing a tab and for a session title tag. Build and deployment were skipped.

## Scrollbar spacing (2026-12-27)

The [composer](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#composer-input) moves part of the top and right padding inside the scroll viewport. This brings the scrollbar closer to the rounded corner while keeping the text aligned.

Local Chromium tests at 1100px and 390px verified the scroll viewport and text insets with a long draft. Four sizing checks in `agent-command-ui.test.ts` stopped before measuring the editor because the fixture received two initial tab requests. The same checks failed on the original code. No build or deployment ran.

## Plain context controls (2026-12-27)

The [panel bar](../development/agent-session-grid.md) now shows the context count and clear button directly on the bar. Removing the pill also removes its horizontal padding. Chromium checks at 1100px and 390px verified the styling, popup dismissal, and clearing. The grid test passed the count interaction check before timing out on the existing session title tag check. No build or deployment ran.

## Popup context pill (2026-12-27)

The open [session popup](../development/agent-session-grid.md) places its context count and clear button at the far left of the panel bar to keep the sticky answer header clear. The conversation uses its normal top padding. The footer caret still leaves room for the centered scroll button.

Local Chromium checks at 1100px and 390px passed for placement, dismissal, reopening, clearing, and sticky controls. The full grid test timed out waiting for a session title tag on both the original and modified code. No build or deployment ran.

## Fast mode and reasoning labels (2026-12-27)

The [composer](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#composer-input) abbreviates reasoning labels to make room for a Fast mode toggle. Mew reads the speed options and initial state from Codex or Claude. Only Codex Ultra adds a glow to the filled bolt. The adapter refreshes available options after a model change and applies the saved speed for queued prompts.

Local Chromium tests at 1100px and 390px covered the Codex speed cycle, Ultra glow, Claude toggle, queued edits and keyboard navigation. ACP fixtures checked model changes, supported values and queued speed overrides. The runtime-switch quota check and WebSocket Build/Deploy assertion also failed on the unchanged checkout. Verification used test fixtures without live inference, a build, or deployment.

## Model selector content width (2026-12-27)

The [composer](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#composer-input) model selector now hugs its label width (`max-w-max flex-1` with breakpoint minimums of 32px, 28px, and 24px) instead of stretching across the settings row. `AgentComposerChoiceBar` removes `flex-1` and `min-w-16` so inline-agent and AI-commit model selectors also hug their labels up to `max-w-52`.

All seven local Chromium tests across `server/agent-model-controls-ui.test.ts`, `server/editor-inline-agent-ui.test.ts`, and `server/git-ai-commit-ui.test.ts` passed, verifying hugged model widths at desktop (1100px), mobile (390px), and 330px/280px/230px widths, first-priority truncation for long model names, and inline-agent selector sizing. The stale toolbar button locator in `server/agent-model-controls-ui.test.ts` was updated to `Skills 관리` to match the current toolbar. TypeScript (`npx tsc --noEmit`), scoped Oxlint (0 errors; existing warnings in `AgentPanel.tsx`), and `npm run check:docs` passed. Verification used mocked APIs in headless Chromium with no physical device, build, deployment, or server lifecycle operation.

## Shared background (2026-12-19)

The [composer](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#composer-input) now masks scrolling content at the bottom edge. This removes the extra layer of translucent background above the controls while preserving the separate controls row and 12px inset.

All six local Chromium tests passed, including desktop and mobile layout, long drafts and keyboard clearance. TypeScript passed. Scoped lint reported warnings. No build, deployment or physical device test ran.

## Runtime and model spacing (2026-12-18)

The [composer](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#composer-input) now groups the runtime icon and model name more closely. Their gap shrank from 4px to 2px above 340px. Other controls and compact layouts retain their spacing.

The new Chromium assertion measured 4px before the change. Both panel tests passed afterward. The Codex test checked selector spacing at desktop and mobile widths and in 330px, 280px, and 230px containers. TypeScript and scoped lint passed. Verification was local, with no physical device, build, or deployment.

## Two-line minimum (2026-12-18)

The [composer](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#composer-input) now shows two complete lines above a single row of controls. Its minimum input surface grew from 68px to 80px. The editor starts 4px below the top and uses the measured control inset for bottom clearance.

The new 390px Chromium test failed at 68px before the fix. With the keyboard simulated, both lines fit without scrolling and manual resizing respected the same minimum. All 14 focused tests passed across runs. The full composer check needed updated padding assertions. A tab request count check passed on its own after an initial failure. TypeScript passed and scoped lint reported warnings only. No physical device, build, or deployment was involved.

## Compact composer and manual resizing (2026-12-17)

Moving Add beside Send removes one button row. The [input contract](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#composer-input) explains when the editor grows and how to restore automatic sizing. A manual resize now limits growth so a long draft can scroll at the chosen height.

Isolated Chromium checks passed for resizing long drafts at 1100px and 390px, restoring automatic height, and dragging at 50% zoom. The full composer scenario passed after the fixture confirmed media attachments, checked the runtime label, and waited for editor layout. All eight composer and layout tests, TypeScript checks, and documentation checks passed. Targeted lint completed with warnings. No build, deployment, or physical device test ran.

## Initial layout

The agent composer initially grouped Drawing, Save prompt, Attach, Schedule, and Send inside the input surface, in that order. This removes the separate right action column and gives the settings and editor the full available width. Button sizes and colors remain; Send uses 12px corners and Iconoir's right-pointing Send icon. The [agent input contract](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#composer-input) owns the current behavior.

The first implementation kept the editor above a fixed action row within the same surface; the floating-controls follow-up below replaces that layout. The minimum composer height follows the measured settings and action rows, their spacing, the editor's CSS minimum, and outer padding and borders. Queue editing and CLI mode retain their existing actions and restrictions.

Local verification:

- `node --test server/agent-command-ui.test.ts`: Passed in isolated Chromium at 1100px and 390px, including a 280px panel check. Covers action order and containment, matching Tab order, 117px minimum and automatic growth to 133px with a taller Send button, long and wrapped input scrolling, keyboard viewport changes, attachments, queue saves, CLI execution, focus, and refresh. Screenshots of desktop, mobile, and narrow composers were inspected. The fixture also now checks the current `.mew/temp/assets` upload destination, scopes queue preview selection to the edited input, and includes the shared spinner stylesheet.
- `node --test server/agent-model-controls-ui.test.ts server/fullscreen-keyboard-ui.test.ts src/utils/agentInputLayout.test.ts src/utils/agent-saved-prompts.test.ts`: All 13 tests passed as part of the initial combined run. Covers both agent runtimes, light and dark themes, saved prompt menus and actual image submissions, fullscreen keyboard geometry, input limits, and saved prompt storage. The combined run's composer test initially failed on stale fixture assumptions; its corrected standalone run passed as recorded above.
- `npm run build`: Passed, including TypeScript checks and the production bundle. An earlier attempt stopped on type errors in the concurrently edited, untracked `server/drawing-tools-ui.test.ts`; the next build passed after that file changed. The existing large-chunk warning remains.
- Targeted Oxlint: No errors; existing React warnings remain in `AgentPanel.tsx`.
- The Impeccable detector reported no findings in the changed component.
- `npm run check:docs`: Passed with 637 descriptions, no metadata errors, and no link errors. The initial link check found two references to another task's not-yet-created work record; the check passed after that record appeared.
- `git diff --check`: Passed.

Browser tests used mocked provider and API responses. Physical mobile devices were not tested. No deployment, launcher, or server lifecycle command was run. The required build refreshed `dist/`; no server-side application or restart was performed.

## Follow-up: consistent action tooltips

Drawing and Save prompt used shared tooltips anchored to different button heights. Attach, Schedule, and Send still used delayed native titles. All five now use the shared tooltip with equally stretched anchors while preserving their visible button sizes. Each action retains its translated label, including empty saved-prompt lists, CLI execution, and queue saving; native titles were removed.

Before the fix, the new browser regression assertion failed on the different tooltip heights. The updated test checks tooltip visibility, a single popup, equal vertical position, viewport containment, absence of native titles, and mode-specific labels, including disabled actions.

Follow-up verification:

- `node --test server/agent-command-ui.test.ts server/agent-model-controls-ui.test.ts`: All three browser tests passed at 1100px and 390px. The existing action geometry, resize, keyboard, attachment, prompt storage, and queue checks also passed. The 390px Drawing and Save prompt tooltip screenshots were inspected.
- `npm run build`: Passed, including TypeScript checks; the existing large-chunk warning remains.
- Targeted Oxlint: No errors; 40 existing warnings remain in `AgentPanel.tsx`. The prompt draft component and browser test have no warnings.
- The Impeccable detector, `npm run check:docs`, and `git diff --check` passed.

Providers and APIs were mocked in the browser checks. Physical devices and server lifecycle operations were not tested; only the required build refreshed `dist/`.

## Follow-up: floating controls

The requested layout was floating buttons inside the input. The earlier implementation incorrectly reserved a full-width footer row. The controls now form a transparent, absolutely positioned group at the bottom right, and the editor viewport fills the entire input surface. The area left of the buttons remains editable. Existing button order, appearance, aligned tooltips, keyboard behavior, and mode restrictions remain.

The group measurement supplies trailing content padding and CodeMirror scroll margins through `--agent-composer-bottom-inset`, so long or wrapped input can scroll the active line clear of the controls. This padding belongs to the scrollable document; it does not reserve an editor layout row. The measured minimum still leaves enough room for one input line and the floating controls.

Before the fix, the new regression test failed because the controls used normal flow instead of absolute positioning. The test now checks a transparent floating group, full editor height, bottom/right insets, editing at the bottom left, and caret clearance during long-input scrolling and keyboard viewport changes.

Floating-controls verification:

- `node --test server/agent-command-ui.test.ts server/agent-model-controls-ui.test.ts server/fullscreen-keyboard-ui.test.ts`: All four tests passed. Covers desktop/mobile layout, the 280px panel, minimum and expanded heights, long and wrapped input, mobile keyboard and fullscreen geometry, saved prompts, CLI and queue actions, and aligned tooltips. The mobile composer and keyboard-overflow screenshots were inspected.
- `npm run build`: Passed, including TypeScript checks; the existing large-chunk warning remains.
- Targeted Oxlint: No errors; existing React warnings remain. The Impeccable detector reported no findings.
- `npm run check:docs`: All 646 description checks passed. The full link check failed on an unrelated absolute `/api/asset` link in `.mew/tasks/사진 첨부 편집 기능.md`; that task was left unchanged. Running the existing link checker's `documentLinkErrors` for the two changed documents found no errors.
- `git diff --check`: Passed.

Browser responses were mocked, and physical mobile devices remain unverified. No deployment or server lifecycle command was run; the required build refreshed `dist/`.

## Follow-up: inline relative scheduling

The clock previously opened a separate date/time picker above the composer. It now becomes a floating hours/minutes form in the same action group, with Check and X buttons on the right. Existing scheduled messages use the same form when their time is edited. Controls wrap inside narrow inputs, and the existing measurement updates editor clearance. The [scheduled-message contract](../features/terminals-agents-automation/agent-scheduled-messages.md#detailed-behavior) owns duration bounds, confirmation timing, cancellation, errors, and draft preservation.

Verification on 2026-11-04:

- `node --test server/agent-schedule-input.test.ts src/utils/scheduleTime.test.ts src/utils/agent-scheduled-cache.test.ts src/utils/agentInputLayout.test.ts`: All 8 tests passed. The new React/happy-dom component test covers defaults, duration validation, confirmation-time calculation, existing-time rounding, cancellation, pending locks, duplicate prevention, and retry after failure.
- `node --test server/agent-scheduled-cache-ui.test.ts server/agent-command-ui.test.ts`: Both fixtures bundled, but neither browser test could connect to the user-managed Obscura endpoint. Browser interaction, screenshots, and desktop/mobile/narrow geometry remain unverified. Updated assertions cover inline containment, cancellation preserving the draft, relative scheduling, and narrow-panel bounds.
- `npm run build`: Passed, including TypeScript and the production bundle; the existing large-chunk warning remains. Initial attempts were blocked by a type error in another task's `server/editor-tabs-sync-ui.test.ts`; verification passed after that file was corrected by its owner.
- Targeted Oxlint passed with existing `AgentPanel.tsx` warnings. The Impeccable detector returned no findings.
- The broader `src/ui-localization.test.ts` run failed its source scan on pre-existing untranslated literals in other files, including `src/api/client.ts`, `src/api/task-list.ts`, and `src/components/debugger-helpers.ts`; it reported none in the new component. Its locale-formatting test passed.

- `npm run check:docs`: All 694 description checks passed. The repository-wide link check found 42 unrelated missing-target errors, including `.mew/docs/MOC.md` and `.mew/docs/decisions/README.md`. Filtering the existing checker to the three changed documents found no errors; their changed anchors were inspected.
- `git diff --check` passed for the task files.

No deployment, launcher, or server lifecycle operation was performed. The required build refreshed local `dist/` assets. Physical-device and browser layout verification remain pending.


## Follow-up: schedule entrance motion

The inline schedule form now reveals from the clock side with a short slide and fade. A one-shot Web Animations API effect keeps the controls immediately usable and cancels on unmount; reopening starts a fresh entrance. Reduced motion uses only a short fade. The [scheduled-message contract](../features/terminals-agents-automation/agent-scheduled-messages.md#detailed-behavior) owns timing and fallback behavior.

Verification on 2026-11-04:

- `node --test server/agent-schedule-input.test.ts`: Passed. Checks normal and reduced-motion keyframes, immediate focus and submission, cancellation on unmount, replay on reopening, no replay while typing, and usability without animation support, alongside the scheduling regressions. The animation API is mocked; this does not verify rendered smoothness.
- `npm run build`: Passed, including TypeScript and the production bundle, with the existing large-chunk warning.
- Targeted Oxlint and `git diff --check`: Passed.
- The Obscura connection probe failed; rendered desktop/mobile motion remains unverified. No browser service was started.
- `npm run check:docs`: Metadata passed; the link check reported 42 existing missing-target errors outside the changed documents, including `.mew/docs/MOC.md` and `.mew/docs/decisions/README.md`. The two changed documents have no link errors in the existing checker.

The required build refreshed local `dist/` assets. No deployment, launcher, or server lifecycle operation was performed.

## Follow-up: clear the active input

On 2026-11-05, added an × button immediately to the left of Drawing so users can discard the active input with one action. It clears text and reference tags, returns focus to the editor, and preserves a separate new-message draft when editing the queue. The [agent input contract](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#composer-input) owns the behavior and disabled states.

Local verification:

- `node --test server/agent-command-ui.test.ts`: Passed in isolated Chromium at 1100px and 390px, including 280px containment. Checks Clear placement and Tab order, shared tooltips, text/document/attachment clearing, editor focus, CLI mode retention, queue-edit isolation, empty-input state, and upload locking, alongside the existing composer regressions. Desktop, mobile, and narrow screenshots were inspected. Earlier runs hit stale document-tag expectations and multiline draft setup; the fixture now reads serialized document tags and explicitly clears the previous draft before its history scenario.
- `server/agent-model-controls-ui.test.ts` and `src/utils/agentInputLayout.test.ts`: All seven tests passed in the combined run. That run's composer test failed on the multiline setup before the standalone correction above.
- `npm run build`: Passed, including TypeScript and the production bundle; the large-chunk warning remains.
- `npm run lint`: Passed with existing warnings.
- `npm run check:docs`: All 729 descriptions passed. The full link check reported 42 missing-target errors outside the changed documents; the existing link checker found zero errors in the two changed documents. Their unchanged target anchors were inspected.
- `git diff --check` passed for the task files.

Browser checks use mocked runtime and API responses; physical devices remain unverified. The required build refreshed local `dist/` assets. No deployment, launcher, or server lifecycle operation was performed.

## 2026-12-13 · Quota beside the model selector

Moved the [quota battery](../features/terminals-agents-automation/linked-accounts-subscriptions-and-usage.md) from the session toolbar to the [composer](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#composer-input) so users can check remaining quota while choosing a model. It follows the displayed selection before a pending runtime switch connects. The details popup opens above the bottom row and can flip below if there is more space there.

Local checks with mocked providers passed 11 of 12 tests across `agent-quota`, `agent-quota-ui`, `agent-model-controls-ui`, `agent-runtime-switch-ui`, and `agent-command-ui`. Chromium verified placement and popup bounds at 1100px and 390px, including a 280px panel. The CLI composer test passed the action order checks, then timed out waiting for the second PNG removal button after a file drop. TypeScript passed. Scoped lint reported warnings only. No physical device, live provider, build, deployment, or server operation was involved.

## 2026-12-15 · Context tokens

Added [context usage](../features/terminals-agents-automation/linked-accounts-subscriptions-and-usage.md) before the quota battery so users can see how much of the current session’s window is in use. The composer updates as ACP reports token counts.

All 27 tests in `agentFold`, `agent-model-controls-ui`, and `agent-quota-ui` passed. Mocked Chromium sessions covered compact counts, zero usage, and placement at desktop and mobile widths including a 280px panel. TypeScript passed and scoped lint reported warnings only. Live providers and physical devices remain unverified. No build or deployment ran.

To keep permissions on the settings row, narrow composers now show only the used token count. The row can still wrap below 300px. Three local Chromium tests passed across the model controls and quota suites, including checks for one row at 330px, compact and full counts, tooltip values, and zero usage. Scoped lint reported warnings only. No physical device check, build, or deployment ran.

The follow-up replaces the narrow layout above. Context usage and capacity now share the top-right container with Clear, leaving the settings row free for controls. Chromium verified both counts, editor separation, Clear alignment, and a single settings row at 280px and 330px. Four browser tests passed. The CLI composer test timed out waiting for a second PNG removal button after a file drop, both before and after moving the count. TypeScript passed and scoped lint reported warnings only. No build, deployment, or physical device check ran.

## 2026-12-16 — Clear idle conversations immediately

The panel now [hides idle conversations](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#clear-conversation-shortcut) before sending Clear so runtime initialization no longer delays visual feedback. The isolated Chromium regression passed at desktop and mobile widths in both themes. It covered delayed responses, failure recovery, busy sessions, queue acknowledgments, and draft retention. Type checking and lint passed with lint warnings. The broader connection test passed its Clear checks but failed later because it expects `animate-pulse` on the working tab icon, which uses `agent-tab-working`. No project build, deployment, or live runtime check ran.

## 2026-12-17 — Keep settings in place while scheduling

Opening [Schedule](../features/terminals-agents-automation/agent-scheduled-messages.md#detailed-behavior) previously narrowed the settings row by 162px in the desktop fixture. The button column now stays 32px wide while the form extends left. Chromium verified unchanged settings bounds at 390px and 1100px in both themes. All nine targeted tests and TypeScript checks passed. Scoped lint reported warnings only. No project build or deployment ran.

## 2026-12-17 — Move context usage to the session toolbar

The context count now sits before the clear-conversation action in the session toolbar. The composer clear-input button was removed. The model controls browser tests passed. The command browser fixture stopped at its initial session metadata request count. Lint and documentation checks passed. No build or deployment ran.

## 2026-12-17 — Remove overlapping composer backgrounds

The [composer](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#composer-input) now paints its surface once to avoid darker patches under the editor and selectors. Both model control browser tests passed, including computed transparency checks on desktop and mobile. TypeScript and scoped lint passed with lint warnings. No build or deployment ran.

## 2026-12-17 — Schedule beside Send and first-line scrolling

Schedule now sits directly left of Send in the same row instead of above it, so the action group is one row shorter. Its fixed-width slot still lets the inline schedule form extend leftward. The [composer contract](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#composer-input) owns the layout.

At the minimum input height the space above the controls could be shorter than one line plus CodeMirror's 5px scroll margin, so placing the caret on the first line scrolled the editor down by a few pixels and clipped that line's top. The bottom scroll margin is now capped at the viewport height minus one line and that margin. A new browser regression test failed before the cap (`scrollTop` 3) and passes after it. The composer browser test now checks Schedule between Add and Send in the Send row and waits one layout frame after narrowing the viewport, because the shorter row shrinks the minimum height a frame later.

`agent-command-ui`, `agent-schedule-input`, and `agent-model-controls-ui` browser tests passed (7/7); one earlier full-file run failed intermittently in the CLI scenario, matching a failure seen on the unchanged baseline, and passed on rerun. TypeScript showed no errors in the changed files, and scoped oxlint reported only existing warnings. No build or deployment ran.

## 2026-12-18 — Keep the clock visible while scheduling

The [schedule form](../features/terminals-agents-automation/agent-scheduled-messages.md#detailed-behavior) used to replace the clock and cover adjacent controls. It now opens above the clock. Clicking the clock again closes the form unless a save is in progress.

The new position check failed before the fix. Chromium verified the form above the stationary clock at 1100px and 390px and in a 280px panel. All nine focused tests passed in sequence after an earlier run failed while clearing a draft after a CLI mode change. Scoped lint reported warnings only. App and server type checks passed on the isolated change. A full workspace check found an unrelated type error in `server/git-ai-commit-runner.ts`. No physical device, build, or deployment was involved.

## 2026-12-18 — Preserve the mobile keyboard when closing Schedule

Closing the [schedule form](../features/terminals-agents-automation/agent-scheduled-messages.md#detailed-behavior) used to focus the draft unconditionally. X now releases stale touch focus when the keyboard is hidden. Dismissal returns focus to the draft only on desktop or when the mobile keyboard is visible. Successful submission keeps its existing focus behavior.

The new Chromium regression failed before the fix. All eight focused tests passed afterward, including touch dismissal with and without stale focus, a simulated open keyboard, draft preservation, and desktop focus. Scoped lint reported warnings only. Both TypeScript projects passed on the isolated change. The workspace type check found unrelated translation errors in `git-ai-commit-dialog.tsx`. No physical phone, build, or deployment was involved.

## 2026-12-18 — Controls row below a fading editor

Long drafts ran under the floating controls, so the last visible lines collided with the runtime, model, and Send buttons, and the editor scrollbar ran down beside Send. The controls now form a transparent row below the editor inside the input surface; the editor viewport and its scrollbar end above that row. The [composer contract](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#composer-input) owns the layout. The editor's bottom 12px fades into the input background. The 12px `--agent-composer-bottom-inset` now pads only the fade: trailing content padding keeps the end of the draft unfaded, and the scroll margin keeps the caret line clear of it. The editor minimum grew from `min-h-11` to `min-h-14`, so the empty input is 12px taller than before.

Showing the fade only while text continued below needed no trailing padding, but without that padding CodeMirror intermittently stopped 22–24px short of the end after `Control+End` in long wrapped drafts. An always-on fade over trailing padding passed repeatedly. The composer browser test now checks that the controls are not absolutely positioned, that the editor ends above them, and that a bottom gradient exists. `agent-command-ui`, `agent-model-controls-ui`, and `fullscreen-keyboard-ui` passed 9/9 in three consecutive runs, and the two-line and mobile keyboard overflow screenshots were inspected. No build or deployment ran.
