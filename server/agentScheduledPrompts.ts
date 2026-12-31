import { getUser } from './auth.ts'
import { agentSettingsAccount, runWithAgentAccount } from './agent-account-settings.ts'
// 에이전트 탭에 한 번만 보내는 예약 프롬프트. 브라우저 탭과 감독 프로세스가 모두 꺼져도
// 실행되어야 하므로, 목록은 DATA_DIR에 저장하고 서버 시작 때 다시 타이머를 건다.
import crypto from 'node:crypto'
import path from 'node:path'
import { composeRuntimePrompt, RUNTIMES } from './agentRuntimes.ts'
import { listSkills } from './skills.ts'
import { isAgentExecutionOptions } from '../shared/agent-execution-options.ts'
import { validAgentReply } from '../shared/agent-reply.ts'
import { SlotWriter } from './worktree-writer.ts'
import { AgentScheduledPromptError, readScheduledPrompts as read, writeScheduledPrompts as write, type AgentScheduledPrompt } from './agent-scheduled-store.ts'

export { AgentScheduledPromptError, type AgentScheduledPrompt }
const TAB_ID = /^[A-Za-z0-9_-]{1,64}$/
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/
const MAX_PROMPT = 100_000

type AgentScheduledPromptScope = Pick<AgentScheduledPrompt, 'runtime' | 'tab' | 'cwd'>

function belongsToAccount(job: AgentScheduledPrompt): boolean {
  return job.account === undefined || job.account === agentSettingsAccount()
}

function validate(input: unknown): Omit<AgentScheduledPrompt, 'id' | 'createdAt'> {
  if (!input || typeof input !== 'object') throw new AgentScheduledPromptError('예약 전송 내용이 올바르지 않습니다')
  const value = input as Record<string, unknown>
  const runtime = typeof value.runtime === 'string' ? value.runtime : ''
  const tab = typeof value.tab === 'string' ? value.tab : ''
  const cwd = typeof value.cwd === 'string' ? value.cwd : ''
  const sessionId = typeof value.sessionId === 'string' ? value.sessionId : ''
  const text = typeof value.text === 'string' ? value.text.trim() : ''
  const when = new Date(typeof value.at === 'string' ? value.at : '')
  const skills = Array.isArray(value.skills) ? value.skills.filter((name): name is string => typeof name === 'string') : []
  const execution = value.execution === undefined ? undefined : isAgentExecutionOptions(value.execution) ? { build: value.execution.build, deploy: value.execution.deploy } : null
  const reply = validAgentReply(value.reply)
  if (execution === null) throw new AgentScheduledPromptError('예약 전송의 실행 설정이 올바르지 않습니다')
  if (RUNTIMES[runtime]?.surface !== 'acp' || !TAB_ID.test(tab) || !path.isAbsolute(cwd) || !SESSION_ID.test(sessionId)) throw new AgentScheduledPromptError('예약할 에이전트 세션이 올바르지 않습니다')
  if (!text || text.length > MAX_PROMPT) throw new AgentScheduledPromptError('예약할 메시지를 입력하세요')
  if (Number.isNaN(when.getTime()) || when.getTime() <= Date.now()) throw new AgentScheduledPromptError('미래의 날짜와 시간을 고르세요')
  return { runtime, tab, cwd, sessionId, text, skills: [...new Set(skills)],
    ...(execution ? { execution } : {}),
    ...(runtime === 'antigravity' && value.disableMewInstructions === true ? { disableMewInstructions: true } : {}),
    ...(reply ? { reply: { ...reply, sessionId: reply.sessionId ?? sessionId } } : {}), at: when.toISOString() }
}

function validateScope(input: unknown): AgentScheduledPromptScope {
  if (!input || typeof input !== 'object') throw new AgentScheduledPromptError('예약 메시지 범위가 올바르지 않습니다')
  const value = input as Record<string, unknown>
  const runtime = typeof value.runtime === 'string' ? value.runtime : ''
  const tab = typeof value.tab === 'string' ? value.tab : ''
  const cwd = typeof value.cwd === 'string' ? value.cwd : ''
  if (RUNTIMES[runtime]?.surface !== 'acp' || !TAB_ID.test(tab) || !path.isAbsolute(cwd)) throw new AgentScheduledPromptError('예약 메시지 범위가 올바르지 않습니다')
  return { runtime, tab, cwd }
}

let timer: NodeJS.Timeout | null = null
let running = false
function eligible(job: AgentScheduledPrompt): boolean {
  if (!job.account) return true // Older installation-wide schedules have no account.
  const user = getUser(job.account)
  return user?.role === 'owner' && !user.mustChangePassword
}
function arm() {
  if (timer) clearTimeout(timer)
  const jobs = read()
  const next = jobs.filter(eligible).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0]
  // ponytail: agent hosts add usage-limit continuations to the file directly, and a host-side owner
  // recovery can make a dormant schedule eligible, so re-read at least once a minute. Switch to a
  // host-to-server notification if minute-level pickup for host-added jobs is too slow.
  const delay = next ? Math.max(0, Date.parse(next.at) - Date.now()) : 60_000
  timer = setTimeout(() => void runDue(), Math.min(delay, 60_000))
  timer.unref?.()
}
async function dispatch(job: AgentScheduledPrompt) {
  const { connectAgentHost } = await import('./agentHost.ts')
  if (!eligible(job)) throw new AgentScheduledPromptError('예약 소유자 로그인이 필요합니다')
  const writer = new SlotWriter(job.cwd, job.account ?? '', job.tab, job.runtime)
  if (writer.validate() ? writer.lease !== job.slotLease : !!job.slotLease) throw new AgentScheduledPromptError('Stale scheduled slot lease')
  const client = await connectAgentHost(job.runtime, job.tab, job.cwd, {}, job.sessionId)
  try {
    const wanted = new Set(job.skills)
    const skipMewInstructions = job.runtime === 'antigravity' && job.disableMewInstructions === true
    const promptText = !skipMewInstructions && wanted.size ? composeRuntimePrompt(job.runtime, job.text, listSkills(job.cwd, job.runtime).filter((skill) => wanted.has(skill.name))) : job.text
    // prompt()는 실행 중인 세션에 자동으로 큐잉한다. 새 감독은 resume 힌트로 원 세션을 먼저 load한다.
    const settings = skipMewInstructions || job.execution
      ? { model: '', thinking: '', permission: '', ...(skipMewInstructions ? { disableMewInstructions: true } : {}), ...(job.execution ? { execution: job.execution } : {}) }
      : undefined
    // scheduledId lets the host run the message in place of the queue slot it has held for it.
    client.send({ type: 'prompt', text: job.text, promptText, automatic: true, scheduledId: job.id, ...(settings ? { settings } : {}),
      ...(job.reply ? { reply: job.reply } : {}) })
  } finally { client.close() }
}
async function runDue() {
  if (running) return
  running = true
  try {
    const due = read().filter((job) => eligible(job) && Date.parse(job.at) <= Date.now())
    const retry = new Map<string, AgentScheduledPrompt>()
    for (const job of due) {
      try {
        await runWithAgentAccount(job.account ?? null, () => dispatch(job))
      } catch (err) {
        // 서버가 막 재시작했거나 런타임이 잠깐 준비 중이어도 예약을 잃지 않는다.
        console.error('[mew:agent-schedule] 실행 실패:', err)
        retry.set(job.id, { ...job, at: new Date(Date.now() + 60_000).toISOString() })
      }
    }
    // Re-read: hosts may have added or removed jobs while dispatch awaited.
    const done = new Set(due.map(job => job.id))
    if (due.length) write(read().flatMap(job => retry.get(job.id) ?? (done.has(job.id) ? [] : [job])))
  } finally { running = false; arm() }
}
export function scheduleAgentPrompt(input: unknown): AgentScheduledPrompt {
  const job: AgentScheduledPrompt = { ...validate(input), account: agentSettingsAccount(), id: crypto.randomUUID(), createdAt: new Date().toISOString() }
  const writer = new SlotWriter(job.cwd, job.account ?? '', job.tab, job.runtime)
  if (writer.validate()) job.slotLease = writer.lease
  const jobs = read(); jobs.push(job); write(jobs); arm(); syncHost(job); return job
}

/** Lets a running agent host re-read its tab's schedules so its queue holds their slots. */
function syncHost(scope: AgentScheduledPromptScope) {
  void import('./agentHost.ts')
    .then(({ connectExistingAgentHost }) => connectExistingAgentHost(scope.runtime, scope.tab, scope.cwd))
    .then(client => { client.send({ type: 'sync_scheduled' }); client.close() })
    .catch(() => { /* No running host: it syncs when it starts. */ })
}

/** 현재 에이전트 탭의 아직 실행되지 않은 메시지만 시간순으로 돌려준다. */
export function listAgentScheduledPrompts(input: unknown): AgentScheduledPrompt[] {
  const scope = validateScope(input)
  return read()
    .filter((job) => belongsToAccount(job) && job.runtime === scope.runtime && job.tab === scope.tab && job.cwd === scope.cwd)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
}

/** 같은 탭·런타임·작업 경로에 속한 예약만 취소할 수 있다. */
export function cancelAgentScheduledPrompt(input: unknown): boolean {
  if (!input || typeof input !== 'object') throw new AgentScheduledPromptError('예약 메시지를 찾을 수 없습니다')
  const value = input as Record<string, unknown>
  const id = typeof value.id === 'string' ? value.id : ''
  if (!id) throw new AgentScheduledPromptError('예약 메시지를 찾을 수 없습니다')
  const scope = validateScope(value)
  const jobs = read()
  const keep = jobs.filter((job) => !(job.id === id && belongsToAccount(job) && job.runtime === scope.runtime && job.tab === scope.tab && job.cwd === scope.cwd))
  if (keep.length === jobs.length) return false
  write(keep)
  arm()
  syncHost(scope)
  return true
}

function validateTab(tab: unknown): string {
  if (typeof tab !== 'string' || !TAB_ID.test(tab)) throw new AgentScheduledPromptError('예약 메시지 범위가 올바르지 않습니다')
  return tab
}

/** 런타임·작업 경로를 바꾼 뒤의 예약까지 포함해, 탭 하나에 남은 예약 수를 센다. */
export function countAgentTabScheduledPrompts(tab: unknown): number {
  const id = validateTab(tab)
  return read().filter((job) => job.tab === id && belongsToAccount(job)).length
}

/** 탭을 닫으면 그 탭의 모든 예약을 취소한다. 취소한 수를 돌려준다. */
export function cancelAgentTabScheduledPrompts(tab: unknown): number {
  const id = validateTab(tab)
  const jobs = read()
  const keep = jobs.filter((job) => !(job.tab === id && belongsToAccount(job)))
  if (keep.length === jobs.length) return 0
  write(keep)
  arm()
  return jobs.length - keep.length
}

/** 아직 실행되지 않은 같은 탭의 예약 메시지 내용과 시각을 바꾼다. */
export function updateAgentScheduledPrompt(input: unknown): AgentScheduledPrompt {
  if (!input || typeof input !== 'object') throw new AgentScheduledPromptError('예약 메시지를 찾을 수 없습니다')
  const value = input as Record<string, unknown>
  const id = typeof value.id === 'string' ? value.id : ''
  const text = typeof value.text === 'string' ? value.text.trim() : ''
  const at = new Date(typeof value.at === 'string' ? value.at : '')
  const skills = Array.isArray(value.skills) ? value.skills.filter((name): name is string => typeof name === 'string') : []
  if (!id || !text || text.length > MAX_PROMPT) throw new AgentScheduledPromptError('예약할 메시지를 입력하세요')
  if (Number.isNaN(at.getTime()) || at.getTime() <= Date.now()) throw new AgentScheduledPromptError('미래의 날짜와 시간을 고르세요')
  const scope = validateScope(value)
  const jobs = read()
  const index = jobs.findIndex((job) => job.id === id && belongsToAccount(job) && job.runtime === scope.runtime && job.tab === scope.tab && job.cwd === scope.cwd)
  if (index < 0) throw new AgentScheduledPromptError('예약 메시지를 찾을 수 없습니다')
  const existing = jobs[index]
  const job = { ...existing, account: existing.account ?? agentSettingsAccount(), text, skills: [...new Set(skills)], at: at.toISOString() }
  jobs[index] = job
  write(jobs)
  arm()
  syncHost(job)
  return job
}
export function startAgentScheduledPrompts() { arm() }
