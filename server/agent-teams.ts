import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR, readJsonFile } from './dataDir.ts'
import { jobFor, journalOwner, publicJob, saveJob } from './worktree-landing-store.ts'
import { normalizeEmail } from './auth.ts'
import { isAcpRuntime } from './agentRuntimes.ts'
import { protectDirectory } from './platform/storage.ts'
import {
  DEFAULT_MAX_DISPATCHES,
  DEFAULT_MAX_PARALLEL,
  DEFAULT_TEAM_ICON,
  MAX_DISPATCHES_LIMIT,
  MAX_PARALLEL_LIMIT,
  MAX_TEAM_MEMBERS,
  isAgentTeamIcon,
  isAgentTeamMode,
  isAgentTeamPermission,
  type AgentTeamConfig,
  type AgentTeamInput,
  type AgentTeamMember,
  type AgentTeamRun,
} from '../shared/agent-teams.ts'

export class AgentTeamError extends Error {
  readonly status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}

const MAX_TEAMS_PER_ACCOUNT = 50
const MAX_RUNS_PER_ACCOUNT = 80
const MAX_NAME_LEN = 80
const MAX_TEAM_ROLE_LEN = 1000
const MAX_ROLE_LEN = 4000
const ID_RE = /^[a-zA-Z0-9_-]{1,64}$/

function writeAtomic(file: string, value: unknown): void {
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  protectDirectory(dir)
  const tmp = `${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf-8', mode: 0o600 })
  fs.renameSync(tmp, file)
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.floor(value)))
}

function sanitizeId(raw: unknown, fallback: string): string {
  const text = typeof raw === 'string' ? raw.trim().replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) : ''
  return text || fallback
}

function normalizeMember(raw: unknown, index: number, usedIds: Set<string>, label: string): AgentTeamMember {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AgentTeamError(`${label} 설정 형식이 올바르지 않습니다`)
  }
  const input = raw as Record<string, unknown>
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 60) : ''
  if (!name) throw new AgentTeamError(`${label} 이름이 필요합니다`)
  const runtime = typeof input.runtime === 'string' ? input.runtime.trim() : ''
  if (!runtime || !isAcpRuntime(runtime)) {
    throw new AgentTeamError(`${label}에서 지원하지 않는 에이전트 런타임입니다: ${runtime || '(비어 있음)'}`)
  }
  const modelId = typeof input.modelId === 'string' ? input.modelId.trim().slice(0, 160) : ''
  const thinkingId = typeof input.thinkingId === 'string' && input.thinkingId.trim() ? input.thinkingId.trim().slice(0, 80) : undefined
  const thinkingConfigId = thinkingId && typeof input.thinkingConfigId === 'string' && input.thinkingConfigId.trim()
    ? input.thinkingConfigId.trim().slice(0, 80)
    : undefined
  const permission = input.permission === undefined ? 'full' : input.permission
  if (!isAgentTeamPermission(permission)) {
    throw new AgentTeamError(`${label}의 권한 설정이 올바르지 않습니다`)
  }
  const role = typeof input.role === 'string' ? input.role.trim().slice(0, MAX_ROLE_LEN) : ''
  let id = sanitizeId(input.id, `member-${index + 1}`)
  while (usedIds.has(id)) id = `${id}-${usedIds.size + 1}`
  usedIds.add(id)
  return {
    id,
    name,
    role,
    runtime,
    modelId,
    ...(thinkingId ? { thinkingId } : {}),
    ...(thinkingConfigId ? { thinkingConfigId } : {}),
    permission,
    ...(input.pauseAfter === true ? { pauseAfter: true } : {}),
  }
}

export function normalizeAgentTeamInput(raw: unknown): AgentTeamInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AgentTeamError('에이전트 팀 설정 형식이 올바르지 않습니다')
  }
  const input = raw as Record<string, unknown>
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, MAX_NAME_LEN) : ''
  if (!name) throw new AgentTeamError('팀 이름이 필요합니다')
  if (!isAgentTeamMode(input.mode)) {
    throw new AgentTeamError('팀 모드는 순차(pipeline) 또는 동적(coordinator)이어야 합니다')
  }
  if (!Array.isArray(input.members) || input.members.length === 0) {
    throw new AgentTeamError('최소 1개 이상의 에이전트 구성원이 필요합니다')
  }
  if (input.members.length > MAX_TEAM_MEMBERS) {
    throw new AgentTeamError(`구성원은 최대 ${MAX_TEAM_MEMBERS}명까지 등록할 수 있습니다`)
  }
  const icon = isAgentTeamIcon(input.icon) ? input.icon : DEFAULT_TEAM_ICON
  const role = typeof input.role === 'string' ? input.role.trim().slice(0, MAX_TEAM_ROLE_LEN) : ''
  const usedIds = new Set<string>()
  const lead = input.mode === 'coordinator'
    ? normalizeMember(input.lead, 0, usedIds, '리더 에이전트')
    : undefined
  const members = input.members.map((member, index) => normalizeMember(member, index, usedIds, `구성원 ${index + 1}`))
  return {
    name,
    icon,
    ...(role ? { role } : {}),
    mode: input.mode,
    ...(lead ? { lead } : {}),
    members,
    maxDispatches: clampInt(input.maxDispatches, DEFAULT_MAX_DISPATCHES, 1, MAX_DISPATCHES_LIMIT),
    maxParallel: clampInt(input.maxParallel, DEFAULT_MAX_PARALLEL, 1, MAX_PARALLEL_LIMIT),
    isolateWorktree: input.isolateWorktree !== false,
  }
}

interface StoredTeamsFile {
  accounts: Record<string, AgentTeamConfig[]>
}

function withLanding(run: AgentTeamRun) {
  if (!run.verified || run.state !== 'succeeded') return run
  try {
    const job = jobFor(run.workspacePath, { landingKey: run.runId, ownerAccount: run.account, journalOwner })
    return job ? { ...run, landing: publicJob(job) } : run
  } catch {
    return { ...run, landing: { id: run.runId, phase: 'attention' as const, reason: 'recovery', checks: 0, repairs: 0 } }
  }
}

export class AgentTeamStore {
  readonly dir: string
  readonly teamsFile: string
  readonly runsDir: string

  constructor(baseDir = path.join(DATA_DIR, 'agent-teams')) {
    this.dir = baseDir
    this.teamsFile = path.join(baseDir, 'teams.json')
    this.runsDir = path.join(baseDir, 'runs')
  }

  #readTeamsFile(): StoredTeamsFile {
    const parsed = readJsonFile<StoredTeamsFile>(this.teamsFile)
    if (!parsed || typeof parsed !== 'object' || !parsed.accounts || typeof parsed.accounts !== 'object') {
      return { accounts: {} }
    }
    return parsed
  }

  #writeTeamsFile(data: StoredTeamsFile): void {
    writeAtomic(this.teamsFile, data)
  }

  #runFile(runId: string): string {
    if (!ID_RE.test(runId)) throw new AgentTeamError('잘못된 실행 ID입니다')
    return path.join(this.runsDir, `${runId}.json`)
  }

  listTeams(account: string): AgentTeamConfig[] {
    const key = normalizeEmail(account)
    const list = this.#readTeamsFile().accounts[key] ?? []
    return list.toSorted((a, b) => b.updatedAt - a.updatedAt)
  }

  getTeam(account: string, id: string): AgentTeamConfig | null {
    if (!ID_RE.test(id)) return null
    return this.listTeams(account).find(team => team.id === id) ?? null
  }

  createTeam(account: string, raw: unknown): AgentTeamConfig {
    const key = normalizeEmail(account)
    const input = normalizeAgentTeamInput(raw)
    const data = this.#readTeamsFile()
    const current = data.accounts[key] ?? []
    if (current.length >= MAX_TEAMS_PER_ACCOUNT) {
      throw new AgentTeamError(`에이전트 팀은 최대 ${MAX_TEAMS_PER_ACCOUNT}개까지 저장할 수 있습니다`)
    }
    const now = Date.now()
    const team: AgentTeamConfig = {
      id: `team-${crypto.randomBytes(6).toString('hex')}`,
      ...input,
      createdAt: now,
      updatedAt: now,
    }
    data.accounts[key] = [...current, team]
    this.#writeTeamsFile(data)
    return team
  }

  updateTeam(account: string, id: string, raw: unknown): AgentTeamConfig {
    if (!ID_RE.test(id)) throw new AgentTeamError('잘못된 팀 ID입니다')
    const key = normalizeEmail(account)
    const input = normalizeAgentTeamInput(raw)
    const data = this.#readTeamsFile()
    const current = data.accounts[key] ?? []
    const existing = current.find(team => team.id === id)
    if (!existing) throw new AgentTeamError('에이전트 팀을 찾을 수 없습니다', 404)
    const updated: AgentTeamConfig = {
      ...input,
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: Date.now(),
    }
    data.accounts[key] = current.map(team => team.id === id ? updated : team)
    this.#writeTeamsFile(data)
    return updated
  }

  deleteTeam(account: string, id: string): void {
    if (!ID_RE.test(id)) throw new AgentTeamError('잘못된 팀 ID입니다')
    const key = normalizeEmail(account)
    const data = this.#readTeamsFile()
    const current = data.accounts[key] ?? []
    const next = current.filter(team => team.id !== id)
    if (next.length === current.length) throw new AgentTeamError('에이전트 팀을 찾을 수 없습니다', 404)
    data.accounts[key] = next
    this.#writeTeamsFile(data)
  }

  saveRun(run: AgentTeamRun): void {
    writeAtomic(this.#runFile(run.runId), run)
    this.#pruneRuns(run.account)
  }

  getRun(account: string, runId: string): AgentTeamRun | null {
    if (!ID_RE.test(runId)) return null
    const key = normalizeEmail(account)
    const parsed = readJsonFile<AgentTeamRun>(this.#runFile(runId))
    if (!parsed || normalizeEmail(parsed.account) !== key) return null
    return withLanding(parsed)
  }

  listRuns(account: string, workspacePath?: string, tabId?: string): AgentTeamRun[] {
    const key = normalizeEmail(account)
    const targetWs = workspacePath ? path.resolve(workspacePath) : null
    const runs = this.#readAllRuns().filter(run => {
      if (normalizeEmail(run.account) !== key) return false
      if (targetWs && path.resolve(run.workspacePath) !== targetWs) return false
      if (tabId && run.tabId !== tabId) return false
      return true
    })
    return runs.toSorted((a, b) => b.startedAt - a.startedAt).map(withLanding)
  }

  deleteRun(account: string, runId: string): boolean {
    const existing = this.getRun(account, runId)
    if (!existing) return false
    try { fs.unlinkSync(this.#runFile(runId)) } catch { /* already gone */ }
    return true
  }

  deleteRunsForTab(account: string, tabId: string): AgentTeamRun[] {
    if (!ID_RE.test(tabId)) return []
    const runs = this.listRuns(account, undefined, tabId)
    for (const run of runs) {
      try { fs.unlinkSync(this.#runFile(run.runId)) } catch { /* already gone */ }
    }
    return runs
  }

  reconcileStaleRuns(liveRunIds: ReadonlySet<string>): number {
    let changed = 0
    for (const run of this.#readAllRuns()) {
      if (run.state !== 'running' || liveRunIds.has(run.runId)) continue
      const now = Date.now()
      const error = '서버가 재시작되어 팀 실행이 중단되었습니다.'
      const updated: AgentTeamRun = {
        ...run,
        state: 'failed',
        error,
        updatedAt: now,
        finishedAt: now,
        steps: run.steps.map(step => step.state === 'running'
          ? { ...step, state: 'failed', error, finishedAt: now }
          : step),
      }
      writeAtomic(this.#runFile(run.runId), updated)
      if (run.verified) {
        try {
          const job = jobFor(run.workspacePath, { landingKey: run.runId, ownerAccount: run.account, journalOwner })
          if (job?.phase === 'writing') {
            job.phase = 'interrupted'
            job.writerPid = 0
            saveJob(run.workspacePath, job)
          }
        } catch { /* Preserve journal recovery errors for explicit inspection. */ }
      }
      changed++
    }
    return changed
  }

  #readAllRuns(): AgentTeamRun[] {
    let files: string[]
    try { files = fs.readdirSync(this.runsDir) } catch { return [] }
    const runs: AgentTeamRun[] = []
    for (const name of files) {
      if (!name.endsWith('.json')) continue
      try {
        const parsed = readJsonFile<AgentTeamRun>(path.join(this.runsDir, name))
        if (parsed && typeof parsed.runId === 'string' && Array.isArray(parsed.steps)) runs.push(parsed)
      } catch { /* skip corrupt entry */ }
    }
    return runs
  }

  #pruneRuns(account: string): void {
    const runs = this.listRuns(account)
    if (runs.length <= MAX_RUNS_PER_ACCOUNT) return
    const removable = runs.slice(MAX_RUNS_PER_ACCOUNT).filter(run => run.state !== 'running' && run.state !== 'waiting_approval')
    for (const run of removable) {
      try { fs.unlinkSync(this.#runFile(run.runId)) } catch { /* ignore */ }
    }
  }
}

export const agentTeamStore = new AgentTeamStore()
