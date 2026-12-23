---
title: "Tab overview implementation"
description: "Records the 2026-12-10 shared tab overview for editor, agent, terminal, and memo tab bars, its agent question, answer, and status excerpts, browser and unit verification, pre-existing unrelated test failures, and remaining limits."
created: "2026-12-10"
updated: "2026-12-23"
---

Every panel tab bar now has a button left of its scrolling strip that covers the panel with all of its tabs. Rows show a reorder handle, icon, name, and position; agent rows add the start of the latest question, the end of the following answer, and the answer bubble's status dot. The [tab overview contract](../development/ui-workspace-layout.md#tab-overview) owns current behavior, and [ADR 0237](../decisions/0237-tab-overview.md) records the design choices.

Changed: `src/components/tab-overview.tsx`, `src/utils/agent-tab-summary.ts`, the editor `TabBar`, `AgentPanel` tab bars and session reporting, the shared memo tab bar, the open-overview layering rule in `src/index.css`, and three UI messages.

### 2026-12-17 UI polish

- Refined `TabOverview` header divider, card padding/spacing, single-line vs. multi-line vertical alignment, title/detail typography hierarchy, active/hover/drag borders, and shortcut keycap badges in `src/components/tab-overview.tsx`.
- Updated `AgentTabOverviewDetail` in `src/components/AgentPanel.tsx` so empty agent tabs stay single-line and pending/answerless states show the status label (`작업 중`, `승인 대기`, etc.) beside the status dot instead of an empty line.
- Verification (local, no project build or deployment): `node --test server/tab-overview-ui.test.ts src/utils/agent-tab-summary.test.ts` (8/8 passed in isolated Chromium, including pending running/awaiting-approval label checks), `npx tsc -p tsconfig.app.json --noEmit` (passed), `npx oxlint src/components/tab-overview.tsx src/components/AgentPanel.tsx server/tab-overview-ui.test.ts` (0 errors), and dark-theme screenshot inspection.

### 2026-12-23 tab-count icon

- Replaced the two stacked squares with one 18px outlined square showing the tab count, on both the opening button and the close toggle.
- Verification (local, no project build or deployment): `server/tab-overview-ui.test.ts` passed in isolated Chromium, including the count and two-digit square size; app type check and lint passed; desktop dark and mobile light screenshots were inspected.

Verification:

- `node --test src/utils/agent-tab-summary.test.ts`: 3 tests passed for question/answer pairing, pending questions, and word truncation.
- `node --test server/tab-overview-ui.test.ts`: passed in isolated Chromium. The editor case checked desktop dark and mobile light placement outside the strip, full-pane cover despite a dimmed tab bar, in-place close toggle, numbering, initial focus, keyboard reorder, Esc focus return, number and click selection. The agent case checked embedded, docked desktop, and docked mobile layouts: cover hit-testing above the tab bar and portaled body, live and saved-preview excerpts, done, cancelled, running, and awaiting-approval dots, no extra agent connection, and tab activation.
- Temporarily disabling the layering rule made the docked mobile hit test fail, confirming the rule is required.
- Desktop and mobile screenshots of the agent and editor overviews were inspected.
- `npx tsc -p tsconfig.app.json --noEmit` passed. `npx oxlint` reported no findings on new files and none on changed lines.
- Related suites passed: tab scroll arrows, tab auto-scroll, tab reorder, agent tab preview, agent tab focus, editor tab navigation, memo tabs, shared memo, and UI message catalog.
- `agent-close-ui`, `agent-new-tab-ui`, and `theme-workspace-ui` failed identically with the overview disabled and the agent-panel changes removed, so those failures predate this work in the current working tree.

- `npm run build` first failed on type errors in concurrent, unrelated `AgentPanel.tsx` edits (`splitTurnChildren`); after those edits settled, the retry passed. The running server was not restarted, and nothing was deployed.
- `npm run check:docs`: 0 description errors; its 36 link errors are pre-existing missing targets outside the changed documents.

Limits: live answer text in an open overview refreshes when the agent panel re-renders, such as on a status change, not on every streamed chunk. Saved excerpts exist only for tabs whose history preview has loaded. Physical-device touch reordering in the overview was not checked. The answer excerpt uses the turn's last agent text; if the in-progress `splitTurnChildren` answer split lands, switch `lastExchange` to its last answer so excerpts match the bubble exactly.
