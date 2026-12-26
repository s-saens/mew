---
title: "Helper agents through Mew's hc session"
description: "Lets a Mew agent start, message, wait for, and read another coding agent through a packaged helper-agents skill over the existing herdr-core session, before any mew-agents MCP server. Records session selection, permission limits, checks with Claude Code and Codex, and what stays unbuilt."
created: "2026-12-26"
status: "accepted"
applicationStatus: "Skill, registration, tests, and documentation implemented locally. Not built, released, or applied to the running server."
related:
  - "[ADR 0266 — agent run registry and orchestration](0266-agent-run-registry-and-orchestration.md)"
  - "[ADR 0235 — herdr-core and command history](0235-herdr-core-and-command-history.md)"
  - "[ADR 0140 — managed skill library](0140-managed-skill-library.md)"
---

## Context

Orca, Herdr, and Paseo let one agent start another, hand it a task, and read the result. The [Orca and Herdr benchmark](../research/ade-benchmark-orca-herdr.md) and the [Paseo benchmark](../research/ade-benchmark-paseo.md) both record this as a gap in Mew. [ADR 0266](0266-agent-run-registry-and-orchestration.md) proposes a `mew-agents` MCP server for it, but that server depends on a run registry that does not exist yet.

Mew already ships an engine that can do the work. Its terminal tabs run in herdr-core, whose `hc` command starts a program in a persistent terminal, sends it messages, waits for it, and reads its screen. Claude Code and Codex report their status to that terminal (OSC 7501). Two links were missing:

- Agents did not know that `hc` was available for this.
- An agent that ran plain `hc` reached the user's default `hc` session. Mew keeps its terminals in a separate session named in `MEW_HC_SESSION`, so Mew's terminals could not open what the agent had started.

## Decision

1. Ship a packaged skill, [`helper-agents`](../../../resources/skills/helper-agents/SKILL.md), registered and enabled like the other packaged skills. Its catalog line limits it to user requests, because every helper spends the user's quota.
2. The skill selects Mew's session in each command with `HC_SESSION="$MEW_HC_SESSION"`. Agent processes already inherit that variable, so the server does not change.
3. A helper is an ordinary CLI session. The user opens it with `hc attach <name>` in any Mew terminal tab and answers its trust and permission questions there. The agent never answers them.
4. The MCP server, run registry, and interface in ADR 0266 stay proposed. Return to them when helpers need session cards, an inbox, or enforced limits.

## Alternatives

- **Build `mew-agents` first.** It would give helpers cards, inherited approvals, and enforced limits. It also needs the registry, a new MCP server, and new interface state before the first helper runs.
- **Set `HC_SESSION` for every agent process.** The commands would be shorter, but plain `hc` would stop reaching the user's default session, which agents can use today.
- **Describe helpers in the guidance sent with every message.** That costs tokens on every turn and invites helpers nobody asked for.
- **Use each runtime's own subagents.** They remain available, but they cannot cross runtimes, and the user cannot open one and take over.

## Consequences

- Helpers are not Mew agent tabs. They have no session card, notification, or approval dialog in Mew.
- `hc` does not forward the caller's environment. A helper therefore uses its CLI's default login, settings, and permission mode, not the linked account or permission mode of the Mew conversation. The skill tells the agent to pass matching limits; nothing enforces them. Starting a helper is itself a shell command, so the conversation's own approval mode still applies to it.
- A helper keeps running after the conversation that started it until someone removes it.
- A CLI that does not report OSC 7501 has no status, so the agent has to read its screen.

## Decision notes

Checked on 2026-12-26 with `hc` 0.1.23 on Linux:

- `server/helper-agents-skill.test.ts` runs the skill's four command blocks in an isolated `hc` session. Only the agent program is replaced, by a script that reports the same statuses.
- In a separate isolated session, Claude Code 2.1.355 stopped at its folder-trust question, reported `blocked`, and answered once trust was given. It then answered a follow-up in the same context. Codex 0.180.0 answered with `--no-daemon --sandbox read-only`.
- Right after launch, `hc wait` can return `idle` with `turn` 0, and `hc send` is refused until the program's output settles. The skill therefore passes the first task at launch and reads `turn` before trusting an idle status.

Not checked: Windows, packaged installs, other CLIs, and a helper started from a live Mew conversation.
