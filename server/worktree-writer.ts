import fs from 'node:fs'
import path from 'node:path'
import { gitConnections, gitIdentityEnv } from './git-connections.ts'
import {
  changedBetween, classifyRiskySlotFile, collectChangedFiles, headOf, isBootstrapPath,
  isManagedWorktreeSlotPath, isTeamSlot, readPoolState, resolveGitIdentityEnv, runGit, runGitStatus,
  unfinishedOperation, withRepoLock, type PersistedSlotRecord,
} from './git-worktree-pool.ts'
import {
  jobFor, journalOwner, landingPolicy, landingRoots, mayVerify, newJob, pending, saveJob, type LandingJob, type Source,
} from './worktree-landing-store.ts'
import { commitTree, treeWithFiles } from './worktree-slot-landing.ts'
import { lockInstance } from './instance-lock.ts'

export function identity(root: string, account: string) {
  const connection = gitConnections.get(account)
  return resolveGitIdentityEnv(root, connection ? gitIdentityEnv(connection.identity) : undefined)
}

export const jobRef = (job: LandingJob, suffix: string) => `refs/mew/landing/${job.id}/${suffix}`

export function privatePath(file: string) {
  return /(^|\/)(\.env(?:\..*)?|\.npmrc|\.netrc|id_rsa|id_ed25519|[^/]+\.(?:pem|key|p12)|\.worktrees|\.git)(\/|$)/i.test(file)
}

/** Fingerprint the selected content without changing the real index, even for a manual selection. */
async function snapshot(root: string, slot: PersistedSlotRecord, job: LandingJob) {
  const cwd = slot.path
  if (!slot.lease || slot.state !== 'in_use' || slot.landingKey !== job.key || slot.ownerAccount !== job.account
    || slot.baseRef !== job.branch || unfinishedOperation(cwd) || (await runGitStatus(cwd, ['symbolic-ref', '-q', 'HEAD'])).ok) {
    throw new Error('Invalid writer lease or checkout')
  }
  const info = await collectChangedFiles(root, cwd, { ...slot, primaryHead: await headOf(root) })
  const index = (await runGit(cwd, ['write-tree'])).trim()
  const staged = await changedBetween(cwd, info.headCommit, index)
  const untracked = new Set((await runGit(cwd, ['ls-files', '--others', '--exclude-standard', '-z'])).split('\0'))
  const files = info.uncommitted.filter(file => (!job.manual?.files || job.manual.files.includes(file))
    && !isBootstrapPath(file, slot.bootstrapLinked) && !(untracked.has(file) && (classifyRiskySlotFile(file) || privatePath(file))))
  const touched = [...new Set([...info.committed, ...files])]
  if (touched.some(file => privatePath(file) || file.endsWith('/') || isBootstrapPath(file, slot.bootstrapLinked))
    || staged.some(file => !files.includes(file))) throw new Error('Review staged or private files')
  const tree = await treeWithFiles(cwd, info.headCommit, files)
  if (staged.some(file => !touched.includes(file)) || staged.length && (await changedBetween(cwd, index, tree)).some(file => staged.includes(file))) {
    throw new Error('Partial staging requires review')
  }
  return { slot: slot.slotId, lease: slot.lease, base: info.base, head: info.headCommit, index, tree, paths: touched }
}

export async function sourceMatches(root: string, slot: PersistedSlotRecord, job: LandingJob, source: Source) {
  const now = await snapshot(root, slot, job)
  return now.lease === source.lease && now.head === source.head && now.index === source.index && now.tree === source.tree
}

/** Only an explicit success can freeze the slot. Keep Git objects reachable across host exits and GC. */
export async function completeJob(root: string, job: LandingJob, records: PersistedSlotRecord[], message: string) {
  try {
    if (!records.length || !mayVerify(job.account) || !landingPolicy(root)) throw new Error('Verification unavailable')
    const env = await identity(root, job.account)
    const sources: Source[] = []
    for (const record of records) {
      const data = await snapshot(root, record, job)
      const work = data.tree === (await runGit(root, ['rev-parse', data.head + '^{tree}'])).trim()
        ? data.head : await commitTree(root, data.tree, data.head, message, env)
      const source = { ...data, work }
      if (!await sourceMatches(root, record, job, source)) throw new Error('Source changed during capture')
      await runGit(root, ['update-ref', jobRef(job, record.slotId), work])
      sources.push(source)
    }
    const state = readPoolState(root)
    if (!mayVerify(job.account) || !landingPolicy(root) || sources.some(source => {
      const current = state.slots[source.slot]
      return !current || current.lease !== source.lease || jobFor(root, current)?.id !== job.id
    })) throw new Error('Owner changed during capture')
    job.sources = sources
    job.phase = 'queued'
  } catch {
    job.phase = 'attention'
    job.reason = 'capture'
  }
  saveJob(root, job)
}

export class SlotWriter {
  readonly root: string
  readonly slotId?: string
  readonly lease?: string
  readonly account: string
  readonly tab: string
  readonly runtime: string
  private active?: LandingJob

  constructor(cwd: string, account: string, tab: string, runtime: string) {
    const managed = isManagedWorktreeSlotPath(cwd)
    const resolved = fs.existsSync(cwd) ? fs.realpathSync(cwd) : path.resolve(cwd)
    this.root = managed?.primaryRoot ?? landingRoots().find(root => resolved.startsWith(root + path.sep)) ?? resolved
    this.slotId = managed?.slotId
    this.tab = tab
    this.account = account
    this.runtime = runtime
    if (managed) this.lease = readPoolState(this.root).slots[managed.slotId]?.lease
  }

  private record() {
    const slot = this.slotId && readPoolState(this.root).slots[this.slotId]
    if (!slot || slot.ownerAccount !== this.account || slot.ownerTabId !== this.tab || isTeamSlot(slot)
      || slot.closed || slot.lease !== this.lease || slot.state !== 'in_use') throw new Error('Stale agent slot')
    return slot
  }

  validate() {
    const policy = landingPolicy(this.root)
    if (!policy && (!this.slotId || !readPoolState(this.root).slots[this.slotId]?.landingKey)) return false
    if (!policy || !this.lease || !mayVerify(this.account) || !this.record().landingKey) {
      throw new Error('Verified work requires an authorized isolated slot')
    }
    return true
  }

  /** Called synchronously before dequeuing either a prompt or a CLI command. */
  start(execution?: { build: boolean; deploy: boolean }, resume = false): boolean {
    if (!this.validate()) return true
    const lockDir = path.join(this.root, '.worktrees', '_pool', '.reservation')
    let unlock
    try { unlock = lockInstance(lockDir) } catch (error) {
      if (fs.existsSync(path.join(lockDir, 'server.lock'))) return false
      throw error
    }
    try {
      const slot = this.record()
      const previous = jobFor(this.root, slot)
      if (pending(previous) && !(resume && previous?.phase === 'attention' && !previous.publication)) return false
      const next = newJob(slot, this.runtime, execution)
      next.generation = (previous?.generation ?? 0) + 1
      saveJob(this.root, next)
      this.active = next
      return true
    } finally { unlock() }
  }

  get writing() { return !!this.active }

  async finish(success: boolean) {
    const job = this.active
    if (!job) return
    const slot = this.record()
    if (jobFor(this.root, slot)?.id !== job.id) throw new Error('Stale writer generation')
    if (success) await completeJob(this.root, job, [slot], 'Apply isolated work from ' + this.tab)
    else {
      job.phase = 'interrupted'
      saveJob(this.root, job)
    }
    this.active = undefined
  }
}

export async function beginTeam(root: string, account: string, run: string, slotId: string, runtime: string) {
  await withRepoLock(root, async () => {
    const slot = readPoolState(root).slots[slotId]
    if (!slot || slot.ownerAccount !== account || slot.landingKey !== run || !isTeamSlot(slot)) {
      throw new Error('Incomplete team reservation')
    }
    if (jobFor(root, slot)) return
    saveJob(root, newJob(slot, runtime))
  })
}

export async function setTeamWriting(root: string, account: string, run: string, slotId: string, state: 'writing' | 'paused' | 'interrupted') {
  await withRepoLock(root, async () => {
    const slot = readPoolState(root).slots[slotId]
    if (!slot || slot.ownerAccount !== account || slot.landingKey !== run || !isTeamSlot(slot)) return
    const job = jobFor(root, slot)
    if (!job || job.phase !== 'writing') return
    if (state === 'paused') job.writerPid = 0
    else if (state === 'writing') job.writerPid = process.pid
    else {
      job.phase = 'interrupted'
      job.writerPid = 0
    }
    saveJob(root, job)
  })
}

export function markTeamInterrupted(root: string, account: string, run: string) {
  try {
    const job = jobFor(root, { landingKey: run, ownerAccount: account, journalOwner })
    if (!job || job.phase !== 'writing') return
    job.phase = 'interrupted'
    job.writerPid = 0
    saveJob(root, job)
  } catch { /* Preserve journal recovery errors for explicit inspection. */ }
}

export async function submitTeam(root: string, account: string, run: string, ids: string[], runtime: string) {
  const slots = await withRepoLock(root, async () => {
    const state = readPoolState(root)
    const records = ids.map(id => state.slots[id])
    if (!records.length || records.some(slot => !slot || slot.ownerAccount !== account || slot.landingKey !== run || !isTeamSlot(slot))) {
      throw new Error('Incomplete team submission')
    }
    const existing = jobFor(root, records[0])
    if (existing && existing.phase !== 'writing') return
    const job = existing ?? newJob(records[0], runtime)
    job.writerPid = process.pid
    saveJob(root, job)
    return { records, job }
  })
  if (slots) await completeJob(root, slots.job, slots.records, 'Apply team work from ' + run)
}
