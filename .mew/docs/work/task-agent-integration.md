---
title: "Task editor agent integration"
description: "Records the task editor brain action and its 2026-11-02 change from automatic submission to runtime selection and editable prompt drafts, and the November 5 extension to all file views with titled reference-only drafts. Covers explicit inline editor requests, regression checks and runtime application limits."
created: "2026-11-01"
updated: "2026-12-17"
---

Implemented the task editor's rightmost **Run task** brain icon so a task can move directly from its document to an agent conversation. Current behavior belongs to the [file AI action contract](../features/terminals-agents-automation/agent-sets-and-tab-creation.md#scope), [task feature contract](../features/projects-files-search/task-panel-list-calendar-and-gantt.md#requirements) and [agent tab contract](../features/terminals-agents-automation/agent-sets-and-tab-creation.md#requirements); everyday use is in the [project guide](../../../docs/guides/projects.md).

## Initial implementation (2026-11-01)

The original action saved pending editor changes, preserved the task title as the new tab name, and submitted a document reference with predefined instructions in all four UI languages. Initial messages enter the existing startup queue and wait for the session. The transient seed is removed before tab persistence, preventing restored tabs from repeating the request. Duplicate presses during preparation are blocked, and failures remain retryable. The launch resolver follows the stable task ID across title changes and completion moves, synchronizes the resulting editor paths, and stops on deletion, save failure, or project switching.

## Initial verification (2026-11-01)

- `npm run build` passed, including TypeScript compilation. Vite reported the existing chunk-size advisory.
- `node --test src/utils/task-agent.test.ts src/utils/task-agent-launch.test.ts src/utils/agentTabs.test.ts src/utils/agent-startup-queue.test.ts packages/ui/src/i18n.test.ts server/task-agent-ui.test.ts server/task-agent-session-ui.test.ts` passed all 36 tests, including rename/completion resolution, duplicate titles, failure cleanup, and project switching.
- `node --test server/task-agent-ui.test.ts` passed desktop dark and mobile light scenarios, four translated labels, toolbar order, current content, pending and failure recovery, and visibility/access boundaries.
- `node --test server/task-agent-session-ui.test.ts` passed initialization ordering, a single automatic submission, inherited display settings, retained tab title, transient metadata, and restoration without resubmission.
- Targeted Oxlint passed with warnings in the existing React components. The design detector reported no findings. Inspected isolated 1100px dark and 390px light screenshots; the brain action remained the final toolbar control and fit both viewports.
- `node --test src/utils/task-document-sync.test.ts` passed all 5 existing task-document synchronization regressions.
- `npm run check:docs` passed metadata and local-link checks.
- The wider `src/ui-localization.test.ts` run failed its repository-wide Korean-literal scan on existing strings outside this task; its language-switch/cache test passed.

No deployment, launcher, or server lifecycle commands were run. Browser checks used intercepted requests and an in-memory WebSocket fixture; they did not execute an actual agent provider or verify a physical device. The user applies server-side code through the normal operating procedure.

## Runtime selection and editable drafts (2026-11-02)

Changed the task action to open the existing runtime/agent set picker before creating a conversation. After selection, the task title remains the tab name and the localized document reference and instructions appear in the composer. The existing input-draft storage retains edits; the user submits the prompt. Removed the automatic startup-message seed. Direct external requests with a selected runtime, including Mewcat work drafts, keep their existing flow.

The pending request stays outside the tab ledger and is discarded on project/account changes or when an existing conversation is activated. Working-directory validation failures leave the picker retryable; late results cannot apply a pending task to another project. The [task feature contract](../features/projects-files-search/task-panel-list-calendar-and-gantt.md#requirements) and [agent tab contract](../features/terminals-agents-automation/agent-sets-and-tab-creation.md#requirements) own the current behavior.

Local verification:

- `node --test src/utils/task-agent.test.ts src/utils/task-agent-launch.test.ts src/utils/task-document-sync.test.ts src/utils/agentTabs.test.ts src/utils/agentInputDrafts.test.ts src/utils/agent-startup-queue.test.ts server/task-agent-ui.test.ts server/agent-new-tab-ui.test.ts` passed all 42 tests. This includes task resolution and save boundaries, draft storage, startup queues, translated editor actions, runtime selection, and existing tab/shortcut behavior.
- `node --test server/task-agent-session-ui.test.ts` passed all 4 tests across desktop runtime selection, mobile agent set selection, and a split dock whose existing conversation is in a secondary group. Verified deferred tab/connection creation, editable drafts, no automatic submission on session readiness or rerender, explicit submission of edited text, restoration without replay, and cancellation when selecting an existing tab or switching projects, and revealing the task picker in an empty primary dock group.
- `npm run build` passed TypeScript compilation and the production build, with the existing chunk-size advisory.
- Targeted Oxlint passed with React warnings in the existing components. The UI detector reported no findings.
- `npm run check:docs` passed description and local-link checks; `git diff --check` passed.

No deployment, launcher, or server lifecycle operations are part of this change. Browser fixtures intercept HTTP and WebSocket traffic; actual provider execution and physical-device behavior require separate verification.

## All files and titled reference-only drafts (2026-11-05)

Extended the editor brain action to all file extensions and views, including read-only files, Documents and external scopes. Replaced the task-specific instructions with exactly one titled file reference, while retaining runtime selection, explicit user submission, draft persistence, retry behavior, and stable task identity across saves and moves. Markdown titles come from current frontmatter; other files use their filenames. The tag displays its title in the composer and passive previews, and in sent messages. [ADR 0145](../decisions/0145-titled-agent-file-references.md) records the compatible titled-reference format; the [agent tab contract](../features/terminals-agents-automation/agent-sets-and-tab-creation.md#scope) and [input contract](../features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#titled-file-references) own current behavior.

Local verification:

- The focused Node suite passed all 69 tests across file titles and reference serialization, legacy upload compatibility, task identity/move resolution, draft storage, atomic tag editing, runtime selection, editor toolbar visibility, and account tab restoration/permission behavior. It includes `server/agent-document-tags.test.ts`, `server/task-agent-ui.test.ts`, `server/task-agent-session-ui.test.ts`, `server/editor-tabs-sync-ui.test.ts`, `server/editor-pane-ui.test.ts`, and the affected `src/utils` regression files.
- `node --test server/agent-history-ui.test.ts` passed its desktop/mobile, light/dark matrix, including visible titles, exact navigation/copying, and titled references sharing a path with old upload metadata. The expanded matrix took about 65 seconds; its timeout now allows 120 seconds.
- `npm run build` passed TypeScript and production asset generation with the existing chunk-size advisory. `npm run lint` passed with repository warnings. `git diff --check` passed.
- `npm run check:docs` passed all 730 description checks, then reported 42 pre-existing local-link errors, including missing `.mew/docs/MOC.md` and `.mew/docs/decisions/README.md`. All 25 added documentation links and anchors were inspected and resolve. Unrelated navigation changes remain outside this task.
- Inspected the 390px light-theme screenshot of the download fallback and shared Agent button. Toolbar browser checks also cover 1100px, all four translated labels, Hotview/Plain, code, media/PDF, Documents/external scopes, and read-only/loading/pending/error behavior. The toolbar fixture stubs PDF and sheet bodies; it does not verify their renderers. The opening fixture uses intercepted routes and checks existing HTML sandbox behavior without starting a listening server.

The required build updated local `dist/` assets. No deployment, launcher, or server lifecycle operations were performed. Browser and file APIs use isolated fixtures; real agent providers and physical mobile devices remain unverified.

## Inline editor requests (2026-12-17)

The [inline prompt](../features/document-code-media-editing/code-text-editing-and-document-search.md#inline-agent-prompts) lets users start an agent task at the cursor without leaving the editor to compose a message. It reuses [agent tab creation](../features/terminals-agents-automation/agent-sets-and-tab-creation.md#scope), runtime choices, quota checks and the startup queue. The toolbar action still prepares an editable draft. A regression test caught a race where an earlier save response could prevent a newly requested tab from opening. Tab synchronization now preserves the pending local selection.

The local TypeScript check and 39 focused tests passed. The browser tests covered CodeMirror and Hotview, popup placement, runtime changes, remaining quota, model and effort selection, explicit submission, startup queuing and draft isolation. Oxlint completed with warnings. Tests used intercepted requests and a simulated agent connection. No real provider, physical device, project build, deployment or running server was involved.
