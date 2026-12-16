---
title: "Agent history topic search: implementation and verification"
description: "Records the implementation replacing session ID entry with local topic, body text, and ID search, indexing on save, external CLI and Worker handling, server, isolated UI, type, and lint verification results, existing document link errors, and the scope not applied to production. Adds the 2026-12-17 change listing and opening sessions across runtimes."
created: "2026-10-28"
updated: "2026-12-17"
---

Work record for 2026-10-28. The current contract follows the [session contract](../development/agent-sessions.md#history-search) and [conversation feature document](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#history-search), usage follows the [terminal and agent guide](../../../docs/guides/terminal-agents.md#conversations-and-history), and the rationale follows [Decision 0084](../decisions/0084-agent-history-search.md).

## Purpose and resulting behavior

Allows users to find past records by conversation topic or content without remembering session IDs. Replaces the existing ID input with a single search field, where users review titles, body excerpts, and dates to select a result. Exact and partial ID matches use the same search path. Separates search requests from conversation restoration and preserves existing occupancy, ongoing work, approval, and queue restrictions.

Mew transcripts update the local SQLite search index on save, and existing transcripts are backfilled during searches. JSONL records from external Codex and Claude CLIs are read line by line and reused based on whether the file has changed. Body text search and index backfilling, excluding execution guidance, run in a reusable Worker supplied with account context; successful search results are shown even if some sources fail. Uses whitespace and case normalization and Korean-English synonyms for major features, without adding an external embedding API or model.

## Verification

- Ran the 7 server test files `agentWs.test.ts`, `agentSessionList.test.ts`, `agent-session-search.test.ts`, `agent-session-search-service.test.ts`, `agent-transcript-search.test.ts`, `agentTranscript.test.ts`, and `agent-runtime-history-search.test.ts` together with `node --test`; 60 tests passed. Covered session ID, body text, and synonym search, incremental saving and existing transcript backfilling, CLI record scope and caching, and WS and Worker integration.
- `server/agent-history-preview-ui.test.ts` and `server/agent-history-ui.test.ts` passed. Verified search, selection, and existing restoration behavior in isolated Chromium at 1100 and 390px screen widths in light and dark themes. Reran and passed the final preview check after adding search deferral during IME composition and searching again after partial failures.
- `npx tsc -b` passed. Targeted oxlint reported 0 errors; existing React warnings remain. Impeccable `detect` returned an empty array for the changed UI.
- `git diff --check` passed for the changed documents.
- The final `npm run check:docs` run completed 519 description checks with 0 errors. The full link check failed with 18 errors in total: 16 incoming links to `docs/features/MOC.md`, which had been deleted before this work, and 2 links to deleted task documents. Those files outside this work were not changed.
- Separately checked the 5 documents changed here using the existing `documentLinkErrors` check and found 0 local link errors.

Observed initial index backfilling of a synthetic 12MiB transcript containing tool results at 95.7ms, and a repeat search without changes at 1.2ms. This was a single local observation by the assigned agent, not a measurement of all actual stored conversations or production response times.

## Production application and limitations

No app build, deployment, or server startup, shutdown, or restart was performed. The user will apply the changes to production. This does not include arbitrary semantic inference or vector search for relationships outside the synonym dictionary, and search recall across all actual stored conversations was not measured.

If an individual line in an external JSONL file exceeds 8Mi characters, that line is skipped. When an external file changes, the file is reindexed rather than resuming from a byte offset. Unchanged files are reused based on modification time and size.

## 2026-12-17: History across runtimes

Purpose: History in a tab showed only the connected runtime's sessions, although [ADR 0243](../decisions/0243-continue-conversation-across-runtimes.md) made conversations continue across runtimes. [ADR 0258](../decisions/0258-history-across-runtimes.md) records the decision.

Resulting behavior: Mew transcript listing and search drop the runtime filter and return each session's `runtime`; rows show that runtime's icon and preview from it. Selecting another runtime's session switches the tab to that runtime with the session as its resume pointer instead of sending `load_session`. Provider lists and external CLI record search stay on the connected runtime.

Checks: `npm run build`; `npm run check:docs`; `npx tsc -b`; `oxlint` on changed files (no new warnings); `node --test` for `server/agent-transcript-search.test.ts`, `server/agent-session-search-service.test.ts`, `server/agent-history-browser-ws.test.ts`, the new `server/agent-history-cross-runtime-ui.test.ts`, and `server/agent-fast-history-ui.test.ts`, `server/agent-history-preview-ui.test.ts`, `server/agent-connection-ui.test.ts`, `server/agent-tab-preview-ui.test.ts` passed. `server/agentWs.test.ts` fails on its execution-choice prompt assertion; this change does not touch that path, and the failure was not rechecked against the previous commit. Local verification only; the running server is not restarted.

Limits: sessions created only in another runtime's external CLI appear after a tab connects with that runtime. After an ADR 0243 switch, the earlier and continued sessions both appear.
