---
title: "Agent Teams: sequential pipelines and dynamic coordinator orchestration"
description: "Defines reusable Agent profiles and Agent Teams supporting both fixed-order sequential pipelines and dynamic coordinator-worker dispatch via a private mew-team MCP server, launched from the split + cell in the Agent Panel grid view."
created: "2026-12-28"
decided: "2026-12-28"
status: "accepted"
applicationStatus: "Implemented and verified locally; production build and server restart remain separate."
extends:
  - 0266-agent-run-registry-and-orchestration.md
  - 0291-agent-session-grid.md
  - 0293-adaptive-warm-worktree-pool.md
related:
  - "[ADR 0295 — helper agents through hc](0295-helper-agents-through-hc.md)"
  - "[Mewbot plan](../work/mewbot-plan.md)"
---

## Context

Developers running multiple AI runtimes (Claude, Codex, Kimi, Antigravity, Cursor, OpenCode, Hermes, Prime) often need more than a single interactive chat session. Complex tasks benefit from composing specialized **Agents**—each bundling a runtime, model, thinking effort, permission level, and role—into an **Agent Team**.

Two orchestration patterns cover most real workflows:

1. **Fixed-order sequential pipelines (`pipeline`)**: Predictable handoffs such as `Plan (read-only) -> Implement (full access) -> Review (read-only)`, with optional human approval gates between stages.
2. **Dynamic coordinator-worker dispatch (`coordinator`)**: A lead agent inspects the goal and worker roster, dispatches subtasks sequentially or in parallel to specialized workers, waits for results, and synthesizes the final outcome.

Prior work shipped warm worktree slots ([ADR 0293](0293-adaptive-warm-worktree-pool.md)), the Agent Panel session grid ([ADR 0291](0291-agent-session-grid.md)), and CLI-level helper sessions ([ADR 0295](0295-helper-agents-through-hc.md)), but Mew had no first-class UI or server runtime for saved multi-agent teams.

## Decision

1. **Shared contract (`shared/agent-teams.ts`)**:
   - An **Agent** (`AgentTeamMember`) specifies `id`, `name`, `role`, `runtime`, `modelId`, optional `thinkingId`/`thinkingConfigId`, `permission` (`'full' | 'read-only' | 'default'`), and optional `pauseAfter` (for pipeline stages).
   - An **Agent Team** (`AgentTeamConfig`) specifies `id`, `name`, `mode` (`'pipeline' | 'coordinator'`), `lead` (required for `coordinator`), `members`, `maxDispatches`, `maxParallel`, and `isolateWorktree`.
   - Every execution produces an `AgentTeamRun` with step-level progress (`AgentTeamStepRun`), output tails, summaries, changed files, and optional worktree `slotId`.
2. **Server-owned storage under `DATA_DIR` (`server/agent-teams.ts`)**:
   - Store per-account team definitions in `DATA_DIR/agent-teams.json` (`0600`) and per-run records in `DATA_DIR/agent-teams/runs/<runId>.json` (`0600`), using atomic temp-file renames.
   - Keeping team presets outside Git avoids dirtying `main` and interfering with ADR 0293 automatic worktree slot isolation.
   - On startup after a server restart, any persisted `running` run with no live runner transitions to `failed` while `waiting_approval` runs stay resumable.
3. **Dual-mode execution engine (`server/agent-team-runner.ts`, `server/agent-team-mcp.ts`)**:
   - **Pipeline mode (`pipeline`)**: Acquires a single worktree slot when `isolateWorktree` is enabled in a Git repository (falling back to the project root otherwise) and executes `members` in order inside that shared checkout. Each stage receives the original task, prior stage summaries, and changed files (supporting `{{task}}`, `{{prev.summary}}`, `{{members.<id>.summary}}`, and `{{git.changedFiles}}`). Stages with `pauseAfter: true` transition the run to `waiting_approval` until the owner resumes with an optional note.
   - **Coordinator mode (`coordinator`)**: Starts a run-scoped private IPC MCP server (`mew-team`, using `lineRelayMcpServer` over private Unix/Windows IPC like `mew-edit`) attached only to the Lead agent. Exposed tools: `team_list_members`, `team_dispatch`, `team_wait`, and `team_status`. Parallel full-access dispatches acquire isolated worktree slots so concurrent write workers do not collide; read-only workers share the run checkout without mutating it. Guardrails enforce depth 1 (workers never receive `mew-team`), `maxDispatches` (default 12, max 30), `maxParallel` (default 3, max 6), and bounded per-call `team_wait` timeouts (up to 45s per IPC round-trip to stay within the stdio relay's 65s limit).
   - **Permissions**: `'full'` invokes `useFullAccess()`. `'read-only'` selects a runtime read-only/plan mode when advertised, prepends a read-only guardrail, and auto-denies write/edit/execute permission prompts. `'default'` keeps the runtime's default policy.
   - **Live updates**: State changes broadcast `agent-teams` events over `/api/presence` (`mew:agent-teams-changed`).
4. **Grid View entry point and popups (`src/components/agent-session-grid.tsx`, `src/components/agent-team-panel.tsx`)**:
   - The trailing dashed `+` cell in each project grid splits vertically into two equal actions inside the same cell: **Agent** (`data-agent-session-add`, preserving existing single-session behavior) and **Agent Team** (`data-agent-team-add`). Empty single-project grids offer both buttons side by side.
   - Active and recent team runs appear as compact **Team Cards** (`data-agent-team-card`) inside the project grid, opening a detail popup with step timelines, live output tails, approval resume controls, cancellation, and direct handoff to `WorktreeSlotDialog`.

## Alternatives

- **CLI-only orchestration via `helper-agents` (`hc`)**: Works for ad-hoc delegation without UI, but provides no saved team presets, structured stage handoff, permission separation, approval gates, or card-level visibility in the Agent Panel.
- **Store teams inside `.mew/teams/` in Git**: Mutating presets or toggling modes would dirty `main` and block automatic worktree slot isolation; repository-shared templates can be added later as an explicit import/export layer.
- **Unbounded recursive sub-coordinators**: Allowing workers to dispatch further workers increases runaway spend and debugging complexity. Depth 1 with explicit `maxDispatches` and `maxParallel` bounds keeps runs predictable.

## Consequences

- Team runs currently execute inside the Mew server process using `AgentSession.start` rather than detached `hc` workers; a server restart marks in-flight `running` team runs as `failed` while preserving `waiting_approval` and completed records and their worktree slots. Moving execution to detached workers can follow without changing the shared data contract or UI.
- Future Mewbot triggers ([Mewbot plan](../work/mewbot-plan.md)) can invoke saved `AgentTeamConfig` entries directly by `teamId` instead of duplicating multi-agent execution logic.
- Coordinator runs depend on the Lead runtime supporting MCP tool calling (`mew-team`). Runtimes without MCP tool support remain usable in `pipeline` mode and as `coordinator` workers.
