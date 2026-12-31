import {
  changedBetween, collectChangedFiles, headOf, isAncestor, isTeamSlot, loadPoolState, readPoolState, releaseWorktreeSlot,
  resolvePrimaryCheckout, runGit, runGitStatus, withRepoLock, WorktreePoolError, writePoolState, type PersistedSlotRecord,
} from './git-worktree-pool.ts'
import { commitTree, LandingBlocked, advancePrimary, mergeTrees, primaryOperationInProgress, replay } from './worktree-slot-landing.ts'
import { digest, jobFor, landingPolicy, newJob, pending, saveJob, type LandingJob, type LandingPolicy, mayVerify } from './worktree-landing-store.ts'
import { verifyCandidate } from './worktree-verification.ts'
import type { WorktreeIntegrateRequest, WorktreeIntegrateResult } from '../shared/worktree-pool.ts'
import { completeJob, identity, jobRef, sourceMatches } from './worktree-writer.ts'
import { repairTree } from './worktree-repair.ts'
import { readAgentTabs } from './userUiState.ts'

type Notify = () => void

/** Separate FIFO lanes let other candidates use the verifier during a model call. */
const lanes = new Map<string, Promise<void>>()

function capacity(limit: number) {
  const queue: Array<() => void> = []
  return async <T>(operation: () => Promise<T>): Promise<T> => {
    if (limit > 0) limit--
    else await new Promise<void>(resolve => queue.push(resolve))
    try { return await operation() }
    finally {
      const next = queue.shift()
      if (next) next()
      else limit++
    }
  }
}
const checkCapacity = capacity(2)
const repairCapacity = capacity(2)
async function serial<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const acquire = key.startsWith('repair:') ? repairCapacity : checkCapacity
  const result = (lanes.get(key) ?? Promise.resolve()).then(() => acquire(operation))
  const done = result.then(() => {}, () => {})
  lanes.set(key, done)
  try { return await result } finally { if (lanes.get(key) === done) lanes.delete(key) }
}

function recordsFor(root: string, job: LandingJob) {
  const { slots } = readPoolState(root)
  return job.sources.map(source => {
    const record = slots[source.slot]
    if (!record || record.lease !== source.lease || record.ownerAccount !== job.account || record.landingKey !== job.key
      || record.state !== 'in_use' || jobFor(root, record)?.id !== job.id) throw new Error('Stale landing')
    return record
  })
}

function transition(root: string, job: LandingJob, phase: LandingJob['phase'], reason?: string) {
  job.phase = phase
  job.reason = reason
  job.retryAt = phase === 'waiting' ? Date.now() + 30_000 : undefined
  saveJob(root, job)
}

async function reconcile(root: string, job: LandingJob, records: PersistedSlotRecord[]) {
  const state = await loadPoolState(root)
  const tip = job.candidate!
  for (const [i, slot] of records.entries()) {
    const source = job.sources[i]
    if (await headOf(slot.path) !== tip || source.head === tip && source.work !== source.head) {
      if (!await sourceMatches(root, slot, job, source)) throw new Error('Slot changed after publication')
      // Update only the private slot index for files captured in the synthetic commit.
      if (source.work !== source.head) await runGit(slot.path, ['reset', '--quiet', source.work])
      await runGit(slot.path, ['checkout', '--quiet', '--detach', tip])
    }
    state.slots[slot.slotId].baseCommit = tip
    if (isTeamSlot(slot) || slot.ownerKind === 'schedule') state.slots[slot.slotId].closed = true
    delete state.slots[slot.slotId].blocked
  }
  writePoolState(root, state)
  job.commit = tip
  transition(root, job, 'integrated')
  for (const key of ['tip', 'repair', ...job.sources.map(source => source.slot)]) {
    await runGitStatus(root, ['update-ref', '-d', jobRef(job, key)])
  }
}

async function publish(root: string, job: LandingJob) {
  await withRepoLock(root, async () => {
    const records = recordsFor(root, job)
    const target = await resolvePrimaryCheckout(root)
    if (!target || target.defaultBranch !== job.branch || await primaryOperationInProgress(root)) {
      if (job.phase !== 'publishing') transition(root, job, 'waiting', 'branch')
      return
    }
    if (!mayVerify(job.account)) return transition(root, job, 'attention', 'access')
    const tip = job.candidate!
    if (job.phase === 'publishing') {
      // Never repeat an uncertain checkout. Recover after ref movement only with matching evidence.
      if ((!job.publication?.edited || job.publication.phase === 'applied') && await isAncestor(root, tip, target.headCommit)) {
        return reconcile(root, job, records)
      }
      return transition(root, job, 'attention', 'recovery')
    }
    if (target.headCommit !== job.base || digest(landingPolicy(root)) !== job.policy) {
      return transition(root, job, 'queued', 'stale')
    }
    if (!await isAncestor(root, target.headCommit, tip)) throw new Error('Unexpected candidate ancestry')
    for (const [i, record] of records.entries()) {
      const source = job.sources[i]
      if (!await sourceMatches(root, record, job, source)) return transition(root, job, 'attention', 'source')
      const omitted = (await collectChangedFiles(root, record.path)).uncommitted.filter(file => !source.paths.includes(file))
      if (omitted.length && (await changedBetween(root, source.work, tip)).some(file => omitted.includes(file))) {
        return transition(root, job, 'attention', 'unselected')
      }
    }
    if (tip !== target.headCommit) {
      if (!job.checks) throw new Error('Missing check evidence')
      await advancePrimary(root, target.headCommit, tip, records[0].slotId, await identity(root, job.account), {
        branch: job.branch,
        checkpoint: (phase, files, edited) => {
          job.publishedFiles = files
          job.publication = { phase, edited }
          transition(root, job, 'publishing')
        },
      })
    }
    job.publication = { phase: 'applied' }
    transition(root, job, 'publishing')
    await reconcile(root, job, records)
  })
}

async function prepare(root: string, job: LandingJob, policy: LandingPolicy, notify: Notify) {
  const base = job.base!
  const env = await identity(root, job.account)
  if (job.repairTip && job.repairBase) {
    try {
      return await replay(root, job.repairBase, job.repairTip, base, 'Reapply verified repair', env)
    } catch (error) {
      if (!(error instanceof LandingBlocked) || error.block.reason !== 'conflict') throw error
      const merged = await mergeTrees(root, base, job.repairTip, job.repairBase)
      if ('tree' in merged) return commitTree(root, merged.tree, base, 'Reapply verified repair', env)
      return fix(root, job, policy, notify, merged.partialTree, base, merged.conflicts)
    }
  }
  let tip = base
  for (const source of job.sources) {
    if (await isAncestor(root, source.work, tip)) continue
    try {
      tip = await replay(root, source.base, source.work, tip, 'Apply isolated work', env)
    } catch (error) {
      if (!(error instanceof LandingBlocked) || error.block.reason !== 'conflict') throw error
      // Replay can fail in an intermediate commit whose final tree already resolves it.
      const merged = await mergeTrees(root, tip, source.work, source.base)
      if ('tree' in merged) {
        tip = await commitTree(root, merged.tree, tip, 'Apply isolated changes', env)
        continue
      }
      const parent = tip
      const repaired = await fix(root, job, policy, notify, merged.partialTree, parent, merged.conflicts)
      if (!repaired) return
      tip = repaired
    }
  }
  if (job.manual?.squash && tip !== base) {
    tip = await commitTree(root, (await runGit(root, ['rev-parse', tip + '^{tree}'])).trim(), base, job.manual.message || 'Apply selected changes', env)
  }
  return tip
}

async function fix(root: string, job: LandingJob, policy: LandingPolicy, notify: Notify, tree: string, parent: string, conflicts: string[], detail?: string) {
  return serial('repair:' + root, async () => {
    const slot = recordsFor(root, job)[0]
    if (digest(landingPolicy(root)) !== job.policy || !mayVerify(job.account)) return
    const workerAvailable = !isTeamSlot(slot) && !!readAgentTabs(job.account, root)?.tabs.some(tab => tab.id === slot.ownerTabId && tab.worktreeSlot === slot.slotId)
    transition(root, job, 'repairing')
    notify()
    return repairTree(root, job, policy, { tree, conflicts, detail, workerAvailable }, parent)
  })
}

async function attempt(root: string, job: LandingJob, notify: Notify) {
  const policy = landingPolicy(root)
  if (!policy || !mayVerify(job.account)) return transition(root, job, 'attention', 'access')
  if (job.phase === 'publishing') return publish(root, job)
  if (job.phase === 'repairing') return transition(root, job, 'attention', 'recovery')
  const target = await resolvePrimaryCheckout(root)
  if (!target || target.defaultBranch !== job.branch) return transition(root, job, 'waiting', 'branch')
  recordsFor(root, job)
  job.base = target.headCommit
  job.policy = digest(policy)
  job.checks = 0
  transition(root, job, 'verifying')
  notify()
  let tip = await prepare(root, job, policy, notify)
  if (!tip) return transition(root, job, 'attention', 'conflict')
  for (;;) {
    if (job.repairs) {
      job.repairBase = job.base
      job.repairTip = tip
      await runGit(root, ['update-ref', jobRef(job, 'repair'), tip])
    }
    job.candidate = tip
    await runGit(root, ['update-ref', jobRef(job, 'tip'), tip])
    transition(root, job, 'verifying')
    notify()
    if (tip === job.base && !job.build) return publish(root, job)
    const result = await serial('verify:' + root, async () => {
      if (await headOf(root) !== job.base || digest(landingPolicy(root)) !== job.policy || !mayVerify(job.account)) return
      return verifyCandidate(root, job, job.candidate!, policy)
    })
    if (!result || await headOf(root) !== job.base) return transition(root, job, 'queued', 'stale')
    job.checks = result.checks
    if (result.ok) return publish(root, job)
    if (result.reason !== 'checks') return transition(root, job, 'attention', result.reason)
    if (!policy.head && !policy.worker || job.repairs >= 2) return transition(root, job, 'attention', 'checks')
    const baseline = await serial('verify:' + root, () => verifyCandidate(root, job, job.base!, policy))
    if (!baseline.ok) return transition(root, job, 'waiting', 'baseline')
    const tree = (await runGit(root, ['rev-parse', tip + '^{tree}'])).trim()
    const repaired = await fix(root, job, policy, notify, tree, tip, [], result.detail)
    if (!repaired) return transition(root, job, 'attention', 'checks')
    tip = repaired
  }
}

const active = new Map<string, Promise<void>>()

async function processJob(root: string, job: LandingJob, notify: Notify) {
  const recovering = job.phase === 'publishing'
  try {
    await attempt(root, job, notify)
  } catch (error) {
    if (job.phase === 'publishing') {
      // Reconcile this intent on the next sweep. Never restart verification over a partial publication.
      if (recovering || job.publication?.phase !== 'ref' && job.publication?.phase !== 'applied') transition(root, job, 'attention', 'recovery')
    } else if (error instanceof LandingBlocked) transition(root, job, 'waiting', error.block.reason)
    else transition(root, job, 'attention', 'recovery')
  } finally {
    notify()
  }
}

function enqueue(root: string, job: LandingJob, notify: Notify) {
  const existing = active.get(job.id)
  if (existing) return existing
  const done = processJob(root, job, notify).finally(() => active.delete(job.id))
  active.set(job.id, done)
  return done
}

export async function processLandings(root: string, notify: Notify = () => {}) {
  if (!landingPolicy(root)) return
  const currentBase = await headOf(root)
  const jobs = new Map<string, LandingJob>()
  for (const record of Object.values(readPoolState(root).slots)) {
    if (!record.landingKey || record.state !== 'in_use') continue
    const job = jobFor(root, record)
    if (job?.phase === 'writing' && Number.isSafeInteger(job.writerPid) && job.writerPid > 0) {
      try { process.kill(job.writerPid, 0) } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ESRCH') transition(root, job, 'interrupted', 'host')
      }
    }
    if (!job || !['queued', 'verifying', 'repairing', 'waiting', 'publishing'].includes(job.phase)) continue
    if (job.base === currentBase && job.policy === digest(landingPolicy(root))
      && (job.reason === 'baseline' || job.retryAt && Date.now() < job.retryAt)) continue
    jobs.set(job.id, job)
  }
  await Promise.all([...jobs.values()].sort((a, b) => a.created - b.created).map(job => enqueue(root, job, notify)))
  for (const record of Object.values(readPoolState(root).slots)) {
    if (!record.closed || !record.lease || !record.landingKey || record.state !== 'in_use') continue
    const job = jobFor(root, record)
    if (job && job.phase !== 'integrated') continue
    if (!record.ownerAccount || !mayVerify(record.ownerAccount)) continue
    try {
      await releaseWorktreeSlot(root, record.slotId, { expectedLease: record.lease, closedOnly: true })
      notify()
    } catch (error) {
      // A reopened slot or leftover work must stay intact.
      if (!(error instanceof WorktreePoolError)) throw error
    }
  }
}

/** Manual selections enter the same journal and cannot bypass the required checks. */
export async function integrateVerified(root: string, request: WorktreeIntegrateRequest, account?: string): Promise<WorktreeIntegrateResult> {
  const started = performance.now()
  if (!account || !mayVerify(account)) throw new WorktreePoolError('Missing owner access', 403)
  if (request.verifyCommand?.trim()) throw new WorktreePoolError('Only installed project checks are allowed', 409)
  const { slot, job } = await withRepoLock(root, async () => {
    const slot = readPoolState(root).slots[request.slotId]
    if (!slot?.landingKey || !slot.lease || request.lease !== slot.lease || slot.ownerAccount !== account || isTeamSlot(slot) || slot.state !== 'in_use') {
      throw new WorktreePoolError('Protected worktree', 409)
    }
    const previous = jobFor(root, slot)
    if (pending(previous) && (previous?.phase !== 'attention' || previous.publication)) {
      throw new WorktreePoolError('The slot has pending verified work', 409)
    }
    const info = await collectChangedFiles(root, slot.path, { ...slot, primaryHead: await headOf(root) })
    if (info.dirty && request.stageUncommitted === false) throw new WorktreePoolError('Uncommitted changes', 409)
    if (!info.aheadCommits && !info.uncommitted.some(file => !request.files || request.files.includes(file))) {
      throw new WorktreePoolError('No selected changes', 400)
    }
    const job = newJob(slot, previous?.runtime ?? 'manual')
    job.generation = (previous?.generation ?? 0) + 1
    job.build = previous?.build
    job.manual = { files: request.files, squash: request.squash, message: request.message, release: request.release }
    saveJob(root, job)
    return { slot, job }
  })
  await completeJob(root, job, [slot], request.message || 'Apply selected changes')
  if (job.phase === 'queued') await enqueue(root, job, () => {})
  const result = jobFor(root, slot)
  const ok = result?.id === job.id && result.phase === 'integrated'
  const strategy = request.squash ? 'squash' : 'fast-forward'
  let released = false
  let remainingFiles: string[] | undefined
  if (ok && readPoolState(root).slots[slot.slotId]?.lease === slot.lease) {
    remainingFiles = (await collectChangedFiles(root, slot.path)).uncommitted
    if (!remainingFiles.length && request.release !== false) {
      try { released = (await releaseWorktreeSlot(root, slot.slotId, { expectedLease: slot.lease })).released }
      catch (error) { if (!(error instanceof WorktreePoolError)) throw error }
    }
  }
  return {
    ok, strategy, released, durationMs: performance.now() - started, remainingFiles, mergedCommit: result?.commit,
    ...(!ok && { conflict: { files: [], summary: result?.reason ?? 'Verification pending', repairPrompt: '' } }),
  }
}
