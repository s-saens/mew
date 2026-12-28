---
title: "Mewbot architecture and phased implementation plan"
description: "Design and phased implementation plan for Mewbot: a unified server-side automation and personal-assistant bot system combining multi-runtime agent pipelines, .md file hooks, cron schedules, developer connectors (GitHub, Slack), and personal connectors (Gmail, Calendar, messengers) on Mew's warm worktree pool and notification service. Design only; no code implemented."
created: "2026-12-28"
updated: "2026-12-28"
상위파일: "_work.md"
---

# Mewbot architecture and phased implementation plan

## Purpose and current status

**Mewbot** is Mew's unified automation and personal-assistant bot system. It combines two capabilities in one engine:

1. **Event-driven triggers** — local Markdown hooks (`task.md`, spec files), cron schedules, developer platforms (GitHub, Slack), and personal-assistant connectors (Gmail, Calendar, Telegram/Discord).
2. **Multi-stage runtime pipelines** — ordered stages where each step chooses its own runtime, model, thinking effort, prompt template, verification command, or human approval gate, handing context forward automatically.

Because Mew already runs as an always-on server with remote web/mobile access ([Mewlink](../development/remote-access.md)) and background push notifications, Mewbot operates 24/7 using the owner's existing CLI subscriptions (BYOS) without depending on an open desktop window or third-party cloud VMs.

**Status (2026-12-28):** Design and phased implementation plan only. No application code, tests, build, deployment, or server lifecycle changes have been made.

---

## Reused Mew foundations

Mewbot builds directly on modules already implemented in this repository instead of introducing parallel infrastructure:

| Capability | Existing Mew module | Reuse in Mewbot |
| --- | --- | --- |
| Isolated Git checkouts, branch publishing, landing | `server/git-worktree-pool.ts` ([ADR 0293](../decisions/0293-adaptive-warm-worktree-pool.md)) | Acquire one warm slot per repo-scoped run (`acquireWorktreeSlot`), share it across all stages, and finish with `publishWorktreeSlotBranch` or `integrateWorktreeSlot`. |
| Headless ACP execution | `server/runAgentJob.ts`, `server/schedules.ts` | Execute each `agent` stage in a detached `hc` session with owner checks, full access, and per-stage runtime/model/thinking selection; extend with `--result-file` for structured stage summaries. |
| Persistent inbox, Web Push, outbound webhooks | `server/notifications.ts`, `server/webhook-delivery.ts`, `server/web-push.ts` ([ADR 0294](../decisions/0294-background-push-and-webhook-notifications.md)) | Deliver approval requests, review-ready summaries, and failure alerts across desktop, mobile PWA push, and user-configured webhooks. |
| File watching | `server/watcher.ts` | Power the `file_watch` trigger for `.md` document hooks without a second watcher engine. |
| Project verification commands | `server/project-actions-routes.ts` | Run existing project `test`, `lint`, or `build` commands inside the run's worktree slot. |

Related prior design: [ADR 0266](../decisions/0266-agent-run-registry-and-orchestration.md) and [Agent fleet design](agent-fleet-design.md). Mewbot supersedes the earlier standalone bot sketch by reusing the warm worktree pool and notification service landed after 2026-12-17, unifying cron schedules with event triggers, and adding personal-assistant connectors.

---

## Architecture overview

```mermaid
flowchart LR
  subgraph Triggers["1. Trigger Layer (BotEvent)"]
    F["file_watch (.md hooks)"]
    S["schedule (cron)"]
    D["github_poll / slack_socket"]
    P["gmail_poll / calendar_poll / messengers"]
    M["manual (test run)"]
  end

  subgraph Guard["2. Dispatcher & Guards"]
    G["Owner auth · Dedupe (eventKey)<br/>Self-write loop guard · Concurrency"]
  end

  subgraph Runner["3. Pipeline Runner (detached hc worker)"]
    S1["Stage 1: agent<br/>(runtime / model / effort)"]
    S2["Stage 2: approval<br/>(optional human pause)"]
    S3["Stage 3: agent<br/>(handoff via template vars)"]
    S4["Stage 4: command<br/>(verify; optional retry_stage)"]
    S1 --> S2 --> S3 --> S4
  end

  subgraph Delivery["4. Delivery"]
    O1["inbox_review (default)"]
    O2["pr (Draft PR + reply)"]
    O3["auto_land (verified fast-forward)"]
    O4["comment_only (summary reply)"]
  end

  Triggers --> Guard --> S1
  S4 --> Delivery
```

---

## Locked design decisions

1. **Unified UX with existing schedules:** Mewbot absorbs recurring cron schedules as the `schedule` trigger + single-stage case rather than creating two competing automation screens. Existing `DATA_DIR/schedules.json` entries remain readable and migratable cleanly.
2. **Default delivery is `inbox_review`:** Completed repo runs keep their worktree slot intact and notify the owner via the inbox and push notifications so the owner inspects the diff before landing or discarding. Each bot exposes a one-click delivery selector (`inbox_review`, `pr`, `auto_land`, `comment_only`) in its settings.
3. **`.md` file hooks default to `line_marker` (`@bot`):** Because Mew editors auto-save frequently, triggering on every edit wastes tokens on half-written prose. The default mode triggers only when a newly added line contains the configured marker (for example, `- [ ] @bot add login validation`), with a 5-second debounce, snapshot diff extraction, processed-line tracking, and SHA-256 self-write loop suppression. Users can switch a bot to `frontmatter_transition` (for example, `status: ready`) or `any_change` in settings.
4. **Server-owned state under `DATA_DIR`:** Bot definitions live in `DATA_DIR/bots.json` (`0600`) rather than inside the Git repository. Storing mutable bot toggles, owner accounts, personal runtime choices, and connector references outside Git keeps `main` clean (preventing false dirty-tree blocks on ADR 0293 automatic worktree slot isolation) and avoids leaking credentials or personal preferences into commits. Team-shared workflow templates can optionally be imported from `.mew/recipes/*.md` in Phase 4.
5. **Outbound-first connectors:** All external connectors (GitHub REST polling, Slack Socket Mode, Gmail/Calendar polling, Telegram long polling, Discord Gateway) use outbound connections so Mewbot works behind home routers and NAT without public inbound ports. Inbound webhooks through Mewlink are deferred to Phase 4 as an explicit opt-in.
6. **Repo-scoped vs. personal-assistant runs:** Bots bound to a project (`project !== ""`) acquire a single warm worktree slot shared by all stages. Personal-assistant bots without a repository (`project === ""`, such as daily email/calendar briefings) run in a scratch context without acquiring a Git worktree slot.

---

## Core data model and storage

All files under `DATA_DIR/bots/` use `0600` permissions and atomic temp-file renames, matching `server/updateSessions.ts` and `server/notifications.ts`.

| Path | Contents |
| --- | --- |
| `DATA_DIR/bots.json` | Registered `BotConfig[]` definitions (owner-scoped). |
| `DATA_DIR/bots/credentials.enc.json` | Encrypted OAuth/API tokens for external connectors (never returned in plaintext to the browser). |
| `DATA_DIR/bots/runs/<runId>.json` | Persisted `BotRunRecord` updated atomically by the detached worker so server restarts recover state cleanly. |
| `DATA_DIR/bots/runs/<runId>.log` | Bounded combined stdout/stderr log for the run's `hc` session. |
| `DATA_DIR/bots/snapshots/<botId>/` | Previous file snapshots, processed line hashes, and polling cursors/ETags. |

```ts
export interface BotConfig {
  id: string
  name: string
  enabled: boolean
  account: string                  // owner account
  project: string                  // logical project path, or "" for repo-free personal assistant
  trigger: BotTrigger
  concurrency: {
    maxRuns: number                // default 1
    onOverflow: 'coalesce' | 'queue' | 'drop'
    cooldownSec?: number
  }
  stages: BotStage[]               // executed in order; at least 1 stage
  delivery: BotDelivery
}

export type BotTrigger =
  | {
      type: 'file_watch'
      paths: string[]              // project-relative paths or globs, e.g. ["task.md"]
      mode: 'line_marker' | 'frontmatter_transition' | 'any_change'
      marker?: string              // default "@bot"
      frontmatterKey?: string      // e.g. "status"
      frontmatterValue?: string    // e.g. "ready"
      debounceSec?: number         // default 5
    }
  | { type: 'schedule'; cron: string }
  | { type: 'github_poll'; repo: string; events: Array<'issue_mention' | 'pr_mention' | 'label' | 'ci_failed'>; label?: string; intervalSec: number }
  | { type: 'slack_socket'; channelIds: string[]; mentionOnly: boolean }
  | { type: 'gmail_poll'; query: string; intervalSec: number }
  | { type: 'calendar_poll'; leadMinutes: number; calendarId?: string }
  | { type: 'messenger'; provider: 'telegram' | 'discord'; channelIds: string[]; mentionOnly: boolean }
  | { type: 'manual' }

export type BotStage =
  | {
      id: string
      type: 'agent'
      runtime: string
      modelId?: string
      thinkingId?: string
      thinkingConfigId?: string
      prompt: string               // supports {{trigger.diff}}, {{trigger.text}}, {{stages.<id>.summary}}, {{git.changedFiles}}
      timeoutSec?: number          // default 600
    }
  | {
      id: string
      type: 'command'
      commandId: string
      timeoutSec?: number
      onFailure?: { action: 'stop' } | { action: 'retry_stage'; targetStageId: string; maxRetries: number }
    }
  | {
      id: string
      type: 'approval'
      message?: string
    }

export type BotDelivery =
  | { mode: 'inbox_review' }
  | { mode: 'pr'; draft?: boolean; reply?: boolean }
  | { mode: 'auto_land'; requireVerifyCommand?: boolean }
  | { mode: 'comment_only'; reply?: boolean }

export interface BotEvent {
  botId: string
  eventKey: string                 // idempotency key
  source: BotTrigger['type']
  summary: string
  payload: {
    filePath?: string
    diff?: string
    matchedLines?: string[]
    text?: string
    metadata?: Record<string, string>
    replyTarget?: { kind: 'github_issue' | 'github_pr' | 'slack_thread' | 'telegram_chat' | 'discord_channel' | 'gmail_thread'; ref: string }
  }
}

export interface BotRunRecord {
  runId: string
  botId: string
  account: string
  project: string
  slotId: string | null
  session: string | null           // hc session name: mewcmd-bot-<shortId>
  workerPid: number | null
  state: 'queued' | 'running' | 'waiting_approval' | 'review' | 'succeeded' | 'failed' | 'cancelled'
  event: BotEvent
  currentStageIndex: number
  stages: Array<{
    id: string
    state: 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped'
    attempts: number
    summary?: string
    outputTail?: string
    error?: string
    startedAt?: number
    finishedAt?: number
  }>
  prUrl?: string
  startedAt: number
  updatedAt: number
}
```

---

## Security and operational guardrails

- **Owner authorization:** Every bot creation, update, manual run, approval resume, and worker startup rechecks `getUser(account)?.role === 'owner' && !mustChangePassword`.
- **No direct pushes to protected branches:** `delivery.mode === 'pr'` pushes only `bot/<slug>-<shortRunId>` via `publishWorktreeSlotBranch` and opens a Draft PR by default.
- **Safe `auto_land`:** Requires at least one passing `command` stage (unless explicitly disabled) and a clean fast-forward via `integrateWorktreeSlot`; any conflict or failed check falls back to `inbox_review` without mutating `main`.
- **Loop and cost ceilings:** Self-write hash ledger prevents `.md` trigger loops; `maxRuns`, `cooldownSec`, `timeoutSec`, and `maxRetries` (capped at 3) bound runaway spend.
- **Crash and restart recovery:** On server boot, Mew scans `DATA_DIR/bots/runs/*.json`, verifies `workerPid` liveness, marks dead `running` workers as `failed` with recovery hints, and preserves `waiting_approval` and `review` runs with their slots intact.
- **Secret isolation:** Connector tokens stay encrypted on the server and are injected only into the connector adapter process, never into agent prompts or browser payloads.

---

## Phased implementation plan

| Phase | Scope | Primary new / updated modules | Verification plan (when implemented) |
| --- | --- | --- | --- |
| **Phase 1: Mewbot Core, Pipelines & `.md` Hooks** | `BotConfig`/`BotRunRecord` store, dispatcher with dedupe & `coalesce`/`queue`/`drop`, detached `hc` pipeline runner (`agent`, `command`, `approval`), `runAgentJob.ts` `--result-file` support, `file_watch` trigger (`@bot` marker, frontmatter, diff, self-write guard), `schedule` & `manual` triggers, `inbox_review` + `comment_only` delivery, `NotificationService` alerts, `MewbotModal` UI (list, stage editor, run history, live log popup, approval resume). | `shared/bots.ts`, `server/bots.ts`, `server/bot-dispatcher.ts`, `server/bot-runner.ts`, `server/bot-triggers/file-watch.ts`, `server/bot-routes.ts`, `server/runAgentJob.ts`, `src/components/mewbot-modal.tsx` | Unit tests for trigger filtering, debounce/coalesce, self-write loop suppression, template variable handoff, restart recovery, and owner auth; mock ACP integration test running a 3-stage (`agent` → `approval` → `agent` → `command`) pipeline in a temp Git repo worktree slot; isolated Chromium desktop (1100px) & mobile (390px) UI tests in light/dark themes. |
| **Phase 2: Developer Connectors & Delivery** | `github_poll` (reusing `server/github-auth.ts` + ETag/cursor), `slack_socket` (outbound Socket Mode), `delivery: 'pr'` (Draft PR + originating thread reply), `delivery: 'auto_land'` (verified fast-forward with `inbox_review` fallback), `command` `retry_stage` auto-fix loop. | `server/bot-triggers/github-poll.ts`, `server/bot-triggers/slack-socket.ts`, `server/bot-delivery.ts`, `server/bot-credentials.ts` | Mock HTTP/WebSocket connector tests for cursor idempotency, thread reply routing, Draft PR creation, no-direct-push-to-main guard, `retry_stage` max-retry cap, and `auto_land` conflict fallback. |
| **Phase 3: Personal Assistant Connectors** | Encrypted connector vault UI, `gmail_poll` (Gmail API / OAuth), `calendar_poll` (pre-meeting briefings & reminders), `messenger` (`telegram` long polling, `discord` Gateway) two-way chat/command triggers, repo-free (`project: ""`) execution path. | `server/bot-triggers/gmail-poll.ts`, `server/bot-triggers/calendar-poll.ts`, `server/bot-triggers/messenger.ts`, `src/components/bot-connectors-settings.tsx` | Mock provider API tests for token encryption/masking, repo-free execution without worktree acquisition, rate-limit backoff, and outbound reply formatting. |
| **Phase 4: Advanced Orchestration & Sharing** | `parallel` read-only stage groups (e.g., concurrent security + performance reviewers merged into a synthesis stage), optional `.mew/recipes/*.md` import/export for team-shared stage pipelines, opt-in Mewlink inbound webhooks (`webhook_in`). | `server/bot-runner.ts`, `server/bot-recipes.ts`, Mewlink webhook relay route | Unit tests for parallel read-only stage aggregation, recipe YAML validation, and HMAC-verified inbound webhook replay protection. |

---

## Remaining questions before Phase 1 coding

1. **Schedule migration timing:** Should Phase 1 replace the existing **Schedules** menu entry with **Mewbot** immediately (auto-displaying existing cron jobs as `schedule` bots), or run side-by-side during Phase 1 and merge in Phase 2?
2. **Approval UI surface:** Should `waiting_approval` runs be approvable directly inside the existing Notifications inbox popover (one-tap Approve / Reject on mobile) as well as inside `MewbotModal`?
