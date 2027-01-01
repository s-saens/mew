---
title: "Automatic landing of isolated agent work"
description: "Finished turns in isolated worktree slots land on the primary branch without user action: object-database merges, uncommitted main edits, conflict repair, blocked states, closed tabs, and hidden slot UI."
created: "2026-12-26"
updated: "2027-01-02"
status: "accepted"
applicationStatus: "Implemented and tested locally on 2026-12-26. A running server needs a restart to load it."
extends:
  - 0293-adaptive-warm-worktree-pool.md
extendedBy:
  - 0316-worktree-upkeep-without-user-action.md
---

## Context

[ADR 0293](0293-adaptive-warm-worktree-pool.md) gives concurrent sessions their own worktree slot, but leaves landing to the user. The user had to know which slot held which work, open a dialog, and press **Apply to main**. After the session closed, its slot was reachable only from the new-session picker. Landing also refused whenever `main` had uncommitted changes in one of the same files, which is common in a checkout that people and agents share.

## Decision

The slot is an implementation detail. The server lands finished work on the primary checkout's branch by itself.

1. **When:** after the agent's turn completes and its queue is empty. The agent host's existing completion notice starts the landing, so no browser is needed. A 60-second sweep retries waiting work and catches missed notices. Cancelled and failed turns, pending approvals, and running turns do not land.
2. **What:** the slot's commits, with their messages and authors, plus one commit for uncommitted files, named after the session title. Untracked temporary files and files copied during slot setup stay out.
3. **How:** `server/worktree-slot-landing.ts` merges in Git's object database (`merge-tree`, scratch indexes) before it writes to a checkout. Where `main` has uncommitted edits in a landing file, both are merged and the user's edits stay uncommitted. The primary checkout moves only if every file merges cleanly. The slot then follows `main`.
4. **Conflicts with commits:** Mew asks the slot's agent to rebase and resolve them, at most twice per landing.
5. **Other obstacles:** clashing or staged edits on `main`, an unfinished Git operation, and a primary checkout on another branch leave both sides unchanged. Mew retries until the landing succeeds.
6. **Closed sessions:** closing a tab lands work from a completed turn and frees the slot. Interrupted uncommitted work stays in the slot. A slot without a session lands if it contains only commits.
7. **UI:** slot badges appear only as **Waiting to merge**, when a landing is blocked or a slot lost its session. Slots without a session show it on their project's divider in the grid. The badge opens the existing dialog. Closing a session asks for confirmation only if changes remain after a last landing attempt. The new-session toggle is named **Work separately**.

Landing requires the same `agent`, `git`, and `filesWrite` access as the manual route.

## Alternatives

- **Land uncommitted work as uncommitted edits on `main`:** closest to working on `main` directly, but it mixes the work of several sessions and gives no unit to revert.
- **Rebase inside the slot, as the dialog does:** it moves files on disk, which can overwrite edits if the agent starts another turn.
- **Create merge commits:** simpler to compute, but adds a merge to history for each turn.
- **Ask before each landing:** keeps the bookkeeping that this decision removes.

## Consequences

- A completed turn is treated as finished even if the reply ends with a question, as it is when an agent works on `main`.
- Automatic landing runs no verification command. The dialog still offers one for manual landings.
- Landing commits are created without commit hooks or signing.
- Git earlier than 2.40 lacks `merge-tree --merge-base`. There, work waits for a manual landing.
- Nobody can be asked to resolve a conflict after the session closes, so that work waits behind the badge.
