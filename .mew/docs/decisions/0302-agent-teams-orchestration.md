---
title: "Agent Teams: sequential pipelines and dynamic coordinator orchestration"
description: "Defines reusable Agent profiles and Agent Teams (icon, name, role, sequential node pipelines, and dynamic head-coordinator dispatch via private mew-team MCP) launched as first-class multi-turn Team Session tabs from the Agent Panel's split + cell and managed in Agent Settings."
created: "2026-12-28"
updated: "2027-01-01"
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

Developers running multiple AI runtimes (Claude, Codex, Kimi, Antigravity, Cursor, OpenCode, Hermes, Prime) often need more than a single interactive chat session. Complex tasks benefit from composing specialized **Agents**—each bundling a runtime, model, thinking effort, permission level, and role—into an **Agent Team** that behaves like a single addressable agent target in the workspace.

Two orchestration patterns cover most real workflows:

1. **Fixed-order sequential pipelines (`pipeline`)**: Predictable node-chained handoffs such as `Plan (read-only) -> Implement (full access) -> Review (read-only)`, with optional human approval gates between stages.
2. **Dynamic coordinator-worker dispatch (`coordinator`)**: A head/lead agent inspects the goal and worker roster, dispatches subtasks sequentially or in parallel to specialized workers, waits for results, and synthesizes the final outcome.

Prior work shipped warm worktree slots ([ADR 0293](0293-adaptive-warm-worktree-pool.md)), the Agent Panel session grid ([ADR 0291](0291-agent-session-grid.md)), and CLI-level helper sessions ([ADR 0295](0295-helper-agents-through-hc.md)), but Mew needed a first-class conversational team runtime and intuitive UI that treats an Agent Team just like a single agent session.

## Decision

1. **Shared contract (`shared/agent-teams.ts`, `shared/agent-tabs.ts`)**:
   - An **Agent** (`AgentTeamMember`) specifies `id`, `name`, `role`, `runtime`, `modelId`, optional `thinkingId`/`thinkingConfigId`, `permission` (`'full' | 'read-only' | 'default'`), and optional `pauseAfter` (for pipeline stages).
   - An **Agent Team** (`AgentTeamConfig`) specifies `id`, `name`, optional curated `icon` (`AGENT_TEAM_ICONS`), optional team-level `role`, `mode` (`'pipeline' | 'coordinator'`), `lead` (required for `coordinator`), `members`, `maxDispatches`, `maxParallel`, and `isolateWorktree`.
   - Every turn produces an `AgentTeamRun` optionally linked to a conversational session tab (`tabId`, `turnIndex`, `teamIcon`), with step-level progress (`AgentTeamStepRun`), live ACP `activity`, `thought`, `toolCount`, bounded chronological `tools` (`AgentTeamStepTool` with `ToolDisplayMeta` and `denied` markers), output tails, summaries, changed files, and optional worktree `slotId`.
   - `AgentTabState` carries optional `teamId` and `teamIcon` so Team Sessions live in the same per-project account tab ledger (`server/userUiState.ts`, `server/agent-tab-state.ts`) alongside single-agent sessions.
2. **Server-owned storage under `DATA_DIR` (`server/agent-teams.ts`)**:
   - Store per-account team definitions in `DATA_DIR/agent-teams/teams.json` (`0600`) and per-run records in `DATA_DIR/agent-teams/runs/<runId>.json` (`0600`), using atomic temp-file renames.
   - Keeping team presets outside Git avoids dirtying `main` and interfering with ADR 0293 automatic worktree slot isolation.
   - On startup after a server restart, any persisted `running` run with no live runner transitions to `failed` while `waiting_approval` runs stay resumable. Closing a team tab cancels active runs on that `tabId`; `DELETE /api/agent-teams/sessions/:tabId/runs` clears a team session's turn history.
3. **Dual-mode multi-turn execution engine (`server/agent-team-runner.ts`, `server/agent-team-mcp.ts`)**:
   - **Multi-turn session context**: Passing `tabId` on `POST /api/agent-teams/:id/run` prevents overlapping active runs on the same tab, tracks `turnIndex`, and injects concise prior-turn context (`이전 대화 맥락`) plus team-level `role` and composer `execution` toggles (Build/Deploy) into stage and coordinator prompts.
   - **Live activity reporting**: `executeAcpTeamTurn` observes ACP `tool_call`, `tool_call_update`, `permission`, and `agent_thought_chunk` events to stream structured step `tools` (using `extractToolDisplay`, bounded to the latest 40 calls), `thought`, `activity` labels, and `toolCount` alongside paragraph-separated `outputTail`. Incomplete turns surface the concrete `stopReason` or `AgentSession.submitWorkBlockReason` rather than a generic failure message.
   - **Pipeline mode (`pipeline`)**: Acquires a single worktree slot when `isolateWorktree` is enabled in a Git repository (falling back to the project root otherwise) and executes `members` in order inside that shared checkout. Each stage receives the original task, prior stage summaries, and changed files (supporting `{{task}}`, `{{prev.summary}}`, `{{members.<id>.summary}}`, and `{{git.changedFiles}}`). Stages with `pauseAfter: true` transition the run to `waiting_approval` until the owner resumes with an optional note.
   - **Coordinator mode (`coordinator`)**: Starts a run-scoped private IPC MCP server (`mew-team`, using `lineRelayMcpServer` over private Unix/Windows IPC like `mew-edit`) attached only to the Lead agent. Exposed tools: `team_list_members`, `team_dispatch`, `team_wait`, and `team_status`. Parallel full-access dispatches acquire isolated worktree slots so concurrent write workers do not collide; read-only workers share the run checkout without mutating it. Guardrails enforce depth 1 (workers never receive `mew-team`), `maxDispatches` (default 12, max 30), `maxParallel` (default 3, max 6), and bounded per-call `team_wait` timeouts (up to 45s per IPC round-trip to stay within the stdio relay's 65s limit).
   - **Permissions**: `'full'` invokes `useFullAccess()`. `'read-only'` selects a native non-interactive read-only mode when advertised or falls back to an ask-permission mode (`default`/`ask`)—deliberately avoiding interactive `plan` mode so read-only leads can coordinate without entering `ExitPlanMode`—prepends a role-appropriate guardrail (directing read-only coordinator leads to delegate writes via `mew-team`), allows read/search tools plus `mew-team` MCP calls on leads, and rejects write/edit/execute prompts while recording `denied: true` on the tool entry. `'default'` keeps the runtime's default policy (stepping out of `plan` mode if inherited).
   - **Live updates**: State changes broadcast `agent-teams` events over `/api/presence` (`mew:agent-teams-changed`).
4. **Unified Session UX, Panel Picker, Visual Builder, and Agent Settings (`src/components/agent-team-panel.tsx`, `src/components/agent-team-activity.tsx`, `src/components/agent-team-editor.tsx`, `src/components/agent-team-session-view.tsx`, `src/components/agent-guidance-settings.tsx`, `src/components/agent-session-grid.tsx`)**:
   - The trailing dashed `+` cell in each project grid splits vertically into **Agent** (`data-agent-session-add`) and **Agent Team** (`data-agent-team-add`). Empty single-project grids offer both buttons side by side.
   - Clicking **Agent Team** opens a panel-internal **Team Picker** directly over the blurred `mew-popup-backdrop`, listing saved teams (icon, name, role, mode, member topology), a `+` button to build a new team, and a shortcut to Agent Settings.
   - Selecting a team immediately creates a **Team Session** (`AgentTab` with `teamId`) in that project and opens the standard conversation popup (sharing `AgentPopupTabs`, grid/list `SessionCard` numbering, drag reorder, inline rename, close confirmation, and floating composer mode).
   - Inside `AgentTeamSessionView`, the chat surface and composer (`MentionTextarea` with `@`/`#`/`/`, Build/Deploy/Worktree toggles, team switcher badge) match single-agent chat while each team turn surfaces live multi-agent collaboration: connected pipeline stage nodes with inline approval gates, or coordinator head-and-parallel-worker cards with live per-card tool tickers (`TeammateCardTicker`), standby roster badges, a click-to-inspect `TeammateInspector` (chronological tool timeline with clickable file chips, diff counts, commands, denied badges, live thinking, and Markdown output), and a synthesized Markdown final answer.
   - Team CRUD and the interactive visual topology editor (curated Iconoir icon picker, name, team role, coordinator hub-and-spoke vs sequential node chain, and focused single-agent inspector) live in both the picker's `+`/edit flow and the **Agent Teams** tab of Agent Settings (`AgentGuidanceSettings`). Legacy/headless runs without a session tab continue to render via compact `TeamRunCard` and `AgentTeamRunPopup`.

## Alternatives

- **CLI-only orchestration via `helper-agents` (`hc`)**: Works for ad-hoc delegation without UI, but provides no saved team presets, structured stage handoff, permission separation, approval gates, or card-level visibility in the Agent Panel.
- **Store teams inside `.mew/teams/` in Git**: Mutating presets or toggling modes would dirty `main` and block automatic worktree slot isolation; repository-shared templates can be added later as an explicit import/export layer.
- **Unbounded recursive sub-coordinators**: Allowing workers to dispatch further workers increases runaway spend and debugging complexity. Depth 1 with explicit `maxDispatches` and `maxParallel` bounds keeps runs predictable.

## Consequences

- Team runs currently execute inside the Mew server process using `AgentSession.start` rather than detached `hc` workers; a server restart marks in-flight `running` team runs as `failed` while preserving `waiting_approval` and completed records and their worktree slots. Moving execution to detached workers can follow without changing the shared data contract or UI.
- Future Mewbot triggers ([Mewbot plan](../work/mewbot-plan.md)) can invoke saved `AgentTeamConfig` entries directly by `teamId` instead of duplicating multi-agent execution logic.
- Coordinator runs depend on the Lead runtime supporting MCP tool calling (`mew-team`). Runtimes without MCP tool support remain usable in `pipeline` mode and as `coordinator` workers.
