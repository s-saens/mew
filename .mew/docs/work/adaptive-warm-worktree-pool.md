---
title: "Worktree slots: implementation, measurements, and checks"
description: "Implementation and verification of default prompt isolation under ADR 0315, the worktree slots of ADR 0293, slot capacity on demand, unattended upkeep under ADR 0316, start times against a plain worktree with linked packages, the defects found and fixed on 2026-12-26 with their regression tests, the checks that ran, what was not checked, and the later automatic landing."
created: "2026-12-26"
updated: "2027-01-02"
상위파일: "_work.md"
---

# Worktree slots: implementation, measurements, and checks

This is the work record for [ADR 0293](../decisions/0293-adaptive-warm-worktree-pool.md). The decision explains the behavior and its reasons; [Agent session grid](../development/agent-session-grid.md#isolated-worktree-slots) describes the screen. The work is not committed or released yet.

## Default reservation on submission (2027-01-02)

[ADR 0315](../decisions/0315-isolate-agent-prompts-by-default.md) replaces automatic placement based on another tab's busy indicator. A new or restored conversation waits for pool discovery and an isolated checkout. A failed request preserves the queue. A repeated reservation reuses the account's slot for that tab. Existing automatic landing and verified landing retain separate authorization rules.

Local checks used temporary Git repositories and isolated Chromium sessions. All 50 tests across `git-worktree-pool`, `worktree-auto-land`, `worktree-slot-landing`, and `verified-landing` passed. Three simultaneous writers landed once each with an unrelated local edit intact. Browser checks covered first submission before discovery, a busy session finishing, retries, explicit opt-out, message ordering, and a second project's scoped checkout. Both TypeScript targets passed. Lint completed with warnings.

The expanded browser run reported 17 failures, including the parent task-session test and its three viewport cases. The same failures reproduced on a separate export of commit `1cf71c2b`. The cross-project test also timed out selecting a nested mention in a later run. Waiting for the first menu to close and refocusing the editor allowed the test to complete. Build and deployment were off. The running server and live sessions were left in place.

## Unattended upkeep (2027-01-02)

[ADR 0316](../decisions/0316-worktree-upkeep-without-user-action.md) adds the space check, slot updates before prompts, conflict badges, reservation failures that stop, and the log of resent conversations.

- All tests in `git-worktree-pool`, `worktree-slot-landing`, `worktree-auto-land`, `verified-landing`, `worktree-prompt-sync`, `agentWs`, `agentAcp`, and `agentTranscript` passed, using temporary repositories and stub agents. `worktree-pool-ui` passed in Chromium.
- In a clone of Mew, the update before a prompt took a median of 15 ms for a current slot and 37 ms for a slot one commit behind (15 runs each, WSL2, ext4).
- `agent-runtime-switch-ui` and `history-search-rust` fail. Both also fail on an export of commit `9607da56`.
- Not tested: a disk that is really full, a live agent, macOS, and native Windows. Build and deployment were off, and the running server was not restarted.

## Where the code is

| Part | Files |
| --- | --- |
| Automatic landing | [`server/worktree-auto-land.ts`](../../../server/worktree-auto-land.ts), [`server/worktree-slot-landing.ts`](../../../server/worktree-slot-landing.ts) |
| Slots, setup, install guard, landing from the dialog, recycling | [`server/git-worktree-pool.ts`](../../../server/git-worktree-pool.ts), [`shared/worktree-pool.ts`](../../../shared/worktree-pool.ts) |
| Routes under `/api/git/worktree-pool` | [`server/worktree-pool-routes.ts`](../../../server/worktree-pool-routes.ts), [`src/api/client.ts`](../../../src/api/client.ts) |
| Slot variables and install guard for agent processes, note in a moved conversation | [`server/agentAcp.ts`](../../../server/agentAcp.ts) |
| Live updates while slots are in use | [`server/worktree-pool-watcher.ts`](../../../server/worktree-pool-watcher.ts), [`server/presence.ts`](../../../server/presence.ts), [`src/workspace/workspace-presence.ts`](../../../src/workspace/workspace-presence.ts) |
| Title tool only in slots | [`server/agent-edit-mcp.ts`](../../../server/agent-edit-mcp.ts), [`server/agentWs.ts`](../../../server/agentWs.ts) |
| Toggle, moving a session, badges, slot dialog | [`src/components/AgentPanel.tsx`](../../../src/components/AgentPanel.tsx), [`src/components/agent-session-grid.tsx`](../../../src/components/agent-session-grid.tsx), [`src/components/WorktreeSlotDialog.tsx`](../../../src/components/WorktreeSlotDialog.tsx) |

The screen does not use everything the server offers. The routes that create slots in advance (`/warm`), delete idle ones on request (`/prune`), and summarize files for several agents (`/brief`) have no caller yet, and neither does `formatDiffReviewPrompt`.

## Number of slots

Active slots have no fixed limit. The first version stopped at four and saved that number in the pool file; a saved four now counts as no limit, while other saved limits still apply. Creating slots in advance stops at four idle ones. Every active slot takes disk space and file watchers.

## Time to a ready checkout

[`server/worktree-pool-benchmark.ts`](../../../server/worktree-pool-benchmark.ts) compares three ways to give an agent a checkout with its `.env` file and 350 installed packages. The plain worktree uses `git worktree add` and one link to `node_modules`, which is what a user or another tool can do without Mew.

```bash
node server/worktree-pool-benchmark.ts               # generated repository
node server/worktree-pool-benchmark.ts <repository>  # clone of a real one
```

| Repository | Plain worktree with linked packages | First use of a slot | Reused slot |
| --- | --- | --- | --- |
| Generated, 1,003 files | 92–112 ms | 122–149 ms | 13–22 ms |
| Clone of Mew, 3,855 files | 482–530 ms | 514–559 ms | 18–22 ms |

Each range covers the medians of three to five runs with 15 repetitions each, measured on 2026-12-26 on WSL2 (Linux 6.18, ext4, 12 CPUs) with Node.js 24.16.0 while other work was running.

- Reuse saves the checkout: about 0.1 seconds in the small repository and half a second in Mew's.
- The first use of a slot is slightly slower than a plain worktree, because it links each package separately.
- The figures leave out the agent's own start and everything after it.

Earlier versions of this record compared against a worktree with a full copy of `node_modules` and presented that as Orca's method. Orca can link or clone those directories, so that comparison was wrong. The former token savings came from assumed prompt sizes, not from measured sessions, and are gone as well.

## Defects found and fixed

A review on 2026-12-26 reproduced the defects below. Each has a regression test in [`server/git-worktree-pool.test.ts`](../../../server/git-worktree-pool.test.ts).

| Before | Test |
| --- | --- |
| In a monorepo, a check in the slot ran the packages of `main`, so a broken change passed and landed | a slot in a monorepo runs its own workspace packages |
| Landing some of the files deleted the unselected ones from the slot, with no copy left | landing selected files … keeps every unselected change in the slot |
| When `main` had moved on, landing with unselected files failed and lost them | an unselected change that conflicts with main stops the landing before anything moves |
| A squash landing also committed what the user had staged on `main` | landing leaves the user's staged work on main alone … |
| The `node_modules` link could be committed and landed, which replaced the packages of `main` with a link to itself | … and never lands the slot's bootstrap copies |
| A session moved to a slot although `main` had uncommitted changes that the slot did not contain | work stays on main while main has uncommitted changes a slot would not contain |
| A server that died during a check kept the unselected files hidden | a landing killed during its check gives the unselected files back |
| A conflict that the agent had resolved in the slot came back at the next landing | a conflict the agent resolves in the slot lands once … |
| Agents found the real `npm` before the install guard, because runtimes put their own Node folder first in `PATH` | an agent in a slot finds the install guard before the Node folder … |

## Checks

These ran on 2026-12-26 on WSL2, in a copy of the working tree.

- `server/git-worktree-pool.test.ts`: 16 tests pass. They use temporary repositories and a stub agent.
- `server/worktree-pool-ui.test.ts`: passes in Chromium once `src/components/AgentPanel.tsx` imports `Xmark`. Another change was editing that file and had not added the import yet.
- 70 of the 72 agent test files pass. `server/agentWs.test.ts` and `server/mewcat-assistant-ws.test.ts` each fail one test, which also fails on `main` without this work.
- `oxlint` on the changed server files and the documentation checks report nothing.
- `tsc -b` reports six errors, all in the same unfinished `AgentPanel.tsx`.

## Not checked

- Slots that use copy-on-write clones (APFS, Btrfs, XFS), macOS, and native Windows.
- `pnpm`, `yarn`, and `bun` in a slot. With npm 11.13.0, commands that install or remove packages left the packages of `main` unchanged even without the guard. `npm rebuild` changed them, and the guard does not intercept it.
- The order of `PATH` inside runtimes other than Claude Code. Claude Code passes its own `PATH` on to its commands.
- Four agents working at the same time for hours, and repositories much larger than this one.

## Automatic landing (2026-12-26)

Purpose: remove slot bookkeeping from the user, as decided in [ADR 0296](../decisions/0296-automatic-worktree-landing.md).

- `node --test server/worktree-slot-landing.test.ts` passed 6/6 and `server/worktree-auto-land.test.ts` passed 3/3, using temporary repositories and a stand-in agent host.
- `server/git-worktree-pool.test.ts` passed 15/15, `server/agent-tab-state.test.ts` passed 4/4, and `server/worktree-pool-ui.test.ts` passed at 1100px and 390px.
- Three real slots were landed in a throwaway clone that included the primary checkout's uncommitted edits. One landed in 226 ms. Two were refused because of real conflicts, in 76 ms and 356 ms.
- Slots without a session on the project divider, the close confirmation, and slot reuse after reopening were added later the same day. The 29 server tests passed. The pool UI test and the project grid test passed at 1100px and 390px in an isolated copy, because Tab view was being removed from the same file at the time: the copy added one missing import and left out the grid test's Tab view step.
- Not tested with a live agent or a running server.
