import crypto from 'node:crypto'
import type { McpServer } from '@agentclientprotocol/sdk'
import { AgentSession, type AgentEvent } from './agentAcp.ts'
import { runWithAgentAccount } from './agent-account-settings.ts'
import { acquireWorktreeSlot, collectChangedFiles, inspectWorktreePool, resolvePrimaryCheckout } from './git-worktree-pool.ts'
import { landingPolicy, mayVerify } from './worktree-landing-store.ts'
import { beginTeam, markTeamInterrupted, setTeamWriting, submitTeam } from './worktree-writer.ts'
import { landFinishedSlots } from './worktree-auto-land.ts'
import { broadcastAccount } from './presence.ts'
import { AgentTeamError, AgentTeamStore, agentTeamStore } from './agent-teams.ts'
import { bindAgentTeamMcp, type BoundAgentTeamMcp } from './agent-team-mcp.ts'
import { agentExecutionOptionsLine, isAgentExecutionOptions, type AgentExecutionOptions } from '../shared/agent-execution-options.ts'
import {
  DEFAULT_MAX_DISPATCHES,
  DEFAULT_MAX_PARALLEL,
  DEFAULT_TEAM_ICON,
  type AgentTeamConfig,
  type AgentTeamMember,
  type AgentTeamPermission,
  type AgentTeamRun,
  type AgentTeamStartRequest,
  type AgentTeamStepRun,
} from '../shared/agent-teams.ts'

const READ_ONLY_MODES = ['plan', 'read-only', 'readOnly', 'read_only']
const READ_ONLY_TOOL_KINDS = new Set(['read', 'search', 'think', 'fetch'])
const MAX_OUTPUT_TAIL = 4000
const MAX_SUMMARY_LEN = 3000
const MAX_PRIOR_TURNS = 6
const MAX_PRIOR_SNIPPET = 600
const MAX_WAIT_SEC = 45
const PROGRESS_THROTTLE_MS = 350
const TAB_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/

export interface AgentTurnExecutionInput {
  account: string
  member: AgentTeamMember
  cwd: string
  prompt: string
  mcpServers?: McpServer[]
  signal: AbortSignal
  onOutput: (chunk: string) => void
  onActivity?: (activity: { label: string; toolCount: number }) => void
}

export interface AgentTurnExecutionResult {
  summary: string
  outputTail: string
}

export type ExecuteAgentTurn = (input: AgentTurnExecutionInput) => Promise<AgentTurnExecutionResult>

export interface AcquireTeamSlotInput {
  teamRun?: string
  workspacePath: string
  account: string
  tabId: string
}

export interface AcquireTeamSlotResult {
  cwd: string
  slotId: string | null
}

export interface AgentTeamEngineOptions {
  store?: AgentTeamStore
  executeTurn?: ExecuteAgentTurn
  acquireSlot?: (input: AcquireTeamSlotInput) => Promise<AcquireTeamSlotResult>
  collectFiles?: (cwd: string) => Promise<string[]>
  broadcast?: (account: string, message: object) => void
  ipcDir?: string
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function raceWithTimeout(promise: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<boolean>(resolve => {
    timer = setTimeout(() => resolve(false), ms)
    timer.unref?.()
  })
  return Promise.race([promise.then(() => true), timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

function pickPermissionOption(
  options: Array<{ optionId: string; kind?: string }>,
  allow: boolean,
): string | null {
  if (allow) {
    return options.find(opt => opt.kind === 'allow_once')?.optionId
      ?? options.find(opt => opt.kind === 'allow_always')?.optionId
      ?? options[0]?.optionId
      ?? null
  }
  return options.find(opt => opt.kind === 'reject_once')?.optionId
    ?? options.find(opt => opt.kind === 'reject_always')?.optionId
    ?? null
}

function permissionPrefix(permission: AgentTeamPermission): string {
  if (permission === 'read-only') {
    return '[Read-only agent: inspect files and report findings only. Do not modify files, run destructive shell commands, or commit.]\n\n'
  }
  return ''
}

function activityFromTool(title: unknown, kind: unknown): string {
  const raw = typeof title === 'string' && title.trim()
    ? title.trim()
    : typeof kind === 'string' && kind.trim()
      ? kind.trim()
      : ''
  return raw.replace(/\s+/g, ' ').slice(0, 120)
}

export async function executeAcpTeamTurn(input: AgentTurnExecutionInput): Promise<AgentTurnExecutionResult> {
  const { account, member, cwd, prompt, mcpServers, signal, onOutput, onActivity } = input
  if (signal.aborted) throw new Error('팀 실행이 취소되었습니다.')

  return runWithAgentAccount(account, async () => {
    const session = await AgentSession.start(
      member.runtime,
      undefined,
      cwd,
      undefined,
      undefined,
      undefined,
      mcpServers?.length ? { mcpServers } : {},
    )
    let text = ''
    let tail = ''
    const seenToolIds = new Set<string>()
    const onAbort = () => {
      try { session.cancel() } catch { /* ignore */ }
      try { session.dispose() } catch { /* ignore */ }
    }
    signal.addEventListener('abort', onAbort, { once: true })

    const detach = session.attach((event: AgentEvent) => {
      if (event.type === 'update') {
        const update = event.update
        if (update.sessionUpdate === 'agent_message_chunk' && !Array.isArray(update.content) && update.content?.type === 'text') {
          text += update.content.text
          tail = `${tail}${update.content.text}`.slice(-MAX_OUTPUT_TAIL)
          onOutput(tail)
        } else if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
          if (typeof update.toolCallId === 'string' && update.toolCallId) seenToolIds.add(update.toolCallId)
          const label = activityFromTool(update.title, update.kind)
          if (label) onActivity?.({ label, toolCount: seenToolIds.size })
        } else if (update.sessionUpdate === 'agent_thought_chunk' && !Array.isArray(update.content) && update.content?.type === 'text') {
          const thought = update.content.text.trim().replace(/\s+/g, ' ').slice(0, 120)
          if (thought) onActivity?.({ label: thought, toolCount: seenToolIds.size })
        }
      } else if (event.type === 'permission') {
        if (member.permission === 'full') {
          const optionId = pickPermissionOption(event.options, true)
          if (optionId) session.answerPermission(event.id, optionId)
        } else {
          const kind = event.toolCall.kind ?? ''
          const allow = READ_ONLY_TOOL_KINDS.has(kind)
          const optionId = pickPermissionOption(event.options, allow)
          session.answerPermission(event.id, optionId)
        }
      }
    })

    try {
      if (member.permission === 'full') {
        await session.useFullAccess()
      } else if (member.permission === 'read-only') {
        const roMode = READ_ONLY_MODES.find(id => session.modes?.availableModes.some(m => m.id === id))
        if (roMode && roMode !== session.modes?.currentModeId) {
          await session.setMode(roMode).catch(() => {})
        }
      }
      if (member.modelId) await session.setModel(member.modelId)
      if (member.thinkingId && member.thinkingConfigId) {
        await session.setThinking(member.thinkingConfigId, member.thinkingId)
      }
      const effectivePrompt = `${permissionPrefix(member.permission)}${prompt}`
      const stop = await session.runOnce(effectivePrompt)
      if (stop !== 'end_turn' || !session.canSubmitWork) throw new Error('Team step did not complete safely')
      if (signal.aborted) throw new Error('팀 실행이 취소되었습니다.')
      const summary = text.trim().slice(-MAX_SUMMARY_LEN) || '(응답 없음)'
      return { summary, outputTail: tail || summary }
    } finally {
      signal.removeEventListener('abort', onAbort)
      detach()
      await session.disposeAndWait()
    }
  })
}

async function defaultAcquireSlot(input: AcquireTeamSlotInput): Promise<AcquireTeamSlotResult> {
  try {
    const pool = await inspectWorktreePool(input.workspacePath)
    if (!pool.supported) throw new Error('Isolation unavailable')
    const acquired = await acquireWorktreeSlot(
      input.workspacePath,
      { mode: 'isolated', tabId: input.tabId, ensureGitignore: true },
      { account: input.account, ownerKind: 'team', teamRun: input.teamRun },
    )
    return { cwd: acquired.cwd, slotId: acquired.slot?.slotId ?? null }
  } catch (error) {
    if (input.teamRun) throw error
    return { cwd: input.workspacePath, slotId: null }
  }
}

async function defaultCollectFiles(cwd: string): Promise<string[]> {
  try {
    const resolved = await resolvePrimaryCheckout(cwd)
    const files = await collectChangedFiles(resolved?.primaryRoot ?? cwd, cwd)
    return files.changedFiles.slice(0, 60)
  } catch {
    return []
  }
}

function formatPriorContext(priorRuns: AgentTeamRun[]): string {
  if (!priorRuns.length) return ''
  const recent = priorRuns.slice(-MAX_PRIOR_TURNS)
  const lines = recent.map((prev, idx) => {
    const turnNo = prev.turnIndex ?? (idx + 1)
    const userPart = prev.task.trim().slice(0, MAX_PRIOR_SNIPPET)
    const replyRaw = prev.finalSummary || prev.error || prev.steps.at(-1)?.summary || ''
    const replyPart = replyRaw.trim().slice(0, MAX_PRIOR_SNIPPET)
    return `[Turn ${turnNo}]\nUser: ${userPart}${replyPart ? `\nTeam: ${replyPart}` : ''}`
  })
  return `이전 대화 맥락:\n${lines.join('\n\n')}`
}

export function renderStagePrompt(
  member: AgentTeamMember,
  run: AgentTeamRun,
  previousStep: AgentTeamStepRun | undefined,
  changedFiles: string[],
  approvalNote?: string,
  options?: { teamRole?: string; priorContext?: string; execution?: AgentExecutionOptions },
): string {
  const byMember = new Map<string, string>()
  for (const step of run.steps) {
    if (step.summary) byMember.set(step.memberId, step.summary)
  }
  const roleTemplate = member.role.trim()
  const hasTemplateVar = /\{\{(task|prev\.summary|git\.changedFiles|approval\.note|members\.[a-zA-Z0-9_-]+\.summary)\}\}/.test(roleTemplate)
  if (hasTemplateVar) {
    const rendered = roleTemplate
      .replaceAll('{{task}}', run.task)
      .replaceAll('{{prev.summary}}', previousStep?.summary ?? '')
      .replaceAll('{{git.changedFiles}}', changedFiles.join('\n'))
      .replaceAll('{{approval.note}}', approvalNote ?? '')
      .replace(/\{\{members\.([a-zA-Z0-9_-]+)\.summary\}\}/g, (_match, id: string) => byMember.get(id) ?? '')
    const extras = [
      options?.teamRole?.trim() ? `팀 역할:\n${options.teamRole.trim()}` : '',
      options?.priorContext || '',
      options?.execution ? agentExecutionOptionsLine(options.execution) : '',
    ].filter(Boolean)
    return extras.length ? `${extras.join('\n\n')}\n\n${rendered}` : rendered
  }

  const parts: string[] = []
  if (options?.teamRole?.trim()) parts.push(`팀 역할:\n${options.teamRole.trim()}`)
  if (roleTemplate) parts.push(`역할 지시:\n${roleTemplate}`)
  if (options?.priorContext) parts.push(options.priorContext)
  parts.push(`작업 목표:\n${run.task}`)
  if (previousStep?.summary) {
    parts.push(`이전 단계(${previousStep.memberName}) 결과:\n${previousStep.summary}`)
  }
  if (approvalNote?.trim()) {
    parts.push(`사용자 승인 메모:\n${approvalNote.trim()}`)
  }
  if (changedFiles.length) {
    parts.push(`현재 변경된 파일:\n${changedFiles.map(file => `- ${file}`).join('\n')}`)
  }
  if (options?.execution) {
    parts.push(agentExecutionOptionsLine(options.execution))
  }
  return parts.join('\n\n')
}

function buildCoordinatorPrompt(
  team: AgentTeamConfig,
  run: AgentTeamRun,
  options?: { priorContext?: string; execution?: AgentExecutionOptions },
): string {
  const roster = team.members.map(member =>
    `- id="${member.id}" | name="${member.name}" | runtime=${member.runtime}${member.modelId ? ` (${member.modelId})` : ''} | permission=${member.permission}${member.role ? ` | role: ${member.role}` : ''}`,
  ).join('\n')
  const leadRole = team.lead?.role.trim()
  return [
    team.role?.trim() ? `팀 역할:\n${team.role.trim()}` : '',
    leadRole ? `리더 역할 지시:\n${leadRole}` : '당신은 이 에이전트 팀의 리더 코디네이터입니다.',
    options?.priorContext || '',
    `작업 목표:\n${run.task}`,
    `호출 가능한 워커 목록 (mew-team MCP 도구로 분배):\n${roster}`,
    '지침:\n1. 필요한 하위 작업을 team_dispatch로 워커에게 맡기세요. 독립된 작업은 parallel=true로 병렬 실행한 뒤 team_wait로 결과를 회수하세요.\n2. 모든 결과를 검증·취합해 명확한 최종 요약을 작성하세요.',
    options?.execution ? agentExecutionOptionsLine(options.execution) : '',
  ].filter(Boolean).join('\n\n')
}

interface ActiveRunControl {
  controller: AbortController
  team: AgentTeamConfig
  promise: Promise<void>
}

interface RunPromptOptions {
  priorContext?: string
  execution?: AgentExecutionOptions
}

export class AgentTeamEngine {
  readonly store: AgentTeamStore
  readonly #executeTurn: ExecuteAgentTurn
  readonly #acquireSlot: (input: AcquireTeamSlotInput) => Promise<AcquireTeamSlotResult>
  readonly #collectFiles: (cwd: string) => Promise<string[]>
  readonly #broadcast: (account: string, message: object) => void
  readonly #ipcDir?: string
  readonly #active = new Map<string, ActiveRunControl>()
  readonly #runOptions = new Map<string, RunPromptOptions>()
  #reconciled = false

  constructor(options: AgentTeamEngineOptions = {}) {
    this.store = options.store ?? agentTeamStore
    this.#executeTurn = options.executeTurn ?? executeAcpTeamTurn
    this.#acquireSlot = options.acquireSlot ?? defaultAcquireSlot
    this.#collectFiles = options.collectFiles ?? defaultCollectFiles
    this.#broadcast = options.broadcast ?? broadcastAccount
    this.#ipcDir = options.ipcDir
  }

  #ensureReconciled(): void {
    if (this.#reconciled) return
    this.#reconciled = true
    this.store.reconcileStaleRuns(new Set(this.#active.keys()))
  }

  listTeams(account: string): AgentTeamConfig[] {
    return this.store.listTeams(account)
  }

  createTeam(account: string, raw: unknown): AgentTeamConfig {
    return this.store.createTeam(account, raw)
  }

  updateTeam(account: string, id: string, raw: unknown): AgentTeamConfig {
    return this.store.updateTeam(account, id, raw)
  }

  deleteTeam(account: string, id: string): void {
    this.store.deleteTeam(account, id)
  }

  listRuns(account: string, workspacePath?: string, tabId?: string): AgentTeamRun[] {
    this.#ensureReconciled()
    return this.store.listRuns(account, workspacePath, tabId)
  }

  getRun(account: string, runId: string): AgentTeamRun | null {
    this.#ensureReconciled()
    return this.store.getRun(account, runId)
  }

  async startRun(account: string, teamId: string, request: AgentTeamStartRequest): Promise<AgentTeamRun> {
    this.#ensureReconciled()
    const team = this.store.getTeam(account, teamId)
    if (!team) throw new AgentTeamError('에이전트 팀을 찾을 수 없습니다', 404)
    const task = typeof request.task === 'string' ? request.task.trim() : ''
    if (!task) throw new AgentTeamError('팀에 전달할 작업 내용을 입력해 주세요')
    const workspacePath = typeof request.workspacePath === 'string' && request.workspacePath.trim() ? request.workspacePath.trim() : ''
    if (!workspacePath) throw new AgentTeamError('프로젝트 경로가 필요합니다')
    const tabId = typeof request.tabId === 'string' && request.tabId.trim() ? request.tabId.trim() : undefined
    if (tabId && !TAB_ID_RE.test(tabId)) throw new AgentTeamError('잘못된 세션 ID입니다')
    const execution = isAgentExecutionOptions(request.execution) ? request.execution : undefined

    let turnIndex: number | undefined
    let priorContext = ''
    if (tabId) {
      const priorRuns = this.store.listRuns(account, workspacePath, tabId).toSorted((a, b) => a.startedAt - b.startedAt)
      if (priorRuns.some(item => item.state === 'running' || item.state === 'waiting_approval')) {
        throw new AgentTeamError('이 팀 세션에서 진행 중인 작업이 끝난 뒤 다음 메시지를 보내세요.', 409)
      }
      turnIndex = priorRuns.length + 1
      priorContext = formatPriorContext(priorRuns)
    }

    const runId = `run-${crypto.randomBytes(6).toString('hex')}`
    const primary = await resolvePrimaryCheckout(workspacePath)
    const verified = !!landingPolicy(primary?.primaryRoot ?? workspacePath)
    if (verified && workspacePath !== primary?.primaryRoot) throw new AgentTeamError('Use the enrolled primary workspace', 409)
    if (verified && !mayVerify(account)) throw new AgentTeamError('Verified work requires owner access', 403)
    const isolate = verified || (request.isolateWorktree ?? team.isolateWorktree ?? true)
    const checkout = isolate
      ? await this.#acquireSlot({ workspacePath, account, tabId: `team-${runId}`, teamRun: verified ? runId : undefined })
      : { cwd: workspacePath, slotId: null }

    if (verified && !checkout.slotId) throw new AgentTeamError('Isolated checkout unavailable', 409)
    const now = Date.now()
    const initialSteps: AgentTeamStepRun[] = team.mode === 'pipeline'
      ? team.members.map((member, index) => ({
        id: `step-${index + 1}-${member.id}`,
        memberId: member.id,
        memberName: member.name,
        kind: 'stage',
        runtime: member.runtime,
        modelId: member.modelId,
        permission: member.permission,
        task,
        state: 'pending',
        slotId: checkout.slotId,
        cwd: checkout.cwd,
      }))
      : [{
        id: `lead-${team.lead!.id}`,
        memberId: team.lead!.id,
        memberName: team.lead!.name,
        kind: 'lead',
        runtime: team.lead!.runtime,
        modelId: team.lead!.modelId,
        permission: team.lead!.permission,
        task,
        state: 'pending',
        slotId: checkout.slotId,
        cwd: checkout.cwd,
      }]

    if (verified && checkout.slotId) {
      await beginTeam(workspacePath, account, runId, checkout.slotId, initialSteps[0].runtime)
    }
    const run: AgentTeamRun = {
      runId,
      ...(verified ? { verified: true } : {}),
      ...(tabId ? { tabId, turnIndex } : {}),
      teamId: team.id,
      teamName: team.name,
      teamIcon: team.icon ?? DEFAULT_TEAM_ICON,
      mode: team.mode,
      account,
      workspacePath,
      cwd: checkout.cwd,
      slotId: checkout.slotId,
      task,
      state: 'running',
      currentStepIndex: 0,
      steps: initialSteps,
      startedAt: now,
      updatedAt: now,
    }
    if (priorContext || execution) {
      this.#runOptions.set(runId, { ...(priorContext ? { priorContext } : {}), ...(execution ? { execution } : {}) })
    }
    this.#persist(run)
    this.#launchExecution(team, run, 0)
    return run
  }

  async resumeRun(account: string, runId: string, note?: string): Promise<AgentTeamRun> {
    this.#ensureReconciled()
    const run = this.store.getRun(account, runId)
    if (!run) throw new AgentTeamError('팀 실행 기록을 찾을 수 없습니다', 404)
    if (run.state !== 'waiting_approval') {
      throw new AgentTeamError('승인 대기 중인 실행만 이어서 진행할 수 있습니다', 409)
    }
    if (run.mode !== 'pipeline') {
      throw new AgentTeamError('순차 파이프라인 실행만 단계 승인을 지원합니다', 409)
    }
    const team = this.store.getTeam(account, run.teamId)
    if (!team) throw new AgentTeamError('원본 팀 설정이 삭제되어 재개할 수 없습니다', 404)

    if (run.verified && (!landingPolicy(run.workspacePath) || !mayVerify(account))) throw new AgentTeamError('Verified access required', 403)
    if (run.verified && run.slotId) await setTeamWriting(run.workspacePath, run.account, run.runId, run.slotId, 'writing')
    const nextIndex = run.currentStepIndex + 1
    run.state = 'running'
    run.updatedAt = Date.now()
    this.#persist(run)
    this.#launchExecution(team, run, nextIndex, note)
    return run
  }

  cancelRun(account: string, runId: string): AgentTeamRun {
    this.#ensureReconciled()
    const run = this.store.getRun(account, runId)
    if (!run) throw new AgentTeamError('팀 실행 기록을 찾을 수 없습니다', 404)
    const active = this.#active.get(runId)
    if (active) active.controller.abort()
    this.#runOptions.delete(runId)
    if (run.state === 'running' || run.state === 'waiting_approval') {
      const now = Date.now()
      run.state = 'cancelled'
      run.updatedAt = now
      run.finishedAt = now
      run.steps = run.steps.map(step => step.state === 'running' || step.state === 'pending'
        ? { ...step, state: 'cancelled', finishedAt: step.state === 'running' ? now : undefined }
        : step)
      this.#persist(run)
      if (run.verified) markTeamInterrupted(run.workspacePath, run.account, run.runId)
    }
    return run
  }

  cancelTabRuns(account: string, tabId: string): number {
    this.#ensureReconciled()
    if (!TAB_ID_RE.test(tabId)) return 0
    const runs = this.store.listRuns(account, undefined, tabId)
    let cancelled = 0
    for (const run of runs) {
      if (run.state === 'running' || run.state === 'waiting_approval') {
        this.cancelRun(account, run.runId)
        cancelled++
      }
    }
    return cancelled
  }

  clearTabRuns(account: string, tabId: string): number {
    this.#ensureReconciled()
    if (!TAB_ID_RE.test(tabId)) throw new AgentTeamError('잘못된 세션 ID입니다')
    const runs = this.store.listRuns(account, undefined, tabId)
    for (const run of runs) {
      if (run.state === 'running') this.#active.get(run.runId)?.controller.abort()
      if (run.verified && (run.state === 'running' || run.state === 'waiting_approval')) {
        markTeamInterrupted(run.workspacePath, run.account, run.runId)
      }
      this.#runOptions.delete(run.runId)
    }
    const deleted = this.store.deleteRunsForTab(account, tabId)
    for (const workspacePath of new Set(deleted.map(run => run.workspacePath))) {
      this.#broadcast(account, { type: 'agent-teams', workspacePath, tabId })
    }
    return deleted.length
  }

  deleteRun(account: string, runId: string): void {
    this.#ensureReconciled()
    const existing = this.store.getRun(account, runId)
    if (!existing) throw new AgentTeamError('팀 실행 기록을 찾을 수 없습니다', 404)
    if (existing.state === 'running') {
      this.#active.get(runId)?.controller.abort()
    }
    if (existing.verified && (existing.state === 'running' || existing.state === 'waiting_approval')) {
      markTeamInterrupted(existing.workspacePath, existing.account, existing.runId)
    }
    this.#runOptions.delete(runId)
    this.store.deleteRun(account, runId)
    this.#broadcast(account, { type: 'agent-teams', workspacePath: existing.workspacePath, runId })
  }

  /** Wait for an in-flight run to settle (primarily for deterministic tests). */
  async waitForIdle(runId: string): Promise<AgentTeamRun | null> {
    const active = this.#active.get(runId)
    if (active) await active.promise
    return null
  }

  #persist(run: AgentTeamRun): void {
    run.updatedAt = Date.now()
    this.store.saveRun(run)
    this.#broadcast(run.account, { type: 'agent-teams', workspacePath: run.workspacePath, runId: run.runId, ...(run.tabId ? { tabId: run.tabId } : {}) })
  }

  #launchExecution(team: AgentTeamConfig, run: AgentTeamRun, startIndex: number, approvalNote?: string): void {
    const controller = new AbortController()
    const promise = (team.mode === 'pipeline'
      ? this.#runPipeline(team, run, startIndex, controller.signal, approvalNote)
      : this.#runCoordinator(team, run, controller.signal)
    ).then(async () => {
      if (!run.verified || run.state !== 'succeeded' || controller.signal.aborted) return
      if (run.steps.some(step => step.state !== 'succeeded' || !step.slotId)) throw new Error('Required team step did not succeed')
      const ids = [...new Set(run.steps.map(step => step.slotId!))]
      await submitTeam(run.workspacePath, run.account, run.runId, ids, run.steps[0].runtime)
      void landFinishedSlots(run.workspacePath).catch(error => console.error('[mew:team-landing]', error))
    }).catch(error => {
      if (controller.signal.aborted || run.state === 'cancelled') return
      const now = Date.now()
      run.state = 'failed'
      run.error = errorMessage(error)
      run.finishedAt = now
      this.#persist(run)
      if (run.verified) markTeamInterrupted(run.workspacePath, run.account, run.runId)
    }).finally(() => {
      if (this.#active.get(run.runId)?.controller === controller) {
        this.#active.delete(run.runId)
      }
      if (run.state !== 'waiting_approval') this.#runOptions.delete(run.runId)
    })
    this.#active.set(run.runId, { controller, team, promise })
  }

  async #runPipeline(
    team: AgentTeamConfig,
    run: AgentTeamRun,
    startIndex: number,
    signal: AbortSignal,
    approvalNote?: string,
  ): Promise<void> {
    const promptOptions = this.#runOptions.get(run.runId)
    let note = approvalNote
    for (let index = startIndex; index < team.members.length; index++) {
      if (signal.aborted) return
      const member = team.members[index]
      const step = run.steps[index]
      if (!step) break
      run.currentStepIndex = index
      step.state = 'running'
      step.startedAt = Date.now()
      this.#persist(run)

      const previousStep = index > 0 ? run.steps[index - 1] : undefined
      const filesBefore = await this.#collectFiles(run.cwd)
      const prompt = renderStagePrompt(member, run, previousStep, filesBefore, note, {
        teamRole: team.role,
        priorContext: promptOptions?.priorContext,
        execution: promptOptions?.execution,
      })
      note = undefined

      let lastBroadcast = 0
      const flushProgress = () => {
        const now = Date.now()
        if (now - lastBroadcast >= PROGRESS_THROTTLE_MS) {
          lastBroadcast = now
          this.#persist(run)
        }
      }
      try {
        const result = await this.#executeTurn({
          account: run.account,
          member,
          cwd: run.cwd,
          prompt,
          signal,
          onOutput: tail => {
            step.outputTail = tail
            flushProgress()
          },
          onActivity: ({ label, toolCount }) => {
            step.activity = label
            step.toolCount = toolCount
            flushProgress()
          },
        })
        if (signal.aborted) return
        step.state = 'succeeded'
        step.activity = undefined
        step.summary = result.summary
        step.outputTail = result.outputTail
        step.changedFiles = await this.#collectFiles(run.cwd)
        step.finishedAt = Date.now()

        if (member.pauseAfter && index < team.members.length - 1) {
          if (run.verified && run.slotId) await setTeamWriting(run.workspacePath, run.account, run.runId, run.slotId, 'paused')
          run.state = 'waiting_approval'
          this.#persist(run)
          return
        }
        this.#persist(run)
      } catch (error) {
        if (signal.aborted) return
        const now = Date.now()
        step.state = 'failed'
        step.activity = undefined
        step.error = errorMessage(error)
        step.finishedAt = now
        for (let rest = index + 1; rest < run.steps.length; rest++) {
          if (run.steps[rest].state === 'pending') run.steps[rest].state = 'skipped'
        }
        run.state = 'failed'
        run.error = `${member.name}: ${step.error}`
        run.finishedAt = now
        this.#persist(run)
        if (run.verified) markTeamInterrupted(run.workspacePath, run.account, run.runId)
        return
      }
    }

    if (signal.aborted) return
    const lastCompleted = [...run.steps].reverse().find(step => step.state === 'succeeded')
    run.state = 'succeeded'
    run.finalSummary = lastCompleted?.summary
    run.finishedAt = Date.now()
    this.#persist(run)
  }

  async #runCoordinator(team: AgentTeamConfig, run: AgentTeamRun, signal: AbortSignal): Promise<void> {
    const lead = team.lead
    const leadStep = run.steps[0]
    if (!lead || !leadStep) throw new AgentTeamError('코디네이터 리더 설정이 없습니다')
    const promptOptions = this.#runOptions.get(run.runId)

    const maxDispatches = team.maxDispatches ?? DEFAULT_MAX_DISPATCHES
    const maxParallel = team.maxParallel ?? DEFAULT_MAX_PARALLEL
    let dispatchSeq = 0
    const pendingPromises = new Map<string, Promise<AgentTeamStepRun>>()

    const activeCount = () => [...pendingPromises.keys()].filter(id => run.steps.find(step => step.id === id)?.state === 'running').length

    const summarizeDispatch = (step: AgentTeamStepRun) => ({
      dispatchId: step.id,
      memberId: step.memberId,
      memberName: step.memberName,
      state: step.state,
      slotId: step.slotId ?? null,
      summary: step.summary ?? null,
      changedFiles: step.changedFiles ?? [],
      error: step.error ?? null,
    })

    const launchWorker = async (args: { memberId: string; task: string; parallel?: boolean; isolated?: boolean }) => {
      if (signal.aborted) throw new Error('팀 실행이 취소되었습니다.')
      const member = team.members.find(candidate => candidate.id === args.memberId)
      if (!member) throw new Error(`등록되지 않은 워커입니다: ${args.memberId}`)
      if (dispatchSeq >= maxDispatches) {
        throw new Error(`최대 워커 호출 횟수(${maxDispatches})를 초과했습니다.`)
      }
      if (activeCount() >= maxParallel) {
        throw new Error(`동시 실행 워커 한도(${maxParallel})에 도달했습니다. team_wait로 기존 작업을 마친 뒤 다시 호출하세요.`)
      }

      const dispatchId = `dispatch-${++dispatchSeq}-${member.id}`
      const useIsolatedSlot = run.verified || (args.parallel === true && member.permission === 'full' && args.isolated !== false)
      const workerCheckout = useIsolatedSlot
        ? await this.#acquireSlot({ workspacePath: run.workspacePath, account: run.account, tabId: `team-${run.runId}-${dispatchId}`, teamRun: run.verified ? run.runId : undefined })
        : { cwd: run.cwd, slotId: run.slotId ?? null }

      if (run.verified && !workerCheckout.slotId) throw new AgentTeamError('Worker isolation unavailable', 409)
      const step: AgentTeamStepRun = {
        id: dispatchId,
        memberId: member.id,
        memberName: member.name,
        kind: 'dispatch',
        runtime: member.runtime,
        modelId: member.modelId,
        permission: member.permission,
        task: args.task,
        state: 'running',
        slotId: workerCheckout.slotId,
        cwd: workerCheckout.cwd,
        startedAt: Date.now(),
      }
      run.steps.push(step)
      this.#persist(run)

      let lastBroadcast = 0
      const flushWorkerProgress = () => {
        const now = Date.now()
        if (now - lastBroadcast >= PROGRESS_THROTTLE_MS) {
          lastBroadcast = now
          this.#persist(run)
        }
      }
      const workerPrompt = [
        team.role?.trim() ? `팀 역할:\n${team.role.trim()}` : '',
        member.role.trim() ? `역할 지시:\n${member.role.trim()}` : '',
        promptOptions?.priorContext || '',
        `상위 목표:\n${run.task}`,
        `리더가 할당한 하위 작업:\n${args.task}`,
        promptOptions?.execution ? agentExecutionOptionsLine(promptOptions.execution) : '',
      ].filter(Boolean).join('\n\n')

      const workerPromise = this.#executeTurn({
        account: run.account,
        member,
        cwd: workerCheckout.cwd,
        prompt: workerPrompt,
        signal,
        onOutput: tail => {
          step.outputTail = tail
          flushWorkerProgress()
        },
        onActivity: ({ label, toolCount }) => {
          step.activity = label
          step.toolCount = toolCount
          flushWorkerProgress()
        },
      }).then(async result => {
        if (!signal.aborted) {
          step.state = 'succeeded'
          step.activity = undefined
          step.summary = result.summary
          step.outputTail = result.outputTail
          step.changedFiles = await this.#collectFiles(workerCheckout.cwd)
          step.finishedAt = Date.now()
          this.#persist(run)
        }
        return step
      }).catch(error => {
        if (!signal.aborted) {
          step.state = 'failed'
          step.activity = undefined
          step.error = errorMessage(error)
          step.finishedAt = Date.now()
          this.#persist(run)
        }
        return step
      }).finally(() => {
        pendingPromises.delete(dispatchId)
      })

      pendingPromises.set(dispatchId, workerPromise)

      if (args.parallel) {
        return {
          dispatchId,
          memberId: member.id,
          memberName: member.name,
          state: 'running',
          slotId: workerCheckout.slotId,
        }
      }

      const settled = await raceWithTimeout(workerPromise, MAX_WAIT_SEC * 1000)
      if (!settled) {
        return {
          ...summarizeDispatch(step),
          timedOut: true,
          note: 'Worker is still running; call team_wait to finish.',
        }
      }
      return summarizeDispatch(step)
    }

    const waitForWorkers = async (args: { dispatchIds?: string[]; timeoutSec?: number }) => {
      const targetIds = args.dispatchIds?.length
        ? args.dispatchIds
        : [...pendingPromises.keys()]
      const waitList = targetIds.map(id => pendingPromises.get(id)).filter((p): p is Promise<AgentTeamStepRun> => !!p)
      const limitSec = Math.min(Math.max(args.timeoutSec ?? MAX_WAIT_SEC, 1), MAX_WAIT_SEC)
      let timedOut = false
      if (waitList.length) {
        const done = await raceWithTimeout(Promise.allSettled(waitList), limitSec * 1000)
        timedOut = !done
      }
      const steps = targetIds.length
        ? run.steps.filter(step => step.kind === 'dispatch' && targetIds.includes(step.id))
        : run.steps.filter(step => step.kind === 'dispatch')
      return {
        timedOut,
        dispatches: steps.map(summarizeDispatch),
      }
    }

    let boundMcp: BoundAgentTeamMcp | null = null
    try {
      boundMcp = await bindAgentTeamMcp(run.runId, run.account, {
        listMembers: () => ({
          mode: 'coordinator',
          remainingDispatches: Math.max(0, maxDispatches - dispatchSeq),
          maxParallel,
          activeWorkers: activeCount(),
          members: team.members.map(member => ({
            id: member.id,
            name: member.name,
            runtime: member.runtime,
            modelId: member.modelId || null,
            permission: member.permission,
            role: member.role,
          })),
        }),
        dispatch: launchWorker,
        wait: waitForWorkers,
        status: () => ({
          remainingDispatches: Math.max(0, maxDispatches - dispatchSeq),
          activeWorkers: activeCount(),
          dispatches: run.steps.filter(step => step.kind === 'dispatch').map(summarizeDispatch),
        }),
      }, this.#ipcDir)

      leadStep.state = 'running'
      leadStep.startedAt = Date.now()
      this.#persist(run)

      let lastBroadcast = 0
      const flushLeadProgress = () => {
        const now = Date.now()
        if (now - lastBroadcast >= PROGRESS_THROTTLE_MS) {
          lastBroadcast = now
          this.#persist(run)
        }
      }
      const result = await this.#executeTurn({
        account: run.account,
        member: lead,
        cwd: run.cwd,
        prompt: buildCoordinatorPrompt(team, run, promptOptions),
        mcpServers: [boundMcp.config],
        signal,
        onOutput: tail => {
          leadStep.outputTail = tail
          flushLeadProgress()
        },
        onActivity: ({ label, toolCount }) => {
          leadStep.activity = label
          leadStep.toolCount = toolCount
          flushLeadProgress()
        },
      })

      if (pendingPromises.size) {
        await Promise.allSettled([...pendingPromises.values()])
      }
      if (signal.aborted) return

      leadStep.state = 'succeeded'
      leadStep.activity = undefined
      leadStep.summary = result.summary
      leadStep.outputTail = result.outputTail
      leadStep.changedFiles = await this.#collectFiles(run.cwd)
      leadStep.finishedAt = Date.now()
      run.state = 'succeeded'
      run.finalSummary = result.summary
      run.finishedAt = Date.now()
      this.#persist(run)
    } catch (error) {
      if (signal.aborted) return
      const now = Date.now()
      leadStep.state = 'failed'
      leadStep.activity = undefined
      leadStep.error = errorMessage(error)
      leadStep.finishedAt = now
      run.state = 'failed'
      run.error = `${lead.name}: ${leadStep.error}`
      run.finishedAt = now
      this.#persist(run)
      if (run.verified) markTeamInterrupted(run.workspacePath, run.account, run.runId)
    } finally {
      boundMcp?.close()
    }
  }
}

export const agentTeamEngine = new AgentTeamEngine()
