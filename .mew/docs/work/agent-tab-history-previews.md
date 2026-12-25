---
title: "Saved history previews for agent tabs"
description: "Records the November 5 separation of first-visit agent transcript display from ACP startup through bounded account-tab previews and late IndexedDB display. Covers the December 25 addition of live supervisor snapshots for unopened cards, local verification, and application limits."
created: "2026-11-05"
updated: "2026-12-25"
---

## December 25, 2026 — Live session cards

After a reload, unopened cards could show an empty conversation until the user opened each popup. The [grid](../development/agent-session-grid.md#session-cards) now reads a batch of supervisor snapshots alongside [saved previews](../development/conversation-storage.md#saved-previews-for-unopened-tabs). The SQLite preview worker imports the transcript key separately so it can start without loading the writer's dependencies. [ADR 0292](../decisions/0292-agent-card-snapshots.md) records the choice.

All 52 focused tests passed, including a supervisor with a stub ACP adapter and Chromium at 390px and 1100px. With both saved-history slots blocked, the third card showed its running question and answer, then completion. Only the last used conversation connected. Tests also covered permission revocation, target changes, slow and absent supervisors, and replacement by a live conversation. TypeScript and documentation checks passed. Lint passed with warnings.

Two additional browser fixtures in the shared checkout expected a close button hidden by unrelated pending popup edits. The grid, hidden-tab release, and tab-preview fixtures all passed in an isolated copy of the base revision with only this change applied. No application build, deployment, or running server restart took place. The updated client and server route must be loaded together for live snapshots. Physical-device and provider latency remain unmeasured.

## Purpose and result

Address slow first visits to inactive agent tabs after reopening Mew. Previously, unopened tabs began their connection on selection, and their early server preview depended on that connection. A valid IndexedDB read arriving after the 25ms connection gate could also miss the opportunity to display saved text.

After authoritative account tab synchronization, the browser prepares saved recent transcripts for ACP tabs through an account-owned read-only API, without opening their agent connections or starting their runtimes. Matching previews supply temporary bubbles on first visit while actual restoration proceeds. Late valid IndexedDB reads can also supply temporary display before authoritative history arrives. Sending, approval, and earlier-history retrieval remain blocked during this display.

The [conversation storage contract](../development/conversation-storage.md#saved-previews-for-unopened-tabs) owns the API, isolation, budgets, and authority boundaries. The [feature contract](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#read-history-content-first) owns visible behavior. [ADR 0141](../decisions/0141-agent-tab-history-previews.md) records the additional retrieval path and alternatives.

## Verification

- `npm run check:docs` passed description validation for 719 documents, with 0 metadata errors. Link validation failed with 42 unresolved links to existing missing documentation indexes, including `.mew/docs/MOC.md`, `.mew/docs/decisions/MOC.md`, and `.mew/docs/decisions/README.md`. None of the four documents changed for this task appeared in the failures. Those unrelated edits were preserved.
- `git diff --check` passed for the changed conversation storage and feature contracts, decision, and work record.
- Direct local inspection of all four task documents found no missing link targets; all six references to the two new or reused topic anchors resolve to their headings.
- The focused nine-file regression run passed all 39 tests: saved-tab API and account isolation, preview Worker boundaries, preview scheduling, desktop/mobile first visits, late device-cache display, existing WS early display, relay reconnection, startup, and account UI routes. The API fixture forbids process spawning while retrieving saved text. The browser fixtures hold ACP responses until explicit synchronization and verify that unopened tabs create no agent connections, previews remain read-only, final history replaces them, and drafts survive.
- After the final hook scope cleanup, the two new browser fixtures and scheduler unit tests passed all 9 tests. Device-cache tests deterministically cover a result within the 25ms gate, one after the socket starts, and one after authoritative synchronization; only the first supplies a reconnect cursor. The broader history fixture now accepts either actual IndexedDB timing while the deterministic fixture verifies both contracts.
- An exploratory broader run encountered an existing automatic-approval tab-selection assertion failure in `agent-connection-ui.test.ts`; the same assertion failed with the captured pre-change `AgentPanel.tsx`. The broader `agent-history-ui.test.ts` later failed at the existing `photo.png` media-dialog accessible-name expectation under concurrent media changes. Neither entire fixture is reported as passing. Temporary connection-fixture experiments were removed.
- `npm run build` passed, including TypeScript checks, after concurrent login/MCP type errors were corrected by their owning work. Vite retained its existing large-chunk warning. `npm run lint` passed with React warnings. These checks cover the local working tree, which also contains unrelated work; no unrelated source edits are included in this task.

## Application and remaining limits

No deployment, launcher execution, or server start, stop, or restart is performed. A build updates served `dist/` assets but does not reload server-side routes; the user applies server changes through the normal lifecycle.

Actual restart-to-first-click latency, real-provider initialization, and external-network performance are not yet measured. Missing Mew transcripts, preview budgets, read failures, and visits before prefetch completion retain the normal restoration path. The saved preview can lag external CLI changes until provider synchronization, and it does not make the agent ready to accept work sooner.
