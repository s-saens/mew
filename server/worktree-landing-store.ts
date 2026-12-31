import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { canUse } from './access-policy.ts'
import { getUser } from './auth.ts'
import type { LandingSummary } from '../shared/worktree-pool.ts'
import type { PersistedSlotRecord } from './git-worktree-pool.ts'
import { DATA_DIR, readJsonFile, readJsonRecord, writeFileAtomic } from './dataDir.ts'

/** Trusted installation policy. A change to a repository must never enroll it or supply a command. */
export const policyFile = path.join(DATA_DIR, 'worktree-landing.json')
export interface LocalModel { url: string; model: string }

export interface LandingPolicy {
  checks: string[][]
  build?: string[]
  setup?: string[]
  head?: string[] | LocalModel
  worker?: string[]
  timeoutMs?: number
  profile?: 'mew'
}

const argv = (args: unknown): args is string[] => Array.isArray(args) && !!args.length
  && args.every(arg => typeof arg === 'string' && !arg.includes('\0')) && path.isAbsolute(args[0])

function localModel(input: unknown): input is LocalModel {
  if (!input || typeof input !== 'object') return false
  const config = input as LocalModel
  if (typeof config.model !== 'string' || !config.model.trim() || typeof config.url !== 'string') return false
  const url = URL.parse(config.url)
  return !!url && ['http:', 'https:'].includes(url.protocol) && ['127.0.0.1', '[::1]'].includes(url.hostname)
    && !url.username && !url.password && !url.search && !url.hash
}

export function landingRoots(): string[] {
  return Object.keys(readJsonRecord(policyFile) ?? {}).filter(root => path.isAbsolute(root))
}

export function landingPolicy(root: string): LandingPolicy | undefined {
  const policy = readJsonRecord<LandingPolicy>(policyFile)?.[root]
  if (policy === undefined) return
  if (!policy || (policy.profile !== undefined && policy.profile !== 'mew')
    || (policy.profile !== 'mew' && !policy.checks?.length)
    || (policy.checks !== undefined && (!Array.isArray(policy.checks) || !policy.checks.every(argv)))
    || (policy.head !== undefined && !argv(policy.head) && !localModel(policy.head))
    || [policy.setup, policy.build, policy.worker].some(args => args !== undefined && !argv(args))
    || (policy.timeoutMs !== undefined && (!Number.isSafeInteger(policy.timeoutMs) || policy.timeoutMs < 1 || policy.timeoutMs > 600_000))) {
    throw new Error('Invalid verified landing policy')
  }
  return { ...policy, checks: policy.checks ?? [] }
}

export function mayVerify(account: string): boolean {
  const user = getUser(account)
  if (!user || user.mustChangePassword || user.role !== 'owner') return false
  const auth = { email: account, role: user.role, mustChangePassword: false }
  return canUse(auth, 'agent') && canUse(auth, 'git') && canUse(auth, 'filesWrite') && canUse(auth, 'terminal')
}

export interface Source {
  slot: string
  lease: string
  base: string
  head: string
  index: string
  tree: string
  work: string
  paths: string[]
}

export interface LandingJob extends LandingSummary {
  version: 1
  writerPid: number
  generation: number
  account: string
  key: string
  branch: string
  runtime: string
  build?: boolean
  deploy?: boolean
  created: number
  updated: number
  sources: Source[]
  base?: string
  candidate?: string
  policy?: string
  repairMs: number
  lastFailure?: string
  repairTip?: string
  repairBase?: string
  retryAt?: number
  publishedFiles?: string[]
  publication?: { phase: 'prepared' | 'checkout' | 'ref' | 'applied'; edited?: string }
  manual?: { files?: string[]; squash?: boolean; message?: string; release?: boolean }
}

export function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex')
}

export const journalOwner = digest(path.resolve(DATA_DIR))

function directory(root: string): string {
  return path.join(DATA_DIR, 'worktree-landing', digest(root))
}

function filename(root: string, key: string): string {
  return path.join(directory(root), digest(key) + '.json')
}

export function jobFor(root: string, slot: Pick<PersistedSlotRecord, 'landingKey' | 'journalOwner' | 'ownerAccount'>): LandingJob | undefined {
  if (!slot.landingKey) return
  if (slot.journalOwner !== journalOwner) throw new Error('Another installation owns this lease')
  const file = filename(root, slot.landingKey)
  const job = readJsonFile<LandingJob>(file)
  if (!job) {
    if (fs.existsSync(file + '.started')) throw new Error('Missing landing journal')
    return
  }
  if (job.version !== 1 || !Number.isSafeInteger(job.generation) || job.generation < 1 || job.key !== slot.landingKey || job.account !== slot.ownerAccount || !Array.isArray(job.sources)
    || !/^[a-f0-9-]{36}$/.test(job.id)) throw new Error('Inconsistent landing journal')
  return job
}

export function pending(job?: LandingJob): boolean {
  return !!job && job.phase !== 'integrated' && job.phase !== 'interrupted'
}

export function assertFree(root: string, slot: PersistedSlotRecord, options: { allowAttention?: boolean } = {}): void {
  const job = jobFor(root, slot)
  if (!pending(job)) return
  if (options.allowAttention && job?.phase === 'attention' && !job.publication) return
  throw new Error('The slot has pending verified work')
}

export function newJob(slot: PersistedSlotRecord, runtime: string, execution?: { build: boolean; deploy: boolean }): LandingJob {
  if (!slot.ownerAccount || !slot.landingKey) throw new Error('Missing verified slot owner')
  return {
    version: 1, generation: 1, writerPid: process.pid, id: randomUUID(), account: slot.ownerAccount, key: slot.landingKey, branch: slot.baseRef,
    created: Date.now(), updated: Date.now(), runtime, phase: 'writing', sources: [],
    checks: 0, repairs: 0, repairMs: 0, build: execution?.build, deploy: execution?.deploy,
  }
}

export function saveJob(root: string, job: LandingJob): void {
  job.updated = Date.now()
  fs.mkdirSync(directory(root), { recursive: true, mode: 0o700 })
  const file = filename(root, job.key)
  if (!fs.existsSync(file + '.started')) writeFileAtomic(file + '.started', '1')
  writeFileAtomic(file, JSON.stringify(job))
}

export function publicJob(job: LandingJob): LandingSummary {
  const { id, phase, checks, repairs, commit, reason } = job
  return { id, phase, checks, repairs, commit, reason }
}
