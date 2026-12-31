---
id: "mew-agents-account-usage"
parent: "mew-agents"
title: "View Connected Accounts, Subscriptions, and Usage"
status: "implemented"
created: "2026-09-18"
updated: "2026-12-31"
status_hash: "1e4c050b97fab4559073b246c0c69f70ffdffecde6ba5a18e4cd996fd21bd2e0"
files: ["src/components/AgentAccountCard.tsx", "src/components/AgentQuotaBattery.tsx", "src/components/AgentUsageBar.tsx", "src/components/runtime-account-section.tsx", "src/components/runtime-update-actions.tsx", "src/components/runtime-quota-icon.tsx", "src/utils/agent-usage.ts", "src/hooks/use-runtime-statuses.ts", "shared/agent-quota.ts", "server/agentAccount.ts", "server/agentUsage.ts"]
commits: []
description: "A feature contract covering the display of agent-connected accounts, plans, limits, session tokens, and API-equivalent costs. Describes context token counts above the popup input and standalone session toolbar, one shared quota model behind the runtime icon gauges in the agent panel bar, composers, and runtime dropdowns (and pill batteries in inline composers), the runtime management popup they open with quota, sign-in, install, and update controls, usage across open sessions, opt-in Antigravity CLI quota, content-hugging popups by period, differentiation between expired authentication and exhausted limits, and differences from subscription charges."
상위파일:
  - "MOC.md"
  - "_terminals-agents-automation.md"
---

## Requirements

- Check an agent's connected account and usage status.

### Scope

- Display accounts, plans, limits, session tokens, and API-equivalent costs for supported runtimes, and open official subscription pages.

- The agent panel bar shows a single runtime icon for each of the three most recently connected subscriptions, or fewer if fewer are available. Each icon matches the adjacent 14px toolbar icons. The gray base and accent fill share the same bounds. The fill rises from the bottom to show the remaining quota. The tooltip and popup show the exact percentage. The browser remembers successful session connections per Mew account. Providers without a recorded connection follow in runtime list order. Installation alone does not establish a subscription.
- Composers show the same gauge on the runtime icon left of the model selector, and on every icon in the runtime dropdown it opens. This covers agent chats, the inline editor prompt, and AI Commit. Runtimes without a readable subscription and API key connections keep their plain icon.
- Select the summary to open the runtime popup. It lists every agent runtime in the order of the new-session list. Each row shows the plan and shortest remaining quota, `API`, sign-in required, or not installed, plus the same install, update, retry, and terminal-output actions as the new-session list.
- Expand one runtime at a time to see its reported periods, model limits, reset times, account with sign-in and confirmed sign-out, installed and available versions, top-bar visibility, and the gear for its full settings. Signing in closes the popup and opens a session for that runtime.
- Available token totals and API-equivalent costs cover distinct connected sessions in this panel. These figures exclude other sessions and do not represent a provider invoice. Antigravity quota checks require explicit opt-in.
- Check **Show in bar** in up to three expanded runtimes to replace the automatic selection. The browser saves this choice per Mew account. A usage icon keeps the popup accessible when no runtime is selected or connected.
- Display each limit in the popup on one line in the order `기간 — 게이지 — 잔여율`.

### Boundaries and limitations

- Distinguish expired authentication from exhausted limits.
- Do not infer accounts or plans that the provider does not return, and do not treat API-equivalent costs as subscription charges.

### Detailed contracts

- [Runtime Settings](../../../../docs/configuration/agent-runtimes.md) · [Account and Limit Display Specification](agent-conversations-queue-and-restoration.md)

<!-- mew:implementation:start -->
## Implementation details

- Display accounts, plans, limits, session tokens, and API-equivalent costs for supported runtimes, and open official subscription pages.

- Normalize provider-published limits to a shared remaining percentage and select the shortest period. Inline and non-docked composers keep the numbered horizontal pill meter. The agent panel bar, the composer runtime icon, and the runtime dropdown use the runtime icon as the gauge. A gray icon can mean zero or unavailable. The tooltip and accessible label distinguish these states. Detailed refresh and display behavior follows the Account and Limit Display Specification.
- `src/utils/agent-usage.ts` is the one quota model. It alone reads runtime accounts, and it holds the results, the Antigravity opt-in, the clock that expires past reset times, and the one refresh timer. Views subscribe through `useRuntimeStatuses` and never fetch or keep timers, so every view changes together. The model reads only runtimes that a mounted, visible view watches: opening the dropdown reads the listed runtimes that are missing or older than five minutes. `RuntimeQuotaIcon` is the one component that draws quota on an icon. The account card still reads its own details and hands the result to the model.
- `AgentUsageBar` reuses `RuntimeUpdateAction`, `useRuntimeInstall`, and `RuntimeSettingsButton` from the new-session list, and shares `RuntimeAccountSection` with the settings dialog. The popup sits just below the dialog layer, so settings, confirmations, and terminal output open above it.
- Expanding a runtime reads its account once and stores the result in the shared model, which updates the row, the bar, and the composers. Results are reused for five minutes. Signed-out results are asked again whenever a view starts watching, the popup opens, or the page becomes visible, which detects a completed sign-in. Expanding Antigravity does not run `agy`; its separate opt-in still controls that query.
- Use Claude's read-only SDK control queries; do not read the authentication store directly or send model prompts.
- After a per-browser, per-account opt-in, run the unmodified official `agy usage --json` for Antigravity. Summarize only the limit group that lists the selected model, and report quota without claiming the ACP account ([ADR 0236](../../decisions/0236-antigravity-quota-through-agy-cli.md)).

- Convert the battery into a keyboard-operable button and provide a popup for all limits, screen-boundary adjustment, and closing by outside press, Esc, or Back.

- Show the current session’s context usage independently of quota availability. For an open chat popup with messages, center the count and the Clear button to its right as a group in the composer toggle row, and place an X button that clears the conversation at the right end, without a shared background, border, shadow, or padding. When the row is too narrow to center the group, shift it clear of the toggles. Until the count arrives, center Clear alone. Hide these controls when the popup closes. Standalone sessions retain their toolbar, with the count immediately to the left of the clear-conversation button. Use the latest valid ACP `usage_update` token counts (`used / size`), formatted as `15.6K / 1M`. Show both values at every width in 10px text that doubles as a gauge: from the baseline up, the share of the digit height equal to `used / size` turns black in light mode or white in dark mode, over the muted text color. The gauge stays empty when the capacity is unknown. Keep both exact counts in the tooltip. If only the session context count is available, show `—` for capacity. Hide the count in history previews and when usage is unavailable.
- The all-limits popup hugs its content width (`w-max` clamped to the viewport margin) and aligns the period/group name, variable-width gauge (with a readable minimum width), and remaining percentage on one line in a 3-column grid. Full period and model/group names stay visible on one line while they fit the viewport, truncating with an ellipsis (keeping the full name in the tooltip) only when exceeding the available viewport width, with reset times below.

<!-- mew:implementation:end -->

<!-- mew:validation:start -->
## Verification

- The following items are user verification criteria, not results of tests run during this documentation cleanup:
  - Verify that the connected account display and limit errors are distinguished, and that simply closing the subscription window does not trigger payment or resubmission of a task.
  - Verify that the period, gauge, and remaining percentage appear on the same line on desktop and mobile.

- 2026-10-04 automated verification: Passed 11 tests for selecting each provider's shortest period, remaining-percentage normalization, CLI read-only control, and desktop/mobile battery display, along with type, lint, document boundary, and link checks. Existing account popup regression tests also passed. A separate model/queue UI regression test failed while waiting for the Other model display after queue editing, and the same failure was reproduced with the code before the battery changes. An actual Claude subscription account could not be verified because this environment used an API key connection.

- 2026-12-10 Antigravity battery: `server/agent-quota.test.ts`, `server/agentAccount.test.ts`, and `server/agent-quota-ui.test.ts` passed 14 tests. They cover group normalization, model-group selection, disabled and malformed buckets, the fixed `agy usage --json` command, no ACP account claim, and opt-in, opt-out, and no CLI run before opt-in on desktop and mobile. The app type check passed, and lint reported no new findings. The parser was checked against local `agy` 1.5.27 output. The battery was not checked in the running Mew UI.

- 2026-10-04 all-limits popup: Passed automated verification for including additional buckets and per-model limits separately from summary selection, desktop/mobile screen boundaries, opening, and closing by pressing again, pressing outside, or pressing Esc.

- 2026-12-16 content-hugging all-limits popup: `server/agent-quota-ui.test.ts` and `server/agent-model-controls-ui.test.ts` passed 3 browser tests in isolated Chromium (1100px dark and 390px light). Verified that Antigravity group names (`5시간 · Claude and GPT models`, `1주 · Gemini Models`) stay untruncated on one line with aligned gauges, popup width hugs shorter and longer content, and oversized labels clamp inside the viewport without hiding the gauge or percentage. Project build was skipped per default Build-off instruction; running Mew UI was not checked.

- 2026-12-31 shared quota model. `server/runtime-quota-icon-ui.test.ts` passed in isolated Chromium at 1100px light and 390px dark. It covers one read for four views, matching 14px fills in the composer and dropdown, plain icons for API key and unsupported runtimes, no `agy` run before opt-in, opt-in reaching every view, one refresh for all views after five minutes, and recovery from a malformed response. The inline quota, inline editor prompt, AI Commit, account card, and runtime settings tests and both type checks passed. `agent-model-controls-ui`, `agent-runtime-switch-ui`, `agent-session-grid-ui`, `agent-session-grid-projects-ui`, and `agent-command-ui` stop at the same assertions without this change, and `git-panel-ui` fails and times out with or without it. With the earlier failing assertion bypassed in a scratch copy, the real agent panel showed the 68% fill on its composer icon. Provider responses were mocked, and no build or deployment ran.
- 2026-12-28 runtime popup. In `server/agent-session-grid-ui.test.ts`, isolated Chromium at 1100px light and 390px dark passed the assertions for the runtime order, install and update actions, single expansion, quota, version, top-bar selection, viewport bounds, settings and sign-out dialogs above the popup, and the immediate bar change after sign-out. That test then failed later on a card border color at 1100px and a session title input at 390px. Both failures also occur without this change. The runtime settings, account card, and inline quota tests, both type checks, and documentation checks passed. Provider responses were mocked, and no build or deployment ran.
- 2026-12-27 gauge alignment. Focused Chromium checks at 1100px and 390px confirmed identical 14px bounds for both layers at 96%, 36%, and 8%. The inline quota test passed. The full grid test still timed out waiting for the session title tag.
- 2026-12-27 icon gauges. The browser checks for 96%, 36%, and 8% fills and the inline quota test passed. The grid test later timed out waiting for a session title tag, also reproduced before the change. Both TypeScript checks and documentation validation passed. Lint reported existing warnings. No build or deployment ran.
- 2026-12-25 top-bar `+` removal and glyph gauge: Type checks (`tsconfig.app.json`, `tsconfig.node.json`), `oxlint` (0 errors, 10 pre-existing warnings), `npm run check:docs` (878 descriptions, 0 link errors), `server/agent-quota-ui.test.ts` (pill variant regression), `server/dock-maximize-ui.test.ts`, and `server/agent-history-preview-ui.test.ts` (saved-conversation test) passed. Visual Chromium inspection confirmed borderless bold numeric gauges (`100`, `96`, `57`, `36`, `20`, `8`, `0`, `—`) with bottom-up `background-clip: text` fills in both dark and light themes, plus `grid-1100.png` inside the agent panel bar. `server/agent-session-grid-ui.test.ts` passed all new top-bar and glyph-gauge assertions before timing out at line 354 (`대화창 닫기`), and four pre-existing popup/history tests (`agent-history-cross-runtime-ui`, `agent-history-preview-ui` history test, `agent-new-tab-ui`, `theme-workspace-ui`) timed out due to unrelated uncommitted `AgentPanel.tsx` / `NewAgentToolbar` changes. Project build and running Mew UI were skipped per default Build-off policy.

<!-- mew:validation:end -->
