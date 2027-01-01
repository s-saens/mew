---
title: "Worktree slots for concurrent agent sessions"
description: "ADR 0315 supersedes the original main-first placement rule. This decision gives concurrent or explicitly isolated sessions a reusable Git worktree slot under .worktrees/_pool/. Covers when a session moves, how a slot gets its packages and local files, the install guard, landing on main, recycling, start times against a plain worktree, and known limits. Extends ADR 0054, ADR 0156, ADR 0266, and ADR 0291."
created: "2026-12-26"
updated: "2027-01-02"
status: "accepted"
extendedBy:
  - 0296-automatic-worktree-landing.md
  - 0315-isolate-agent-prompts-by-default.md
  - 0316-worktree-upkeep-without-user-action.md
applicationStatus: "Implemented and tested locally on 2026-12-26; not committed or released."
extends:
  - 0054-internal-worktrees.md
  - 0156-single-main-agent-workflow.md
  - 0266-agent-run-registry-and-orchestration.md
  - 0291-agent-session-grid.md
---

## Context

Agents work directly on `main` ([ADR 0156](0156-single-main-agent-workflow.md)). That stays simple with one session. Two sessions in the same folder can overwrite each other's edits and commit each other's staged files.

A Git worktree per task avoids the collision and adds other work:

1. Git checks out tracked files only. `.env` files and `node_modules` are missing until something copies, links, or installs them.
2. Changes that are not committed in the main folder are missing too.
3. Getting the result back takes a branch, a merge or pull request, and a cleanup.

Preparing worktrees quickly is not specific to Mew. Orca can link shared directories ([#1029](https://github.com/stablyai/orca/pull/1029)), clone them on APFS ([#5658](https://github.com/stablyai/orca/pull/5658)), read a shared list from `orca.yaml` ([#10459](https://github.com/stablyai/orca/pull/10459)), and prepare a spare checkout while its create dialog is open ([#17863](https://github.com/stablyai/orca/pull/17863)). Paseo copies the files named in `.worktreeinclude` and runs a [setup command](https://paseo.sh/docs/worktrees).

## Decision

[ADR 0296](0296-automatic-worktree-landing.md) later made landing automatic and hid slots from normal use.

[ADR 0315](0315-isolate-agent-prompts-by-default.md) supersedes item 1. The original decision was to keep `main` as the default and let the Mew server manage a set of reusable worktrees, called slots (`server/git-worktree-pool.ts`, `/api/git/worktree-pool/*`).

1. **A session starts on `main` unless there is a reason to separate it.** The new-session picker has an **Isolated slot** toggle. It turns itself on while another session is working on `main`, unless `main` has uncommitted changes. When the user sends a message from an idle session on `main` while another one is working there, the panel first moves that session to a slot and takes the conversation along. The session stays on `main` if `main` has uncommitted changes, a landing is running, no slot could be prepared, or the user had already chosen `main` for it.
2. **Slots are reused.** They live at `<main folder>/.worktrees/_pool/slot-<N>`, each with a detached `HEAD`, so no branch appears until the user saves one. A released slot is reset and kept for the next session. Mew creates another one only when none is idle, without a fixed limit. When a slot is released or landed, Mew also deletes idle slots beyond the first two that have been unused for an hour. Slots are created on demand, so the first session in one waits for the checkout.
3. **The server prepares a slot before the agent starts.** It copies untracked `.env` files and the entries of `.worktreeinclude`. For every tracked `package.json` whose packages are installed in the main folder, it also prepares `node_modules`: a copy-on-write clone where the file system supports one, and otherwise a real directory with one link per package. Workspace packages link to the slot's own source, so a check in the slot tests the slot's code.
4. **An install in a slot must not write into the packages of `main`.** Where a slot uses links, Mew's own `npm`, `pnpm`, `yarn`, and `bun` commands come first in the agent's `PATH`, except on native Windows. Before a command that installs or removes packages, they delete the links so that the install builds a private copy, and then run the real command. Mew adds them where it starts the agent process, after the runtime has put its own Node folder first.
5. **Each slot has its own numbers.** Agents and checks receive `MEW_WORKTREE_SLOT`, `MEW_WORKTREE_SLOT_INDEX`, `MEW_WORKTREE_PRIMARY`, `MEW_PORT_OFFSET`, and `MEW_TEST_DB_SCHEMA`. Mew does not change any port or schema itself; the project has to read them.
6. **The server lands the work, without a model.** Holding one lock per repository, it commits only the selected files, sets the others aside, and rebases onto `main`. It then runs the check the user picked on exactly the commit that would land, and moves `main` with a fast-forward. It refuses to start when the slot has an unfinished Git operation, when `main` has uncommitted edits in the same files, or when a copied local file would land. After a conflict or a failed check, `main` is unchanged and the slot keeps every change. The dialog can send the conflicting part or the end of the check's output to the agent.
7. **Overlaps are shown early.** The server compares the changed files of `main` and all active slots through Git and marks files changed in more than one place. While a slot is in use, it watches the slots in use and the main folder, and pushes updates over `/api/presence`.
8. **`mew-edit` offers only `set_session_title` in a slot.** Its file tools write to the main folder.

The screen is described in [Agent session grid](../development/agent-session-grid.md#isolated-worktree-slots).

## Alternatives

- **A worktree for every session.** One rule for everything, but questions, documentation, and single-agent work gain nothing from it and lose sight of uncommitted changes on `main`.
- **Instructions that tell agents to manage worktrees.** Every request pays for them, and they produced inconsistent checkouts before ([ADR 0156](0156-single-main-agent-workflow.md)).
- **A full copy or a new install in each slot.** The safest choice for packages. In this repository it means about 1.7 GB per slot.
- **One link for the whole `node_modules` directory.** The first version did this. Checks in a monorepo then ran the packages of `main`, and a `node_modules/` ignore rule did not cover the link, so an agent could commit it.
- **Containers or overlay mounts.** Stronger separation, but they need software that macOS, Windows, WSL2, and Termux do not all provide.

## Rationale

The gain over a plain worktree is in keeping and landing slots, not in creating them. In a clone of this repository, a reused slot is ready in about 20 ms. A plain worktree with linked packages takes about 500 ms, and a slot's first use takes slightly longer than that. The [work record](../work/adaptive-warm-worktree-pool.md#time-to-a-ready-checkout) has the measurements.

A plain worktree also leaves the rest to the user: picking the files to land, checking the commit that will land, noticing overlaps, and cleaning up.

## Consequences

- A slot starts from the last commit. The picker shows how many uncommitted changes the slot will not contain, and a moved conversation tells the agent that they are missing.
- Every active slot takes disk space and file watchers. The number grows with the number of sessions until free space runs low ([ADR 0316](0316-worktree-upkeep-without-user-action.md)).
- The picker adds `/.worktrees/` to `.gitignore` when the rule is missing. That edit is itself an uncommitted change on `main`, so sessions are not moved automatically until it is committed.
- Linked packages are still the packages of `main`. `npm rebuild`, or any tool that writes into an installed package, changes them for both. Native Windows has no install guard.
- A shell that builds its own `PATH` can put the real package manager first again. Claude Code keeps the order it was started with; other runtimes were not checked.
- `.worktreeinclude` accepts plain paths only. Orca and Paseo also accept `.gitignore` patterns there.
- The dialog offers the project's command buttons as checks. The chosen command runs with the server's rights for up to 120 seconds. Landing requires the `agent`, `git`, and `filesWrite` permissions.
- One lock per repository means that a request for a slot waits while a landing runs its check.
- A running server has to restart to use changes to this code. A frontend build updates only the screen.
