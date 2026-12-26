---
title: "Paseo benchmark: isolation, orchestration, and reach"
created: "2026-12-26"
updated: "2026-12-26"
description: "Compares Paseo with Mew from public documentation read on 2026-12-26: workspaces and worktrees, agent-to-agent work, event triggers, remote access, clients, and extensions. Lists which Mew differentiators do not hold against Paseo, what to adopt, what not to copy, which of its reported problems Mew shares, and corrections to the Orca and Herdr benchmark."
상위파일: "_research.md"
---

# Paseo benchmark

This page compares [Paseo](https://github.com/getpaseo/paseo) with Mew as of 2026-12-26. It extends the [Orca and Herdr benchmark](ade-benchmark-orca-herdr.md) of 2026-12-17, which did not cover Paseo, and [corrects it](#corrections-to-the-orca-and-herdr-benchmark) where newer evidence differs.

> **Evidence boundary:** Paseo facts come from its public documentation, README, and issue tracker, read on 2026-12-26. Paseo was not installed or run, and nothing here is a performance measurement. "Not found" means the pages listed under [Sources](#sources) do not mention it. Mew facts come from this repository's contracts at commit `122c58e2`, plus the helper-agents skill of [ADR 0295](../decisions/0295-helper-agents-through-hc.md), which is built but not released. Task worktrees for Mew are in development and are not counted.

## Conclusion

Paseo is the closest of the three to Mew. A daemon on the user's own machine runs the user's own agent CLIs, and web, phone, and desktop clients connect to it.

- **Two claimed differentiators do not hold.** The earlier benchmark presents [phone-first oversight](ade-benchmark-orca-herdr.md#64-mobile-first-async-manager-workflow) and [self-hosted, always-on operation](ade-benchmark-orca-herdr.md#65-self-hosted-247-autonomy-without-cloud-lock-in) as Mew's advantages. Paseo offers both today: its README describes native iOS and Android apps with the full feature set, and its daemon runs on a server or in Docker.
- **Paseo is ahead** in task isolation, agents that start other agents, event triggers, the number of supported agents, work across several machines, and extension points.
- **Mew's remaining advantage is the workspace around the agents**: rich Markdown editing, document databases, comments, published pages, several projects on one screen, and app previews that travel over Mew's own connection. The Paseo pages read here describe a file editor, diffs, terminals, and a desktop browser, but none of these.

Mew should therefore describe itself by its documents and multi-project workspace. "Self-hosted" and "works from your phone" describe Paseo equally well.

## Comparison

| Area | Paseo | Mew |
| --- | --- | --- |
| Unit of work | A workspace: one directory with its own agent sessions, terminals, diffs, and browser tabs | A project. [Multi-project mode](../features/appearance-accounts-operations/multi-project-mode.md) shows several side by side |
| Isolation | Chosen when a workspace is created: project directory, new worktree, or existing worktree | Agents share the project folder. The [Git panel](../features/git-history/project-git-work-panel.md) can switch the whole project to an existing worktree |
| Worktree setup | `paseo.json` runs setup and teardown commands; `.worktreeinclude` copies ignored files such as `.env` | None |
| Ports for parallel servers | One port per service, passed in `$PASEO_PORT`, with a TCP check every 3 seconds | None. Command buttons run and detect servers |
| Viewing a service from another device | Public tunnel such as Cloudflare Tunnel or Tailscale Funnel; the daemon does not proxy services | [App preview](../development/app-preview.md) through Mew's own port or Mewlink |
| Agent-to-agent work | Built-in tools, on by default. Subagents appear near the composer and notify the parent when they finish | The helper-agents skill starts helpers in terminals. No session cards or notification |
| Choosing a model for a helper | Agent profiles with "When to use" notes | The agent passes command-line flags |
| Event triggers | Hub, hosted or self-hosted: GitHub, Linear, Slack, Discord, schedules, and webhooks start agents | Schedules only. [Webhooks](../../../docs/configuration/webhooks.md) are outgoing alerts |
| Agents | 11 native integrations and a catalog of 37 or more ACP agents | Nine [runtimes](../../../docs/configuration/agent-runtimes.md) |
| Remote access | SSH, Tailscale, or an end-to-end encrypted relay that is off until enabled | Direct address or [Mewlink](../development/remote-access.md), a WebRTC connection to the host |
| Clients | Native iOS and Android, desktop, web, and CLI | Browser on any device, plus an [iOS hybrid client](../features/appearance-accounts-operations/ios-client.md) |
| Several machines | Connected hosts: an agent on one machine can start work on another | One host per Mew installation |
| Extension | Plugins in every client, a TypeScript SDK, and a CLI | Skills and MCP servers |
| Documents | Not found beyond file editing and previews | Hotview, document databases, comments, graph, and public pages |

## What to adopt

In order of value for the work already planned in Mew:

1. **Show where an agent works and let the user choose.** Paseo asks once, when the workspace is created, and names three options. If Mew moves a session to a worktree by itself, it should say so in the same place and offer the project folder as an equal choice.
2. **Remove only worktrees that Mew created.** Paseo deletes its own worktree after the last workspace using it is archived, and never deletes one it did not create.
3. **Read `.worktreeinclude`.** Paseo and Orca both use this file name and `.gitignore` pattern syntax to copy local files into new worktrees. A separate Mew setting would make users maintain the same list twice.
4. **Give each worktree its own ports.** Two worktrees cannot both run a development server on port 3000. Paseo passes the assigned port and the addresses of sibling services in environment variables.
5. **Do not run setup from an outside pull request.** For a pull request from another repository, Paseo skips setup, terminals, scripts, and teardown until the user runs setup for that workspace. It also skips copying ignored files there.
6. **Report a finished helper to the agent that started it.** In Paseo the parent keeps talking and receives an update when the worker ends. A Mew helper has to be polled. Build this with the run registry in [ADR 0266](../decisions/0266-agent-run-registry-and-orchestration.md) once the helper-agents skill has shown that people use it.
7. **Let users hide alert contents.** One Paseo setting makes the daemon remove previews and paths before a push leaves the machine. Mew's webhook alerts can include agent and project names.

## What not to copy

- **Installing dependencies again in every worktree.** Paseo's documented setup command is `npm ci`. Orca links or clones the existing directories instead, which is the better model for large JavaScript projects.
- **Starting from the remote branch without saying so.** In Paseo, `--base main` resolves to the remote branch first and can omit local commits that were not pushed. Mew users commit to a local `main`, so a Mew worktree must start from the local commit.
- **Public tunnels for previews.** Mew already carries a local app over its own authenticated connection.

## Reported problems, checked against Mew

These are user reports in Paseo's tracker, not reproduced here. The last column comes from reading Mew's code, not from running the case.

| Report | Mew |
| --- | --- |
| [#6189](https://github.com/getpaseo/paseo/issues/6189): a scheduled run is marked successful and archived while Claude's background subagents still run | **Same gap.** A scheduled job ends its session at the end of the first turn (`runScheduledPrompt` in `server/runAgentJob.ts`, `runOnce` in `server/agentAcp.ts`), without checking for background tasks |
| [#3941](https://github.com/getpaseo/paseo/issues/3941): questions from MCP tools are never answered, so calls that need approval are declined silently | **Partly the same.** Mew's ACP client shows sign-in links and rejects every other kind of question (`extMethod` in `server/agentAcp.ts`). What each runtime then tells the user was not checked |
| [#2622](https://github.com/getpaseo/paseo/issues/2622): for up to 180 seconds after the app goes to the background, the "finished" alert can be lost | **Smaller window.** Web Push is held back by default while a Mew window is visible and focused, and a client that stops answering is dropped within about 60 seconds (`server/presence.ts`) |
| [#4402](https://github.com/getpaseo/paseo/issues/4402) (closed): repositories with many worktrees caused scans that lasted minutes | **Avoided.** The file tree and backlinks skip `.worktrees` (`server/tree.ts`, `server/document-backlinks.ts`) |

## Corrections to the Orca and Herdr benchmark

Found on 2026-12-26. The earlier page keeps its original text.

- **Orca does not have to reinstall dependencies for each worktree.** It can link shared directories ([#1029](https://github.com/stablyai/orca/pull/1029), 2026-05-04), clone them on APFS ([#5658](https://github.com/stablyai/orca/pull/5658), 2026-06-18), and read a shared list from `orca.yaml` ([#10459](https://github.com/stablyai/orca/pull/10459), 2026-07-28).
- **Orca also prepares a checkout in advance.** While the create dialog is open, it builds a spare worktree. Its [pull request #17863](https://github.com/stablyai/orca/pull/17863) (2026-09-02) reports that a hit replaces about 9 seconds of work with about 100 ms in a repository of 21,715 files. These are Orca's figures, not ours.
- **Herdr has two products with different status detection.** The [`herdr` terminal app](https://herdr.dev/tui/docs/agents/) still reads the screen for agents such as Claude Code and Codex. [`herdr-core`](https://herdr.dev/core/), which Mew uses, reads no screens: programs report their own status through OSC 7501. The "structural advantage over Herdr" in section 4.2 applies only to the terminal app.
- **Mew's standalone task panel is gone.** [ADR 0183](../decisions/0183-remove-task-panel.md) removed it on 2026-11-17, before that benchmark was written. Board, calendar, and Gantt views now belong to [document databases](../../../docs/guides/database.md).
- **Agents in Mew can now start other agents** through the helper-agents skill ([ADR 0295](../decisions/0295-helper-agents-through-hc.md)). The matrix says none are exposed.

## Sources

Read on 2026-12-26:

- Paseo documentation: [workspaces](https://paseo.sh/docs/workspaces), [Git worktrees](https://paseo.sh/docs/worktrees), [orchestration](https://paseo.sh/docs/orchestration), [Hub](https://paseo.sh/docs/hub), [remote access](https://paseo.sh/docs/server/remote-access), self-hosted web UI, security overview, and [providers](https://paseo.sh/docs/providers).
- Paseo [README and repository](https://github.com/getpaseo/paseo): 28,937 stars, created 2025-10-13, Apache-2.0 according to the README.
- Orca documentation on worktrees and `orca.yaml`, and the pull requests linked above.
- Herdr documentation for [`herdr-core`](https://herdr.dev/core/) and the [terminal app](https://herdr.dev/tui/docs/agents/).
