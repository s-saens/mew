---
title: "Server-owned agent run registry as the base for inbox, orchestration, worktree agents, and bots"
description: "Proposed architecture for fleet-scale agent work: a server-side run registry fed by agent host events, a built-in mew-agents MCP server over private IPC, server-created task worktrees under .worktrees/, outbound-first event bots on the existing job runner, and ephemeral diff review drafts. Design only; nothing is implemented."
created: "2026-12-17"
updated: "2026-12-26"
status: proposed
applicationStatus: "Design only. No code, tests, build, or deployment."
related:
  - "[ADR 0235 — herdr-core and command history](0235-herdr-core-and-command-history.md)"
  - "[ADR 0261 — local shared MCP relay](0261-local-shared-mcp-relay.md)"
  - "[ADR 0265 — scheduled queue slots](0265-scheduled-queue-slots-and-usage-limit-continuation.md)"
  - "[ADR 0295 — helper agents through hc](0295-helper-agents-through-hc.md)"
---

## Context

The [ADE benchmark](../research/ade-benchmark-orca-herdr.md) found that Orca and Herdr lead Mew in operating many concurrent agents: parallel worktrees, agent-to-agent delegation, external-trigger bots, diff review loops, and fleet status triage. The [design plan](../work/agent-fleet-design.md) maps these to Mew. A code survey on 2026-12-17 found four gaps that every feature shares:

- **No server view of agent state.** Hosts write `DATA_DIR/agent/<runtime>-<hash>.json` (`pid`, `runtime`, `tab`, `cwd`, `socket`) without an account. Pending approvals exist only as a `permission` event without a matching `permission_done`. Notices come from `createAgentNoticeTracker` in `AgentPanel`, so only tabs mounted in an open browser produce them.
- **No agent-callable control surface.** Built-in MCP servers (`mew-edit`, the Mewpet `mew` server) run over private IPC sockets with per-call owner checks. The HTTP API accepts only session cookies; no token reaches agent terminals.
- **No worktree creation.** `switchWorktree` and `runBranchAction` only open or detect existing worktrees. `.worktrees/` appears in code only as an excluded directory.
- **Time triggers only.** `runAgentJob.ts` runs headless jobs in `mewcmd-*` hc sessions for cron schedules; nothing reacts to external events.

## Decision

Adopt five boundaries, in this dependency order. Each feature's detailed contract moves to a feature document when it is implemented.

1. **Agent run registry (server).** Add one in-memory registry, rebuilt from host metadata on startup, that records every live interactive tab session and headless job: account, logical project (`projectPath`), `cwd`, runtime, tab or job ID, parent run, state (`starting`, `working`, `needs_approval`, `idle`, `review`, `failed`, `stopped`), pending permission requests, start time, and last turn result. The Mew server already relays host events to browsers; it updates the registry from that stream and from job logs. Host metadata gains `account` and `kind`. The registry is the single source for the inbox, orchestration status, bot results, and server-side notices.
2. **Built-in `mew-agents` MCP server.** Expose orchestration as MCP tools over a private IPC socket, bound per account, project, runtime, and tab like `mew-edit`. Tools: `agent_spawn`, `agent_prompt`, `agent_wait`, `agent_status`, `agent_result`, `agent_cancel`, `agent_close`. Each call rechecks owner access and the binding's project scope. A child run is a normal agent tab (or headless run) with `parentRunId`, so the user can open, answer, and stop it. A CLI wrapper is deferred; it would call the same socket rather than add HTTP tokens. Update 2026-12-26: [ADR 0295](0295-helper-agents-through-hc.md) covers basic delegation with a packaged skill over `hc`. This server remains a proposal.
3. **Server-created task worktrees.** Mew creates worktrees only at `<primary checkout>/.worktrees/<branch-slug>`, after confirming `/.worktrees/` is in the primary `.gitignore`. A worktree agent is an ordinary tab whose `cwd` is the worktree; it stays in the logical project's tab ledger (`agentTabs[projectPath]`), which already stores a per-tab `cwd`. Removal requires a clean or explicitly discarded tree and never deletes a branch with unmerged commits without confirmation.
4. **Outbound-first event bots.** A bot is a saved trigger plus a job template. Connectors poll or hold outbound connections (GitHub REST polling with the account's existing GitHub connection, Slack Socket Mode) so no public inbound endpoint is required. Each event becomes a headless run through the existing `runAgentJob.ts` and hc path, in a new task worktree, followed by the project's configured verification action. Inbound webhooks through Mewlink are a later opt-in.
5. **Ephemeral diff review drafts.** Review notes on diff rows are browser drafts keyed by diff target and line, not threads in `.mew/comments.json`. Sending formats them into one prompt (path, hunk header, old/new line numbers, row text, note) for a chosen agent tab and clears the draft. Document comments keep their text-context anchors and storage.

## Alternatives

- **Scrape terminal output for state (Herdr).** Mew already receives structured ACP events (`turn_start`, `turn_end`, `permission`, `permission_done`, `meta.busy`); screen parsing would be less exact and runtime-specific.
- **Compute the inbox in the browser from mounted tabs.** Misses tabs that are not open on the current device, headless jobs, and bots, and duplicates logic across devices.
- **HTTP API tokens for an orchestration CLI.** Adds a new credential type to agent environments. Private IPC with per-call owner checks matches existing built-in MCP servers and keeps credentials out of process environments.
- **Anchor diff notes in `comments.json`.** Diff rows change with every edit and commit; text-context anchors and project-shared storage fit long-lived documents, not one-off review rounds.
- **Public webhooks first.** Requires inbound reachability, secret rotation, and abuse handling before any bot works. Polling and Socket Mode work behind NAT on home servers.

## Consequences

- The registry adds a server dependency on the host event stream. A registry bug must not block event delivery; updates are best-effort and rebuilt from host metadata and `list_sessions`.
- Agents can start other agents. Guardrails are mandatory: maximum depth 2, a per-account concurrency cap, children inherit the parent's project scope and cannot widen it, and child approvals still surface to the user unless the child runs headless in an isolated worktree.
- Headless bot runs use full access, as scheduled jobs do today, so they run only inside task worktrees and never push to protected branches directly; they open pull requests.
- Server-side notices allow alerts without an open tab, which needs a delivery path (existing browser notifications channel, later push) and deduplication with the current browser tracker.
- `.worktrees/` creation follows the repository convention already required of agents in `AGENTS.md`.
