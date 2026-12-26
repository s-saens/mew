---
title: "Agent fleet design: inbox, orchestration, worktree agents, bots, and visual review"
description: "Detailed technical design and phased implementation plan for Mew's ADE capabilities: server-owned agent run registry, cross-project Agent Inbox, inline diff review drafts, mew-agents MCP orchestration, task-scoped Git worktrees, /__mew_app Inspect & Prompt, outbound-first Mew Bots, and cross-runtime recipes. Design only; no code implemented."
created: "2026-12-17"
updated: "2026-12-17"
상위파일: "_work.md"
---

# Agent fleet design and phased plan

## Purpose and current state

This document specifies the architecture, data models, APIs, UI boundaries, and implementation sequence for the capabilities prioritized in the [ADE competitive benchmark](../research/ade-benchmark-orca-herdr.md) and governed by [ADR 0266](../decisions/0266-agent-run-registry-and-orchestration.md).

**Status (2026-12-17):** Design only. No application code, tests, build, deployment, or server lifecycle changes have been made.

## Observed codebase boundaries

The design is anchored to the repository's current implementation as verified on 2026-12-17:

| Existing boundary | Current behavior | Design implication |
| --- | --- | --- |
| `server/agentHost.ts`, `server/agentAcp.ts` | Hosts emit structured `AgentEvent` (`turn_start`, `turn_end`, `permission`, `permission_done`, `meta`, `error`) over private IPC sockets; metadata files in `DATA_DIR/agent/<runtime>-<hash>.json` lack `account`. | Add `account` and `kind` to host metadata; feed a server-side `AgentRunRegistry` directly from the existing host event relay rather than parsing terminal output. |
| `src/utils/mewcat-notification-rules.ts` | `createAgentNoticeTracker` runs only inside mounted `AgentPanel` instances. | Unmounted tabs, headless jobs, and bots cannot raise notices today; move state tracking to the server registry and deduplicate browser toasts. |
| `server/agent-edit-mcp.ts`, `server/mewcat-assistant.ts` | Built-in MCP servers run over private Unix sockets via `lineRelayMcpServer` (`server/mcp-line-relay-config.ts`) with per-call owner checks; HTTP API uses session cookies only. | Expose orchestration as a built-in `mew-agents` MCP server over private IPC instead of minting HTTP API tokens for agent shells. |
| `server/gitWorkbench.ts`, `server/workspace.ts`, `server/agent-tab-state.ts` | `switchWorktree` opens existing worktrees only; `.worktrees/` is excluded from scans; `agentTabs[projectPath]` already stores per-tab `cwd`. | Add server worktree creation/removal under `<primary>/.worktrees/<slug>` and bind concurrent task tabs to worktree `cwd`s inside the same logical project ledger. |
| `src/components/git-diff-editor.tsx`, `git-diff-view.tsx` | Hand-written React `DiffView` rendering `{content, kind, oldLine, newLine}`; `server/comments.ts` uses text-context anchors in `.mew/comments.json`. | Keep diff review notes as ephemeral browser drafts keyed by diff target + row index instead of mutating `.mew/comments.json`. |
| `server/runAgentJob.ts`, `server/schedules.ts` | Headless full-access ACP runner launched in `mewcmd-job-*` hc sessions with owner validation and log files under `DATA_DIR/schedules/`. | Reuse `runAgentJob.ts` and `hc` as the execution engine for event-driven bots and recipe stages. |
| `/__mew_app` ([App Preview](../development/app-preview.md)) | Sandboxed preview tab injects a client runtime and proxies HTTP/WebSocket over both local and Mewlink origins. | Add an opt-in element-inspection bridge inside the existing preview runtime so visual prompting works remotely and on mobile. |

---

## Architecture overview

```mermaid
flowchart TD
  subgraph Triggers["Triggers & Surfaces"]
    UI["Browser / Mobile UI (Agent Inbox, Diff Review, App Preview)"]
    MCP["Built-in mew-agents MCP (Private IPC)"]
    Bots["Outbound Bot Connectors (GitHub Poll, Slack Socket Mode)"]
    Sched["Cron Schedules (server/schedules.ts)"]
  end

  subgraph Core["Mew Server Core"]
    Reg["AgentRunRegistry (Live State, Approvals, Parent/Child Graph)"]
    WT["Worktree Manager (.worktrees/<slug>)"]
    Job["Job & Recipe Runner (runAgentJob.ts + hc)"]
    Relay["Host Event Relay (agentWs.ts / agentHost.ts)"]
  end

  UI <-->|HTTP + WS| Reg
  MCP -->|Owner + Scope Check| Reg
  MCP --> WT
  Bots --> WT
  Bots --> Job
  Sched --> Job
  Relay -->|turn/permission/meta| Reg
  Job -->|status/log events| Reg
```

---

## Foundation: server-owned `AgentRunRegistry`

### Data model

Add a dedicated module `server/agent-run-registry.ts` owning an in-memory map keyed by `runId`:

```ts
export type AgentRunKind = 'tab' | 'orchestrated' | 'schedule' | 'bot' | 'recipe_stage';

export type AgentRunState =
  | 'starting'
  | 'working'
  | 'needs_approval'
  | 'idle'
  | 'review'
  | 'failed'
  | 'stopped';

export interface PendingApproval {
  id: string;
  toolTitle: string;
  toolKind?: string;
  options: Array<{ optionId: string; name: string; kind?: string }>;
  requestedAt: number;
}

export interface AgentRunRecord {
  runId: string;
  kind: AgentRunKind;
  account: string;
  projectPath: string;          // logical project root
  cwd: string;                  // physical root or worktree path
  worktreeBranch?: string;
  runtime: string;
  modelId?: string;
  tabId?: string;               // present for tab & interactive orchestrated runs
  jobId?: string;               // present for schedule / bot / headless runs
  parentRunId?: string;         // orchestration parent
  depth: number;                // 0 for user-started, max 2 for orchestrated children
  label?: string;
  state: AgentRunState;
  pendingApprovals: PendingApproval[];
  queuedCount: number;
  startedAt: number;
  updatedAt: number;
  lastTurnEndedAt?: number;
  lastStopReason?: string;
  lastSummary?: string;         // short excerpt of final assistant text or error
  diffStats?: { files: number; additions: number; deletions: number };
}
```

### Event ingestion and startup recovery

- **Host metadata extension (`server/agentHost.ts`):** Add `account`, `projectPath`, `kind`, and optional `parentRunId` to `HostMeta` written to `DATA_DIR/agent/<runtime>-<hash>.json`. Existing files without `account` are treated as legacy owner-scoped entries until recycled.
- **Live event reducer:** Whenever `agentWs.ts` (or a server-side host subscriber for detached/orchestrated hosts) receives `AgentEvent`:
  - `turn_start` → `state = 'working'`, clear `lastStopReason`.
  - `permission` → push to `pendingApprovals`, set `state = 'needs_approval'`.
  - `permission_done` → remove from `pendingApprovals`; revert to `'working'` if `meta.busy` else `'idle'`.
  - `turn_end` → record `lastTurnEndedAt` and `lastStopReason`; if `stopReason === 'end_turn'` and `!meta.busy && queuedCount === 0`, transition to `'review'` (for worktree/bot/orchestrated runs with changes) or `'idle'`; if error/cancelled, `'failed'` or `'idle'`.
  - `error` / `fatal` → `state = 'failed'`, record `lastSummary`.
- **Non-blocking guarantee:** Registry updates run inside `try/catch` and never block WebSocket frame delivery to browsers.
- **Server restart recovery:** On startup, scan `DATA_DIR/agent/*.json`, verify live PIDs/sockets, and seed `AgentRunRegistry`. Reconcile against `readAgentSessionClaims(email)` for saved tab labels.

### Server API and push channel

- `GET /api/agent-runs` — returns runs for the authenticated owner, optional filters (`state`, `projectPath`, `kind`).
- `POST /api/agent-runs/:runId/permission` — `{ id, optionId: string | null }`. Verifies owner auth, forwards `{ type: 'permission', id, optionId }` to the target host socket even if the tab is not currently mounted in the caller's browser.
- `POST /api/agent-runs/:runId/cancel` — cancels an active turn or terminates a headless job.
- **WebSocket push:** Broadcast compact `agent-run-delta` frames on the existing account workspace WebSocket so the header badge and Agent Inbox stay live across desktop and mobile without polling.
- **Notification deduplication:** Carry `runId` + `eventSeq` in server-derived notices so `use-mewcat-notifications.ts` does not emit duplicate toasts when the same tab is also mounted locally.

---

## Module 1: cross-project Agent Inbox

### User workflow and layout

- **Entry point:** Compact icon button with an urgency badge in the shared app header (desktop) and bottom dock / menu (mobile), adjacent to active sessions and notifications.
  - Badge shows count of `needs_approval` runs in accent/warning color; if zero, shows `review` count in muted style; hidden when zero.
- **Drawer / popover structure (adhering to Mew's compact UI rules):**
  - Grouped by urgency: **Needs approval** → **Ready for review** → **Working** → **Failed**.
  - Each row shows: runtime icon, project name + optional worktree badge, tab/job label (or truncated prompt), live elapsed time, and one-line status or approval tool summary.
  - **Inline approval:** `needs_approval` rows render the runtime's `PermissionOption` buttons directly in the row (e.g., Approve / Deny) using `POST /api/agent-runs/:runId/permission`, allowing one-tap resolution on mobile without switching projects.
  - **Jump to context:** Clicking a row switches to that project (or focuses its panel in multi-project mode) and activates the owning agent tab (or opens the saved job log popup for headless runs).
  - **Empty state:** Compact single-line status with no decorative padding.

---

## Module 2: inline diff review drafts to agent

### Why ephemeral drafts instead of `comments.json`

`server/comments.ts` anchors threads by text context in `<project>/.mew/comments.json` for long-lived collaborative documents. Git diff rows shift on every edit and commit, and review feedback is meant for a single agent turn. Storing diff review notes as browser drafts avoids polluting the repository's `.mew/comments.json`.

### Data model and UI

- **Draft store (`src/utils/diff-review-drafts.ts`):** Keyed in memory (and optional `sessionStorage`) by `${projectPath}::${repositoryPath}::${sourceKey}`:
  ```ts
  interface DiffReviewNote {
    id: string;
    filePath: string;
    hunkHeader: string;
    kind: 'add' | 'delete' | 'context';
    oldLine: number | null;
    newLine: number | null;
    lineText: string;
    note: string;
  }
  ```
- **Interaction in `DiffView` (`src/components/git-diff-view.tsx`):**
  - Hovering or tapping a diff row (add/delete/context) reveals a compact `+` comment icon in the gutter.
  - Clicking opens an inline note composer directly below that row (Enter with modifier saves, Esc cancels).
  - When at least one note exists for the current repository/source, a compact floating bar at the bottom of the diff tab shows the note count, a target agent tab selector (`SelectField` defaulting to the active agent tab in that project/worktree), **Send to agent**, and **Clear**.
- **Prompt payload format:**
  ```markdown
  Review comments on `<repository-relative-path>`:

  1. `<filePath>` (line <newLine|oldLine>, `<hunkHeader>`):
     > `<lineText>`
     Comment: <note>
  ```
  - Sending inserts the formatted block into the target agent tab's composer (or sends directly when the user clicks **Send now**) and clears the submitted drafts on success.

---

## Module 3: protocol-native orchestration (`mew-agents` MCP)

Update 2026-12-26: agents can already start, message, and read helpers through `hc` with the packaged skill from [ADR 0295](../decisions/0295-helper-agents-through-hc.md). This module is still a design. It would add session cards, inherited approvals, and enforced limits.

### Transport and security binding

Follow the exact pattern of `server/agent-edit-mcp.ts` and `server/mcp-line-relay-config.ts`:

- **Server module:** `server/agent-orchestration-mcp.ts`, registered as built-in MCP server `mew-agents` via `lineRelayMcpServer('mew-agents', socketPath, dir)`.
- **Socket path:** `DATA_DIR/agent-orchestration/<sha24(projectPath, account, runtime, tab)>.sock`.
- **Per-call authorization:** Every `tools/call` rechecks `getUser(account)?.role === 'owner'`, `!mustChangePassword`, and `canUse(auth, 'agent')`. If the parent run is already closed or revoked, reject immediately.
- **Opt-in toggle:** Enabled per installation or project in Agent Settings (default off until Phase 1 verification completes), so existing agents do not unexpectedly spawn tabs.

### Tool contract

| Tool | Inputs | Behavior & Return |
| --- | --- | --- |
| `agent_spawn` | `{ prompt, runtime?, model?, effort?, worktree?: boolean \| string, label?, interactive?: boolean }` | Spawns a child run in the parent's `projectPath` (or a new `.worktrees/<slug>` when `worktree` is set). Returns `{ runId, tabId?, cwd, branch?, runtime, state }`. |
| `agent_prompt` | `{ runId, prompt, wait?: boolean, timeoutMs?: number }` | Appends a prompt to a child run owned by the same account/project. If `wait: true`, resolves on the next `turn_end` or `needs_approval` or timeout. |
| `agent_wait` | `{ runIds: string[], until?: 'done' \| 'any_done' \| 'needs_approval', timeoutMs?: number }` | Blocks on `AgentRunRegistry` events (no polling loop) until the condition matches or timeout elapses. Returns current states and summaries. |
| `agent_status` | `{ runId? }` | Lists child runs (or inspects one) with state, elapsed time, pending approvals, and worktree diff summary. |
| `agent_result` | `{ runId, includeDiff?: boolean }` | Returns the final assistant message, stop reason, changed file list, and optional bounded diff stat. |
| `agent_cancel` | `{ runId }` | Sends `cancel` to an active child turn. |
| `agent_close` | `{ runId, removeWorktree?: boolean }` | Closes the child session (`close_session`). `removeWorktree` succeeds only if the worktree is clean. |

### Guardrails

- **Depth cap:** `child.depth = parent.depth + 1`; reject `agent_spawn` when `parent.depth >= 2`.
- **Concurrency cap:** Default max 4 active orchestrated children per account (configurable in settings).
- **Scope lock:** Children cannot target a `cwd` outside `parent.projectPath` or its managed `.worktrees/`.
- **Approval inheritance:** Interactive children surface `permission` events to the Agent Inbox and parent `agent_wait` (returning `state: 'needs_approval'` so the parent does not hang silently). Headless children require `worktree: true` to use full access.
- **UI visibility:** Interactive child tabs appear in the project's agent tab bar with a subtle parent indicator and can be opened, steered, or closed by the user at any time.

---

## Module 4: concurrent task-scoped Git worktrees

### Server worktree manager (`server/gitWorktree.ts`)

- **Creation (`createTaskWorktree`):**
  1. Resolve primary checkout root via `git rev-parse --git-common-dir` (reject nested `.worktrees` inside an existing worktree).
  2. Verify `/.worktrees/` is present in the primary checkout's `.gitignore` (return an actionable error or offer a one-click append rather than silently polluting untracked files).
  3. Sanitize branch slug (`/` → `-`), verify target path `<primary>/.worktrees/<slug>` does not exist, and run `git worktree add -b <branch> <target> <baseRef>`.
  4. Return `{ path, branch, baseRef, primaryRoot }`.
- **Listing and status:** Extend `server/gitWorkbench.ts` to expose `GET /api/git/worktrees` with branch, clean/dirty status, ahead/behind counts, and active `runId`s bound to each worktree.
- **Cleanup (`removeTaskWorktree`):**
  - Refuses removal if an active agent run is still working in that worktree unless stopped first.
  - Refuses removal if uncommitted changes exist unless `force: true` is explicitly confirmed by the user.
  - Branch deletion is separate and requires explicit confirmation when unmerged commits exist.

### Tab ledger and multi-project compatibility

- `agentTabs[projectPath]` (`server/agent-tab-state.ts`) already stores `cwd` per `AgentTabState`.
- A worktree agent tab is stored in the same `agentTabs[projectPath]` ledger with `cwd = <primary>/.worktrees/<slug>` and a `worktreeBranch` display badge.
- Switching between a root tab and a worktree tab within the same project panel does **not** mutate `activeWorkspace` (`path`) for the whole project unless the user explicitly clicks **Open worktree in workspace** (calling existing `switchWorktree`).
- The Git panel gains a worktree selector pill when managed worktrees exist so the user can inspect diffs, merge/cherry-pick into the base branch, or clean up a worktree without leaving the project.

---

## Module 5: `/__mew_app` Inspect & Prompt overlay

### Client-runtime bridge

Extend the sandboxed client runtime already injected by `/__mew_app` ([App Preview](../development/app-preview.md)):

- **Opt-in toggle:** A compact inspect icon in the preview tab's minimal overlay bar (hidden by default so normal app testing is unaffected).
- **Selection interaction:**
  - Desktop: hover highlights the element box; click locks selection.
  - Mobile: toggle enters pick mode; single tap locks selection without firing the underlying click handler.
- **Captured payload (`postMessage` to opener / Mew host session):**
  - CSS selector path and nearest `data-testid` / `id` / ARIA role + label.
  - Bounded outerHTML excerpt (max 2 KB, text truncated) and key computed layout/typography styles (`display`, `position`, `width`, `height`, `color`, `background`, `font`).
  - Viewport dimensions and current route URL path.
  - Optional cropped element screenshot (captured via browser `getDisplayMedia` / canvas fallback where permitted, omitted gracefully if blocked).
- **Handoff:** Sends the structured attachment + optional user note to the owning project's active agent tab composer (same single-consumption draft handoff pattern as `initialDraft` in `AgentPanel`).

---

## Module 6: outbound-first event bots (`Mew Bots`)

### Storage and schema

Store bot definitions in `DATA_DIR/bots.json` (parallel to `DATA_DIR/schedules.json`) and per-run logs in `DATA_DIR/bots/<botId>/<runId>.log`:

```ts
export interface AgentBotConfig {
  id: string;
  name: string;
  enabled: boolean;
  account: string;                 // owner account
  project: string;                 // logical project path
  connector:
    | { type: 'github_poll'; repo: string; events: Array<'issue_mention' | 'pr_mention' | 'label'>; label?: string; intervalSec: number }
    | { type: 'slack_socket'; channelIds: string[]; mentionOnly: boolean };
  runtime: string;
  modelId?: string;
  thinkingId?: string;
  thinkingConfigId?: string;
  instructions: string;            // bot role / system prompt
  verifyCommandId?: string;        // optional project Build/Test command ID
  delivery: 'pr' | 'comment_only' | 'inbox_review';
  maxConcurrentRuns: number;       // default 1 per bot
}
```

### Execution lifecycle

1. **Connector receives event:**
   - `github_poll` reuses the account's encrypted GitHub token (`server/github-auth.ts`) and stores an ETag / last-seen cursor in `DATA_DIR/bots/<botId>.cursor.json` for idempotency.
   - `slack_socket` connects outbound via Slack Socket Mode (App-Level Token encrypted alongside GitHub tokens) so no public inbound HTTP port is required.
2. **Owner & dedupe gate:** Validate owner account (same check as `runAgentJob.ts`), deduplicate by external event ID, and enforce `maxConcurrentRuns`.
3. **Isolated worktree + headless run:**
   - Create `.worktrees/bot-<botId>-<eventSlug>` via `createTaskWorktree`.
   - Launch `server/runAgentJob.ts` in an `mewcmd-bot-<runId>` hc session with the event payload, `instructions`, and configured runtime/model/effort.
   - Register the run in `AgentRunRegistry` (`kind: 'bot'`).
4. **Verification & delivery:**
   - If `verifyCommandId` is set, run that project command inside the worktree and capture exit status + tail output.
   - If `delivery === 'pr'` and verification passes with commits: push the bot branch (never pushing directly to default/protected branches) and open a GitHub PR, then post the PR link back to the originating issue/thread.
   - If `delivery === 'inbox_review'` or verification fails: leave the worktree intact and mark the run `review` or `failed` in the Agent Inbox so the user inspects it in Mew.

### Deferred scope

- Public inbound webhooks relayed through Mewlink are deferred to a later ADR after outbound connectors prove stable.

---

## Module 7: cross-runtime recipes and Spec-Driven Dispatch

### Declarative recipe format

Project-scoped recipes live in `.mew/recipes/<name>.md` with YAML frontmatter defining ordered stages:

```yaml
---
title: "Plan, implement, review, commit"
worktree: true
stages:
  - id: plan
    runtime: claude
    effort: high
    pauseForApproval: true
    prompt: "Read the linked spec and write a concrete implementation plan."
  - id: implement
    runtime: codex
    effort: medium
    prompt: "Implement the approved plan and add unit tests."
  - id: verify
    commandId: "test"
  - id: review
    runtime: claude
    effort: medium
    prompt: "Review the worktree diff against the plan and fix concrete bugs."
---
```

### Spec-Driven Dispatch

- Adds a **Dispatch recipe** action to task items (Task panel) and Markdown headings (Editor toolbar), reusing the existing file/task reference resolution (`task-agent-integration.md`).
- Creates a task worktree (when `worktree: true`), creates a parent `recipe` run in `AgentRunRegistry`, and executes stages sequentially—pausing in the Agent Inbox whenever `pauseForApproval: true` or a stage fails.
- Reuses existing project command execution (`project-command-buttons.md`) for `commandId` stages and AI Commit (`git-ai-commit.ts`) for optional final commit planning.

---

## Phased implementation sequence

Each phase delivers a standalone, testable slice without breaking existing tabs or schedules:

| Phase | Scope | Key new / touched modules | Verification plan (when implemented) |
| --- | --- | --- | --- |
| **Phase 1A: Registry & Inbox** | `AgentRunRegistry`, `HostMeta` owner field, `/api/agent-runs`, WS delta push, Agent Inbox UI (desktop + mobile) | `server/agent-run-registry.ts`, `server/agentHost.ts`, `server/agentWs.ts`, `src/components/AgentInbox.tsx` | Unit tests for event reducer & restart recovery; mock ACP host tests for remote permission resolution; isolated Chromium desktop (1100px) & mobile (390px) tests in light/dark themes. |
| **Phase 1B: Diff Review → Agent** | Gutter note trigger on `DiffView`, ephemeral draft store, structured handoff to agent composer | `src/components/git-diff-view.tsx`, `src/utils/diff-review-drafts.ts` | Unit tests for prompt formatting & draft isolation; isolated Chromium test for adding/sending/clearing notes on working-tree and commit diffs. |
| **Phase 1C: `mew-agents` MCP** | Built-in orchestration MCP server over private IPC, depth/concurrency/scope guardrails, parent-child tab indicators | `server/agent-orchestration-mcp.ts`, `server/mcp-line-relay-config.ts`, `src/components/AgentPanel.tsx` | Unit/integration tests with mock ACP hosts for spawn, prompt, wait, approval surfacing, depth > 2 rejection, and scope violation rejection. |
| **Phase 2A: Task Worktrees** | `server/gitWorktree.ts`, `.gitignore` guard, "New agent in worktree" action, Git panel worktree switcher & cleanup | `server/gitWorktree.ts`, `server/gitWorkbench.ts`, `src/components/AgentPanel.tsx`, `src/components/GitWorkbench.tsx` | Temp-repo Git integration tests for create, dirty-tree removal guard, unmerged-branch guard, and per-tab `cwd` restoration. |
| **Phase 2B: `/__mew_app` Inspect** | Inspect toggle & element capture in preview runtime, handoff to project agent composer | Preview client runtime, `src/components/AgentPanel.tsx` | Isolated Chromium test verifying selector/style capture and draft insertion without leaking workspace cookies or breaking sandbox origin. |
| **Phase 3A: Outbound Mew Bots** | `DATA_DIR/bots.json`, GitHub polling & Slack Socket Mode connectors, worktree + `runAgentJob.ts` + PR/inbox delivery | `server/bots.ts`, `server/bot-connectors/`, `src/components/BotsModal.tsx` | Mock API connector tests for cursor idempotency, concurrency cap, owner recheck, and no-direct-push-to-main guard. |
| **Phase 3B: Recipes & Dispatch** | `.mew/recipes/` parser, sequential stage runner with approval pause, Task/Editor dispatch entry points | `server/agent-recipes.ts`, Task/Editor action menus | Unit tests for recipe parsing, stage failure pause/resume, and cross-runtime handoff with mock ACP hosts. |

## Remaining design questions before Phase 1A coding

1. **Inbox placement on desktop:** Confirm whether the Agent Inbox button sits beside the existing notifications/Mewpet button in the top header or merges into the existing notifications popover as a dedicated top section.
2. **Orchestration default opt-in:** Confirm whether `mew-agents` MCP should be enabled by default for new installations or remain opt-in per project in Agent Settings during Phase 1C.
3. **Bot branch naming and PR draft mode:** Confirm whether Mew Bots should open GitHub Pull Requests as **Draft PRs** by default until the owner marks them ready.
