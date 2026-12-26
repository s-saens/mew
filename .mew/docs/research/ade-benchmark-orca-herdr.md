---
title: "ADE competitive benchmark: Orca, Herdr, and Mew agent strategy"
created: "2026-12-17"
updated: "2026-12-26"
description: "Competitive analysis of Orca and Herdr against Mew as an Agentic Development Environment (ADE), covering user adoption drivers, orchestration and bot gaps, non-goals, Mew-native differentiators, and a phased roadmap."
상위파일: "_research.md"
---

# ADE competitive benchmark: Orca, Herdr, and Mew agent strategy

This investigation compares **Orca** and **Herdr** with **Mew** as an Agentic Development Environment (ADE) as of **2026-12-17**. It identifies why developers adopt Orca and Herdr for agent operations, which capabilities Mew should adopt, which patterns Mew should avoid, and where Mew can lead by building on its unified workspace architecture.

> **Evidence boundary:** Mew capabilities are verified against current repository contracts in `.mew/docs/features/` and `.mew/docs/development/`. Orca (`stablyai/orca`, `itsorca.dev`) and Herdr (`herdr` / `herdr-core`, `herdr.dev`) capabilities and developer feedback are synthesized from public documentation, repository materials, and community discussions (Reddit, Hacker News, developer blogs) collected on 2026-12-17, not from live runtime benchmarks of those applications.
>
> **Update, 2026-12-26:** The [Paseo benchmark](ade-benchmark-paseo.md) adds the third competitor and [corrects five points](ade-benchmark-paseo.md#corrections-to-the-orca-and-herdr-benchmark) on this page. Sections 6.4 and 6.5 do not hold against Paseo. Agents can now start helpers ([ADR 0295](../decisions/0295-helper-agents-through-hc.md)).

## 1. Mew baseline: what Mew already solves

Mew already covers substantial ground that many ADEs lack or treat as add-ons:

- **Multi-runtime BYOS agents with structured ACP sessions:** Supports Codex, Claude Agent, Kimi Code, and other runtimes with per-task runtime/model/effort selection, mid-conversation runtime switching, session restoration, context/quota visibility, one-time tab-scoped scheduled messages, and recurring cron jobs ([Agent Setup](../features/terminals-agents-automation/agent-sets-and-tab-creation.md), [Agent Sessions](../development/agent-sessions.md), [Recurring Scheduled Tasks](../features/terminals-agents-automation/recurring-scheduled-tasks.md)).
- **Persistent terminal multiplexing via `herdr-core` (`hc`):** Mew already embeds `hc` as its default terminal backend and scheduled-job runner ([Shell Terminals](../features/terminals-agents-automation/tmux-shell-terminals.md), [ADR 0235](../decisions/0235-herdr-core-and-command-history.md)).
- **Multi-project desktop board and cross-device access:** Desktop multi-project mode arranges independent project workspaces side by side ([Multi-Project Mode](../features/appearance-accounts-operations/multi-project-mode.md)). Browser-first delivery, [Mewlink](../development/remote-access.md), and the [iOS hybrid client](../features/appearance-accounts-operations/ios-client.md) provide remote desktop and mobile access without port forwarding.
- **Unified knowledge, code, Git, and preview surface:** Hotview/Plain Markdown editing, document comments, task lists/calendars/Gantt, inline editor prompts, titled file references, scoped skills/MCP, AI Commit with lossless diff analysis, Mewpet assistant/notifications, and sandboxed project app preview tabs (`/__mew_app`, [App Preview](../development/app-preview.md)).

**Where Mew currently trails:** When developers move from *talking to one agent per project* to *operating a fleet of concurrent, semi-autonomous agents*—spawning isolated parallel branches, letting agents orchestrate other agents, reviewing competing diffs, or triggering local agents from Slack/GitHub/Linear—Orca and Herdr currently offer more direct primitives.

## 2. Why developers use Orca and Herdr

### Orca: visual control room for parallel worktree agents and bots

Developers choose Orca when they want a structured GUI to replace "terminal tab hell" without configuring dotfiles:

1. **Zero-friction Git worktree isolation per task:** Every agent task runs in a dedicated Git worktree and branch (`repoId::path`). Multiple agents (for example, Claude Code and Codex) can modify the same repository at the same time without colliding on files, staging areas, or build caches.
2. **Always-on local Bots (external trigger to PR):** Orca Bots connect external tools (Slack, Linear, GitHub) to the developer's local machine using existing subscriptions (BYOS). A mention or issue triggers a local agent inside an isolated worktree, runs checks, opens a Pull Request, and reports back in the originating thread.
3. **Structured coordinator/worker orchestration:** `orca orchestration` lets a coordinator agent split a larger objective into tasks, launch worker agents in child worktrees (`worker-start --worktree new-child`), track dependencies, and aggregate outcomes.
4. **AI diff review and inline annotation loop:** Developers compare changes across agents, attach inline comments to specific diff lines (**Annotate AI Diff**), and send targeted feedback directly back to the responsible agent.
5. **Embedded browser with Design Mode:** Frontend developers click an element inside the preview browser to capture its DOM structure, computed CSS, and screenshot, then pass that exact context to an agent prompt.
6. **Agent-callable IDE CLI (`orca`):** Equipped with an `orca-cli` skill, agents can drive the environment themselves—creating worktrees, waiting for terminal idle states (`orca terminal wait --for tui-idle`), and opening files.

*Common developer criticisms:* Electron resource overhead, rigid project-tree handling compared with lightweight folder/terminal setups, and desktop-bound execution when the host machine sleeps.

### Herdr: agent-aware terminal multiplexer and scriptable fleet runtime

Developers (especially `tmux`, Neovim, and remote-server power users) choose Herdr for lightweight, programmable agent control:

1. **Automatic agent lifecycle detection:** Herdr inspects terminal panes to classify each agent as `working`, `blocked` (waiting for permission or input), `done`, or `idle`, surfacing blocked agents via sidebar indicators, toasts, and sounds.
2. **Programmatic agent-to-agent orchestration (`herdr agent` / `hc`):** Any script or lead agent can split panes, prompt another agent (`herdr agent prompt <target> <text> --wait`), block on state transitions (`herdr agent wait <target> --until blocked|done`), and inspect live metadata (`herdr agent get`).
3. **Daemon-owned persistence across disconnects and machines:** A lightweight Rust daemon owns the PTYs so multi-agent workflows survive closed laptops, dropped SSH connections, and span multiple machines (local workstation, remote servers, hardware-attached boxes) in one sidebar.
4. **Composable hooks without leaving the terminal:** Keeps existing dotfiles, editors, and keybindings intact while adding agent-state hooks and reconciliation loops.

*Common developer criticisms:* Minimal visual tooling out of the box—no integrated diff-annotation UI, no embedded browser/element picker, and no built-in document/task workspace.

## 3. Capability matrix

| Dimension | Orca | Herdr | Mew (current) |
| --- | --- | --- | --- |
| **Parallel agents on one repo** | Native: one Git worktree per task | Manual/scripted via workspaces + panes | Limited: one logical project panel; worktree switch changes root ([Multi-Project Mode](../features/appearance-accounts-operations/multi-project-mode.md#layout-choices)) |
| **Agent-to-agent orchestration** | `orca orchestration` (coordinator + child worktrees) | `herdr agent` / `hc` CLI & socket (`prompt`, `wait`, `get`) | None exposed to agents (ACP supervisors + `hc` exist internally) |
| **External trigger bots** | Orca Bots (Slack, Linear, GitHub → local BYOS → PR) | Community scripts/hooks | Cron schedules + one-time tab messages only; no external event triggers |
| **Agent state triage (Fleet Inbox)** | Task list with agent status + mobile companion | Live `working` / `blocked` / `done` sidebar + toast/sound | Per-tab pulse/approval dot + Mewpet toasts; no unified cross-project inbox |
| **AI diff review loop** | Side-by-side compare + inline Annotate AI Diff → agent | External tools (`lazygit`, CLI diff) | Read-only diff tab + AI Commit; no diff-line comment → agent loop |
| **Frontend visual feedback** | Embedded browser + Design Mode element picker | None | Sandboxed `/__mew_app` preview tab; no element-to-agent picker yet |
| **Knowledge, docs, and tasks** | External (Linear/GitHub/files) | External | Built-in Hotview docs, comments, tasks/calendar/Gantt, shared notes |
| **Cross-device & remote access** | Desktop app + separate mobile companion | Native app/TUI + SSH + recent mobile app | Browser-native + Mewlink direct tunnel + iOS hybrid client |
| **Terminal persistence** | Desktop-managed | Rust daemon (`herdr-core`) | Uses `herdr-core` (`hc`) by default |

## 4. What Mew should benchmark and adopt

These five additions directly close the functional gap with Orca and Herdr while reusing Mew's existing infrastructure.

### 4.1. Concurrent task-scoped Git worktrees

- **Problem:** Multi-project mode currently allows only one panel per logical project, and switching worktrees changes the panel's working root rather than running parallel isolated tasks ([Multi-Project Mode](../features/appearance-accounts-operations/multi-project-mode.md#layout-choices)). Running two agents on the same repository risks file collisions and dirty Git state.
- **Benchmark:** Orca's one-click task worktree lifecycle.
- **Mew approach:** Add an opt-in **"New agent in isolated worktree"** action in the Agent panel (and from a Task item). Create the worktree under `.worktrees/<branch-slug>` (matching Mew's existing repository convention), bind the agent tab's `cwd` to that worktree, allow an independent preview server port, and provide a post-task **Compare / Merge / Cherry-pick / Remove worktree** flow in the Git panel.

### 4.2. Protocol-native agent orchestration (`mew agent` CLI and MCP tools)

- **Problem:** Mew already manages ACP supervisors and `hc` terminals, but an agent inside Mew cannot spawn a sibling agent, delegate a subtask to another runtime (for example, Claude delegating a code review to Codex), wait for completion, or collect results.
- **Benchmark:** Herdr's `herdr agent` (`start`, `prompt --wait`, `wait --until`, `get`) and Orca's coordinator/worker CLI.
- **Mew approach:** Expose owner-authorized orchestration primitives via both a local CLI and a built-in Mew MCP toolset (`agent_spawn`, `agent_prompt`, `agent_wait`, `agent_status`, `agent_result`, `agent_close`), backed directly by Mew's ACP supervisor layer.
- **Structural advantage over Herdr:** Herdr infers `working`/`blocked`/`done` by scraping terminal output. Mew's ACP supervisors already emit exact lifecycle events (`turn_start`, `turn_end`, `approval_request`, `cancelled`), enabling deterministic orchestration, exact token/elapsed-time tracking, and clean parent-child tab grouping in the UI.

### 4.3. Event-driven local bots (Mew Bots)

- **Problem:** Mew supports time-based automation (cron schedules and one-time delayed prompts), but cannot react to external work arriving in GitHub, Slack, Linear, or webhooks.
- **Benchmark:** Orca Bots (external mention/issue → local BYOS execution in isolated worktree → PR/thread reply).
- **Mew approach:** Extend `runAgentJob.ts` and the existing `hc` runner with an **Event Trigger** layer:
  - **Inbound connectors:** GitHub (Issue/PR mention, label, review request), Slack/Discord bot mention, Linear issue assignment, and generic authenticated webhook.
  - **Execution contract:** Trigger creates or reuses a scoped worktree, runs the configured runtime/model/effort with explicit tool/permission boundaries, runs the project's configured Build/Test command, and posts the outcome (summary, diff, PR link) back to the source channel and Mew's notification feed.
- **Structural advantage over Orca:** Mew already runs as an always-on self-hosted server (Linux, Docker/Podman, macOS, Windows daemon) with Mewlink. Bots stay online 24/7 on a home server or cloud VM without depending on an open laptop Electron window.

### 4.4. Inline diff annotation to agent feedback loop

- **Problem:** Reviewing an agent's output in Mew's read-only diff tab requires switching back to the agent composer and manually describing file paths and line numbers.
- **Benchmark:** Orca's **Annotate AI Diff** batch feedback loop.
- **Mew approach:** Reuse Mew's existing document comment UI inside Git diff tabs so users can select diff lines, write short review notes, and click **Send review to agent**. Mew formats the file path, hunk context, line numbers, and comments into a single structured turn sent to the active (or owning) agent tab.

### 4.5. Unified cross-project Agent Inbox (fleet triage)

- **Problem:** When running 5–10 agents across projects or worktrees, spotting which agent is blocked on a permission prompt or finished and waiting for review requires scanning multiple tabs or panels—especially cumbersome on mobile.
- **Benchmark:** Herdr's agent-state sidebar (`blocked` / `done` / `working`) and Orca's centralized task status view.
- **Mew approach:** Add a compact **Agent Inbox** drawer/popover in the shared header (and mobile dock) that aggregates every active agent and bot run across all projects, sorted by urgency:
  1. **Needs approval / blocked** (with inline one-tap Approve / Deny / Reply).
  2. **Ready for review** (with diff summary and elapsed time).
  3. **Running** (with current runtime, project/worktree, and live elapsed time).
  4. **Failed / interrupted** (with quick retry).

## 5. What Mew should not blindly copy

- **Do not rebuild a Rust terminal multiplexer or TUI-first workflow.** Mew already uses `herdr-core` (`hc`) for terminal persistence. Competing with Herdr for `tmux`/Neovim purists dilutes Mew's core strength: accessible, visual, cross-device workspace ergonomics.
- **Do not force every conversation into a Git worktree.** For editing documentation, answering codebase questions, or making a quick single-file fix, working directly in the project root avoids branch clutter and dependency reinstall overhead. Make worktree isolation opt-in for interactive tabs and default only for concurrent parallel runs, orchestration workers, and external bots.
- **Do not duplicate desktop-only companion architectures.** Orca relies on an Electron desktop host paired with separate mobile companion apps. Mew's responsive browser client, Mewlink direct tunnel, and iOS hybrid wrapper already share one UI codebase; new agent features should be designed mobile-ready from day one rather than split across separate apps.

## 6. Mew-native differentiators: going beyond Orca and Herdr

To stand out as a late-entrant ADE, Mew should not stop at feature parity. Mew's unique advantage is that **specifications, documentation, tasks, code, Git, preview servers, and multi-device access already live in one workspace**. Building agent workflows on top of that union enables capabilities neither Orca nor Herdr can easily replicate.

### 6.1. Document-to-code-to-document closed loop (Spec-Driven Dispatch)

In Orca and Herdr, specifications live in external tools (Notion, Linear, Google Docs), and documentation updates after coding are an afterthought. In Mew, Markdown specs, ADRs, tasks, and source code share one repository and editor.

- **Workflow:** From any Mew task or Markdown spec heading, click **Dispatch Agent** → Mew spawns a worktree agent pre-seeded with the spec, linked ADRs, and project guidance → runs implementation and the project's Build/Test action → updates the linked doc/work record → moves the task to *In Review* with the diff and app preview attached.
- **Why it makes work faster:** Eliminates manual context assembly before coding and manual status/doc write-back after coding.

### 6.2. Remote-ready visual feedback loop via `/__mew_app`

Orca's Design Mode works inside a local Electron Chromium window. Mew already proxies local dev servers through a sandboxed `/__mew_app` client runtime that works over Mewlink on both desktop browsers and phones ([App Preview](../development/app-preview.md)).

- **Workflow:** Add an opt-in **Inspect & Prompt** toggle inside the `/__mew_app` overlay. Clicking (or tapping on mobile) any rendered UI element captures its DOM path, component/text snippet, computed styles, and cropped screenshot, then inserts it directly into the project's agent composer.
- **Why it stands out:** Delivers Orca-grade frontend visual iteration *remotely* and *from mobile devices* without needing a local desktop IDE open.

### 6.3. Cross-runtime multi-stage recipes (BYOS pipelines)

Mew already abstracts multiple ACP runtimes (Codex, Claude, Kimi, etc.) and supports per-task runtime/model/effort choices.

- **Workflow:** Let users define lightweight, project-scoped **Agent Recipes** (stored as Markdown/YAML in `.mew/`), such as:
  1. *Plan* (high-reasoning model) → pause for user approval or auto-continue
  2. *Implement* (fast coding runtime in isolated worktree)
  3. *Review & Fix* (second runtime reviews the diff against the plan)
  4. *Verify & Commit* (run project Build/Test command + Mew AI Commit)
- **Why it makes work faster:** Turns repeated multi-step prompting into a single reusable action while keeping full BYOS cost control and model diversity.

### 6.4. Mobile-first "Async Manager" workflow

Developers rarely want to write code from scratch on a phone, but they frequently want to unblock agents, review small diffs, verify a preview, or kick off a task while away from their desk.

- **Workflow:** Pair the **Agent Inbox** (one-tap approval), **Mobile Diff Annotation**, **Inspect & Prompt on `/__mew_app`**, and Mew's existing **Build/Deploy & APK delivery pipelines** ([Project Delivery Pipelines](../features/terminals-agents-automation/project-delivery-pipelines.md)) into a dedicated async oversight loop.
- **Why it stands out:** Herdr is terminal-centric and awkward on touch screens; Orca treats mobile as a secondary companion. Mew's primary UI is already mobile-responsive and reachable over Mewlink.

### 6.5. Self-hosted 24/7 autonomy without cloud lock-in

Because Mew runs on the owner's own Linux/Docker/WSL/macOS/Windows machine with local OS permissions, encrypted tokens, and direct Mewlink transport, always-on bots, overnight recipes, and scheduled tasks operate directly against local repos and private networks without uploading source code to a third-party orchestration cloud.

## 7. Suggested phased roadmap

| Phase | Initiative | Primary value | Builds on existing Mew primitives |
| --- | --- | --- | --- |
| **Phase 1: Control & Review** | 1. Unified **Agent Inbox** (cross-project approval & status triage)<br>2. **Inline Diff Annotation → Agent**<br>3. **`mew agent` MCP/CLI orchestration** (`spawn`, `prompt`, `wait`, `result`) | Removes multi-agent tab switching; closes review loop; unlocks agent-to-agent delegation | ACP supervisor events, Mewpet notifications, Git diff tabs, document comments, built-in MCP |
| **Phase 2: Parallelism & Visual Loop** | 4. **Opt-in Task Worktree Agents** (concurrent worktrees per repo + merge/cleanup)<br>5. **`/__mew_app` Inspect & Prompt** overlay (desktop + mobile) | Safe parallel coding on one repo; fast frontend iteration remotely and on mobile | `.worktrees/` convention, `AgentPanel` cwd binding, `/__mew_app` client runtime |
| **Phase 3: Async Autonomy & Recipes** | 6. **Event-Driven Mew Bots** (GitHub/Slack/Linear/Webhook → worktree → PR)<br>7. **Cross-Runtime Recipes** & **Spec-to-PR Dispatch** | Always-on self-hosted AI teammates; repeatable multi-model pipelines tied to docs and tasks | `runAgentJob.ts` + `hc`, Build/Deploy actions, AI Commit, Tasks & Hotview docs |

## 8. Follow-up design and open decisions

The proposed architecture and phased implementation plan based on this benchmark are documented in:

- [ADR 0266 — Server-owned agent run registry as the base for inbox, orchestration, worktree agents, and bots](../decisions/0266-agent-run-registry-and-orchestration.md) (proposed)
- [Agent fleet design and phased plan](../work/agent-fleet-design.md) (design only; no code implemented)

The original architectural boundaries identified during benchmarking—concurrent worktree tab ledger scoping, outbound-first bot transport vs. Mewlink webhooks, and orchestration depth/concurrency/approval guardrails—are addressed in ADR 0266 and remain open for owner review before Phase 1A coding begins.
