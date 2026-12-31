---
title: "Verified automatic landing for parallel agents"
description: "Defines opt-in verified automatic landing for parallel agents: default isolation on enrolled repositories, server-owned leases and completion receipts, clean candidate checks outside the pool lock, and bounded Head Agent repair."
created: "2026-12-31"
updated: "2026-12-31"
status: accepted
applicationStatus: "Implemented and verified locally across P0–P5 behind per-project enrollment (DATA_DIR/worktree-landing.json) on 2026-12-31. Unenrolled repositories retain existing behavior. Global default cutover, production build, deployment, and server restart remain separate."
related:
  - 0156-single-main-agent-workflow.md
  - 0168-request-build-deploy-authorization.md
  - 0293-adaptive-warm-worktree-pool.md
  - 0296-automatic-worktree-landing.md
  - 0302-agent-teams-orchestration.md
---

## Context

A user should be able to start several agents, close the browser, and return to verified changes on the intended local branch. Routine Git conflicts and failures that only appear after combining changes should resolve without a prompt, even after the original tab closes. The user should decide only questions that affect the requested behavior or require new authority.

The [two design reviews](../work/verified-worktree-landing-plan.md#two-design-reviews) exposed two separate problems. A sweep can land an intermediate team commit while the run awaits approval. A check inside the manual landing lock can delay a new slot and leave it on an old base. Adding a model to the current retry path would leave both problems in place.

## Decision

Give the server responsibility for **when and what to publish**. Give agents responsibility for implementing changes and proposing repairs. Only the server can accept a repair, run the required checks on the combined commit, and advance the target branch.

1. Reserve a reusable slot before the first write-capable request, including the first session. Allow one writer per checkout. Keep the [warm pool](0293-adaptive-warm-worktree-pool.md) and explicit user control over work on the primary checkout.
2. Require a durable completion record from the owning host or team runner. Accept one result per completed unit of work. An approved pipeline or a coordinator with several contributing workers publishes as a unit. A disconnected host, a missing tab, elapsed time, and a commit alone convey no approval.
3. Freeze the source, replay it onto the latest target, then check the resulting commit in a clean, separate environment. Keep checks and model calls outside the repository lock. Serialize the final update and reject stale results.
4. Handle clean merges mechanically. Ask the original worker for a local fix when available. Call a short-lived Head Agent for cross-task failures or unavailable workers. Both return changes for verification. Neither can publish, grant permissions, weaken checks, or bypass an approval.
5. Keep unresolved work recoverable and continue independent jobs. Ask a product question only when the evidence and existing policy cannot resolve a real choice. Show technical limits separately. A successful check covers its declared scope and cannot prove every user intent.

## Alternatives and rationale

| Alternative | Trade-off |
| --- | --- |
| Lock each edited file until its agent finishes | Serializes disjoint edits in large files and misses incompatible changes across files. Use overlap to prioritize checks. |
| Let each agent rebase and run its own checks | Preserves local context but leaves the checked revision ambiguous when another result lands. A closed worker cannot finish repairs. |
| Send every change through a permanent Head Agent | Requires a model call on the clean path and makes unrelated submissions wait for one session. Invoke it only for failures that require judgment. |
| Check every speculative combination from the start | Repeats costly work when earlier jobs change. Start with one authoritative candidate per repository and measure queue delay before adding speculation. |

## Consequences and compatibility

The [implementation plan and verification record](../work/verified-worktree-landing-plan.md) tracks local implementation, tests, and rollout gates. Per-project enrollment in `DATA_DIR/worktree-landing.json` activates this behavior repository by repository; unenrolled repositories keep the primary checkout default in [ADR 0156](0156-single-main-agent-workflow.md) and [ADR 0293](0293-adaptive-warm-worktree-pool.md), the automatic landing rules in [ADR 0296](0296-automatic-worktree-landing.md), and the team fallback rules in [ADR 0302](0302-agent-teams-orchestration.md) until global default cutover. Update their links and scope at cutover.

Slots start from committed content. They can miss unsaved work, and verification consumes extra disk, CPU, and sometimes model budget. A protected job may have to wait for a user edit, unavailable tooling, or an explicit approval. The [request's execution choices](0168-request-build-deploy-authorization.md) still govern build and deployment. Landing is local and grants no push, deployment, or server lifecycle authority.
