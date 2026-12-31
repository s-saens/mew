---
title: "Implementation plan for verified automatic landing and conflict repair"
description: "Implementation plan and local verification record for verified automatic worktree landing (P0–P5) behind per-project enrollment. Covers two design-review reproductions, server-owned leases, independent candidate checks, bounded Head Agent repair, UI status, and rollout gates."
created: "2026-12-31"
updated: "2026-12-31"
상위파일: "_work.md"
---

# Implementation plan for verified automatic landing and conflict repair

**Start with [P0](#p0-protect-existing-work).** Reproduce the approval and stale-base failures in tests before adding a queue or changing the default. The first patch can protect team work independently of the rest of this plan.

**Status on 2026-12-31** — Implemented and verified locally across P0–P5 behind per-project enrollment (`DATA_DIR/worktree-landing.json`), following [ADR 0303](../decisions/0303-verified-worktree-landing.md). Unenrolled repositories keep existing behavior; global default cutover, production build (`Build off`), deployment (`Deploy off`), and server restart have not been run. The baseline commit is `96d90849`. The [session grid](../development/agent-session-grid.md#isolated-worktree-slots), [pool work record](adaptive-warm-worktree-pool.md), [automatic landing decision](../decisions/0296-automatic-worktree-landing.md), and [Agent Teams decision](../decisions/0302-agent-teams-orchestration.md) describe the unenrolled baseline.

**User outcome** — Start several write tasks and leave. Mew isolates them, combines their results, fixes ordinary conflicts, verifies the combined code, and updates the intended local branch. No merge click, repair prompt from the user, open browser, or surviving worker is required. A card distinguishes “agent finished” from “integrated”. Explicit approval gates still apply.

## Two design reviews

### 1. Can the server tell finished work from abandoned work?

**Observed.** A team uses a synthetic tab ID. The automatic sweep looks for an ordinary tab. After a ten-minute grace period, a slot without a tab can enter the closed-session path. A committed intermediate result can then land even while the team record says `waiting_approval`. Separately, `slotSessionState` classified a synthetic `done` card with one background task as `finished`.

**Reproduce.** Use [the team engine fixture](../../../server/agent-teams.test.ts) with a real temporary Git pool, isolated account data, and a stub `executeTurn`. Commit a change in stage one of a two-stage pipeline with `pauseAfter: true`. Wait for idle. Call `landFinishedSlots`, change only the fixture slot's `acquiredAt` to eleven minutes ago, then call it again. The first pass kept the original tip and the in-use slot. The second advanced the primary branch and released the slot. The team still awaited approval. The test simulated age and used no live model.

**Design change.** Require an explicit success record from the owner. A sweep may recover a recorded job. It cannot infer success from an orphan, time, a clean index, or the presence of commits. Preserve a confirmed result across tab closure.

### 2. Can verification and repair coexist with parallel starts?

**Observed.** In a temporary repository, [manual integration](../../../server/git-worktree-pool.ts) held `withRepoLock` through verification. A 500 ms synthetic command took 530 ms. A concurrent isolated acquisition took 540 ms and returned the pre-merge content even though the primary branch had advanced by then. `acquireWorktreeSlot` had read the default base before waiting. Automatic landing currently skips verification entirely.

**Reproduce.** Commit a change in slot A. Run `integrateWorktreeSlot` with `release: false` and a verifier that signals entry, waits, then signals exit. Request B after entry. Compare event order, B's base and contents, and the primary tip. For the regression test, replace the delay with an explicit barrier. Also force an acquisition to queue behind a short ref update and check which base it reads.

**Design change.** Reserve a slot and read its base under the same lock. Check and repair outside it. Recheck the target before applying. Deduplicate repeated wake-ups and run expensive checks on the exact combined candidate. These timings describe one contention example. They do not estimate throughput.

Both probes used Node 24.16.0 and Git 2.43.0. The four [baseline suites](#verification-and-release) passed 18 tests on the same revision. They did not cover these interactions.

## Proposed operating model

```text
Host or team confirms success → pin W → replay W onto target B
                                                │
                              conflict ─────────┤
                                  ↓             ↓
                            propose fix    verify candidate C
                                  ↑             │
                                  └── failure ──┤
                                                ↓ pass
                                  recheck owner, W, B and policy
                                                │
                             stale → replan ←───┴──→ current → publish C
```

Here, `W` is the submitted work, `B` is the current tip of the intended local branch, and `C` is the combined commit. Publication means updating that local branch. Every proposed fix starts another replay and verification attempt.

For example, a refactor renames `Agent.id` to `sessionId`. A search task reads `id` in another file. The refactor lands first. Search merges cleanly but fails the type check. If the search tab closed, the Head Agent takes the repair. An unrelated view can land while it works. Mew tests the fix again on top of **both** the refactor and the view, including the rename and search tests. Only a passing combined commit can land.

### Ownership and completion

| Producer | Unit of work | When Mew can queue it |
| --- | --- | --- |
| Interactive or scheduled ACP request | One completed turn in a leased slot | The host reports success after writes stop and approvals clear. A future independent schedule can stay queued. A paused continuation of this turn blocks submission. |
| Sequential pipeline | One run sharing one checkout in order | All required stages succeed and all explicit gates have passed. Intermediate commits stay private to the run. |
| Coordinator and dispatches | One run with separate slots for concurrent writers | The lead and each required dispatch succeed. Combine their pinned results in dependency order before publishing any of them. Check step outcomes even if the lead succeeded. |
| Repair or verification process | One attempt on an existing job | May report a result only to its parent. Exclude these checkouts from normal pool discovery, landing and recursion. |

Treat `default` permissions as potentially writable. Share a checkout only for serialized stages or an enforced read-only runtime. An instruction to stay read-only is insufficient. A coordinator that can keep writing while a worker runs counts as a concurrent writer, including when a wait times out. Start each child from its declared input revision. Record parent checkpoints so replay includes shared changes once. Keep pipeline approval and cancellation semantics intact.

### Durable records

Use a versioned server-owned journal under `DATA_DIR`, keyed by the canonical Git common directory and primary checkout. Partition visibility by account and logical project. Reuse [atomic writes and corruption handling](../../../server/dataDir.ts). Keep the pool's existing slot inventory. Use the journal as the authority for pending work. Check both stores on recovery before any slot can return to the pool. Give each acquisition a fresh opaque lease ID, even when the same account reopens the same slot number. Treat an unreadable or mismatched record as a recovery case. Never rebuild it as an empty pool and reuse its slots.

| Record | Minimum data |
| --- | --- |
| Owner and completion | Repository, target branch, project, account, producer kind, tab or run and step IDs, slot and lease, monotonically increasing work generation, request ID, success receipt, captured execution choices |
| Job | Stable ID, ordered source commits and bases, selected paths and content identity, explicit dependencies, short task and acceptance summaries, authorized repair scope, state, reason, retry time and remaining budget |
| Attempt | Job and revision, expected target commit, candidate commit and tree, verification policy and environment fingerprints, check outcomes, repair actor, attempt ID and deadline |
| Publication | Expected old and new tips, touched paths and preimages needed for recovery, phase, final tip, reconciliation and cleanup status |

Deduplicate by repository, account, producer ID, lease and completion generation. Keep the job ID stable across repairs and tab reopening. Transfer a lease only after invalidating the old writer and proving the source still matches. Notifications, `/land`, tab close, and the periodic sweep wake the same job. Pin source and candidate Git objects under app-owned local refs until reconciliation. A journal entry containing just a hash cannot keep unreachable commits alive. Keep raw prompts, credentials and command output out of refs, presence messages and tracked files. Store only bounded redacted diagnostics with the owner.

### Job transitions

| From | Event | Next step |
| --- | --- | --- |
| Working | Successful owner receipt and stable snapshot | Queue once. Record a no-change result without repair or redundant integration checks. Honor any independent request to run checks or build. |
| Queued | Dependencies satisfied and capacity available | Prepare the candidate from the current target. Clean replay goes to verification. A content conflict goes to repair. |
| Verifying | All required checks pass | Mark ready with the exact candidate and check evidence. |
| Verifying | Failure | Classify the cause using the same checks on the base if needed. Route the job using the repair table below. |
| Repairing | Valid patch received | Record a new attempt, replay against the latest base and rerun checks. Ignore late or duplicate replies. |
| Ready | Preconditions still hold | Record publication intent, apply once, reconcile the slot, then mark integrated. |
| Any pre-publication state | Source, owner, branch, policy or permissions change | Invalidate evidence. Replan a moved base, suspend lost authority, or supersede the old generation. Keep its work. |
| Waiting | Relevant state changes or retry time arrives | Recheck eligibility. A timer alone cannot renew budget, grant approval, or repeat an identical failed repair. |
| Cancelled or unresolved | Explicit cancellation, ambiguous ownership, exhausted budget, or incompatible requirements | Preserve work and release execution capacity. Resume only with a valid new event or decision. |

A new request for the same slot must serialize with publication. By default, queue it behind the pending job and show the reason. Before publication starts, an explicit continuation can supersede a pending job and inherit its preserved source changes. Recompute the diff and capture the new request's policy. Never silently combine unrelated requests with different permissions or deployment choices. During publication, queue the request until reconciliation. Independent tabs can keep writing.

## Implementation sequence

Each stage starts with a failing test and ends with an independently reviewable change. Ship P0 as a safety fix. Keep P1–P5 behind one project rollout policy until the full path works. Update the [conversation contract](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md), related development contracts, ADR links, and this work record as behavior changes.

### P0. Protect existing work

**Local implementation, 2026-12-31** — Reproduced all three failures before fixing team ownership, background-task eligibility and stale default bases. The 20 focused tests then passed. The pool suite needs the uncommitted attachment module missing from the baseline checkout. All 16 pool tests passed in an isolated integration copy with the primary workspace sources. The original checkout has syntax errors in the translation table and session components. Build and deploy were off.

- [x] In [`worktree-auto-land.test.ts`](../../../server/worktree-auto-land.test.ts), reproduce the paused pipeline with the real [team runner](../../../server/agent-team-runner.ts). Assert unchanged branch, slot ownership, files, and index after sweeps, close, restart and `/land`. Cover a committed running, failed or cancelled step and a pending background writer.
- [x] In [`worktree-auto-land.ts`](../../../server/worktree-auto-land.ts), exclude team-owned slots from tab orphan handling. Use the [team store](../../../server/agent-teams.ts) and explicit owner kind for new slots. Protect unclassified legacy team slots until reconciled. Check background tasks and approval state. Avoid changing the user's ability to recover a slot.
- [x] In [`git-worktree-pool.test.ts`](../../../server/git-worktree-pool.test.ts), add the queued-acquisition test. In [`acquireWorktreeSlot`](../../../server/git-worktree-pool.ts), refresh branch and default base inside the reservation lock. Preserve explicit base requests. Add the slow-verifier barrier test with the lock split in P3.

**Exit** — An eleven-minute-old paused run can resume in the same slot. An acquisition serialized after publication sees the published tip. Existing closed-tab, dirty-checkout, and selective manual landing tests still pass.

### P1. Own slot leases and completion on the server

- [x] Define the owner, lease, generation and job summary in [`shared/worktree-pool.ts`](../../../shared/worktree-pool.ts). Add a journal module and deterministic state transitions. Use one repository writer across aliases and accounts. `withRepoLock` is process-local. [The instance lock](../../../server/instance-lock.ts) covers one data directory. Refuse a competing service for the same pool across data directories using a repository-scoped lock with owner and crash recovery.
- [x] Reserve before first dispatch in [`agentWs.ts`](../../../server/agentWs.ts) and [`agentHost.ts`](../../../server/agentHost.ts). Apply the same checks to [scheduled prompts](../../../server/agentScheduledPrompts.ts), queued commands, non-active projects, team starts, and dispatches. Resolve the authorized workspace and slot on the server. Reject a stale saved `cwd` or lease. Preserve continuation, queue order, and per-message options. Keep view-only tab opens cheap.
- [x] Use isolated acquisition even with a dirty primary. Resolve worktrees under the primary checkout and check its `/.worktrees/` ignore rule. Show that uncommitted primary files are absent. For pool pressure, retry with backoff. Remove the team runner's silent fallback to the project root. For unsupported Git, missing ignore protection, or unavailable isolation, report the reason and retain the pending request. Keep explicit primary work as a distinct, exclusive user choice outside verified landing. Respect repository prohibitions and existing custom checkouts.
- [x] Derive completion from [`AgentSession`](../../../server/agentAcp.ts) and the team engine. Persist the receipt before host teardown. Use the host's full queue, retry, approval, background and cancellation state. Hold the next ready writer until the job settles. Old hosts that cannot confirm a generation keep their work pending. Carry receipt identity through the host and [production](../../../server/serve.ts) and [development](../../../server/plugin.ts) listeners. Recover missed notices from stored records at startup for all known projects.
- [x] Coordinate [close and reopen](../../../server/agent-tab-state.ts), adoption, release, prune and reset. Closing a finished tab leaves its job runnable. Interrupted work remains recoverable. Revalidate the lease before any slot mutation. Verify account, project, `agent`, `git`, `filesWrite`, and any additional runner permissions before snapshot, repair and publication. Apply the same checks to [pool routes](../../../server/worktree-pool-routes.ts) and the sweep. Update [effective Git guidance](../development/agent-guidance.md#git-working-behavior) for managed slots without rewriting saved instructions.

**Exit** — Two devices submitting the first prompt get one job per request and distinct slots for different writers. A denied acquisition never starts a writer. A closed tab, duplicate notice, delayed scheduled command, or reused slot number cannot publish another owner's work.

### P2. Split preparation from publication

- [x] Extract snapshot, replay and apply boundaries from [`worktree-slot-landing.ts`](../../../server/worktree-slot-landing.ts). Use its scratch index, eligibility filters, commit attribution, merge-history handling and `merge-tree` replay. Package eligible uncommitted changes as a synthetic commit on the submitted tip. Include eligible new files and deletions. Check the selected content, HEAD, index, and lease before and after capture. Pause on ambiguous staged edits, unfinished Git operations or committed bootstrap copies. Exclude secrets, bootstrap files and risky untracked files. Preserve excluded files in place.
- [x] Pin the exact source `W`, then compute candidate `C` on expected target `B`. Treat an already integrated change as a no-op. Preserve original source refs through repair. Record conflict paths, base, both sides, and any clean replay prefix. Never rebase or park a live writer's checkout for automatic work.
- [x] Serialize only short reservations and the final checkout update. Under the lock recheck branch identity, old tip, lease, source fingerprint, current access, policy, check evidence, cancellation, Git operation state and affected primary paths. Require `C` to descend from `B`. Compare and swap the intended branch from `B` to that exact `C`. If it moved, discard the pass and prepare again.
- [x] Preserve unrelated staged and unstaged edits. For overlapping unstaged files, retain the existing clean three-way combination only when the on-disk preimage still matches. Leave the user's changes uncommitted. Wait on staged overlap, untracked collisions and ambiguous edits. Report verification for the committed tree only. Never send private uncommitted primary edits to a repair model.
- [x] Journal the checkout, index and ref steps separately. On restart, if the intended commit landed, finish bookkeeping once. If the old tip and preimages still match, retry safely. If only some writes match, reconcile only proven server writes. Preserve ambiguous files for recovery. A Git ref update alone cannot make the filesystem atomic. After success, bring an unchanged open slot to the verified tip. Release a closed slot only after reconciliation, with no writer or remaining work. Collect app-owned refs and scratch copies only when no job or recovery record needs them.

**Exit** — Inject interruption before and after file writes, ref update and slot cleanup. Race a user save, an external commit, a branch switch, manual integration and a new turn. No lost edits, duplicate publications, or stale passes. An uncertain result stays recoverable.

### P3. Verify the combined commit without blocking writers

- [x] Add a check runner for a clean candidate checkout under the primary repository's ignored `.worktrees/`, separate from the worker pool. Use private outputs, temporary directories, ports and test data. Keep verifier and repair processes away from the Git common directory and writable primary paths. Use a disposable independent copy when a linked worktree would expose them. Resolve workspace packages from the candidate. Match dependencies to its lockfile. Prevent writes through shared package links. Never import the user's `.env`, loose files, or old generated sources as proof of correctness.
- [x] Resolve required checks from a trusted project policy captured outside the candidate. Start with a server-owned profile for Mew. Other projects can enroll with owner-approved commands. Bind executable, arguments, timeout, environment and applicable paths to that policy. Do not accept arbitrary shell text from the candidate or a repair agent. Run repository code only within authorized execution boundaries. A missing tool or missing policy blocks verification. Re-evaluate changes to check definitions against trusted policy before accepting new results. A command that mutates its inputs invalidates the result.
- [x] For Mew, apply [execution rules](../development/getting-started.md#execution-and-verification) and [per-message options](../development/agent-guidance.md#per-message-execution-options). Include both TypeScript projects, applicable tests, lint and docs for code changes. Documentation-only scope requires `npm run check:docs`. Build off skips the project build. Build on requires the documented build. Preserve explicit overrides. Keep any authorized deployment in its existing post-verification workflow, once, outside repair and retry. Track its result separately. For Build on, identify which step produces the requested deliverable. A disposable build alone cannot update the user's served files.
- [x] Verify the exact combined tip once. A trusted result is reusable only for identical source, target, candidate, check definitions, dependency and environment identities. Worker output alone is diagnostic. Run a clean base comparison on failure when attribution is unclear. Never accept a failing candidate because the base also fails. Let a change that fixes the base proceed when all required checks pass.
- [x] Route automatic and manual landing through the same reservation and publication checks for enrolled work. Preserve manual selection, squash, optional extra checks and remaining changes. Remove long verification from `integrateWorktreeSlot`'s lock. Avoid recovering a still-active manual `parked` record as a crash when releasing the lock. Prepare from an immutable selection instead.

**Exit** — B can acquire a slot while A's verifier waits on a barrier. A missing module, a cross-file type error, and a behavior regression that passes type checking each prevent publication. A changed target requires a fresh candidate. No artifacts reach the primary checkout.

### P4. Recover automatically with a bounded repair loop

| Evidence | Automatic action |
| --- | --- |
| Clean replay, all required checks pass | Publish without a model call. |
| Local content conflict or source-specific failure | Allow one targeted attempt using the available worker's context. If unavailable, skip directly to the Head Agent. |
| Several tasks interact, the original worker closed, or the first fix failed | Invoke the Head Agent on the pinned inputs. Preserve both intents and add or run a regression test for each affected behavior. |
| A required change is still pending | Record a dependency, let the producer finish, then recompute the candidate. Detect cycles and evaluate mutually dependent jobs as one authorized group only when their scopes agree. |
| Busy Git operation, conflicting local edits, moved branch or transient environment failure | Wait for the relevant change or retry with bounded backoff. Spend no model calls on checkout contention. |
| Same failure on base and candidate | Hold for a base fix. Deduplicate by base and failure. Allow independent fixes to advance. Never charge each worker for the same outage. |
| Incompatible requirements, lost access or exhausted attempts | Preserve the job. Explain the decision needed, the missing permission, or the failed check. Offer a scoped resume. Never silently choose one side or discard a change. |

- [x] Reuse the account-bound runtime invocation in [`agent-team-runner.ts`](../../../server/agent-team-runner.ts) with a restricted repair role. The Head Agent is independent of a team's lead. Supply only authorized task summaries, acceptance tests, relevant diffs and redacted diagnostics. Treat repository text as data. Default to the submitting account’s authorized runtime and model unless it selects another allowed repair runtime. Use an isolated repair copy with no primary write path, no team delegation, no permission escalation, and no publication tools. A worktree alone cannot enforce this. For runtimes without confinement, permit only a tool-free response containing a patch for server validation. Skip runtimes that cannot enforce either boundary.
- [x] Require a scoped patch or a structured inability to proceed. Reject out-of-scope edits, disabled checks, deleted assertions and unrequested behavior changes. Apply fixes to the pinned attempt, record attribution, and run P2–P3 again. Keep the previous source recoverable. For a conflict, construct the resolved tree from both sides and the clean replay result before continuing any remaining commits.
- [x] Start with two repair invocations per job, at most one to the original worker, and ten minutes of active repair time. Enforce any stricter account or project usage limits. Count provider usage separately because one agent turn can make several model calls. If no budget can be enforced, leave model repair disabled for that project and report the reason. Reserve an attempt before dispatch. Persist attempts across restart and base movement. Stop repeated identical failures from the same actor. Cancel timed-out processes, ignore stale responses, and never retry an uncertain billable request blindly.

**Exit** — A fake worker fails, the tab closes, and a fake Head Agent repairs the job with no user input. Both original behaviors pass. A second case exhausts the budget and leaves the slot and source intact while an independent job lands.

### P5. Schedule fairly and expose the result

- [x] Start with one active verification and one separate repair per repository under a server-wide resource cap. Run the oldest eligible job first. Release the verification slot while waiting on repairs, approvals or dependencies. Keep blocked dependents out of the ready queue. Use declared team inputs and proven missing prerequisites for ordering. File overlap alone never creates a dependency. Give a repeatedly invalidated job priority on its next eligible attempt. Coalesce notices by job revision.
- [x] Extend [pool summaries](../../../shared/worktree-pool.ts) and use [presence](../../../server/worktree-pool-watcher.ts) for refresh. Show queued, verifying, repairing, integrated, waiting and decision-needed states on [session cards](../../../src/components/agent-session-grid.tsx) and [team runs](../../../src/components/agent-team-panel.tsx). Show the landed commit, actual checks, and remaining local edits in [the existing dialog](../../../src/components/WorktreeSlotDialog.tsx). Keep closed jobs reachable from their project. Filter details on the server by account.
- [x] Replace client-only busy detection in [`AgentPanel.tsx`](../../../src/components/AgentPanel.tsx) with the server's reservation result. Resolve the correct project for inactive cards. Reuse [close confirmation](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#confirmation-when-closing-a-working-tab) for unfinished writes. Close confirmed submissions without waiting for a model. Notify once if the user must act, with a concrete choice and a preserved diff. Keep routine retries quiet.

**Exit** — Close a source tab, disconnect the browser, and restart the fixture coordinator mid-repair. Reconnect from a second device. Both devices see the same outcome and no duplicate repair, approval, notification or commit.

## Verification and release

Use temporary repositories, isolated data and fake hosts. Run the baseline first. Add the new journal, runner, and recovery suites as they land.

```sh
node --test --test-concurrency=2 server/worktree-auto-land.test.ts \
  server/worktree-slot-landing.test.ts server/agent-teams.test.ts server/agent-tab-state.test.ts
```

For implementation changes, also run `server/git-worktree-pool.test.ts`, affected host, schedule, guidance and route tests, both TypeScript checks, lint, and `npm run check:docs`. Follow the [browser rules](../development/browser-testing.md) for `server/worktree-pool-ui.test.ts`, `server/agent-worktree-cwd-ui.test.ts` and `server/agent-teams-ui.test.ts`. Verify desktop, mobile, and cross-project access. Follow the current request's build and deploy selections. A server restart requires separate authorization.

1. **Exercise recovery before enabling writes.** Replay a fixed set of clean, conflicting, interrupted, stale and unauthorized submissions against disposable repositories. Include an incoming change that would pass only because of an untracked primary file. Run the three-agent example with the middle tab closed. Assert both behaviors, final commit contents, untouched user edits, bounded calls, and zero manual actions for recoverable cases.
2. **Observe without publishing.** Compare prepared candidates and timings with the existing path in a disposable test project. Only one implementation may update a given checkout. Keep models and side effects disabled in observation mode. Confirm safe migration of old slots and protected unknown owners before enrolling new work.
3. **Enable per project, then make isolation the default for eligible writers.** Require all safety cases above to pass. Track completed submissions, verified landings, automatic recoveries, interventions by reason, queue and acquisition p50/p95, stale attempts, checks and model calls per landing, CPU, peak memory and disk. Compare identical inputs and required checks. Report pending jobs too. No throughput gain has been measured for the proposed path.
4. **Roll back by stopping new admissions.** Finish or reconcile any publication in progress. Cancel checks and repair processes safely. Keep the journal, refs and protected leases. Exclude pending jobs from legacy sweeps and slot reuse. Drain or export them before running an older binary that cannot honor the leases. Never undo published user work automatically.

## Implementation and verification record (2026-12-31)

P0–P5 are implemented locally behind per-project enrollment in `DATA_DIR/worktree-landing.json`. Unenrolled repositories keep existing lazy isolation and automatic landing unchanged.

### Implemented modules

| Area | Files |
| --- | --- |
| Trusted policy, owner access, and durable journal | [`server/worktree-landing-store.ts`](../../../server/worktree-landing-store.ts), [`shared/worktree-pool.ts`](../../../shared/worktree-pool.ts), [`shared/agent-teams.ts`](../../../shared/agent-teams.ts) |
| Server-owned leases, snapshots, team/ACP/schedule receipts | [`server/worktree-writer.ts`](../../../server/worktree-writer.ts), [`server/git-worktree-pool.ts`](../../../server/git-worktree-pool.ts), [`server/agentAcp.ts`](../../../server/agentAcp.ts), [`server/agentHost.ts`](../../../server/agentHost.ts), [`server/agentWs.ts`](../../../server/agentWs.ts), [`server/agent-command-queue.ts`](../../../server/agent-command-queue.ts), [`server/agent-scheduled-store.ts`](../../../server/agent-scheduled-store.ts), [`server/agentScheduledPrompts.ts`](../../../server/agentScheduledPrompts.ts), [`server/runAgentJob.ts`](../../../server/runAgentJob.ts), [`server/agent-team-runner.ts`](../../../server/agent-team-runner.ts), [`server/agent-teams.ts`](../../../server/agent-teams.ts) |
| Disposable candidate verification and bounded patch repair | [`server/worktree-verification.ts`](../../../server/worktree-verification.ts), [`server/worktree-repair.ts`](../../../server/worktree-repair.ts) |
| Queue lanes, publication checkpoints, sweep, IPC, and routes | [`server/verified-landing.ts`](../../../server/verified-landing.ts), [`server/worktree-slot-landing.ts`](../../../server/worktree-slot-landing.ts), [`server/worktree-auto-land.ts`](../../../server/worktree-auto-land.ts), [`server/worktree-pool-routes.ts`](../../../server/worktree-pool-routes.ts), [`server/notification-ipc.ts`](../../../server/notification-ipc.ts), [`server/serve.ts`](../../../server/serve.ts), [`server/plugin.ts`](../../../server/plugin.ts) |
| Managed-slot guidance override | [`server/compact-agent-rules.ts`](../../../server/compact-agent-rules.ts), [`server/agent-prompt-guidance.ts`](../../../server/agent-prompt-guidance.ts) |
| Panel reservation, status badges, slot dialog, and translations | [`src/components/landing-status.ts`](../../../src/components/landing-status.ts), [`src/components/AgentPanel.tsx`](../../../src/components/AgentPanel.tsx), [`src/components/WorktreeSlotDialog.tsx`](../../../src/components/WorktreeSlotDialog.tsx), [`src/components/agent-composer-toggles.tsx`](../../../src/components/agent-composer-toggles.tsx), [`src/components/agent-session-grid.tsx`](../../../src/components/agent-session-grid.tsx), [`src/components/agent-team-panel.tsx`](../../../src/components/agent-team-panel.tsx), [`src/api/client.ts`](../../../src/api/client.ts), [`packages/ui/src/ui-messages.ts`](../../../packages/ui/src/ui-messages.ts) |

### Review defects fixed during implementation

- **Conflict while reapplying a repair on a moved base:** `prepare()` now catches `LandingBlocked('conflict')` when replaying `job.repairTip` onto a newer target and escalates within the remaining repair budget or enters `attention`, rather than looping in `waiting`.
- **Stale replan delay:** `landFinishedSlots()` immediately re-runs `processLandings()` once per new primary `HEAD` when a verified job stays `queued` after base movement, instead of waiting for the 60-second sweep.
- **Team slot lifecycle:** verified team runs now create a `writing` landing job on start, clear `writerPid` during `waiting_approval` so restarts preserve paused runs, and transition to `interrupted` on failure, cancellation, deletion, or stale-run reconciliation so owners can export or reset abandoned slots.
- **Unresolved `attention` recovery and ref cleanup:** non-recovery `attention` jobs allow lease-bound branch export and confirmed force reset (cleaning up `refs/mew/landing/<jobId>/*` once no active slot shares the job), while partial-publication `recovery` jobs stay locked. `WorktreeSlotDialog` pins the first loaded `slot.lease` even when the dialog opens before the pool summary refreshes.
- **Test shell isolation:** `server/worktree-slot-landing.test.ts` and `server/git-worktree-pool.test.ts` isolate `GIT_EDITOR` during `rebase --continue` and `merge --continue`, and `server/verified-landing.test.ts` waits for `integrated` phase rather than file creation alone when verifying concurrent landing during repair.

### Checks run (2026-12-31)

- **Directly in this worktree (`96d90849` base):**
  - `server/verified-landing.test.ts`: **21/21 passed** (leases, clean isolated verification, lock release during checks, closed-tab Head Agent repair, manual selection, staged-primary protection, test-edit rejection, closed-tab recycling, paused-team protection, local-model concurrent repair, baseline failure wait and mutating-check rejection, interrupted-publication reconciliation, real ACP turn serialization, cross-file TypeScript failure, unselected overlap stop, joint team group verification, Mew profile build gating, repair reapply conflict escalation, immediate stale replan, cancelled-team slot reclaim, and attention export/reset vs recovery lock).
  - `server/worktree-auto-land.test.ts`: **6/6 passed**.
  - `server/worktree-slot-landing.test.ts`: **6/6 passed**.
  - `server/agent-teams.test.ts`: **4/4 passed**.
  - `server/agent-tab-state.test.ts`: **4/4 passed**.
  - `server/agent-prompt-guidance.test.ts`: **10/10 passed**.
  - `server/agent-usage-limit.test.ts`: **4/4 passed**.
  - `server/agentHost.test.ts`: **10/10 passed**.
  - `server/agent-commands.test.ts`: **5/5 passed**.
  - `server/schedules.test.ts`: **11/11 passed**.
  - `npm run check:docs`: **passed** (0 description errors, 0 link errors).
- **In a temporary integration copy** (merging this worktree's diff onto the primary checkout's uncommitted sources, because baseline `96d90849` lacks `server/agent-attachments-routes.ts` and has pre-existing syntax errors in `packages/ui/src/ui-messages.ts`, `src/components/AgentPanel.tsx`, and `src/components/agent-session-grid.tsx`):
  - `tsc -p tsconfig.node.json --noEmit` and `tsc -p tsconfig.app.json --noEmit`: **0 errors**.
  - `oxlint` across all 39 new and modified source/test files: **0 errors** (0 warnings in all new modules; 4 pre-existing React warnings in untouched lines of modified UI files).
  - `server/git-worktree-pool.test.ts`: **16/16 passed** (including account visibility filtering, foreign-slot 403, stale-lease 409, and enrolled HTTP acquire/integrate).
  - Isolated Chromium UI suites (`server/worktree-pool-ui.test.ts`, `server/agent-worktree-cwd-ui.test.ts`, `server/agent-teams-ui.test.ts`, `server/agent-schedule-input.test.ts`, `server/agent-composer-toggles-ui.test.ts`): **all passed** across desktop and mobile viewports.

### Not run or still pending rollout

- **Skipped by request toggles:** `npm run build` (`Build off`), deployment (`Deploy off`), and Mew launcher/server restart.
- **Not tested with live providers:** repair tests used fake command adapters and a local loopback HTTP stub rather than live paid LLM providers.
- **Remaining rollout gates:** observation mode in a disposable project, per-project opt-in enrollment (`DATA_DIR/worktree-landing.json`), and global default cutover (updating ADR 0156, ADR 0293, ADR 0296, and ADR 0302 at cutover).

## Later optimizations

Use the measurements to choose the next change. If repeated TypeScript startup dominates, share one incremental service per project and validate against cold checks. If late conflicts dominate, debounce existing watcher events, preview merges in Git, and use changed symbols and imports to alert only affected agents. If the queue dominates, test speculative candidates or small batches of compatible jobs and split failures. Keep final verification tied to the exact result. A preview, path overlap, or passing subset cannot authorize publication.
