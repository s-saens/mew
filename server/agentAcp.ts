import { assertRuntimeEnabled, removedRuntimeMessage, runtimeRemovals } from './runtimeRemovalState.ts'
import { AGENT_ACCOUNT_ENV, agentSettingsAccount, runWithAgentAccount } from './agent-account-settings.ts'
import { isDeepStrictEqual } from 'node:util'
import { sharedMcpDirectory, sharedMcpRuntimeName, sharedMcpServers } from './shared-mcp.ts'
import { sharedMcpAuthStatus } from './shared-mcp-oauth.ts'
import { resolveMcpUsage } from './mcp-management.ts'
import { HistoryIndex, validHistoryDetailsRequest, type HistoryRequest, type HistoryPage, type HistoryPosition, type HistoryDetailsRequest, type HistoryDetails, type HistoryWorkPending } from '../shared/agent-history.ts'
import { agentDisplayEvent, compactHistoryWork, isSessionTitleTool } from '../shared/agent-display.ts'
import { randomUUID } from 'node:crypto'
import { agentGitEnv } from './agent-git-identity.ts'
import { SlotWriter } from './worktree-writer.ts'
import { emitNotificationIpc } from './notification-ipc.ts'
import { agentCard } from './agent-card.ts'
import { AGENT_IMAGE_MIME_TYPES, type AgentAttachmentInput, type AgentAttachmentRef } from '../shared/agent-attachment.ts'
import { buildAgentPromptContentBlocks } from './agent-prompt-media.ts'
import { agentReplyPrompt, validAgentReply, type AgentReplyReference } from '../shared/agent-reply.ts'
import { agentReplySource } from './agent-reply-context.ts'
import { agentExecutionOptionsLine, type AgentExecutionOptions } from '../shared/agent-execution-options.ts'
import { isFastMode, supportedSpeed, type FastConfig, type FastMode } from '../shared/agent-fast-mode.ts'
import { splitCodexModelId, splitModelVariant, modelVariantId, usesCompositeEffort, MODEL_EFFORT_CONFIG_ID, claudeModelName } from '../shared/codex-models.ts'
// ACP(Agent Client Protocol) 클라이언트 — 에이전트를 child process로 띄우고 **워크스페이스**에 묶는다.
// 벤더 전환은 spawn 대상 교체다(런타임 등록표 RUNTIMES). 자체 어댑터 인터페이스는 두지 않는다 — ACP가 인터페이스다.
// 결정 기준본: docs/decisions/0034-mew-agent-panel-acp-reintroduction.md,
// 워크스페이스 스코프·런타임 전환은 docs/decisions/0043-mew-agent-workspace-scope-and-runtimes.md
//
// 스코프는 프로젝트가 아니라 워크스페이스다 — 어느 프로젝트를 보고 있든 같은 창이 뜬다. 레포를 오가며
// 시키는 일(문서는 docs에, 코드는 제품 레포에)이 창을 바꾸지 않고 한 대화에서 되게 하려는 것.
// 대화를 여럿 굴리는 축은 프로젝트가 아니라 **창의 탭**이다 — 탭 하나에 세션 하나, 자식 프로세스 하나.
//
// 보안 경계는 한 겹이다 — 이 모듈을 붙이는 WS가 owner/manager만 통과시킨다(server/agentWs.ts).
// 파일 도구도 Bash도 mew 서버와 같은 유닉스 사용자 권한으로 돌고 경로 스코프가 없다. 창을 열어 주는 것은
// 무인 셸을 주는 것과 같다(ADR 0044). 실질 격리는 OS 층이며 아직 없다.
import { execFileSync, type ChildProcess } from 'node:child_process'
import { spawnHostProcess, stopProcessGroup, processGroupAlive } from './platform/process.ts'
import { Readable, Writable } from 'node:stream'
import fs from 'node:fs'
import { agentOomKills, killMemoryScope, memoryPressure, memoryScopeCommand, readAgentMemory, type MemoryReader } from './agent-memory.ts'
import { promptGuidance } from './agent-prompt-guidance.ts'
import { readAgentContext, captureAgentContext, refreshAgentContext, restoreAgentContext, saveAgentContext } from './agent-context.ts'
import { contextBlock, stripMewContext } from './project-context-text.ts'
import { restoreUserPrompt } from '../shared/agent-user-message.ts'
import { currentSkillPolicy, skillRuntimeEnvironment, skillRuntimeSessionOptions } from './skill-runtime-policy.ts'
import type { AgentContextBinding } from '../shared/project-agent-context.ts'
import { antigravityAuthUrl, antigravityQuotaNotice } from './antigravityAcp.ts'
import { accessIssueFromError, type AccessIssue } from '../shared/agent-access.ts'
import { readClaudeLoginStatus } from './agentAccount.ts'
import { readAgentCapacityRetrySettings } from './agent-guidance.ts'
import { capacityContinuationPrompt, isModelCapacityError, terminalCapacityMessage, waitForCapacityRetry } from './agent-capacity.ts'
import { terminalUsageLimitMessage, usageLimitContinuationPrompt, usageLimitResetAt } from './agent-usage-limit.ts'
import { addScheduledPrompt, removeScheduledPrompt, scheduledPromptsForTab } from './agent-scheduled-store.ts'
import {
  ClientSideConnection,
  ndJsonStream,
  PROTOCOL_VERSION,
  type AgentCapabilities,
  type McpServer,
  type ContentBlock,
  type AuthMethod,
  type AuthenticateRequest,
  type Client,
  type PermissionOption,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SessionInfo,
  type SessionModelState,
  type SessionModeState,
  type SessionConfigOption,
  type SessionNotification,
  type ToolCallUpdate,
} from '@agentclientprotocol/sdk'
import { workspacePaths } from './paths.ts'
import { UsageReader, type Usage } from './agentUsage.ts'
import { isNodeAdapter, withNodeHeapLimit } from './adapter-heap.ts'
import { persistedTranscriptCount, readAgentTranscript, reconcileAgentTranscript, assignAgentBubbleIds, transcriptKey, writeAgentTranscript } from './agentTranscript.ts'
import { carriedContext, carryTranscript, recordCarry } from './agentRuntimeCarry.ts'
import { isManagedWorktreeSlotPath, slotRuntimeEnvForCwd } from './git-worktree-pool.ts'
import { listSessionsFromDisk, stripLocalCommandMeta } from './agentSessionList.ts'
import { readAgentDefault, type AgentRuntimeDefault } from './agentDefaults.ts'
import {
  BACKGROUND_TASKS_METHOD,
  BACKGROUND_TASK_PROGRESS_METHOD,
  SESSION_STATE_METHOD,
  ToolBackgroundTracker,
  applyBackgroundTaskProgress,
  backgroundTaskNotification,
  backgroundTaskProgressNotification,
  nextBackgroundTasks,
  sessionStateNotification,
  withBackgroundTaskPreload,
} from './agent-background-tasks.ts'
import type { AgentBackgroundTask } from '../shared/agent-background-task.ts'
export {
  acpRuntimeList,
  acpSurfaceRuntimeList,
  DEFAULT_RUNTIME,
  isAcpRuntime,
  isRuntime,
  isRuntimeLoginMethod,
  RUNTIMES,
  RUNTIME_LOGIN_METHOD_ID,
  runtimeLoginSpec,
  type SpawnSpec,
} from './agentRuntimes.ts'
import {
  resolvedSpec,
  refreshSelectedRuntimePrompt,
  selectedRuntimePrompt,
  RUNTIMES,
  isRuntimeLoginMethod,
  runtimeLoginSpec,
  type SpawnSpec,
} from './agentRuntimes.ts'

/** 에이전트와 그 자손에 심는 주인 표식 — 값은 AgentSession을 소유한 프로세스 pid다(reapOrphanAgents가 읽는다) */
const OWNER_ENV = 'MEW_AGENT_OWNER'
// 에이전트 셸에서 띄운 서버·감독도 그 에이전트의 자식이 아니다. 물려받은 표식을 두면 여기서 띄운 감독과 터미널까지
// 그 에이전트가 끝난 뒤 고아로 걷힌다.
delete process.env[OWNER_ENV]

/**
 * 새 세션은 그 런타임에서 **가장 많이 열린 모드**로 시작한다 — 에이전트 창은 터미널과 같은 게이트를
 * 쓰는 owner/manager 전용 도구이고, 승인 프롬프트는 그 사람이 이미 가진 권한을 다시 묻는 것뿐이다
 * (ADR 0037). 한 가지 값으로 못 박지 않는 이유는 런타임마다 이름이 다르기 때문이다:
 * claude는 `bypassPermissions`, codex는 `agent-full-access`, hermes는 `dont_ask`가 그 자리다
 * (claude에도 `dontAsk`가 있지만 그쪽은 "미리 승인 안 된 건 거절"이라 뜻이 반대다 — 순서로 갈린다).
 * 앞에서부터 그 세션이 광고한 것 중 처음 맞는 것을 고른다. 되돌리려면 `MEW_AGENT_MODE=default`처럼
 * 모드 id를 박아 준다(그 하나만 시도한다).
 */
const MODE_OVERRIDE = process.env.MEW_AGENT_MODE || null
/** Runtime-advertised modes that skip approval prompts. Claude's `dontAsk` denies instead, so it is absent. */
const NATIVE_FULL_ACCESS_MODES = [
  'bypassPermissions',
  'agent-full-access',
  'full-access',
  'full_access',
  'fullAccess',
  'yolo',
  'dont_ask',
]
/**
 * Added to runtimes that advertise no native full-access mode (Antigravity, for example). The adapter stays in
 * its starting mode and Mew answers each permission request with its allow option. ADR 0274.
 */
export const MEW_FULL_ACCESS_MODE = 'mew-full-access'
const FULL_ACCESS_MODES = [...NATIVE_FULL_ACCESS_MODES, MEW_FULL_ACCESS_MODE, 'dontAsk']

/** Appends the Mew full-access mode when the runtime advertises none of its own. */
export function withMewFullAccess(availableModes: SessionModeState['availableModes']): SessionModeState['availableModes'] {
  if (availableModes.some(mode => mode.id === MEW_FULL_ACCESS_MODE || NATIVE_FULL_ACCESS_MODES.includes(mode.id))) return availableModes
  return [...availableModes, { id: MEW_FULL_ACCESS_MODE, name: 'Full access', description: 'Mew approves every permission request' }]
}

/** 작업이 끝났고 붙어 있는 창도 없는 채로 이만큼 지나면 에이전트를 죽인다 */
export const AGENT_IDLE_MS = 30 * 60_000

/** An idle session stops its adapter and CLI after this long, even with a window attached, and
 *  reloads the conversation on the next prompt. MEW_AGENT_HIBERNATE_MS=0 turns it off. ADR 0252. */
export const AGENT_HIBERNATE_MS = (() => {
  const value = Number(process.env.MEW_AGENT_HIBERNATE_MS ?? 20 * 60_000)
  return Number.isFinite(value) && value >= 0 ? value : 20 * 60_000
})()

/** 어댑터를 띄운 뒤 ACP 핸드셰이크가 이만큼 걸리면 포기한다 — 정상이면 몇 초다 */
const HANDSHAKE_TIMEOUT_MS = 30_000
/** Reloading a long conversation after hibernation can take longer than a handshake. */
const WAKE_LOAD_TIMEOUT_MS = 120_000

/** 준비/복원 병목만 기록한다. 세션 ID·프롬프트·인증 응답은 로그에 넣지 않는다. */
async function measureAgentPhase<T>(runtime: string, phase: string, operation: () => Promise<T>): Promise<T> {
  const started = performance.now()
  let ok = false
  try {
    const result = await operation()
    ok = true
    return result
  } finally {
    console.info(`[mew:agent-timing:${runtime}] ${phase} ${Math.round(performance.now() - started)}ms ${ok ? 'ok' : 'failed'}`)
  }
}

type QueuedPrompt = {
  kind: 'prompt'
  resumeLanding?: boolean
  /** 창에 보여 줄 원문 */
  text: string
  /** ACP 런타임에 실제로 보낼 프롬프트 */
  promptText: string
  attachments?: AgentAttachmentInput[]
  images: AgentImage[]
  imageRefs: AgentImageRef[]
  settings?: AgentMessageSettings
  reply?: AgentReplyReference
}

type AgentImage = { data: string; mimeType: string }
/** 대화 전사에는 바이트 대신 프로젝트 안의 업로드 경로만 남긴다. */
export type AgentImageRef = { path: string; mimeType: string }
/** 사용자가 전송을 누른 순간의 실행 설정. 대화 전사에 남겨 각 질문의 조건을 재현한다. */
export type AgentMessageSettings = { fastMode?: FastMode; runtime?: string; uiLocale?: string; execution?: AgentExecutionOptions; disableMewInstructions?: boolean; model: string; thinking: string; permission: string; modelId?: string; thinkingId?: string; thinkingConfigId?: string; modeId?: string }

/** 큐 안의 세션 경계. 뒤의 프롬프트는 새 ACP 세션에 전달한다. */
type QueuedClear = { kind: 'clear'; text: '/clear' }
/** Non-AI work shares queue ordering but never enters the ACP prompt or transcript. */
export type AgentQueuedTask = {
  id: string
  text: string
  run: (context: { sessionId: string; afterUserCount: number }) => Promise<void>
  cancel: () => void
  succeeded?: () => boolean
}
type QueuedCli = AgentQueuedTask & { kind: 'cli' }
/** Holds a scheduled message's place: nothing behind it runs until the server sends it at `at`. */
type QueuedScheduled = { kind: 'scheduled'; id: string; text: string; at: string }
type QueuedItem = (QueuedPrompt | QueuedClear | QueuedCli | QueuedScheduled) & {
  /** 이 연결에서 내용을 고치는 동안 큐 실행을 멈추는 소유자 표식. */
  editOwner?: string
}

/** 창 상단 정보줄이 그리는 값 — 이벤트 버퍼에 쌓지 않고 바뀔 때마다 현재 값을 통째로 보낸다 */
export type SessionMeta = {
  sessionId: string
  /** 세션이 시작된 시각(ISO). 히스토리를 불러오면 그 세션의 첫 기록 시각이다 */
  startedAt: string
  turns: number
  busy: boolean
  /** 진행 중인 턴이 끝나면 순서대로 실행될 대기 메시지 */
  queued: string[]
  queuedKinds?: ('prompt' | 'clear' | 'cli' | 'scheduled')[]
  /** Scheduled-message id and send time for `scheduled` slots, null elsewhere. */
  queuedScheduled?: ({ id: string; at: string } | null)[]
  queuedAttachments?: AgentAttachmentRef[][]
  queuedSettings?: (AgentMessageSettings | null)[]
  queuedReplies?: (AgentReplyReference | null)[]
  activeTask?: 'cli' | null
  accessIssue?: AccessIssue | null
  capacityRetry?: { attempt: number; maxRetries: number; retryAt: number } | null
  capacityPaused?: boolean
  memoryPaused?: boolean
  usage: Usage | null
  canLoad: boolean
  canList: boolean
  /** Shared Mew MCP server names actually bound to the current ACP session. */
  mcpServers?: string[]
  /** Runtime background tasks still running for the current ACP session. */
  backgroundTasks?: AgentBackgroundTask[]
}

/** 브라우저에 보여 줄 인증 방법. 비밀값과 실행 명령은 서버 밖으로 내보내지 않는다. */
export type AgentAuthMethod = {
  id: string
  name: string
  description?: string | null
  kind: 'agent' | 'api-key' | 'terminal'
  surface?: 'browser' | 'terminal'
  browserInput?: 'authorization-code'
  browserTarget?: 'external'
}

export type TerminalAuthSpec = SpawnSpec & { label: string; completionFile?: string }

type AuthMethodInternal = AgentAuthMethod & { terminal?: TerminalAuthSpec }

export type AgentEvent = {
  /** Copied from the runtime this tab used before. */
  carried?: boolean
} & (
  | HistoryWorkPending
  | { type: 'update'; update: SessionNotification['update']; settings?: AgentMessageSettings; reply?: AgentReplyReference; bubbleId?: string }
  | { type: 'user_images'; images: AgentImageRef[] }
  | { type: 'user_attachments'; attachments: AgentAttachmentRef[] }
  | { type: 'permission'; id: string; toolCall: ToolCallUpdate; reason?: string; options: PermissionOption[] }
  | { type: 'permission_done'; id: string }
  | { type: 'turn_start'; startedAt: number; bubbleId?: string }
  | { type: 'turn_end'; stopReason: string; durationMs: number; endedAt?: number; activeBackgroundToolIds?: string[] }
  | { type: 'error'; message: string; accessIssue?: AccessIssue }
  | { type: 'models'; models: SessionModelState }
  | { type: 'modes'; modes: SessionModeState }
  | { type: 'thinking'; thinking: ThinkingState | null }
  | { type: 'meta'; meta: SessionMeta }
  | { type: 'auth'; methods: AgentAuthMethod[]; authenticating: boolean; error: string | null }
  | { type: 'auth_url'; id: string; url: string; message: string }
  | { type: 'auth_url_done'; id: string }
  | { type: 'auth_complete' }
  /** 대화가 갈아끼워졌다(새 세션·히스토리 불러오기) — 창은 지금까지 그린 것을 버린다 */
  | { type: 'reset' })

export interface ModelInfo {
  modelId: string
  name: string
}

export type ThinkingState = {
  fastMode?: FastMode
  fastConfig?: FastConfig
  configId: string
  currentValue: string
  options: { id: string; name: string; description?: string | null }[]
}

/** Codex keeps its explanation of a command or file approval outside the tool call. */
function codexApprovalReason(meta: unknown): string | undefined {
  const reason = (meta as { codex?: { params?: { reason?: unknown } } } | null | undefined)?.codex?.params?.reason
  return typeof reason === 'string' && reason.trim() ? reason.trim() : undefined
}

function flattenSelectOptions(raw: unknown): { value: string; name: string; description: string | null }[] {
  if (!Array.isArray(raw)) return []
  const items: unknown[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    if ('options' in entry && Array.isArray((entry as { options?: unknown }).options)) {
      items.push(...((entry as { options: unknown[] }).options))
    } else {
      items.push(entry)
    }
  }
  const result: { value: string; name: string; description: string | null }[] = []
  for (const entry of items) {
    if (!entry || typeof entry !== 'object') continue
    const rec = entry as { value?: unknown; name?: unknown; description?: unknown }
    if (typeof rec.value !== 'string') continue
    result.push({
      value: rec.value,
      name: typeof rec.name === 'string' ? rec.name : rec.value,
      description: typeof rec.description === 'string' ? rec.description : null,
    })
  }
  return result
}

function readFastMode(runtime: string, options: SessionConfigOption[]) {
  const configId = runtime === 'codex' ? 'fast-mode' : runtime === 'claude' ? 'fast' : undefined
  if (!configId) return
  const option = options.find(item => item?.id === configId)
  if (option?.type !== 'select' || !isFastMode(option.currentValue)) return
  const available = flattenSelectOptions(option.options).map(item => item.value)
  const order: FastMode[] = runtime === 'codex' && available.includes('fast')
    ? ['off', 'fast', 'ultrafast'] : ['off', 'on']
  const values = order.filter(value => available.includes(value))
  if (values.length < 2 || values[0] !== 'off' || !values.includes(option.currentValue)) return
  const fastConfig: FastConfig = { configId, values }
  return { fastConfig, fastMode: option.currentValue }
}

function thinkingFrom(configOptions: SessionConfigOption[] | null | undefined): ThinkingState | null {
  if (!Array.isArray(configOptions)) return null
  for (const item of configOptions) {
    if (!item || typeof item !== 'object' || item.category !== 'thought_level' || item.type !== 'select') continue
    if (typeof item.id !== 'string' || typeof item.currentValue !== 'string') continue
    const options = flattenSelectOptions((item as { options?: unknown }).options).map((entry) => ({
      id: entry.value,
      name: entry.name,
      description: entry.description,
    }))
    if (options.length > 0) return { configId: item.id, currentValue: item.currentValue, options }
  }
  return null
}

/**
 * 런타임별로 마지막에 본 모델 목록 — 셋 편집 창의 모델 검색이 이걸 쓴다.
 * ACP는 세션이 떠야 모델을 알려 주므로, 창(agentWs)·셋 러너·probeModels 중 **무엇으로 떴든**
 * 여기 한 곳에 모인다. ponytail: 메모리에만 산다 — 재시작하면 다시 빈다.
 */
const knownThinking = new Map<string, ThinkingState | null>()
export const thinkingByRuntime = (runtime: string) => knownThinking.get(`${agentSettingsAccount() ?? ''} ${runtime}`) ?? null

const knownModels = new Map<string, ModelInfo[]>()

/** 새 세션이 저장된 기본값까지 적용한 뒤 실제로 선 상태 — 저장값이 비었을 때 화면에 보일 기본값이다 */
const knownDefaults = new Map<string, { modelId?: string; thinkingId?: string; modes: SessionModeState | null }>()

/** 저장된 권한 모드를 광고받은 목록에서 고른다. 환경변수는 운영자가 강제한 값이라 저장값보다 앞선다. */
function defaultMode(modes: SessionModeState, saved: AgentRuntimeDefault | null) {
  // 저장값이 없거나 런타임이 더는 그 id를 광고하지 않으면 ADR 0037의 전체 허용 후보 순서로 폴백한다.
  const wanted = MODE_OVERRIDE ? [MODE_OVERRIDE] : saved?.modeId ? [saved.modeId, ...FULL_ACCESS_MODES] : FULL_ACCESS_MODES
  return wanted.find((id) => modes.availableModes.some((mode) => mode.id === id))
}

/** 지금 새 세션을 열면 걸릴 모델·노력도·권한. #applyDefaults와 같은 규칙이라 연결 전에도 실제 값을 보여 줄 수 있다. */
export function newSessionDefaults(runtime: string): AgentRuntimeDefault & { modeName?: string } {
  const key = `${agentSettingsAccount() ?? ''} ${runtime}`
  const known = knownDefaults.get(key)
  const models = knownModels.get(key) ?? []
  const thinking = knownThinking.get(key)
  let saved: AgentRuntimeDefault | null = null
  try { saved = readAgentDefault(runtime) } catch { /* 깨진 기본값 파일은 #applyDefaults처럼 건너뛴다 */ }

  let modelId = models.some((model) => model.modelId === saved?.modelId) ? saved?.modelId : known?.modelId
  let thinkingId: string | undefined
  if (usesCompositeEffort(runtime, thinking)) {
    // 노력도가 모델 id에 들어 있다. 노력도는 모델 다음에 적용되므로 저장된 노력도가 이긴다.
    if (modelId && saved?.thinkingId) {
      modelId = modelVariantId(runtime, models, splitModelVariant(runtime, modelId, models).model, saved.thinkingId) ?? modelId
    }
  } else if (thinking?.configId) {
    // 후보 목록은 마지막으로 본 모델의 것이다. 다른 모델이 저장돼 있으면 목록에 없어도 저장값을 믿는다.
    const savedApplies = saved?.thinkingId && (modelId !== known?.modelId || thinking.options.some((option) => option.id === saved.thinkingId))
    thinkingId = savedApplies ? saved?.thinkingId : known?.thinkingId
  }
  const modes = known?.modes
  const modeId = modes ? defaultMode(modes, saved) ?? modes.currentModeId : undefined
  return { modelId, thinkingId, modeId, modeName: modes?.availableModes.find((mode) => mode.id === modeId)?.name }
}

export const modelsByRuntime = (): Record<string, ModelInfo[]> => {
  const prefix = `${agentSettingsAccount() ?? ''} `
  return Object.fromEntries([...knownModels].filter(([key]) => key.startsWith(prefix)).map(([key, models]) => [key.slice(prefix.length), models]))
}

export function describeError(err: unknown): string {
  if (err instanceof Error) {
    const details = Object.fromEntries(
      Object.entries(err as Error & Record<string, unknown>).filter(([key]) => key !== 'name' && key !== 'message' && key !== 'stack'),
    )
    const extra = Object.keys(details).length > 0 ? `\n${JSON.stringify(details, null, 2)}` : ''
    return `${err.message}${extra}`
  }
  if (typeof err === 'object' && err !== null) {
    const message = (err as { message?: unknown }).message
    const head = typeof message === 'string' ? message : '에이전트 오류'
    return `${head}\n${JSON.stringify(err, null, 2)}`
  }
  return String(err)
}

class ClaudeSignInRequired extends Error {
  constructor() { super('Authentication required') }
}

function isAuthRequiredError(err: unknown): boolean {
  if (accessIssueFromError(err) || isModelCapacityError(err)) return false
  const record = recordOf(err)
  const message = typeof record?.message === 'string' ? record.message : String(err)
  if (/authentication required|auth_required|not logged in|please (?:run \/login|log in|sign in)/i.test(message)) return true
  // Some providers reuse the ACP authentication error code for rate limits.
  return record?.code === -32000 && !/\b(?:RESOURCE_EXHAUSTED|TOO_MANY_REQUESTS|429[: ]+too many requests)\b/i.test(describeError(err))
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function runtimeLoginMethods(runtime: string): AuthMethodInternal[] {
  const entry = RUNTIMES[runtime]
  if (!entry) return []
  return entry.auth.methods().map(({ id, cmd, args, env, label, name, description, surface, browserInput, browserTarget, completionFile }) => ({
    id,
    name,
    description,
    kind: 'terminal' as const,
    surface,
    browserInput,
    browserTarget,
    terminal: { cmd, args, env, label, completionFile },
  }))
}

/** initialize 전에 ACP가 죽은 탭도 같은 로그인 UI를 그릴 수 있는 공개 상태. */
export function runtimeLoginAuthEvent(runtime: string, error: string | null, authenticating = false): AgentEvent {
  if (Object.hasOwn(runtimeRemovals(), runtime)) return { type: 'error', message: removedRuntimeMessage }
  const accessIssue = accessIssueFromError(error)
  if (accessIssue) return { type: 'error', message: error!, accessIssue }
  const methods = runtimeLoginMethods(runtime).map(publicAuthMethod)
  return { type: 'auth', methods, authenticating, error }
}

function publicAuthMethod({ id, name, description, kind, surface, browserInput, browserTarget }: AuthMethodInternal): AgentAuthMethod {
  return { id, name, description, kind, surface, browserInput, browserTarget }
}

/**
 * SDK 0.14는 ACP v1의 id/name/_meta를 보존한다. 최신 terminal auth의 실행 정보는 어댑터가
 * 호환용 `_meta["terminal-auth"]`에도 싣기 때문에, 모델/config 계약을 함께 이관하지 않고 인증만
 * 받을 수 있다. HTTP에는 정규화한 공개 정보만 보내고 실제 명령은 세션 안에 둔다.
 */
function normalizeAuthMethods(runtime: string, methods: AuthMethod[]): AuthMethodInternal[] {
  const runtimeAuth = RUNTIMES[runtime]?.auth
  const replaced = new Set(runtimeAuth?.replaceMethodIds ?? [])
  const normalized = methods.flatMap<AuthMethodInternal>((method) => {
    if (replaced.has(method.id)) return []
    const meta = recordOf(method._meta)
    const terminalMeta = recordOf(meta?.['terminal-auth'])
    const command = typeof terminalMeta?.command === 'string' ? terminalMeta.command : null
    const args = Array.isArray(terminalMeta?.args) && terminalMeta.args.every((arg) => typeof arg === 'string')
      ? terminalMeta.args as string[]
      : null
    const terminal = command && args
      ? {
          cmd: command,
          args,
          env: RUNTIMES[runtime]?.spec?.().env,
          label: typeof terminalMeta?.label === 'string' ? terminalMeta.label : method.name,
        }
      : undefined
    const apiKey = runtime !== 'antigravity' && (method.id === 'api-key'
      || method.id.endsWith('-api-key')
      || /api[ -]?key/i.test(method.name)
      || meta?.['api-key'] !== undefined)
    return [{
      id: method.id,
      name: method.name,
      description: runtime === 'antigravity' && method.id === 'gemini-api-key'
        ? '런타임 설정에 GEMINI_API_KEY를 저장한 뒤 새 탭에서 연결하세요.' : method.description,
      kind: terminal ? 'terminal' : apiKey ? 'api-key' : 'agent',
      terminal,
    }]
  })
  // terminal type/args가 SDK 0.14에서 사라지는 런타임과 initialize 자체가 실패하는 런타임 모두가
  // 같은 GUI 경로를 쓴다. 어댑터가 이미 더 구체적인 terminal 방법을 주면 중복 카드는 만들지 않는다.
  if (runtimeAuth && !normalized.some((method) => method.kind === 'terminal')) {
    const loginMethods = runtimeLoginMethods(runtime)
    if (runtime === 'codex') return [...loginMethods, ...normalized]
    normalized.push(...loginMethods)
  }
  return normalized
}

function safeAuthUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  try {
    const url = new URL(raw)
    if (url.username || url.password) return null
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]'
    return url.protocol === 'https:' || (url.protocol === 'http:' && local) ? url.toString() : null
  } catch {
    return null
  }
}

/** 떠 있는 세션 전부. sessions 맵과 달리 Promise가 아니다 — 나가는 길(process 'exit')에서는
 *  then이 돌 기회가 없어서, 동기적으로 죽일 수 있는 목록이 따로 있어야 한다 */
const live = new Set<AgentSession>()

export class AgentSession {
  /** 어떤 백엔드로 떠 있는지(RUNTIMES의 키) — 창의 아이콘이 이것을 그린다 */
  readonly runtime: string
  /** sessions 맵에서 자기를 지우기 위한 열쇠 — sessionFor가 심는다(테스트가 직접 띄운 세션은 빈 값) */
  key = ''
  readonly cwd: string
  #child!: ChildProcess
  #memoryScope: string | undefined
  #conn!: ClientSideConnection
  #startupFailure!: Promise<never>
  #spec: SpawnSpec
  #restarting = false
  /** The adapter and CLI are stopped while idle; #wake restarts them. */
  #hibernated = false
  #waking: Promise<void> | null = null
  #stopping: Promise<void> | null = null
  #hibernateTimer: NodeJS.Timeout | null = null
  #hibernateMs = AGENT_HIBERNATE_MS
  #clearFailed = false
  #rejectStartup: ((err: Error) => void) | null = null
  #sessionId = ''
  /** Same-cwd source transcript key waiting to be linked once this continued session is saved. */
  #continuedFrom: string | null = null
  #accessIssue: AccessIssue | null = null
  #capacityPaused = false
  #capacityRetry: SessionMeta['capacityRetry'] = null
  #capacityAttempt: { reply: string; chunks: string[]; progressed: boolean } | null = null
  #promptAbort: AbortController | null = null
  #events: AgentEvent[] = []
  /** session/load가 성공하기 전까지 전사를 숨겨 두는 임시 버퍼 — 실패한 세션이 현재 대화를 오염시키지 않게 한다. */
  #loadingEvents: AgentEvent[] | null = null
  #listeners = new Set<(event: AgentEvent) => void>()
  #observers = new Set<(event: AgentEvent) => void>()
  #pending = new Map<string, (response: RequestPermissionResponse) => void>()
  /** Mew full access is active: permission requests are answered here. The adapter runs in #autoApproveBase. */
  #autoApprove = false
  #autoApproveBase: string | null = null
  #idleTimer: NodeJS.Timeout | null = null
  #idleKillMs: number
  #disposeListeners = new Set<() => void>()
  #nextPermissionId = 1
  #disposed = false
  #models: SessionModelState | null = null
  #modes: SessionModeState | null = null
  #thinking: ThinkingState | null = null
  #modelConfigId: string | null = null
  #modeConfigId: string | null = null
  #promptSettingsActive = false
  #capacitySettingsOverride = false
  #draftSettingsRevision = 0
  #draftSettingsPending = new Set<Promise<void>>()
  #caps: AgentCapabilities = {}
  #authMethods: AuthMethodInternal[] = []
  #authRequired = false
  #authenticating = false
  #authError: string | null = null
  #pendingElicitations = new Map<string, (response: Record<string, unknown>) => void>()
  #authUrls = new Map<string, Extract<AgentEvent, { type: 'auth_url' }>>()
  #cancelStderrAuth: ((error: Error) => void) | null = null
  #stderrAuthSequence = 0
  #startedAt = new Date().toISOString()
  #turns = 0
  #queue: QueuedItem[] = []
  /** Agent tab whose scheduled messages hold slots in this queue; set by the host. */
  #scheduleTab: string | null = null
  #slotWriter?: SlotWriter
  #slotTimer?: NodeJS.Timeout
  #slotCapture?: Promise<void>
  #slotSuccess = false
  #activeTask: QueuedCli | null = null
  #reader: UsageReader | null = null
  #usage: Usage | null = null
  #readMemory: MemoryReader
  #activePrompt = false
  #promptFinishing = false
  #activePromptSettings: AgentMessageSettings | undefined
  #memoryContinuation: QueuedPrompt | null = null
  #memoryPaused = false
  /** The running turn already continues work after a memory kill; a second kill must not start it again. */
  #memoryKillRetry = false
  /** Ends a prompt request whose adapter is gone; the SDK leaves it pending. */
  #abandonPrompt: (() => void) | null = null
  #memoryTimer: NodeJS.Timeout
  /** Live runtime background tasks by ACP session; earlier sessions on the same process still keep it alive. */
  #backgroundTasks = new Map<string, AgentBackgroundTask[]>()
  /** ACP sessions that have reported authoritative `_mew/background_tasks` snapshots (e.g. Claude preload). */
  #runtimeBackgroundSessions = new Set<string>()
  /** ACP tool-call background tracker for runtimes without an internal background-task registry. */
  #toolBackgroundTracker: ToolBackgroundTracker
  /** Start time of a turn the runtime began on its own (background task follow-up); Mew queues prompts behind it. */
  #followUpStartedAt: number | null = null
  #followUpMode: 'explicit' | 'implicit' | null = null
  #implicitFollowUpTimer: NodeJS.Timeout | null = null
  #implicitFollowUpIdleMs = 2_500
  busy = false

  #mcpServers: McpServer[] = []
  #boundSharedMcpServers: string[] = []
  /** The provider has saved nothing to reload until this session receives its first prompt. */
  #unprompted = false
  #account = agentSettingsAccount()
  #context: AgentContextBinding
  #gitEnv: NodeJS.ProcessEnv

  private constructor(runtime: string, spec: SpawnSpec, cwd = workspacePaths.root, idleKillMs = AGENT_IDLE_MS, context = captureAgentContext(cwd), readMemory: MemoryReader = readAgentMemory) {
    this.#context = context
    this.runtime = runtime
    this.cwd = cwd
    this.#idleKillMs = idleKillMs
    this.#spec = spec
    this.#gitEnv = agentGitEnv({ ...process.env, ...spec.env })
    this.#readMemory = readMemory
    this.#toolBackgroundTracker = new ToolBackgroundTracker(runtime)
    this.#spawn()
    this.#memoryTimer = setInterval(() => this.checkMemory(), 2_000)
    this.#memoryTimer.unref()
    live.add(this)
  }

  #spawn() {
    assertRuntimeEnabled(this.runtime)
    const pressure = this.#memoryProblem()
    if (pressure) throw new Error(pressure)
    const spec = this.#spec
    this.#startupFailure = new Promise<never>((_resolve, reject) => {
      this.#rejectStartup = reject
    })
    const env = runWithAgentAccount(this.#account, () => skillRuntimeEnvironment(this.runtime, this.#gitEnv, currentSkillPolicy(this.cwd, this.runtime === 'codex')))
    // Added last: runtimes put their own Node folder first in PATH, and a slot's install guard must come before it.
    Object.assign(env, slotRuntimeEnvForCwd(this.cwd, env.PATH))
    // 주인 표식은 자손까지 그대로 상속된다 — 서버가 SIGKILL로 죽어도 다음 실행이 이걸 보고 걷어낸다
    env[OWNER_ENV] = String(process.pid)
    // CLAUDECODE가 켜져 있으면 Claude Code가 "중첩 세션"으로 보고 실행을 거부한다. mew 서버를 Claude Code
    // 터미널에서 띄우면 이 변수가 그대로 상속돼 에이전트 창이 통째로 죽는다 — 여기 세션은 중첩이 아니라
    // 별개 프로세스이므로 떼고 넘긴다.
    delete env.CLAUDECODE
    // 탭 복원 포인터는 감독 프로세스만 쓴다. 아래 ACP/CLI의 환경변수로 넘기지 않는다.
    delete env.MEW_AGENT_RESUME_SESSION
    delete env.MEW_AGENT_CONTEXT
    delete env[AGENT_ACCOUNT_ENV]
    if (this.runtime === 'claude') env.NODE_OPTIONS = withBackgroundTaskPreload(env.NODE_OPTIONS)
    if (isNodeAdapter(spec.cmd)) env.NODE_OPTIONS = withNodeHeapLimit(env.NODE_OPTIONS)
    this.#backgroundTasks.clear()
    this.#runtimeBackgroundSessions.clear()
    this.#toolBackgroundTracker.clear()
    // detached — 어댑터를 프로세스 그룹 리더로 띄운다. 어댑터는 세션마다 CLI를 하나씩 밑에 두는데,
    // 어댑터만 죽이면 그 손자들이 고아로 남는다(#killTree가 그룹째 보낼 수 있어야 한다).
    const command = memoryScopeCommand(spec.cmd, spec.args)
    this.#memoryScope = command.unit
    const oomKills = agentOomKills()
    this.#child = spawnHostProcess(command.cmd, command.args, {
      cwd: this.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env,
      detached: process.platform !== 'win32',
    })
    const child = this.#child
    let stderrLine = ''
    let discardStderrLine = false
    this.#child.stderr?.on('data', (chunk: Buffer) => {
      try {
        if (this.runtime === 'antigravity') {
          // Its OAuth protocol prints a URL to stderr, sometimes across multiple chunks.
          // Do not persist the URL (or token-bearing diagnostics) in supervisor logs.
          for (const part of chunk.toString().split(/(?<=\n)/)) {
            stderrLine += part
            if (stderrLine.length > 32_768) { stderrLine = ''; discardStderrLine = true }
            if (!part.endsWith('\n')) continue
            if (!discardStderrLine && child === this.#child && this.#authenticating && !this.#restarting) {
              const url = antigravityAuthUrl(stderrLine)
              if (url && ![...this.#authUrls.values()].some((event) => event.url === url)) {
                const id = `antigravity-oauth-${++this.#stderrAuthSequence}`
                const event = { type: 'auth_url', id, url, message: 'Google 계정으로 로그인하세요.' } as const
                this.#authUrls.set(id, event)
                this.#broadcast(event)
              }
            }
            stderrLine = ''
            discardStderrLine = false
          }
          return
        }
        console.error(`[mew:agent:${this.runtime}]`, chunk.toString().trimEnd())
      } catch (err) {
        console.warn(`[mew:agent:${this.runtime}] stderr 처리 오류를 건너뜁니다:`, err)
      }
    })
    this.#child.on('error', (err) => {
      if (!this.#disposed && child === this.#child && !this.#hibernated) this.#failStartup(`에이전트를 실행하지 못했습니다: ${err.message}`)
    })
    this.#child.on('exit', (code, signal) => {
      if (!this.#disposed && child === this.#child && !this.#hibernated) {
        const killed = signal === 'SIGKILL' || code === 137
        // SIGKILL alone does not prove a memory kill.
        if (killed && (this.#memoryPaused || agentOomKills() > oomKills) && this.#surviveMemoryKill()) return
        const hint = command.scoped && killed
          ? ' OS 메모리 한도에 의한 종료 가능성이 있습니다. mew-agents.slice의 memory.events와 사용자 journal을 확인하세요.' : ''
        const lost = this.#totalLiveBackgroundTasks()
        const tasks = lost > 0 ? ` 실행 중이던 백그라운드 작업 ${lost}개도 함께 중단됐습니다.` : ''
        this.#failStartup(`에이전트가 종료됐습니다 (code=${code} signal=${signal}).${hint}${tasks}`)
      }
    })
    const stream = ndJsonStream(
      Writable.toWeb(this.#child.stdin!) as WritableStream<Uint8Array>,
      Readable.toWeb(this.#child.stdout!) as ReadableStream<Uint8Array>,
    )
    this.#conn = new ClientSideConnection(() => this.#client(), stream)
  }

  static async start(
    runtime: string,
    spec: SpawnSpec | undefined = resolvedSpec(runtime) ?? undefined,
    cwd = workspacePaths.root,
    idleKillMs = AGENT_IDLE_MS,
    context?: AgentContextBinding,
    readMemory: MemoryReader = readAgentMemory,
    options: { deferSessionCreation?: boolean; mcpServers?: McpServer[] } = {},
  ): Promise<AgentSession> {
    if (!spec) throw new Error(`ACP를 지원하지 않는 에이전트 런타임입니다: ${runtime}`)
    const pressure = memoryPressure(readMemory())
    if (pressure) {
      console.error(`[mew:agent-memory] ${new Date().toISOString()} ${pressure}; 에이전트 시작 거부`)
      throw new Error(pressure)
    }
    const session = new AgentSession(runtime, spec, cwd, idleKillMs, context, readMemory)
    session.#mcpServers = options.mcpServers ?? []
    try {
      // 복원할 대화가 있으면 initialize → session/load로 바로 간다. load 미지원
      // 런타임은 기존대로 새 세션(또는 인증 화면)을 준비한다.
      await session.#initializeWithTimeout(options.deferSessionCreation ? 'unless-load-supported' : true)
      session.#armIdleTimer()
      return session
    } catch (err) {
      session.dispose()
      throw err
    }
  }

  #prepareSessionMcpServers(): { mcpServers: McpServer[]; sharedNames: string[] } {
    const directory = sharedMcpDirectory()
    const usage = resolveMcpUsage(this.cwd, directory)
    const shared = runWithAgentAccount(this.#account, () =>
      sharedMcpServers(directory, name => sharedMcpAuthStatus(directory, name).status === 'connected', usage.include),
    )
    const sharedNames = shared.flatMap(server => 'args' in server && Array.isArray(server.args) && typeof server.args[2] === 'string' ? [server.args[2]] : [])
    return { mcpServers: [...shared, ...this.#mcpServers], sharedNames }
  }

  async #initializeWithTimeout(createSession: boolean | 'unless-load-supported' = true) {
    let handshakeTimer: NodeJS.Timeout | null = null
    try {
      // 핸드셰이크에 시한을 둔다 — 어댑터가 떴는데 ACP를 말하지 않으면(잘못 깔린 실행 파일, 로그인
      // 안 된 CLI) initialize의 응답이 영영 오지 않는다. 시한이 없으면 그 자리에서 기다리는 쪽이
      // 통째로 멎는다: 창은 "에이전트 준비 중"에서, 셋은 작업이 running인 채로 굳는다
      await Promise.race([
        this.#handshake(createSession),
        this.#startupFailure,
        new Promise<never>((_, reject) => {
          handshakeTimer = setTimeout(
            () => reject(new Error('에이전트가 응답하지 않습니다 (핸드셰이크 시간 초과)')),
            HANDSHAKE_TIMEOUT_MS,
          )
          handshakeTimer.unref?.()
        }),
      ])
      this.#rejectStartup = null
    } finally {
      if (handshakeTimer) clearTimeout(handshakeTimer)
    }
  }

  /** 이 세션이 이미 접혔는지 — 종료 뒤 중복 호출을 막는다 */
  get disposed(): boolean {
    return this.#disposed
  }

  /** 감독이 새로 뜨었을 때 저장된 탭의 세션을 자동 resume할 수 있는지. */
  get canLoadSession(): boolean {
    return this.#caps.loadSession === true
  }

  /** 히스토리 전환 전에 현재 writer가 안전하게 내려갈 수 있는 상태인지 확인한다. */
  assertCanLoadSession() {
    if (this.busy || this.#pending.size > 0 || this.#queue.some(item => item.kind !== 'scheduled')) {
      throw new Error('진행 중인 작업과 대기 메시지가 끝난 뒤 세션을 불러오세요')
    }
    if (this.#loadingEvents) throw new Error('이미 다른 세션을 불러오는 중입니다')
  }

  get sessionId(): string {
    return this.#sessionId
  }

  get requiresAuthentication(): boolean {
    return this.#authRequired
  }

  /** 감독 프로세스가 세션의 유휴 종료를 자기 수명 종료로 이어 붙이는 손잡이. */
  onDispose(listener: () => void): () => void {
    if (this.#disposed) {
      queueMicrotask(listener)
      return () => {}
    }
    this.#disposeListeners.add(listener)
    return () => this.#disposeListeners.delete(listener)
  }

  async #handshake(createSession: boolean | 'unless-load-supported' = true) {
    // capability를 하나도 광고하지 않는다 — 어댑터가 CLI 기본 도구(Read/Write/Edit/Bash)를 그대로 쓴다.
    // fs를 켜면 그 도구들이 꺼지고 mcp__acp__* 로 갈리는데, 그러면 CLI에서 만든 대화를 창에서 불러올 때
    // 전사 속 `Edit` 참조를 API가 거부한다("Tool reference 'Edit' not found"). 도구 이름을 CLI와
    // 맞춰 두는 쪽을 택했다 — 경로 스코프를 잃는 대신 대화가 양쪽에서 이어진다(ADR 0044).
    const init = await measureAgentPhase(this.runtime, 'initialize', () => this.#conn.initialize({
      protocolVersion: PROTOCOL_VERSION,
      // fs는 의도적으로 광고하지 않는다. 인증에 필요한 terminal/url capability만 더한다.
      // direct SDK 0.14의 타입보다 새 ACP v1 필드가 앞서 있어 wire-compatible 값을 좁게 캐스팅한다.
      clientCapabilities: {
        auth: { terminal: true },
        elicitation: { url: {} },
        session: { configOptions: {} },
        _meta: { 'terminal-auth': true },
      } as never,
    }))
    this.#caps = init.agentCapabilities ?? {}
    this.#authMethods = normalizeAuthMethods(this.runtime, init.authMethods ?? [])
    if (!createSession || (createSession === 'unless-load-supported' && this.canLoadSession)) return
    try {
      await this.#createSession()
    } catch (err) {
      if (!isAuthRequiredError(err) || this.#authMethods.length === 0) throw err
      this.#enterAuth()
    }
  }

  async #createSession() {
    await this.#checkSessionAuthentication()
    const prepared = this.#prepareSessionMcpServers()
    const created = await measureAgentPhase(this.runtime, 'session/new', () => this.#conn.newSession({ cwd: this.cwd, mcpServers: prepared.mcpServers, ...skillRuntimeSessionOptions(this.runtime) }))
    this.#boundSharedMcpServers = prepared.sharedNames
    this.#unprompted = true
    this.#adopt(created.sessionId, created.models ?? null, created.modes ?? null, created.configOptions)
    await measureAgentPhase(this.runtime, 'defaults', () => this.#applyDefaults())
  }

  async #checkSessionAuthentication() {
    if (this.runtime === 'claude' && await readClaudeLoginStatus(this.#spec, this.cwd) === 'signed_out') {
      throw new ClaudeSignInRequired()
    }
  }

  #enterAuth(err?: unknown) {
    this.#authRequired = true
    this.#authenticating = false
    this.#authError = err ? describeError(err) : null
    this.#broadcast(this.#authEvent())
    this.#armIdleTimer()
  }

  #closeAuthUrl(id: string) {
    if (!this.#authUrls.delete(id)) return
    this.#broadcast({ type: 'auth_url_done', id })
  }

  #closeAuthUrls() {
    for (const id of [...this.#authUrls.keys()]) this.#closeAuthUrl(id)
  }

  #publicAuthMethods(): AgentAuthMethod[] {
    return this.#authMethods.map(publicAuthMethod)
  }

  #authEvent(): AgentEvent {
    return {
      type: 'auth',
      methods: this.#publicAuthMethods(),
      authenticating: this.#authenticating,
      error: this.#authError,
    }
  }

  /** 새로 만들었거나 불러온 ACP 세션으로 갈아탄다 — 사용량 리더도 그 세션 파일을 보게 바꾼다 */
  #adopt(sessionId: string, models: SessionModelState | null, modes: SessionModeState | null, configOptions?: SessionConfigOption[] | null) {
    this.#context = restoreAgentContext(this.runtime, this.cwd, sessionId) ?? refreshAgentContext(this.#context)
    saveAgentContext(this.runtime, this.cwd, sessionId, this.#context)
    this.#sessionId = sessionId
    this.#authRequired = false
    this.#authenticating = false
    this.#authError = null
    this.#clearFailed = false
    this.#accessIssue = null
    this.#capacityPaused = false
    this.#reader = runWithAgentAccount(this.#account, () => new UsageReader(this.cwd, sessionId))
    this.#usage = null
    if (models) this.#useModels(models)
    if (modes && typeof modes === 'object' && Array.isArray(modes.availableModes)) {
      const availableModes = modes.availableModes
        .filter((mode): mode is SessionModeState['availableModes'][number] => Boolean(mode && typeof mode === 'object' && typeof mode.id === 'string'))
        .map((mode) => ({ ...mode, name: typeof mode.name === 'string' ? mode.name : mode.id }))
      const currentModeId = typeof modes.currentModeId === 'string' ? modes.currentModeId : (availableModes[0]?.id ?? '')
      if (currentModeId || availableModes.length > 0) {
        this.#modes = { currentModeId, availableModes: withMewFullAccess(availableModes) }
        this.#emit({ type: 'modes', modes: this.#modes })
      }
    }
    this.#modelConfigId = null
    this.#modeConfigId = null
    this.#autoApprove = false
    if (Array.isArray(configOptions)) this.#useConfigOptions(configOptions)
    else this.#useThinking(null)
    this.#autoApproveBase = this.#modes?.currentModeId ?? null
  }

  /**
   * 세션은 대개 제한 모드로 시작한다(claude `default`·codex `auto`). 원하는 모드는 세션을 새로 잡을
   * 때마다 다시 걸어 줘야 한다 — 그 런타임이 그런 모드를 아예 광고하지 않으면(root로 도는 claude에는
   * bypass가 없다) 그냥 넘어간다. 실패해도 세션은 살린다: 모드 하나 때문에 창이 안 뜨면 안 된다.
   */
  async #applyDefaults() {
    let saved: AgentRuntimeDefault | null = null
    // 계약 테스트·probe가 직접 넘기는 임시 런타임 id는 등록표 기본값의 대상이 아니다.
    if (RUNTIMES[this.runtime]) {
      try {
        saved = runWithAgentAccount(this.#account, () => readAgentDefault(this.runtime))
      } catch (err) {
        // 기본값 파일 하나가 깨져도 에이전트 창 자체는 떠야 한다. 쓰기 API는 같은 오류를 숨기지 않고 돌려준다.
        console.error(`[mew:agent:${this.runtime}] 저장된 기본값을 읽지 못했습니다:`, err)
      }
    }

    const models = this.#models
    const modelId = saved?.modelId
    if (models && modelId && models.availableModels.some((model) => model.modelId === modelId) && modelId !== models.currentModelId) {
      await this.setModel(modelId).catch((err: unknown) => {
        console.error(`[mew:agent:${this.runtime}] 기본 모델 ${modelId} 적용 실패:`, err)
      })
    }

    const modes = this.#modes
    if (modes) {
      const pick = defaultMode(modes, saved)
      if (pick && pick !== modes.currentModeId) {
        await this.setMode(pick).catch((err: unknown) => {
          console.error(`[mew:agent:${this.runtime}] 권한 모드 ${pick} 적용 실패:`, err)
        })
      }
    }

    const thinking = this.#thinking
    const thinkingId = saved?.thinkingId
    if (thinking && thinkingId && thinking.options.some((option) => option.id === thinkingId) && thinkingId !== thinking.currentValue) {
      await this.setThinking(thinking.configId, thinkingId).catch((err: unknown) => {
        console.error(`[mew:agent:${this.runtime}] 추론 정도 ${thinkingId} 적용 실패:`, err)
      })
    }

    knownDefaults.set(`${this.#account ?? ''} ${this.runtime}`, {
      modelId: this.#models?.currentModelId, thinkingId: this.#thinking?.currentValue, modes: this.#modes,
    })
  }

  #client(): Client {
    return {
      sessionUpdate: async (params: SessionNotification) => {
        try {
          if (!params || typeof params !== 'object' || !params.update || typeof params.update !== 'object') return
          const update = params.update as Record<string, unknown>
          const kind = typeof update.sessionUpdate === 'string' ? update.sessionUpdate : ''
          const attempt = this.#capacityAttempt
          if (attempt) {
            const content = update.content as { type?: unknown; text?: unknown } | undefined
            if (kind === 'agent_message_chunk' && content && !Array.isArray(content) && content.type === 'text' && typeof content.text === 'string') {
              attempt.reply = (attempt.reply + content.text).slice(-16_000)
              attempt.chunks.push(content.text)
              if (attempt.chunks.length > 128) attempt.chunks.shift()
            } else if (['agent_thought_chunk', 'tool_call', 'tool_call_update'].includes(kind)) attempt.progressed = true
          }
          // Per-message settings overrides must not replace the settings for the next draft.
          if (this.#promptSettingsActive && (kind === 'current_mode_update' || kind === 'config_option_update')) return
          // 에이전트가 스스로 모드를 바꾸기도 한다(계획 모드 종료 등) — 창의 선택기가 따라가야 한다
          if (kind === 'current_mode_update' && this.#modes && typeof update.currentModeId === 'string') {
            this.#modes = { ...this.#modes, currentModeId: this.#remoteModeId(update.currentModeId) }
            this.#emit({ type: 'modes', modes: this.#modes })
          }
          if (kind === 'config_option_update') {
            const thinking = this.#thinking
            if (Array.isArray(update.configOptions)) {
              this.#useConfigOptions(update.configOptions as SessionConfigOption[])
            } else if (typeof update.configId === 'string' && typeof update.value === 'string') {
              if (thinking?.fastConfig?.configId === update.configId && isFastMode(update.value) && thinking.fastConfig.values.includes(update.value)) {
                this.#useThinking({ ...thinking, fastMode: update.value })
              } else if (thinking?.configId === update.configId) {
                this.#useThinking({ ...thinking, currentValue: update.value } as ThinkingState)
              } else if (this.#modelConfigId === update.configId && this.#models) {
                this.#useModels({ ...this.#models, currentModelId: update.value })
              } else if (this.#modeConfigId === update.configId && this.#modes) {
                this.#modes = { ...this.#modes, currentModeId: this.#remoteModeId(update.value) }
                this.#emit({ type: 'modes', modes: this.#modes })
              }
            }
          }
          // 불러온 히스토리의 사용자 발화에는 CLI 메타가 섞여 온다(어댑터가 기록을 그대로 되재생한다).
          // 창에서 방금 친 프롬프트는 #run이 직접 넣으므로 이 길로 오지 않는다 — 여기 필터는 히스토리만 탄다.
          if (kind === 'user_message_chunk') {
            const content = update.content as { type?: unknown; text?: unknown } | undefined
            if (content && !Array.isArray(content) && content.type === 'text' && typeof content.text === 'string') {
              const prompt = restoreUserPrompt(stripLocalCommandMeta(content.text), stripMewContext)
              if (!prompt) return
              if (prompt.text !== content.text) {
                this.#emit({
                  type: 'update', update: { ...params.update, content: { ...content, text: prompt.text } } as SessionNotification['update'],
                  ...(prompt.reply ? { reply: prompt.reply } : {}),
                })
                return
              }
            }
          }
          const isCurrentSession = !params.sessionId || params.sessionId === this.#sessionId
          if (!this.#loadingEvents && !this.#disposed && isCurrentSession) {
            const isFollowUpContent = kind === 'agent_message_chunk' || kind === 'agent_thought_chunk'
              || (kind === 'tool_call' && !['completed', 'failed', 'cancelled'].includes(String(update.status ?? '')))
            if (isFollowUpContent && (!this.busy || this.#promptFinishing) && !this.#activePrompt && this.#followUpStartedAt === null) {
              this.#startFollowUpTurn('implicit')
            }
            if (!this.#runtimeBackgroundSessions.has(this.#sessionId) && this.#toolBackgroundTracker.onUpdate(params.update)) {
              if (this.#idleTimer && this.#totalLiveBackgroundTasks() > 0) {
                clearTimeout(this.#idleTimer)
                this.#idleTimer = null
              }
              this.#broadcast(this.#metaEvent())
              this.#armIdleTimer()
            }
            if (this.#followUpMode === 'implicit' && ['agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update'].includes(kind)) {
              this.#armImplicitFollowUpTimer()
            }
          }
          this.#emit({ type: 'update', update: params.update })
        } catch (err) {
          console.warn(`[mew:agent:${this.runtime}] 호환되지 않는 ACP sessionUpdate 형식을 건너뜁니다:`, err)
        }
      },
      requestPermission: (params: RequestPermissionRequest) => {
        const allow = (this.#autoApprove || isSessionTitleTool(params.toolCall.title)) && (params.options.find(option => option.kind === 'allow_once') ?? params.options.find(option => option.kind === 'allow_always'))
        return allow ? Promise.resolve({ outcome: { outcome: 'selected', optionId: allow.optionId } }) : this.#requestPermission(params.toolCall, params.options, undefined, codexApprovalReason(params._meta))
      },
      // SDK 0.14가 아직 이름을 모르는 ACP v1 elicitation 요청은 확장 메서드 통로로 들어온다.
      // URL은 브라우저가 명시적으로 동의해 열 때까지 기다리고, 비밀값은 ACP로 되돌리지 않는다.
      extMethod: (method, params) => {
        if (method !== 'elicitation/create') return Promise.reject(new Error(`지원하지 않는 ACP 요청입니다: ${method}`))
        const url = safeAuthUrl(params?.url)
        const id = typeof params?.elicitationId === 'string' ? params.elicitationId : `auth-${Date.now()}`
        if (params?.mode !== 'url' || !url) return Promise.reject(new Error('안전한 HTTPS 로그인 주소가 아닙니다'))
        const message = typeof params?.message === 'string' ? params.message : '브라우저에서 로그인을 완료하세요.'
        return new Promise<Record<string, unknown>>((resolve) => {
          this.#pendingElicitations.set(id, resolve)
          const event = { type: 'auth_url', id, url, message } as const
          this.#authUrls.set(id, event)
          this.#broadcast(event)
        })
      },
      extNotification: async (method, params) => {
        try {
          if (method === BACKGROUND_TASKS_METHOD) {
            const reported = backgroundTaskNotification(params)
            if (reported) this.#setBackgroundTasks(reported.sessionId, reported.tasks)
            return
          }
          if (method === BACKGROUND_TASK_PROGRESS_METHOD) {
            const reported = backgroundTaskProgressNotification(params)
            if (reported) this.#applyBackgroundTaskProgress(reported.sessionId, reported.patch)
            return
          }
          if (method === SESSION_STATE_METHOD) {
            const reported = sessionStateNotification(params)
            if (reported?.sessionId === this.#sessionId) this.#onRuntimeState(reported.state)
            return
          }
          if (method !== 'elicitation/complete') return
          const id = typeof params?.elicitationId === 'string' ? params.elicitationId : ''
          if (id) this.#closeAuthUrl(id)
        } catch (err) {
          console.warn(`[mew:agent:${this.runtime}] 호환되지 않는 ACP extNotification(${method})을 건너뜁니다:`, err)
        }
      },
      // fs capability를 광고하지 않으므로 readTextFile·writeTextFile은 구현하지 않는다 — 파일은
      // CLI가 자기 Read/Write/Edit로 직접 다룬다(ADR 0044).
    }
  }

  #history = new HistoryIndex<AgentEvent>(randomUUID())
  /** Leading events already reduced to their display form. */
  #compacted = 0
  #persistTimer: ReturnType<typeof setTimeout> | null = null

  historyPosition(event: AgentEvent): HistoryPosition | undefined {
    return this.#events.at(-1) === event ? { generation: this.#history.generation, seq: this.#events.length - 1 } : undefined
  }

  cardSnapshot() {
    const start = this.#history.boundaries.at(-1) ?? 0
    const card = agentCard(this.#events.slice(start), this.#sessionId, this.busy, this.#sessionBackgroundTasks().length)
    return { ...card, awaitingApproval: this.#pending.size > 0 }
  }

  historyPage(request: HistoryRequest = {}): HistoryPage<AgentEvent> {
    const range = this.#history.range(request)
    // The supervisor already owns the current transcript; do not parse saved raw tool bodies again.
    const source = this.#events.slice(range.start, range.end)
    const events = request.deferWork ? compactHistoryWork(source) : source.map(agentDisplayEvent)
    return { ...range, sessionId: this.#sessionId, events, controls: [...this.#history.controls.values()] }
  }

  historyDetails(request: HistoryDetailsRequest): HistoryDetails<AgentEvent> {
    const range = validHistoryDetailsRequest(request)
    if (!range || range.generation !== this.#history.generation || range.end > this.#events.length) {
      throw new Error('대화 상세 구간이 더 이상 유효하지 않습니다')
    }
    const events: AgentEvent[] = []
    let bytes = 0
    for (let seq = range.start; seq < range.end; seq++) {
      const event = agentDisplayEvent(this.#events[seq])
      const size = Buffer.byteLength(JSON.stringify(event), 'utf8') + 1
      if (!events.length && size > 8 * 1024 * 1024) throw new Error('대화 상세 이벤트가 8MiB 한도를 초과했습니다')
      if (events.length && bytes + size > 1024 * 1024) break
      events.push(event)
      bytes += size
    }
    return { ...range, end: range.start + events.length, events }
  }

  #saveTranscript() {
    if (this.#persistTimer) clearTimeout(this.#persistTimer)
    this.#persistTimer = null
    if (this.#disposed) return
    if (!this.#sessionId || !writeAgentTranscript(this.runtime, this.cwd, this.#sessionId, this.#events, false, this.#continuedFrom)) return
    this.#continuedFrom = null
    // Raw tool input and output (about 95% of a long transcript) stay only in the database. Every
    // in-memory reader projects events with agentDisplayEvent anyway, and appends never rewrite them.
    const persisted = persistedTranscriptCount(this.#events)
    for (; this.#compacted < persisted; this.#compacted++) this.#events[this.#compacted] = agentDisplayEvent(this.#events[this.#compacted])
  }

  #resetHistory() {
    this.#saveTranscript()
    this.#continuedFrom = null
    this.#compacted = 0
    this.#events = []
    this.#history = new HistoryIndex<AgentEvent>(randomUUID())
  }

  /** Adopt the conversation this tab had under another runtime, or in main before it moved to a worktree slot, as this session's past. */
  continueFrom(runtime: string, sessionId: string): boolean {
    if (this.#events.some(event => event.type === 'update' && event.update.sessionUpdate === 'user_message_chunk')) return false
    const slot = isManagedWorktreeSlotPath(this.cwd)
    const sameCwd = readAgentTranscript(runtime, this.cwd, sessionId)
    const carried = carryTranscript(sameCwd
      ?? (slot && readAgentTranscript(runtime, slot.primaryRoot, sessionId)) ?? [], runtime)
    if (!carried.length) return false
    // Only mark the previous session superseded when the continuation stays in the same project cwd.
    this.#continuedFrom = sameCwd ? transcriptKey(runtime, this.cwd, sessionId) : null
    this.#events = [...carried, ...this.#events]
    this.#compacted = 0
    this.#history = new HistoryIndex<AgentEvent>(randomUUID())
    for (const event of this.#events) this.#history.push(event)
    this.#saveTranscript()
    return true
  }

  /** Legacy clients still receive a complete snapshot; paged peers use historyPage. */
  snapshot(): AgentEvent[] {
    return [...this.#events]
  }

  /** 지금부터 오는 이벤트만 받는다 — 지나간 것은 위 snapshot()이 준다 */
  attach(listener: (event: AgentEvent) => void): () => void {
    if (this.#idleTimer) {
      clearTimeout(this.#idleTimer)
      this.#idleTimer = null
    }
    listener(this.#authRequired ? this.#authEvent() : this.#metaEvent())
    if (this.#authRequired) for (const event of this.#authUrls.values()) listener(event)
    this.#listeners.add(listener)
    if (!this.#authRequired) void this.#pushMeta()
    return () => {
      this.#listeners.delete(listener)
      this.#armIdleTimer()
    }
  }

  /** Passive live-event observer that does not keep an idle session alive. */
  observe(listener: (event: AgentEvent) => void): () => void {
    this.#observers.add(listener)
    return () => { this.#observers.delete(listener) }
  }

  /** ACP가 직접 처리하는 로그인(ChatGPT device code·API key 등). */
  async authenticate(methodId: string, secret?: string) {
    // Login creates a new session on a live adapter; there is nothing to reload.
    await this.#wake(false)
    if (!this.#authRequired) return
    if (this.#authenticating) throw new Error('이미 로그인 중입니다')
    const method = this.#authMethods.find((item) => item.id === methodId)
    if (!method) throw new Error('에이전트가 광고하지 않은 로그인 방법입니다')
    if (method.kind === 'terminal') throw new Error('이 로그인 방법은 전용 터미널에서 실행해야 합니다')
    if (method.kind === 'api-key' && !secret?.trim()) throw new Error('API 키를 입력하세요')

    this.#authenticating = true
    this.#authError = null
    this.#broadcast(this.#authEvent())
    const cleanSecret = secret?.trim()
    const apiKeyMeta = cleanSecret
      ? RUNTIMES[this.runtime]?.auth.apiKeyMeta?.(cleanSecret) ?? { 'api-key': { apiKey: cleanSecret } }
      : undefined
    const request = (method.kind === 'api-key'
      ? { methodId, _meta: apiKeyMeta }
      : { methodId }) as AuthenticateRequest
    let authTimer: NodeJS.Timeout | undefined
    let interrupted = false
    try {
      const operation = this.#conn.authenticate(request)
      if (this.runtime === 'antigravity') {
        await Promise.race([operation, new Promise<never>((_, reject) => {
          this.#cancelStderrAuth = (error) => { interrupted = true; reject(error) }
          authTimer = setTimeout(() => this.#cancelStderrAuth?.(new Error('Google 로그인 시간이 초과됐습니다. 다시 시도하세요.')), 330_000)
          authTimer.unref?.()
        })])
      } else await operation
      await this.#createSession()
      this.#closeAuthUrls()
      this.#broadcast({ type: 'auth_complete' })
      await this.#pushMeta()
    } catch (err) {
      this.#closeAuthUrls()
      if (interrupted && !this.#disposed) {
        // ACP has no authenticate/cancel: close this connection's login listener before retrying.
        this.#restarting = true
        try {
          await this.#stopTransport()
          if (!this.#disposed) {
            this.#spawn()
            await this.#initializeWithTimeout(false)
          }
        } finally { this.#restarting = false }
      }
      this.#enterAuth(err)
      throw err
    } finally {
      if (authTimer) clearTimeout(authTimer)
      this.#cancelStderrAuth = null
      this.#armIdleTimer()
    }
  }

  /** 외부 CLI가 자격증명을 쓴 뒤 필요하면 ACP 인증 방식을 확정하고 세션 생성을 다시 시도한다. */
  async retryAuthentication(acpMethodId?: string) {
    await this.#wake(false)
    if (!this.#authRequired || this.#authenticating) return
    this.#authenticating = true
    this.#authError = null
    this.#broadcast(this.#authEvent())
    try {
      if (acpMethodId) await this.#conn.authenticate({ methodId: acpMethodId })
      await this.#createSession()
      this.#broadcast({ type: 'auth_complete' })
      await this.#pushMeta()
    } catch (err) {
      this.#enterAuth(err)
      throw err
    } finally {
      this.#armIdleTimer()
    }
  }

  answerElicitation(id: string, action: 'accept' | 'decline' | 'cancel') {
    if (this.runtime === 'antigravity' && id.startsWith('antigravity-oauth-') && this.#authUrls.has(id)) {
      if (action !== 'accept') this.#cancelStderrAuth?.(new Error('Google 로그인이 취소됐습니다. 다시 시도하세요.'))
      return
    }
    const resolve = this.#pendingElicitations.get(id)
    if (!resolve) return
    this.#pendingElicitations.delete(id)
    resolve({ action })
    if (action !== 'accept') this.#closeAuthUrl(id)
  }

  terminalAuthSpec(methodId: string): TerminalAuthSpec {
    if (isRuntimeLoginMethod(this.runtime, methodId)) {
      const { cmd, args, env, label, completionFile } = runWithAgentAccount(this.#account, () => runtimeLoginSpec(this.runtime, methodId))
      return { cmd, args, env, label, completionFile }
    }
    const method = this.#authMethods.find((item) => item.id === methodId)
    if (!method?.terminal) throw new Error('터미널 로그인 방법을 찾을 수 없습니다')
    return method.terminal
  }

  /** 진행 중인 턴이 있으면 줄을 세운다 — 끝나는 대로 순서대로 이어 돈다 */
  prompt(text: string, promptText = text, images: AgentImage[] = [], imageRefs: AgentImageRef[] = [], settings?: AgentMessageSettings, automatic = false, attachments?: AgentAttachmentInput[], reply?: AgentReplyReference, scheduledId?: string) {
    if (this.#authRequired || !this.#sessionId) throw new Error('먼저 에이전트에 로그인하세요')
    settings = { ...this.#currentMessageSettings(), ...settings }
    attachments = attachments?.map(file => ({
      ...file, image: file.image ?? images[imageRefs.findIndex(ref => ref.path === file.path)],
    }))
    reply = validAgentReply(reply)
    if (reply && !reply.sessionId) reply = { ...reply, sessionId: this.#sessionId }
    const item: QueuedPrompt = { kind: 'prompt', text, promptText, images, imageRefs, settings, attachments, reply }
    const slot = scheduledId ? this.#queue.findIndex(queued => queued.kind === 'scheduled' && queued.id === scheduledId) : -1
    if (slot >= 0) {
      // The schedule is the plan to try again, so it also lifts a usage-limit or capacity hold.
      this.#queue[slot] = item
      this.#accessIssue = null
      this.#capacityPaused = false
      if (this.busy) this.#broadcast(this.#metaEvent())
      else this.#drainQueue()
      return
    }
    if (automatic) {
      const pressure = this.#memoryProblem()
      if (pressure) this.#pauseForMemory(pressure)
      if (this.#memoryPaused) {
        this.#queue.push(item)
        if (this.#idleTimer) { clearTimeout(this.#idleTimer); this.#idleTimer = null }
        this.#broadcast(this.#metaEvent())
        return
      }
    }
    const memoryResumed = automatic ? false : this.#admitMemory()
    // Explicit new submission resumes a quota-paused queue; edits/reconnects do not.
    const resume = !automatic && !this.busy && (memoryResumed || this.#accessIssue !== null || this.#capacityPaused)
    if (resume) {
      this.#accessIssue = null
      this.#capacityPaused = false
    }
    if (this.busy || this.#queue.length > 0 || this.#memoryContinuation || this.#clearFailed || this.#capacityPaused || this.#accessIssue) {
      this.#queue.push(item)
      this.#broadcast(this.#metaEvent())
      if (resume) this.#drainQueue()
      return
    }
    this.#memoryKillRetry = false
    if (!automatic) item.resumeLanding = true
    if (!this.#admitSlot(item)) {
      this.#queue.push(item)
      this.#broadcast(this.#metaEvent())
      return
    }
    this.#run(item)
  }

  enqueueTask(task: AgentQueuedTask) {
    if (this.#disposed || this.#authRequired || !this.#sessionId) throw new Error('에이전트 대화를 준비한 뒤 다시 시도하세요')
    this.#slotWriter?.validate()
    if (this.#activeTask?.id === task.id || this.#queue.some(item => item.kind === 'cli' && item.id === task.id)) return
    this.#admitMemory()
    this.#queue.push({ ...task, kind: 'cli' })
    this.#broadcast(this.#metaEvent())
    this.#drainQueue()
  }

  #runTask(task: QueuedCli) {
    if (this.#idleTimer) { clearTimeout(this.#idleTimer); this.#idleTimer = null }
    this.busy = true
    this.#activeTask = task
    this.#broadcast(this.#metaEvent())
    // Match user message boundaries without coupling server scheduling to the UI renderer.
    let afterUserCount = 0, lastWasUser = false, messageId: unknown
    for (const event of this.#events) {
      if (event.type === 'update' && event.update.sessionUpdate === 'user_message_chunk') {
        const id = (event.update as { messageId?: string }).messageId
        if (!lastWasUser || id && id !== messageId) afterUserCount++
        lastWasUser = true
        messageId = id
      } else if (event.type === 'turn_start' || event.type === 'turn_end' || event.type === 'error'
        || event.type === 'permission' || event.type === 'update' && ['agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update'].includes(event.update.sessionUpdate)) lastWasUser = false
    }
    void Promise.resolve().then(() => task.run({ sessionId: this.#sessionId, afterUserCount }))
      .catch((error: unknown) => { if (!this.#disposed) this.#emit({ type: 'error', message: describeError(error) }) })
      .finally(() => {
        if (this.#slotWriter?.writing) this.#slotSuccess = task.succeeded?.() === true
        this.#activeTask = null
        this.busy = false
        this.#drainQueue()
      })
  }

  /** `/clear`는 앞선 작업을 끊지 않고, 이 큐 지점에서 새 ACP 세션을 연다. */
  clearAfterQueue() {
    if (this.#authRequired || !this.#sessionId) throw new Error('먼저 에이전트에 로그인하세요')
    const memoryResumed = this.#admitMemory()
    if (this.#clearFailed && !this.busy) {
      void this.#clearSession().then(() => this.#drainQueue())
      return
    }
    if (this.busy || this.#queue.length > 0) {
      this.#queue.push({ kind: 'clear', text: '/clear' })
      this.#broadcast(this.#metaEvent())
      if (memoryResumed) this.#drainQueue()
      return
    }
    void this.#clearSession().then(() => this.#drainQueue())
  }

  /** 예약 작업처럼 창 없이 한 턴만 돌리는 경로. 진행 중인 세션에는 쓰지 않는다. */
  runOnce(text: string): Promise<string> {
    if (this.busy) return Promise.reject(new Error('에이전트가 이미 실행 중입니다'))
    const pressure = this.#memoryProblem()
    if (pressure) this.#pauseForMemory(pressure)
    if (this.#memoryPaused) return Promise.reject(new Error('메모리 보호로 작업이 보류되었습니다. 에이전트 탭에서 명시적으로 재개하세요.'))
    return new Promise((resolve, reject) => {
      const detach = this.attach((event) => {
        if (event.type === 'turn_end') {
          detach()
          resolve(event.stopReason)
        } else if (event.type === 'error') {
          detach()
          reject(new Error(event.message))
        }
      })
      try { this.prompt(text) } catch (error) { detach(); reject(error) }
    })
  }

  /** The host names the tab so scheduled messages can hold their slots in this queue. */
  bindSchedules(tab: string) {
    this.#scheduleTab = tab
    this.#slotWriter = new SlotWriter(this.cwd, this.#account ?? '', tab, this.runtime)
    this.syncScheduled()
  }

  /** Re-reads the tab's scheduled messages: drops slots that were sent or cancelled, adds new ones at the end. */
  syncScheduled() {
    if (!this.#scheduleTab || this.#disposed) return
    let jobs: ReturnType<typeof scheduledPromptsForTab>
    try { jobs = scheduledPromptsForTab({ runtime: this.runtime, tab: this.#scheduleTab, cwd: this.cwd, account: this.#account }) }
    catch (error) { console.error('[mew:agent-schedule] 예약 목록을 읽지 못했습니다:', error); return }
    const byId = new Map(jobs.map(job => [job.id, job]))
    const queue: QueuedItem[] = []
    for (const item of this.#queue) {
      if (item.kind !== 'scheduled') { queue.push(item); continue }
      const job = byId.get(item.id)
      if (job) queue.push({ ...item, text: job.text, at: job.at })
      byId.delete(item.id)
    }
    for (const job of byId.values()) queue.push({ kind: 'scheduled', id: job.id, text: job.text, at: job.at })
    const slots = (items: QueuedItem[]) => JSON.stringify(items.flatMap(item => item.kind === 'scheduled' ? [item] : []))
    if (slots(queue) === slots(this.#queue)) return
    this.#queue = queue
    if (this.busy) this.#broadcast(this.#metaEvent())
    else this.#drainQueue()
  }

  /** Puts a continuation at the front of the queue for when the usage limit resets. */
  #scheduleUsageLimitContinuation(error: unknown): Date | null {
    if (!this.#scheduleTab || !this.#sessionId) return null
    const data = error && typeof error === 'object' ? (error as { data?: unknown }).data : undefined
    let details = ''
    try { details = data ? JSON.stringify(data) : '' } catch { /* circular local metadata */ }
    const at = usageLimitResetAt(`${describeError(error)} ${details}`)
    if (!at) return null
    try {
      const job = addScheduledPrompt({
        account: this.#account, runtime: this.runtime, tab: this.#scheduleTab, cwd: this.cwd, sessionId: this.#sessionId,
        text: usageLimitContinuationPrompt, skills: [], at: at.toISOString(),
        ...(this.#slotWriter?.writing && { slotLease: this.#slotWriter.lease, execution: this.#activePromptSettings?.execution }),
      })
      this.#queue.unshift({ kind: 'scheduled', id: job.id, text: job.text, at: job.at })
      return at
    } catch (saveError) {
      console.error('[mew:agent-schedule] 한도 재개 예약을 저장하지 못했습니다:', saveError)
      return null
    }
  }

  /** 대기 중인 메시지를 취소한다(진행 중인 턴은 건드리지 않는다) */
  unqueue(index: number) {
    if (index < 0 || index >= this.#queue.length) return
    const [removed] = this.#queue.splice(index, 1)
    if (removed.kind === 'cli') removed.cancel()
    if (removed.kind === 'scheduled') removeScheduledPrompt(removed.id)
    if (this.busy) this.#broadcast(this.#metaEvent())
    else this.#drainQueue()
  }

  /** 원문이 그대로인 대기 메시지를 편집하는 동안 큐 앞에서 실행되지 않게 잠근다. */
  beginQueuedEdit(index: number, expect: string, owner = 'local') {
    if (!Number.isInteger(index) || index < 0 || index >= this.#queue.length) return
    const item = this.#queue[index]
    if (item.kind !== 'prompt' || item.text !== expect) return
    if (item.editOwner && item.editOwner !== owner) return
    item.editOwner = owner
    this.#broadcast(this.#metaEvent())
  }

  /** 대기 중인 메시지의 내용을 저장하고 편집 잠금을 푼다. */
  editQueued(index: number, text: string, expect: string, promptText = text, owner = 'local', attachments?: AgentAttachmentInput[], settings?: AgentMessageSettings) {
    if (!Number.isInteger(index)) return
    // 다른 창의 조작으로 자리가 바뀌어도 이 연결이 잠근 원문만 찾는다.
    const actualIndex = this.#queue[index]?.text === expect
      && (!this.#queue[index]?.editOwner || this.#queue[index]?.editOwner === owner)
      ? index
      : this.#queue.findIndex((item) => item.text === expect && item.editOwner === owner)
    if (actualIndex < 0) return
    const item = this.#queue[actualIndex]
    const next = text.trim()
    if (!next && !attachments?.length) return
    // `/clear`는 다른 작업으로 편집할 수 없는 세션 경계다.
    if (item.kind !== 'prompt') return
    const files = attachments?.map(file => ({
      ...file,
      image: file.image ?? item.attachments?.find(saved => saved.project === file.project && saved.path === file.path)?.image,
    }))
    this.#queue[actualIndex] = {
      kind: 'prompt', text: next, promptText, reply: item.reply, settings: settings ? { ...item.settings, ...settings } : item.settings,
      attachments: files ?? item.attachments,
      images: files ? files.flatMap(file => file.image ? [file.image] : []) : item.images,
      imageRefs: files ? files.filter(file => AGENT_IMAGE_MIME_TYPES.has(file.mimeType))
        .map(file => ({ path: file.path, mimeType: file.mimeType })) : item.imageRefs,
    }
    if (this.busy) this.#broadcast(this.#metaEvent())
    else this.#drainQueue()
  }

  /** 수정을 버리고 원문을 유지한 채 편집 잠금만 푼다. */
  cancelQueuedEdit(index: number, expect: string, owner = 'local') {
    if (!Number.isInteger(index)) return
    const item = this.#queue[index]?.text === expect && this.#queue[index]?.editOwner === owner
      ? this.#queue[index]
      : this.#queue.find((candidate) => candidate.text === expect && candidate.editOwner === owner)
    if (!item) return
    delete item.editOwner
    if (this.busy) this.#broadcast(this.#metaEvent())
    else this.#drainQueue()
  }

  /** 편집하던 창이 끊기면 그 연결의 잠금을 모두 풀어 큐가 영구 정지하지 않게 한다. */
  releaseQueuedEdits(owner: string) {
    let released = false
    for (const item of this.#queue) {
      if (item.editOwner !== owner) continue
      delete item.editOwner
      released = true
    }
    if (!released) return
    if (this.busy) this.#broadcast(this.#metaEvent())
    else this.#drainQueue()
  }

  /** 대기 중인 메시지의 자리를 옮긴다 — 창의 드래그 재정렬(진행 중인 턴은 건드리지 않는다) */
  moveQueued(from: number, to: number) {
    // WS로 오는 값이라 정수인지도 본다 — NaN은 모든 범위 비교를 통과해 splice가 엉뚱한 항목을 옮긴다
    if (!Number.isInteger(from) || !Number.isInteger(to) || from === to) return
    if (from < 0 || from >= this.#queue.length || to < 0 || to >= this.#queue.length) return
    const [moved] = this.#queue.splice(from, 1)
    this.#queue.splice(to, 0, moved)
    if (this.busy) this.#broadcast(this.#metaEvent())
    else this.#drainQueue()
  }

  #currentMessageSettings(): AgentMessageSettings {
    return {
      model: this.#models?.availableModels.find(item => item.modelId === this.#models?.currentModelId)?.name ?? this.#models?.currentModelId ?? '—',
      thinking: this.#thinking?.options.find(item => item.id === this.#thinking?.currentValue)?.name ?? this.#thinking?.currentValue ?? '—',
      permission: this.#modes?.currentModeId ?? '—',
      modelId: this.#models?.currentModelId,
      thinkingId: this.#thinking?.currentValue,
      thinkingConfigId: this.#thinking?.configId,
      fastMode: this.#thinking?.fastMode,
      modeId: this.#modes?.currentModeId,
    }
  }

  async #applyMessageSettings(settings: AgentMessageSettings) {
    const compositeEffort = this.runtime === 'antigravity' && settings.thinkingConfigId === MODEL_EFFORT_CONFIG_ID && settings.thinkingId
    const modelId = compositeEffort ? this.#effortModelId(settings.modelId ?? this.#models?.currentModelId ?? '', settings.thinkingId!) : settings.modelId
    let options = modelId ? await this.#applyRemoteModel(modelId) : null
    if (!compositeEffort && settings.thinkingConfigId && settings.thinkingId) {
      const result = await this.#conn.setSessionConfigOption({ sessionId: this.#sessionId, configId: settings.thinkingConfigId, value: settings.thinkingId })
      options = result.configOptions ?? options
    }
    if (settings.fastMode) {
      const config = options ? readFastMode(this.runtime, options)?.fastConfig : this.#thinking?.fastConfig
      const value = config && supportedSpeed(config, settings.fastMode)
      if (config && value) await this.#conn.setSessionConfigOption({ sessionId: this.#sessionId, configId: config.configId, value })
    }
    if (settings.modeId) await this.#applyRemoteMode(settings.modeId)
  }

  #run({ text, promptText, images, imageRefs, settings, attachments, reply }: QueuedPrompt) {
    const omitMewInstructions = this.runtime === 'antigravity' && settings?.disableMewInstructions === true
    let context: string
    let guidance: ReturnType<typeof promptGuidance> | undefined
    let retrySettings: ReturnType<typeof readAgentCapacityRetrySettings>
    try {
      context = runWithAgentAccount(this.#account, () => {
        if (omitMewInstructions) {
          promptText = selectedRuntimePrompt(promptText)?.text ?? promptText
          return settings?.execution && (settings.execution.build || settings.execution.deploy)
            ? contextBlock(agentExecutionOptionsLine(settings.execution))
            : ''
        }
        const policy = currentSkillPolicy(this.cwd)
        promptText = refreshSelectedRuntimePrompt(this.runtime, promptText, policy.enabled)
        guidance = promptGuidance(readAgentContext(this.#context, this.cwd, settings?.uiLocale, policy.enabled), policy, this.#mcpServers.some(server => server.name === 'mew-edit'), settings?.execution, !!isManagedWorktreeSlotPath(this.cwd))
        return guidance.text
      })
      retrySettings = runWithAgentAccount(this.#account, () => readAgentCapacityRetrySettings())
    }
    catch (error) {
      this.#emit({ type: 'error', message: describeError(error) })
      guidance?.dispose()
      this.#finishSlot(false)
      // Keep queued work available for editing/retry; do not silently discard CLI tasks.
      this.#broadcast(this.#metaEvent())
      this.#armIdleTimer()
      return
    }
    if (this.#idleTimer) {
      clearTimeout(this.#idleTimer)
      this.#idleTimer = null
    }
    this.busy = true
    this.#activePrompt = true
    this.#activePromptSettings = settings
    const abort = new AbortController()
    this.#promptAbort = abort
    this.#turns += 1
    const turnStartedAt = Date.now()
    const slot = isManagedWorktreeSlotPath(this.cwd)
    if (slot && !omitMewInstructions) {
      context += '\n' + contextBlock('Mew assigned this isolated checkout. Work and commit only here. The server handles integration. Do not switch to or edit the primary checkout.')
    }
    const earlier = carriedContext(this.#events, slot ? `It may refer to files under ${slot.primaryRoot}. You now work in ${this.cwd}, a separate worktree of the same repository without the uncommitted changes in the first folder. Edit files only in the worktree.` : '')
    if (earlier) {
      recordCarry(this.runtime, slot ? 'worktree' : 'session', earlier.length)
      context = [context, contextBlock(earlier)].filter(Boolean).join('\n\n')
    }
    if (reply) {
      const range = !omitMewInstructions && reply.sessionId === this.#sessionId ? this.#history.bubbleRange(reply.targetId) : null
      promptText = agentReplyPrompt(promptText, reply, agentReplySource(this.#events, range, reply))
    }
    // 사용자 발화도 이벤트 버퍼에 남긴다 — 재접속한 창이 대화를 그대로 복원하려면 여기 있어야 한다
    this.#emit({
      type: 'update', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text } },
      bubbleId: randomUUID(), ...(settings ? { settings: { ...settings, runtime: this.runtime } } : {}), ...(reply ? { reply } : {}),
    })
    if (attachments?.length) this.#emit({ type: 'user_attachments', attachments: attachments.map(({ project, path, mimeType }) => ({ project, path, mimeType })) })
    else if (imageRefs.length > 0) this.#emit({ type: 'user_images', images: imageRefs })
    // startedAt·durationMs는 이벤트에 새겨 나간다 — 되받은 히스토리에서도 턴 걸린 시간을 그대로 본다
    this.#emit({ type: 'turn_start', startedAt: turnStartedAt, bubbleId: randomUUID() })
    this.#broadcast(this.#metaEvent())
    const currentSettings = this.#currentMessageSettings()
    this.#promptSettingsActive = !!settings && (['modelId', 'thinkingId', 'modeId', 'fastMode'] as const)
      .some(key => settings[key] !== undefined && settings[key] !== currentSettings[key])
    const emitTurnEnd = (stopReason: string) => {
      this.#slotSuccess = stopReason === 'end_turn' && !abort.signal.aborted
      const endedAt = Date.now()
      const useTools = !this.#runtimeBackgroundSessions.has(this.#sessionId)
      const trackerChanged = useTools ? this.#toolBackgroundTracker.onTurnEnd(stopReason) : false
      const activeBackgroundToolIds = useTools ? this.#toolBackgroundTracker.activeIds() : []
      // Release #activePrompt as soon as the prompt turn closes so an immediate runtime follow-up
      // arriving during async settings restoration in finally() starts cleanly instead of being dropped.
      this.#activePrompt = false
      this.#promptFinishing = true
      this.#emit({
        type: 'turn_end',
        stopReason,
        durationMs: endedAt - turnStartedAt,
        endedAt,
        ...(activeBackgroundToolIds.length > 0 ? { activeBackgroundToolIds } : {}),
      })
      if (trackerChanged) this.#broadcast(this.#metaEvent())
    }
    Promise.resolve().then(async () => {
      const mcpBefore = this.#boundSharedMcpServers
      await this.#sleepIfSharedMcpChanged()
      await this.#wake()
      if (!isDeepStrictEqual(mcpBefore, this.#boundSharedMcpServers)) {
        this.#broadcast(this.#metaEvent())
        const loaded = this.#boundSharedMcpServers.map(name => `${name} (${sharedMcpRuntimeName(name)})`).join(', ')
        // Earlier replies may have tried a same-service connector of the runtime that has no sign-in.
        if (loaded && !omitMewInstructions) context = [context, contextBlock(`Mew MCP connections changed. Connected in this conversation now: ${loaded}. Use these tools instead of another connector for the same service.`)].filter(Boolean).join('\n')
      }
      if (this.#promptSettingsActive && settings) await this.#applyMessageSettings(settings)
      const prompt: ContentBlock[] = await buildAgentPromptContentBlocks({
        promptText,
        context,
        images,
        imageRefs,
        attachments,
        promptCapabilities: this.#caps.promptCapabilities,
        workspaceRoot: this.#context.projectRoot || this.cwd,
        account: this.#account,
      })
      let progressed = false
      for (let retries = 0; ; retries++) {
        if (abort.signal.aborted || this.#disposed) return { stopReason: 'cancelled' }
        if (retries > 0 && settings) {
          // Retry the captured model even if the next draft's controls changed while waiting.
          await Promise.allSettled([...this.#draftSettingsPending])
          if (abort.signal.aborted || this.#disposed) return { stopReason: 'cancelled' }
          this.#promptSettingsActive = true
          await this.#applyMessageSettings(settings)
        }
        if (abort.signal.aborted || this.#disposed) return { stopReason: 'cancelled' }
        const attempt = { reply: '', chunks: [] as string[], progressed: false }
        this.#capacityAttempt = attempt
        let failure: unknown
        let terminal: string | null = null
        try {
          const content = progressed ? [
            { type: 'text' as const, text: capacityContinuationPrompt },
            ...(context ? [{ type: 'text' as const, text: context }] : []),
          ] : prompt
          const abandoned = new Promise<never>((_, reject) => { this.#abandonPrompt = () => reject(new Error('에이전트가 종료됐습니다')) })
          this.#unprompted = false
          const response = await Promise.race([this.#conn.prompt({ sessionId: this.#sessionId, prompt: content }), abandoned])
          if (abort.signal.aborted || response.stopReason === 'cancelled') return { stopReason: 'cancelled' }
          const quotaNotice = this.runtime === 'antigravity' ? antigravityQuotaNotice(attempt.reply) : terminalUsageLimitMessage(attempt.reply)
          if (quotaNotice) throw new Error(quotaNotice)
          terminal = terminalCapacityMessage(attempt.reply, attempt.chunks)
          if (!terminal) return response
          failure = new Error(terminal)
        } catch (error) {
          if (abort.signal.aborted) return { stopReason: 'cancelled' }
          if (!isModelCapacityError(error)) throw error
          terminal = terminalCapacityMessage(attempt.reply, attempt.chunks)
          failure = error
        } finally {
          this.#abandonPrompt = null
          this.#capacityAttempt = null
          for (const id of this.#pending.keys()) if (id.startsWith('mew-edit:')) this.answerPermission(id, null)
        }
        progressed ||= attempt.progressed || !!(terminal ? attempt.reply.slice(0, attempt.reply.lastIndexOf(terminal)) : attempt.reply).trim()
        if (retries >= retrySettings.maxRetries) {
          this.#capacityPaused = true
          throw failure
        }
        this.#capacitySettingsOverride = true
        this.#promptSettingsActive = true
        this.#capacityRetry = { attempt: retries + 1, maxRetries: retrySettings.maxRetries, retryAt: Date.now() + retrySettings.delaySeconds * 1_000 }
        this.#broadcast(this.#metaEvent())
        const ready = await waitForCapacityRetry(retrySettings.delaySeconds * 1_000, abort.signal)
        this.#capacityRetry = null
        if (!this.#disposed) this.#broadcast(this.#metaEvent())
        if (!ready || this.#disposed) return { stopReason: 'cancelled' }
        const pressure = this.#memoryProblem()
        if (pressure) {
          this.#pauseForMemory(pressure)
          return { stopReason: 'cancelled' }
        }
      }
    })
      .finally(() => guidance?.dispose())
      .then((res) => {
        if (this.#disposed) return
        if (res.stopReason !== 'cancelled') this.#memoryKillRetry = false
        emitTurnEnd(res.stopReason)
      })
      .catch((err: unknown) => {
        if (this.#disposed) return
        const accessIssue = accessIssueFromError(err)
        if (accessIssue) {
          const resumeAt = accessIssue === 'quota_exhausted' ? this.#scheduleUsageLimitContinuation(err) : null
          // A continuation slot at the front holds the queue until the limit resets.
          if (!resumeAt) this.#accessIssue = accessIssue
          const notice = resumeAt ? `\n${resumeAt.toLocaleString()}에 이어서 진행하도록 예약했습니다. 대기열은 그 뒤에 이어집니다.` : ''
          this.#emit({ type: 'error', message: describeError(err) + notice, accessIssue })
          emitTurnEnd('error')
          return
        }
        if (isAuthRequiredError(err) && this.#authMethods.length > 0) {
          emitTurnEnd('error')
          this.#enterAuth(err)
          return
        }
        // ACP 오류는 JSON-RPC 오류 객체(plain object)로도 온다 — String()하면 "[object Object]"만 남는다
        const message = this.#capacityPaused
          ? `${describeError(err)}\n${retrySettings.maxRetries > 0 ? `자동 재시도 ${retrySettings.maxRetries}회를 마쳤습니다.` : '자동 재시도가 비활성화되어 있습니다.'} 대기열을 보류했습니다. 새 메시지를 보내면 다시 진행합니다.`
          : describeError(err)
        this.#emit({ type: 'error', message })
        emitTurnEnd('error')
      })
      .finally(async () => {
        // Waking a hibernated adapter applies the current settings itself.
        if (this.#hibernated) this.#promptSettingsActive = false
        if (this.#promptSettingsActive && !this.#disposed) {
          try {
            await Promise.allSettled([...this.#draftSettingsPending])
            let revision: number
            do {
              revision = this.#draftSettingsRevision
              await this.#applyMessageSettings(this.#currentMessageSettings())
            } while (this.#capacitySettingsOverride && revision !== this.#draftSettingsRevision && !this.#disposed)
          }
          catch (error) { this.#emit({ type: 'error', message: describeError(error) }) }
          finally { this.#promptSettingsActive = false }
        }
        this.#capacitySettingsOverride = false
        this.#promptAbort = null
        this.#capacityRetry = null
        this.#capacityAttempt = null
        this.#activePrompt = false
        this.#promptFinishing = false
        this.#activePromptSettings = undefined
        if (this.#followUpStartedAt === null) {
          this.busy = false
        }
        if (this.#authRequired) {
          this.#finishSlot(false)
          this.#armIdleTimer()
          return
        }
        this.#drainQueue()
      })
  }

  #retrySlot() {
    if (this.#slotTimer || this.#disposed) return
    this.#slotTimer = setTimeout(() => {
      this.#slotTimer = undefined
      this.#drainQueue()
    }, 500)
    this.#slotTimer.unref()
  }

  #admitSlot(next: QueuedItem) {
    if (!this.#slotWriter || next.kind === 'clear' || next.kind === 'scheduled') return true
    if (this.#slotCapture || this.#slotWriter.writing || !this.#slotWriter.start(next.kind === 'prompt' ? next.settings?.execution : undefined, next.kind === 'prompt' && next.resumeLanding)) {
      this.#retrySlot()
      return false
    }
    this.#slotSuccess = false
    return true
  }

  #finishSlot(success: boolean) {
    if (!this.#slotWriter?.writing || this.#slotCapture) return
    this.#slotCapture = this.#slotWriter.finish(success).then(() => {
      if (this.#account) void emitNotificationIpc({ type: 'landing_ready', account: this.#account, cwd: this.cwd })
    }).catch(error => {
      this.#emit({ type: 'error', message: describeError(error) })
    }).finally(() => {
      this.#slotCapture = undefined
      if (!this.#slotWriter?.writing) this.#drainQueue()
    })
  }

  get submitWorkBlockReason(): string | null {
    if (this.busy && !(this.#promptFinishing && this.#followUpStartedAt === null)) return 'busy'
    if (this.#totalLiveBackgroundTasks()) return 'background_tasks'
    if (this.#pending.size) return 'pending_permission'
    if (this.#pendingElicitations.size) return 'pending_elicitation'
    if (this.#authRequired) return 'auth_required'
    if (this.#memoryContinuation) return 'memory_continuation'
    if (this.#capacityPaused) return 'capacity_paused'
    if (this.#memoryPaused) return 'memory_paused'
    if (this.#accessIssue) return `access_issue:${this.#accessIssue}`
    return null
  }

  get canSubmitWork() {
    return this.submitWorkBlockReason === null
  }

  settleSlot() {
    if (this.canSubmitWork) this.#finishSlot(this.#slotSuccess)
    else if (!this.busy && !this.#slotSuccess) this.#finishSlot(false)
    return this.#slotCapture
  }

  /** 큐의 다음 항목 하나만 시작한다. clear 뒤의 프롬프트는 새 세션에서 시작한다. */
  #drainQueue() {
    if (this.#disposed || this.busy || this.#clearFailed) return
    if (this.#slotWriter?.writing) {
      if (!this.settleSlot()) this.#retrySlot()
      return
    }
    if (this.#authRequired || this.#accessIssue || this.#memoryPaused || this.#capacityPaused) {
      this.#broadcast(this.#metaEvent())
      this.#armIdleTimer()
      return
    }
    const next = this.#memoryContinuation ?? this.#queue[0]
    if (next === undefined) {
      void this.#pushMeta()
      this.#armIdleTimer()
      return
    }
    const pressure = this.#memoryProblem()
    if (pressure) { this.#pauseForMemory(pressure); return }
    // 편집 중에는 앞 항목도 실행하지 않는다. 큐 인덱스를 그대로 지켜 완료가 다른 메시지를
    // 덮어쓰는 경합을 막고, 완료·취소 뒤 원래 순서에서 다시 시작한다.
    if (this.#queue.some((item) => item.editOwner)) {
      this.#broadcast(this.#metaEvent())
      return
    }
    if (next.kind === 'scheduled') {
      this.#broadcast(this.#metaEvent())
      this.#armIdleTimer()
      return
    }
    try {
      if (!this.#admitSlot(next)) return
    } catch (error) {
      this.#emit({ type: 'error', message: describeError(error) })
      return
    }
    if (next === this.#memoryContinuation) this.#memoryContinuation = null
    else {
      this.#queue.shift()
      this.#memoryKillRetry = false
    }
    if (next.kind === 'clear') {
      void this.#clearSession().then(() => this.#drainQueue())
      return
    }
    if (next.kind === 'cli') {
      this.#runTask(next)
      return
    }
    this.#run(next)
  }

  /** Codex는 큐 경계에서 프로세스를 교체해 이전 thread writer를 반납한다. */
  async #clearSession() {
    this.busy = true
    if (this.#idleTimer) {
      clearTimeout(this.#idleTimer)
      this.#idleTimer = null
    }
    this.#broadcast(this.#metaEvent())
    try {
      // A Codex clear replaces the adapter anyway; anything else needs a live one.
      if (this.runtime === 'codex' && this.#hibernated) { await this.#stopping; this.#hibernated = false }
      else await this.#wake()
      if (this.runtime === 'codex') {
        this.#restarting = true
        this.#loadingEvents = []
        await this.#stopTransport()
        if (this.#disposed) return
        this.#spawn()
        await this.#initializeWithTimeout(false)
      }
      if (this.#disposed) return
      const prepared = this.#prepareSessionMcpServers()
      const created = await this.#conn.newSession({ cwd: this.cwd, mcpServers: prepared.mcpServers, ...skillRuntimeSessionOptions(this.runtime) })
      if (this.#disposed) return
      this.#boundSharedMcpServers = prepared.sharedNames
      this.#unprompted = true
      this.#loadingEvents = null
      this.#clearFailed = false
      this.#resetHistory()
      this.#turns = 0
      this.#startedAt = new Date().toISOString()
      this.#broadcast({ type: 'reset' })
      this.#adopt(created.sessionId, created.models ?? null, created.modes ?? null, created.configOptions)
      await this.#applyDefaults()
    } catch (err) {
      // 경계를 넘지 못한 뒤 메시지를 이전 대화에서 실행하지 않는다. /clear로 재시도한다.
      this.#clearFailed = true
      if (this.#restarting) {
        // 실패한 새 어댑터의 늦은 exit가 탭과 보존한 큐까지 닫지 않도록 여기서 정리한다.
        await this.#stopTransport().catch(() => {})
      }
      this.#loadingEvents = null
      this.#emit({ type: 'error', message: `${describeError(err)}\n새 대화 전환을 완료하지 못했습니다. /clear로 다시 시도하세요.` })
    } finally {
      this.#loadingEvents = null
      this.#restarting = false
      this.busy = false
      await this.#pushMeta()
      this.#armIdleTimer()
    }
  }

  /** 지난 세션을 불러온다 — 에이전트가 히스토리를 session/update로 다시 흘려준다(`/resume`) */
  async loadSession(sessionId: string) {
    // 같은 ACP 연결에서 prompt와 session/load를 겹치면 Codex는 동일 thread의 두 writer로 보고
    // 거절할 수 있다. 현재 턴을 보존하고 사용자가 끝난 뒤 다시 고르게 한다.
    this.assertCanLoadSession()
    await this.#wake()
    // A prompt may have started while the adapter restarted.
    this.assertCanLoadSession()
    const previousModels = this.#models
    const previousModes = this.#modes
    const previousThinking = this.#thinking
    this.#loadingEvents = []
    let loaded: Awaited<ReturnType<ClientSideConnection['loadSession']>>
    let replay: AgentEvent[]
    const prepared = this.#prepareSessionMcpServers()
    try {
      await this.#checkSessionAuthentication()
      loaded = await measureAgentPhase(this.runtime, 'session/load', () => this.#conn.loadSession({ sessionId, cwd: this.cwd, mcpServers: prepared.mcpServers, ...skillRuntimeSessionOptions(this.runtime) }))
      replay = assignAgentBubbleIds(reconcileAgentTranscript(readAgentTranscript(this.runtime, this.cwd, sessionId), this.#loadingEvents))
    } catch (err) {
      // 일부 어댑터는 실패하기 전 update를 몇 개 흘리거나 모드를 바꾼다. 어느 쪽도 현재 세션에 남기지 않는다.
      this.#models = previousModels
      this.#modes = previousModes
      this.#thinking = previousThinking
      if (err instanceof ClaudeSignInRequired && this.#authMethods.length > 0) this.#enterAuth()
      throw err
    } finally {
      this.#loadingEvents = null
    }

    // ACP가 실제 기록을 확인한 뒤에만 이 탭의 기준 세션을 바꾼다. 실패한 ID를 먼저 저장하면 다음
    // 프롬프트까지 `session not found`로 이어지고 브라우저 복원 포인터에도 유령 ID가 남는다.
    this.#boundSharedMcpServers = prepared.sharedNames
    this.#unprompted = false
    this.#resetConversation()
    this.#adopt(sessionId, loaded.models ?? null, loaded.modes ?? null, loaded.configOptions)
    await this.#pushMeta()
    for (const event of replay) this.#emit(event, false)
    await measureAgentPhase(this.runtime, 'defaults', () => this.#applyDefaults())
    await this.#pushMeta()
    this.#saveTranscript()
  }

  /** 이 프로젝트 폴더에서 돌았던 세션 목록 */
  async listSessions(): Promise<SessionInfo[]> {
    // claude는 디스크를 직접 훑는다 — 어댑터 호출은 세션 파일을 통째로 읽어(1초+) 탭 수만큼 곱해진다
    // (server/agentSessionList.ts). 기록 형식을 아는 런타임에서만 쓰는 지름길이다
    if (this.runtime === 'claude') return listSessionsFromDisk(this.cwd)
    await this.#wake()
    // Codex가 세션을 남길 당시의 cwd 표기와 현재 실제 경로의 대소문자가 달라도 같은 작업 폴더다.
    // cwd를 비우면 Codex ACP가 전체 목록을 돌려주므로 여기서만 대소문자 무시로 가른다.
    if (this.runtime === 'codex') {
      const res = await this.#conn.unstable_listSessions({})
      return res.sessions.filter((session) => session.cwd.toLocaleLowerCase() === this.cwd.toLocaleLowerCase())
    }
    const res = await this.#conn.unstable_listSessions({ cwd: this.cwd })
    return res.sessions
  }

  #resetConversation() {
    // session/load는 유휴 세션을 전환하는 정상 경로다. 여기서 무조건 ACP cancel을 보내면
    // 일부 어댑터가 방금 불러온 대화까지 "사용자 인터럽트"로 기록한다. 실제로 돌고 있거나
    // 승인/대기열이 있을 때만 먼저 정리한다.
    if (this.busy || this.#pending.size > 0 || this.#queue.some(item => item.kind !== 'scheduled')) this.cancel()
    // The replaced session's closing idle is filtered by session ID, so release its follow-up here.
    this.#clearImplicitFollowUpTimer()
    if (this.#followUpStartedAt !== null) {
      this.#followUpStartedAt = null
      this.#followUpMode = null
      this.busy = false
    }
    this.#promptFinishing = false
    this.#toolBackgroundTracker.clear()
    this.#resetHistory()
    for (const item of this.#queue) if (item.kind === 'cli') item.cancel()
    // Scheduled messages belong to the tab, not the replaced conversation.
    this.#queue = this.#queue.filter(item => item.kind === 'scheduled')
    this.#turns = 0
    this.#startedAt = new Date().toISOString()
    this.#broadcast({ type: 'reset' })
  }

  get models(): SessionModelState | null {
    return this.#models
  }

  #requestPermission(toolCall: ToolCallUpdate, options: PermissionOption[], id = String(this.#nextPermissionId++), reason?: string) {
    return new Promise<RequestPermissionResponse>(resolve => {
      this.#pending.set(id, resolve)
      this.#emit({ type: 'permission', id, toolCall, ...(reason ? { reason } : {}), options })
    })
  }

  #workspaceEditMode() {
    if (!this.#activePrompt || !this.#capacityAttempt || this.#disposed || this.#promptAbort?.signal.aborted) {
      throw new Error('Editing requires an active prompt')
    }
    if (this.#draftSettingsPending.size || this.#promptSettingsActive) {
      throw new Error('Editing unavailable while session settings are changing or overridden')
    }
    return this.#modes?.currentModeId
  }

  async authorizeWorkspaceEdit(path?: string): Promise<boolean> {
    const mode = this.#workspaceEditMode()
    if (mode === MEW_FULL_ACCESS_MODE || NATIVE_FULL_ACCESS_MODES.includes(mode ?? '')) return true
    if (!path) throw new Error('The server must supply a file path for edit approval')
    // Mode IDs such as "auto" have different meanings across adapters.
    if (this.runtime !== 'antigravity' || !this.#modes?.availableModes.some(item => item.id === mode)) {
      throw new Error('This session does not allow checked edits in the current permission mode')
    }
    if (mode === 'accept-edits' || mode === 'auto') return true
    if (mode !== 'default') throw new Error('Antigravity requires Default, Accept edits or Auto for checked edits')
    const attempt = this.#capacityAttempt
    const id = 'mew-edit:' + randomUUID()
    const locale = this.#activePromptSettings?.uiLocale
    const [allow, deny] = locale === 'ko' ? ['이번 편집 허용', '거절']
      : locale === 'ja' ? ['今回の編集を許可', '拒否']
      : locale === 'zh-CN' ? ['允许本次编辑', '拒绝'] : ['Allow this edit', 'Deny']
    const timer = setTimeout(() => this.answerPermission(id, null), 50_000)
    try {
      const { outcome } = await this.#requestPermission(
        { toolCallId: id, kind: 'edit', title: `mew-edit · ${JSON.stringify(path)}` },
        [{ optionId: 'allow', name: allow, kind: 'allow_once' }, { optionId: 'deny', name: deny, kind: 'reject_once' }],
        id,
      )
      if (outcome.outcome !== 'selected' || outcome.optionId !== 'allow') throw new Error('Edit declined, cancelled or timed out')
      if (this.#capacityAttempt !== attempt || this.#workspaceEditMode() !== mode) throw new Error('Prompt or permission mode changed during edit approval')
      return true
    } finally { clearTimeout(timer) }
  }

  get modes(): SessionModeState | null {
    return this.#modes
  }

  /** 무인 실행은 저장한 기본 권한과 무관하게 전체 허용으로 돈다. */
  async useFullAccess() {
    if (MODE_OVERRIDE) return
    const pick = FULL_ACCESS_MODES.find((id) => this.#modes?.availableModes.some((mode) => mode.id === id))
    if (pick && pick !== this.#modes?.currentModeId) await this.setMode(pick)
  }

  /** A mode reported by the adapter. Its starting mode stays Mew full access; any other mode ends it. */
  #remoteModeId(modeId: string) {
    if (this.#autoApprove && modeId === this.#autoApproveBase) return MEW_FULL_ACCESS_MODE
    this.#autoApprove = false
    return modeId
  }

  async #applyRemoteMode(modeId: string): Promise<SessionConfigOption[] | null> {
    if (modeId !== MEW_FULL_ACCESS_MODE) {
      const updated = await this.#sendRemoteMode(modeId)
      this.#autoApprove = false
      return updated
    }
    const base = this.#autoApproveBase
    const updated = base ? await this.#sendRemoteMode(base) : null
    this.#autoApprove = true
    return updated
  }

  async #sendRemoteMode(modeId: string): Promise<SessionConfigOption[] | null> {
    if (this.#modeConfigId) {
      try {
        const result = await this.#conn.setSessionConfigOption({ sessionId: this.#sessionId, configId: this.#modeConfigId, value: modeId })
        return Array.isArray(result?.configOptions) ? result.configOptions : null
      } catch (err) {
        if (typeof this.#conn.setSessionMode !== 'function') throw err
        await this.#conn.setSessionMode({ sessionId: this.#sessionId, modeId })
        return null
      }
    }
    await this.#conn.setSessionMode({ sessionId: this.#sessionId, modeId })
    return null
  }

  async #applyRemoteModel(modelId: string): Promise<SessionConfigOption[] | null> {
    if (this.#modelConfigId) {
      try {
        const result = await this.#conn.setSessionConfigOption({ sessionId: this.#sessionId, configId: this.#modelConfigId, value: modelId })
        return Array.isArray(result?.configOptions) ? result.configOptions : null
      } catch (err) {
        if (typeof this.#conn.unstable_setSessionModel !== 'function') throw err
        await this.#conn.unstable_setSessionModel({ sessionId: this.#sessionId, modelId })
        return null
      }
    }
    await this.#conn.unstable_setSessionModel({ sessionId: this.#sessionId, modelId })
    return null
  }

  /** 권한 모드 전환 — `bypassPermissions`면 승인 프롬프트 없이 돈다(ADR 0037) */
  async setMode(modeId: string) {
    if (this.#capacitySettingsOverride && !this.#modes?.availableModes.some(mode => mode.id === modeId)) throw new Error(`지원하지 않는 권한 모드입니다: ${modeId}`)
    await this.#draftSettingChange(async () => {
      const updated = this.#capacitySettingsOverride ? null : await this.#applyRemoteMode(modeId)
      if (updated) this.#useConfigOptions(updated)
      if (this.#modes && this.#modes.currentModeId !== modeId) {
        this.#modes = { ...this.#modes, currentModeId: modeId }
        this.#emit({ type: 'modes', modes: this.#modes })
      }
    })
  }

  async setModel(modelId: string) {
    // 이전 Codex 셋은 모델명만 저장했다. ACP가 광고하는 같은 모델의 effort 포함 ID로
    // 연결하되, 명시한 effort나 다른 런타임의 ID는 임의로 바꾸지 않는다.
    if (this.runtime === 'codex' && this.#models && !modelId.includes('[')
      && !this.#models.availableModels.some(model => model.modelId === modelId)) {
      const variants = this.#models.availableModels.filter(model => model.modelId.startsWith(`${modelId}[`) && model.modelId.endsWith(']'))
      const effort = this.#thinking?.currentValue ?? this.#models.currentModelId.match(/\[([^\]]+)\]$/)?.[1]
      const preferred = variants.find(model => model.modelId === `${modelId}[${effort}]`)
        ?? variants.find(model => model.modelId === `${modelId}[medium]`)
        ?? variants[0]
      if (preferred) modelId = preferred.modelId
    }
    if (this.#capacitySettingsOverride && !this.#models?.availableModels.some(model => model.modelId === modelId)) throw new Error(`지원하지 않는 모델입니다: ${modelId}`)
    await this.#draftSettingChange(async () => {
      if (!this.#capacitySettingsOverride) {
        let updated = await this.#applyRemoteModel(modelId)
        // Legacy Codex model switches return no options. Refresh the selected model's speed capability.
        if (!updated && this.runtime === 'codex' && this.#thinking) {
          const { effort } = splitCodexModelId(modelId)
          if (effort) {
            const result = await this.#conn.setSessionConfigOption({ sessionId: this.#sessionId, configId: this.#thinking.configId, value: effort })
            updated = result.configOptions ?? null
          }
        }
        if (updated) {
          this.#useConfigOptions(updated)
          return
        }
      }
      if (this.#models) this.#useModels({ ...this.#models, currentModelId: modelId })
    })
  }

  async setThinking(configId: string, value: string) {
    if (this.runtime === 'antigravity' && configId === MODEL_EFFORT_CONFIG_ID) {
      await this.setModel(this.#effortModelId(this.#models?.currentModelId ?? '', value))
      return
    }
    const thinking = this.#thinking
    const speed = thinking?.fastConfig
    const fast = speed?.configId === configId && isFastMode(value) && speed.values.includes(value)
    if ((configId === 'fast-mode' || configId === 'fast') && !fast) throw new Error(`지원하지 않는 속도 설정입니다: ${value}`)
    if (this.#capacitySettingsOverride && !fast && (thinking?.configId !== configId || !thinking.options.some(option => option.id === value))) throw new Error(`지원하지 않는 추론 설정입니다: ${value}`)
    await this.#draftSettingChange(async () => {
      const result = this.#capacitySettingsOverride ? { configOptions: [] }
        : await this.#conn.setSessionConfigOption({ sessionId: this.#sessionId, configId, value })
      const fallback: ThinkingState | null = fast && this.#thinking ? { ...this.#thinking, fastMode: value }
        : this.#thinking?.configId === configId ? { ...this.#thinking, currentValue: value } : null
      this.#useConfigOptions(Array.isArray(result?.configOptions) ? result.configOptions : [], fallback)
    })
  }

  async #draftSettingChange(operation: () => Promise<void>) {
    const pending = this.#wake().then(operation).then(() => { this.#draftSettingsRevision++ })
    this.#draftSettingsPending.add(pending)
    try { await pending }
    finally { this.#draftSettingsPending.delete(pending) }
  }

  #useConfigOptions(configOptions: SessionConfigOption[] | null | undefined, fallback: ThinkingState | null = null) {
    if (!Array.isArray(configOptions)) {
      this.#useThinking(fallback)
      return
    }
    try {
      const findSelect = (category: string) => configOptions.find(
        (item): item is SessionConfigOption & { id: string; currentValue: string; options?: unknown } =>
          Boolean(item && typeof item === 'object' && item.category === category && item.type === 'select'
            && typeof item.id === 'string' && typeof item.currentValue === 'string'),
      )

      const modelOption = findSelect('model')
      if (modelOption) {
        const availableModels = flattenSelectOptions(modelOption.options)
          .map((item) => ({ modelId: item.value, name: item.name, description: item.description ?? undefined }))
        const isCodexComposite = this.runtime === 'codex' && this.#models
          && this.#models.availableModels.some((item) => item.modelId.includes('['))
          && !availableModels.some((item) => item.modelId.includes('['))
        if (!isCodexComposite) {
          if (availableModels.length > 0) {
            this.#modelConfigId = modelOption.id
            this.#useModels({ currentModelId: modelOption.currentValue, availableModels })
          } else if (this.#models && this.#models.availableModels.some((item) => item.modelId === modelOption.currentValue)) {
            this.#useModels({ ...this.#models, currentModelId: modelOption.currentValue })
          }
        }
      }

      const modeOption = findSelect('mode')
      if (modeOption) {
        const availableModes = flattenSelectOptions(modeOption.options)
          .map((item) => ({ id: item.value, name: item.name, description: item.description ?? undefined }))
        if (availableModes.length > 0) {
          this.#modeConfigId = modeOption.id
          this.#modes = { currentModeId: this.#remoteModeId(modeOption.currentValue), availableModes: withMewFullAccess(availableModes) }
          this.#emit({ type: 'modes', modes: this.#modes })
        } else if (this.#modes) {
          this.#modes = { ...this.#modes, currentModeId: this.#remoteModeId(modeOption.currentValue) }
          this.#emit({ type: 'modes', modes: this.#modes })
        }
      }

      const speed = readFastMode(this.runtime, configOptions)
      const effort = thinkingFrom(configOptions)
      const thinking = speed ? { ...(effort ?? { configId: '', currentValue: '', options: [] }), ...speed }
        : effort ?? (configOptions.length ? null : fallback)
      // Effort changes also change Codex's composite model ID. Keep defaults and reconnects in sync.
      if (this.runtime === 'codex' && this.#models) {
        const model = modelOption?.currentValue ?? splitCodexModelId(this.#models.currentModelId).model
        const modelId = thinking ? `${model}[${thinking.currentValue}]` : model
        if (this.#models.availableModels.some(item => item.modelId === modelId)) {
          this.#useModels({ ...this.#models, currentModelId: modelId })
        }
      }
      this.#useThinking(thinking)
    } catch (err) {
      console.warn(`[mew:agent:${this.runtime}] 호환되지 않는 ACP configOptions 형식을 건너뜁니다:`, err)
      this.#useThinking(fallback)
    }
  }

  /** 모델 상태를 갈아끼운다 — 창에 흘리는 김에 런타임별 후보 목록도 같이 채운다 */
  #useModels(models: SessionModelState) {
    try {
      if (!models || typeof models !== 'object' || !Array.isArray(models.availableModels)) return
      const availableModels = models.availableModels
        .filter((item): item is SessionModelState['availableModels'][number] => Boolean(item && typeof item === 'object' && typeof item.modelId === 'string'))
        .map((item) => {
          const baseName = typeof item.name === 'string' ? item.name : item.modelId
          return {
            ...item,
            name: this.runtime === 'claude' ? claudeModelName(baseName, item.description) : baseName,
          }
        })
      const currentModelId = typeof models.currentModelId === 'string' ? models.currentModelId : (availableModels[0]?.modelId ?? '')
      const normalized: SessionModelState = { currentModelId, availableModels }
      this.#models = normalized
      knownModels.set(
        `${this.#account ?? ''} ${this.runtime}`,
        normalized.availableModels.map(({ modelId, name }) => ({ modelId, name })),
      )
      this.#emit({ type: 'models', models: normalized })
      if (this.runtime === 'antigravity' && (!this.#thinking || this.#thinking.configId === MODEL_EFFORT_CONFIG_ID)) {
        this.#useThinking(null)
      }
      // Legacy session/set_model returns no config options. Its advertised variants still
      // tell us the selected effort and the new model's supported choices.
      if (this.runtime === 'codex' && this.#thinking) {
        const selected = splitCodexModelId(normalized.currentModelId)
        if (selected.effort) {
          const options = normalized.availableModels.flatMap(item => {
            const { model, effort } = splitCodexModelId(item.modelId)
            if (model !== selected.model || !effort) return []
            return [this.#thinking!.options.find(option => option.id === effort)
              ?? { id: effort, name: effort.charAt(0).toUpperCase() + effort.slice(1) }]
          })
          this.#useThinking({ ...this.#thinking, currentValue: selected.effort, options })
        }
      }
    } catch (err) {
      console.warn(`[mew:agent:${this.runtime}] 호환되지 않는 ACP 모델 목록 형식을 건너뜁니다:`, err)
    }
  }

  #effortModelId(modelId: string, effort: string) {
    const models = this.#models?.availableModels ?? []
    const selected = splitModelVariant(this.runtime, modelId, models)
    const exact = modelVariantId(this.runtime, models, selected.model, effort)
    if (!exact) throw new Error(`Unsupported model effort: ${effort}`)
    return exact
  }

  #useThinking(thinking: ThinkingState | null) {
    if (this.runtime === 'antigravity' && !thinking) {
      const models = this.#models?.availableModels ?? []
      const selected = splitModelVariant(this.runtime, this.#models?.currentModelId ?? '', models)
      const efforts = [...new Set(models.flatMap(item => {
        const variant = splitModelVariant(this.runtime, item.modelId, models)
        return variant.model === selected.model && variant.effort ? [variant.effort] : []
      }))]
      thinking = selected.effort ? { configId: MODEL_EFFORT_CONFIG_ID, currentValue: selected.effort,
        options: efforts.map(id => ({ id, name: id.charAt(0).toUpperCase() + id.slice(1) })) } : null
    }
    knownThinking.set(`${this.#account ?? ''} ${this.runtime}`, thinking)
    if (thinking === null && this.#thinking === null) return
    this.#thinking = thinking
    this.#emit({ type: 'thinking', thinking })
  }

  #memoryProblem(resuming = false): string | null {
    try { return memoryPressure(this.#readMemory(), resuming) }
    catch { return '메모리 상태를 확인하지 못해 작업을 보류합니다' }
  }

  /** Recovery waits for both sufficient headroom and cancellation completion. */
  checkMemory() {
    if (this.#disposed) return
    if (this.#memoryPaused) {
      if (this.busy || this.#memoryProblem(true)) return
      this.#memoryPaused = false
      this.#broadcast(this.#metaEvent())
      this.#drainQueue()
      return
    }
    if (!this.busy && this.#queue.length === 0) return
    const pressure = this.#memoryProblem()
    if (pressure) this.#pauseForMemory(pressure)
  }

  #pauseForMemory(reason: string) {
    if (this.#memoryPaused) return
    this.#memoryPaused = true
    if (this.#activePrompt) {
      const text = '메모리 부족으로 중단된 작업을 이어서 진행하세요. 이전 대화와 현재 파일 상태를 확인하고 이미 완료된 작업을 반복하지 말고 남은 작업을 완료하세요.'
      this.#memoryContinuation = { kind: 'prompt', text, promptText: text, images: [], imageRefs: [], settings: this.#activePromptSettings }
    }
    const message = `${reason}. 진행 작업 중단을 요청하고 대기열을 보류했습니다. 메모리 회복 후 중단된 AI 작업과 대기열을 자동으로 재개합니다.`
    console.error(`[mew:agent-memory] ${new Date().toISOString()} runtime=${this.runtime} ${message}`)
    this.#emit({ type: 'error', message })
    this.#saveTranscript()
    if (this.busy) this.#cancelActive()
    this.#broadcast(this.#metaEvent())
  }

  /**
   * Keep the conversation when the kernel kills the adapter for memory: sleep like a hibernated session,
   * then let `checkMemory` continue the work. False leaves the exit to the normal failure path.
   */
  #surviveMemoryKill(): boolean {
    if (!this.#sessionId || !this.canLoadSession || this.#rejectStartup || this.#restarting || this.#loadingEvents
      || this.#authenticating || this.#authRequired || this.#pendingElicitations.size > 0 || this.#draftSettingsPending.size > 0) return false
    const lost = this.#totalLiveBackgroundTasks()
    this.#backgroundTasks.clear()
    this.#runtimeBackgroundSessions.clear()
    this.#toolBackgroundTracker.clear()
    void this.#sleep()
    if (!this.busy && !this.#memoryPaused && lost === 0) return true
    const again = this.#memoryKillRetry
    this.#pauseForMemory('운영체제가 메모리 부족으로 에이전트를 강제 종료했습니다')
    if (lost > 0) this.#emit({ type: 'error', message: `실행 중이던 백그라운드 작업 ${lost}개도 함께 중단됐습니다.` })
    if (again) {
      this.#memoryContinuation = null
      this.#emit({ type: 'error', message: '이어서 진행한 작업도 메모리 부족으로 강제 종료됐습니다. 같은 작업은 자동으로 다시 시작하지 않습니다.' })
    }
    this.#memoryKillRetry = this.#memoryContinuation !== null
    this.#abandonPrompt?.()
    this.#finishFollowUpTurn('cancelled')
    this.#saveTranscript()
    this.#broadcast(this.#metaEvent())
    return true
  }

  #admitMemory(): boolean {
    const pressure = this.#memoryProblem(this.#memoryPaused)
    if (pressure) {
      this.#pauseForMemory(pressure)
      throw new Error(`${pressure}. 작업을 보낼 수 없습니다. 메모리 회복 후 다시 시도하세요.`)
    }
    if (this.#memoryPaused && this.busy) throw new Error('메모리 보호로 작업을 중단하는 중입니다. 중단 완료 후 다시 시도하세요.')
    const resumed = this.#memoryPaused
    this.#memoryPaused = false
    return resumed
  }

  /** Cancel only active work; memory protection preserves the waiting queue. */
  #cancelActive() {
    this.#promptAbort?.abort()
    for (const [id, resolve] of this.#pending) {
      resolve({ outcome: { outcome: 'cancelled' } })
      this.#emit({ type: 'permission_done', id })
    }
    this.#pending.clear()
    if (this.#activeTask) this.#activeTask.cancel()
    else if (this.#sessionId && !this.#hibernated) void this.#conn.cancel({ sessionId: this.#sessionId }).catch(() => {})
  }

  /** 승인 대기 중인 요청은 취소 결과로 닫는다 — 스펙 요구사항(cancel 시 outcome: cancelled) */
  cancel() {
    // 진행 작업의 finally에서 종료 확인 후 다음 FIFO 항목을 실행한다.
    this.#memoryContinuation = null
    this.#cancelActive()
    if (this.#followUpMode === 'implicit') {
      this.#finishFollowUpTurn('cancelled')
      return
    }
    this.#broadcast(this.#metaEvent())
  }

  answerPermission(id: string, optionId: string | null) {
    const resolve = this.#pending.get(id)
    if (!resolve) return
    this.#pending.delete(id)
    resolve(optionId ? { outcome: { outcome: 'selected', optionId } } : { outcome: { outcome: 'cancelled' } })
    this.#emit({ type: 'permission_done', id })
  }

  #emit(event: AgentEvent, persist = true) {
    if (this.#loadingEvents) {
      this.#loadingEvents.push(event)
      return
    }
    this.#events.push(event)
    this.#history.push(event)
    // ACP 히스토리는 turn_end를 재생하지 않아 감독의 유휴 종료 뒤에는 소요 시간이 사라진다.
    // Stream writes are batched; turn completion flushes the remaining tail immediately.
    if (persist && event.type === 'turn_end') this.#saveTranscript()
    else if (persist && !this.#persistTimer) {
      this.#persistTimer = setTimeout(() => this.#saveTranscript(), 250)
      this.#persistTimer.unref?.()
    }
    this.#broadcast(event, persist)
  }

  /** 버퍼에 남기지 않고 지금 붙어 있는 창에만 보낸다 — 상태 스냅샷은 쌓을 이유가 없다 */
  #broadcast(event: AgentEvent, live = true) {
    for (const listener of this.#listeners) listener(event)
    if (live) for (const observer of this.#observers) observer(event)
  }

  #sessionBackgroundTasks(sessionId = this.#sessionId): AgentBackgroundTask[] {
    if (this.#runtimeBackgroundSessions.has(sessionId)) return this.#backgroundTasks.get(sessionId) ?? []
    if (sessionId === this.#sessionId) return this.#toolBackgroundTracker.tasks()
    return this.#backgroundTasks.get(sessionId) ?? []
  }

  #totalLiveBackgroundTasks(): number {
    let total = 0
    for (const tasks of this.#backgroundTasks.values()) total += tasks.length
    if (!this.#runtimeBackgroundSessions.has(this.#sessionId)) {
      total += this.#toolBackgroundTracker.tasks().length
    }
    return total
  }

  #metaEvent(): AgentEvent {
    return {
      type: 'meta',
      meta: {
        sessionId: this.#sessionId,
        startedAt: this.#usage?.startedAt ?? this.#startedAt,
        // 불러온 세션은 지난 턴까지 세야 한다 — 그 수는 세션 기록에만 있다
        turns: this.#usage?.turns ?? this.#turns,
        busy: this.busy,
        queued: this.#queue.map((item) => item.text),
        queuedKinds: this.#queue.map((item) => item.kind),
        queuedScheduled: this.#queue.map(item => item.kind === 'scheduled' ? { id: item.id, at: item.at } : null),
        queuedSettings: this.#queue.map(item => item.kind === 'prompt' ? item.settings ?? null : null),
        queuedReplies: this.#queue.map(item => item.kind === 'prompt' ? item.reply ?? null : null),
        queuedAttachments: this.#queue.map(item => item.kind === 'prompt'
          ? (item.attachments ?? []).map(({ project, path, mimeType }) => ({ project, path, mimeType })) : []),
        activeTask: this.#activeTask ? 'cli' : null,
        accessIssue: this.#accessIssue,
        capacityRetry: this.#capacityRetry,
        capacityPaused: this.#capacityPaused,
        memoryPaused: this.#memoryPaused,
        usage: this.#usage,
        canLoad: this.#caps.loadSession === true,
        canList: this.#caps.sessionCapabilities?.list != null,
        mcpServers: [...this.#boundSharedMcpServers],
        backgroundTasks: this.#sessionBackgroundTasks(),
      },
    }
  }

  #clearImplicitFollowUpTimer() {
    if (!this.#implicitFollowUpTimer) return
    clearTimeout(this.#implicitFollowUpTimer)
    this.#implicitFollowUpTimer = null
  }

  #armImplicitFollowUpTimer() {
    this.#clearImplicitFollowUpTimer()
    if (this.#followUpMode !== 'implicit' || this.#disposed) return
    this.#implicitFollowUpTimer = setTimeout(() => {
      this.#implicitFollowUpTimer = null
      if (this.#followUpMode !== 'implicit' || this.#disposed) return
      // A persisted command can outlive several replies. It must not hold the prompt queue.
      this.#finishFollowUpTurn('end_turn')
    }, this.#implicitFollowUpIdleMs)
    this.#implicitFollowUpTimer.unref?.()
  }

  #startFollowUpTurn(mode: 'explicit' | 'implicit') {
    if (this.#idleTimer) {
      clearTimeout(this.#idleTimer)
      this.#idleTimer = null
    }
    if (this.#hibernateTimer) {
      clearTimeout(this.#hibernateTimer)
      this.#hibernateTimer = null
    }
    this.busy = true
    this.#followUpStartedAt = Date.now()
    this.#followUpMode = mode
    this.#emit({ type: 'turn_start', startedAt: this.#followUpStartedAt, bubbleId: randomUUID() })
    this.#broadcast(this.#metaEvent())
    if (mode === 'implicit') this.#armImplicitFollowUpTimer()
  }

  #finishFollowUpTurn(stopReason = 'end_turn') {
    this.#clearImplicitFollowUpTimer()
    const startedAt = this.#followUpStartedAt
    if (startedAt === null) return
    this.#followUpStartedAt = null
    this.#followUpMode = null
    this.#slotSuccess &&= stopReason === 'end_turn'
    const endedAt = Date.now()
    const useTools = !this.#runtimeBackgroundSessions.has(this.#sessionId)
    if (useTools) this.#toolBackgroundTracker.onTurnEnd(stopReason)
    const activeBackgroundToolIds = useTools ? this.#toolBackgroundTracker.activeIds() : []
    this.#emit({
      type: 'turn_end',
      stopReason,
      durationMs: endedAt - startedAt,
      endedAt,
      ...(activeBackgroundToolIds.length > 0 ? { activeBackgroundToolIds } : {}),
    })
    if (!this.#promptFinishing) this.busy = false
    this.#drainQueue()
  }

  /** Mirrors a runtime-started turn as a normal busy turn so the queue, idle timer, and UI wait for it. */
  #onRuntimeState(state: 'running' | 'idle') {
    if (state === 'running') {
      if (this.#activePrompt || this.#loadingEvents || this.#disposed) return
      if (this.#followUpStartedAt !== null) {
        if (this.#followUpMode === 'implicit') {
          this.#followUpMode = 'explicit'
          this.#clearImplicitFollowUpTimer()
        }
        return
      }
      if (this.busy && !this.#promptFinishing) return
      this.#startFollowUpTurn('explicit')
      return
    }
    this.#finishFollowUpTurn('end_turn')
  }

  #setBackgroundTasks(sessionId: string, reported: Parameters<typeof nextBackgroundTasks>[1]) {
    this.#runtimeBackgroundSessions.add(sessionId)
    if (sessionId === this.#sessionId) this.#toolBackgroundTracker.clear()
    const tasks = nextBackgroundTasks(this.#backgroundTasks.get(sessionId) ?? [], reported, Date.now())
    if (tasks.length > 0) this.#backgroundTasks.set(sessionId, tasks)
    else this.#backgroundTasks.delete(sessionId)
    if (this.#idleTimer && this.#totalLiveBackgroundTasks() > 0) {
      clearTimeout(this.#idleTimer)
      this.#idleTimer = null
    }
    this.#broadcast(this.#metaEvent())
    this.#armIdleTimer()
  }

  #applyBackgroundTaskProgress(sessionId: string, patch: Parameters<typeof applyBackgroundTaskProgress>[1]) {
    const updated = applyBackgroundTaskProgress(this.#backgroundTasks.get(sessionId) ?? [], patch)
    if (!updated) return
    if (updated.length > 0) this.#backgroundTasks.set(sessionId, updated)
    else this.#backgroundTasks.delete(sessionId)
    this.#broadcast(this.#metaEvent())
    this.#armIdleTimer()
  }

  async #pushMeta() {
    if (this.#disposed) return
    this.#usage = (await this.#reader?.read()) ?? null
    this.#broadcast(this.#metaEvent())
  }

  #fail(message: string) {
    console.error(`[mew:agent:${this.runtime}] ${new Date().toISOString()} ${message}`)
    this.#emit({ type: 'error', message })
    this.#saveTranscript()
    this.dispose()
  }

  /** SDK가 stdio EOF를 initialize 실패로 풀어 주지 않아도 자식 종료 즉시 start()를 깨운다. */
  #failStartup(message: string) {
    const reject = this.#rejectStartup
    this.#rejectStartup = null
    reject?.(new Error(message))
    if (!this.#restarting) this.#fail(message)
  }

  #armIdleTimer() {
    this.#armHibernation()
    // 프론트가 끊긴 것은 작업 중단 신호가 아니다. 진행 중인 턴·로그인은 끝까지 둔 뒤,
    // 완전히 놀기 시작한 시점부터 30분을 새로 센다.
    if (
      this.#listeners.size > 0 ||
      this.busy ||
      this.#queue.length > 0 ||
      this.#memoryPaused ||
      this.#memoryContinuation !== null ||
      // Idle shutdown would kill the CLI and every background task it still runs.
      this.#totalLiveBackgroundTasks() > 0 ||
      this.#authenticating ||
      this.#pendingElicitations.size > 0 ||
      this.#idleTimer ||
      this.#disposed
    ) return
    this.#idleTimer = setTimeout(() => {
      sessions.delete(this.key)
      this.dispose()
    }, this.#idleKillMs)
    this.#idleTimer.unref?.()
  }

  /** Whether nothing is running, waiting, or owned by the adapter that a restart would lose. */
  #quiet(): boolean {
    // A queue held only by a scheduled slot may wait hours; the adapter can sleep until then.
    return !this.busy && !this.#promptFinishing && this.#queue.every(item => item.kind === 'scheduled') && this.#pending.size === 0 && !this.#memoryPaused
      && this.#memoryContinuation === null && this.#totalLiveBackgroundTasks() === 0 && !this.#authenticating
      && !this.#authRequired && this.#pendingElicitations.size === 0 && !this.#loadingEvents && !this.#restarting
      && this.#followUpStartedAt === null && this.#capacityRetry === null && this.#draftSettingsPending.size === 0
  }

  #armHibernation() {
    if (this.#hibernateTimer) clearTimeout(this.#hibernateTimer)
    this.#hibernateTimer = null
    if (!this.#hibernateMs || this.#hibernated || this.#disposed) return
    this.#hibernateTimer = setTimeout(() => { this.#hibernateTimer = null; void this.#hibernate() }, this.#hibernateMs)
    this.#hibernateTimer.unref?.()
  }

  /** Stop the adapter and its CLI; the supervisor keeps the conversation, queue, and controls. */
  async #hibernate() {
    if (this.#hibernated || this.#disposed || !this.#sessionId || !this.canLoadSession || !this.#quiet()) return
    await this.#sleep()
  }

  #sleep(): Promise<void> {
    this.#hibernated = true
    // Wakes wait for this, so the stop never signals a newer adapter.
    this.#stopping = this.#stopTransport()
      .catch((error) => console.error(`[mew:agent:${this.runtime}] hibernation stop failed:`, error))
      .finally(() => { this.#stopping = null })
    return this.#stopping
  }

  /** Let the next wake reload this conversation with the Mew connections selected since it last loaded them. */
  async #sleepIfSharedMcpChanged() {
    // Stopping the adapter would end its background tasks; a later prompt applies the change.
    if (this.#hibernated || !this.#sessionId || !this.canLoadSession || this.#totalLiveBackgroundTasks() > 0) return
    let selected: string[]
    // An unreadable registry must not block a conversation that already works.
    try { selected = this.#prepareSessionMcpServers().sharedNames } catch { return }
    if (isDeepStrictEqual(selected, this.#boundSharedMcpServers)) return
    await Promise.allSettled([...this.#draftSettingsPending])
    if (this.#disposed || this.#promptAbort?.signal.aborted) return
    await this.#sleep()
  }

  /** Point this conversation at a new provider session in place of one that never received a prompt. */
  #replaceEmptySession(sessionId: string) {
    saveAgentContext(this.runtime, this.cwd, sessionId, this.#context)
    this.#sessionId = sessionId
    this.#reader = runWithAgentAccount(this.#account, () => new UsageReader(this.cwd, sessionId))
  }

  /** Restart a hibernated adapter before the next ACP request; `restore` also reloads the conversation. */
  async #wake(restore = true) {
    if (!this.#hibernated) return
    if (this.#disposed) throw new Error('에이전트 세션이 종료됐습니다')
    this.#waking ??= this.#restart(restore).finally(() => { this.#waking = null })
    return this.#waking
  }

  async #restart(restore: boolean) {
    await this.#stopping
    const previous = this.#child.pid
    if (previous !== undefined && processGroupAlive(previous)) throw new Error('이전 에이전트 프로세스가 아직 종료되지 않았습니다. 잠시 후 다시 시도하세요.')
    // Keep the window's controls: the reloaded session may report the adapter's defaults.
    const models = this.#models, modes = this.#modes, thinking = this.#thinking
    const settings = this.#currentMessageSettings()
    this.#restarting = true
    try {
      this.#spawn()
      const child = this.#child
      // The SDK leaves requests pending when the adapter exits, so race them against its exit.
      const exited = new Promise<never>((_, reject) => child.once('exit', (code, signal) =>
        reject(new Error(`에이전트가 종료됐습니다 (code=${code} signal=${signal}).`))))
      exited.catch(() => {})
      const live = <T>(operation: Promise<T>) => Promise.race([operation, exited])
      await live(this.#initializeWithTimeout(false))
      if (restore) {
        const prepared = this.#prepareSessionMcpServers()
        // The supervisor already holds this conversation; discard the adapter's replay.
        this.#loadingEvents = []
        let timer: NodeJS.Timeout | undefined
        try {
          await live(Promise.race([
            this.#unprompted
              ? this.#conn.newSession({ cwd: this.cwd, mcpServers: prepared.mcpServers, ...skillRuntimeSessionOptions(this.runtime) }).then(created => this.#replaceEmptySession(created.sessionId))
              : measureAgentPhase(this.runtime, 'session/load', () => this.#conn.loadSession({ sessionId: this.#sessionId, cwd: this.cwd, mcpServers: prepared.mcpServers, ...skillRuntimeSessionOptions(this.runtime) })),
            new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('대화를 다시 불러오지 못했습니다 (시간 초과)')), WAKE_LOAD_TIMEOUT_MS) }),
          ]))
        } finally {
          clearTimeout(timer)
          this.#loadingEvents = null
        }
        this.#boundSharedMcpServers = prepared.sharedNames
        await live(this.#applyMessageSettings(settings))
        this.#models = models
        this.#modes = modes
        this.#thinking = thinking
      }
      if (this.#disposed) throw new Error('에이전트 세션이 종료됐습니다')
      this.#hibernated = false
    } catch (error) {
      // Stay hibernated so the next request retries from a clean adapter; dispose kills it anyway.
      await this.#stopTransport().catch(() => {})
      throw error
    } finally {
      this.#restarting = false
    }
  }

  /** Test hook: hibernate after this many milliseconds of quiet. */
  set hibernateAfterMs(milliseconds: number) {
    this.#hibernateMs = milliseconds
    this.#armHibernation()
  }

  /** Test hook: settle an implicit follow-up turn after this many milliseconds of quiescence. */
  set implicitFollowUpIdleMs(milliseconds: number) {
    this.#implicitFollowUpIdleMs = milliseconds
  }

  get hibernated(): boolean {
    return this.#hibernated
  }

  dispose() {
    if (this.#disposed) return
    this.#clearImplicitFollowUpTimer()
    if (this.#hibernateTimer) clearTimeout(this.#hibernateTimer)
    this.#saveTranscript()
    this.#disposed = true
    clearTimeout(this.#slotTimer)
    this.#finishSlot(false)
    this.#promptAbort?.abort()
    this.#capacityRetry = null
    clearInterval(this.#memoryTimer)
    for (const item of this.#queue) if (item.kind === 'cli') item.cancel()
    this.#queue = []
    this.#activeTask?.cancel()
    this.#cancelStderrAuth?.(new Error('로그인 세션이 종료됐습니다'))
    live.delete(this)
    if (this.#idleTimer) clearTimeout(this.#idleTimer)
    for (const resolve of this.#pending.values()) resolve({ outcome: { outcome: 'cancelled' } })
    this.#pending.clear()
    for (const resolve of this.#pendingElicitations.values()) resolve({ action: 'cancel' })
    this.#pendingElicitations.clear()
    this.#authUrls.clear()
    this.#listeners.clear()
    this.#observers.clear()
    this.#killTree()
    for (const listener of this.#disposeListeners) listener()
    this.#disposeListeners.clear()
  }

  /** writer 소유권을 다음 어댑터에 넘기기 전에 자식 프로세스가 실제로 끝날 때까지 기다린다. */
  async disposeAndWait() {
    const child = this.#child
    if (child.exitCode !== null || child.signalCode !== null) {
      this.dispose()
      return
    }
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    this.dispose()
    const stopped = await Promise.race([
      exited.then(() => true),
      new Promise<false>((resolve) => setTimeout(() => resolve(false), 2_000)),
    ])
    if (stopped) return
    this.#killTree('SIGKILL')
    await Promise.race([exited, new Promise<void>((resolve) => setTimeout(resolve, 500))])
  }

  /** 어댑터가 먼저 끝나도 손자 Codex의 writer가 남을 수 있어 그룹 전체를 기다린다. */
  async #stopTransport() {
    const pid = this.#child.pid
    if (pid === undefined) return
    const running = () => processGroupAlive(pid)
    const waitUntilStopped = async (milliseconds: number) => {
      const deadline = Date.now() + milliseconds
      while (running() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20))
      return !running()
    }
    this.#killTree()
    if (await waitUntilStopped(2_000)) return
    this.#killTree('SIGKILL')
    if (!await waitUntilStopped(500)) throw new Error('이전 Codex 프로세스가 아직 종료되지 않았습니다. /clear로 다시 시도하세요.')
  }

  /** 어댑터가 밑에 둔 CLI까지 같이 보낸다 — 그룹 리더로 띄웠으므로 음수 pid가 그룹 전체다.
   *  프로세스 종료 경로(process.on('exit'))에서도 불리므로 동기여야 한다 */
  #killTree(signal: NodeJS.Signals = 'SIGTERM') {
    killMemoryScope(this.#memoryScope, signal)
    const pid = this.#child.pid
    if (pid === undefined) return
    stopProcessGroup(pid, signal)
  }
}

// 창의 **탭 하나가 세션 하나**다 — 같은 런타임이어도 탭이 다르면 다른 대화·다른 자식 프로세스다.
// 스코프는 여전히 워크스페이스라 프로젝트별로는 나누지 않는다.
const sessions = new Map<string, Promise<AgentSession>>()

const keyOf = (runtime: string, tab: string) => `${agentSettingsAccount() ?? ''} ${runtime} ${tab}`

/** 창을 닫았다 다시 열어도 탭마다 같은 대화가 이어진다(작업 완료 뒤 AGENT_IDLE_MS까지) */
export function sessionFor(runtime: string, tab: string): Promise<AgentSession> {
  const key = keyOf(runtime, tab)
  const existing = sessions.get(key)
  if (existing) return existing
  const started = AgentSession.start(runtime)
    .then((session) => {
      session.key = key
      return session
    })
    .catch((err: unknown) => {
      sessions.delete(key)
      throw err
    })
  sessions.set(key, started)
  return started
}

/** 로그인 화면이 광고받은 terminal 방법의 실제 고정 실행 spec을 얻는다. */
export async function terminalAuthFor(runtime: string, tab: string, methodId: string): Promise<TerminalAuthSpec> {
  return (await sessionFor(runtime, tab)).terminalAuthSpec(methodId)
}

/** 모델 목록만 보려고 도는 임시 세션 — 같은 런타임을 두 번 띄우지 않게 붙잡는다 */
const probing = new Map<string, Promise<ModelInfo[]>>()

/** 목록을 물어본 뒤 이만큼 지나면 포기한다(그 런타임이 뜨지 않는 것으로 본다) */
const PROBE_TIMEOUT_MS = 20_000

/**
 * 그 런타임이 어떤 모델을 지원하는지 알아본다. 이미 아는 런타임이면 프로세스를 띄우지 않는다.
 * 모르면 세션을 하나 띄웠다 **바로 접는다** — ACP는 세션이 떠야 모델을 알려 주므로 목록만 보는
 * 길이 따로 없다(spawn + handshake라 1~2초 걸린다. 셋 편집 창이 열릴 때만 부른다).
 */
export function probeModels(runtime: string, spec?: SpawnSpec): Promise<ModelInfo[]> {
  const key = `${agentSettingsAccount() ?? ''} ${runtime}`
  const known = knownModels.get(key)
  if (known) return Promise.resolve(known)
  const running = probing.get(key)
  if (running) return running
  const started = AgentSession.start(runtime, spec ?? resolvedSpec(runtime) ?? undefined).then((session) => {
    // 핸드셰이크의 #useModels가 이미 담았다 — 세션 자체는 쓸 데가 없다
    session.dispose()
    return knownModels.get(key) ?? []
  })
  // 실행 파일이 없거나(사용자가 깔아 둔 hermes) ACP를 말하지 않으면 핸드셰이크가 끝나지 않는다 —
  // 창을 무한정 세워 두지 않는다. 늦게 뜨더라도 위의 then이 그때 접으므로 프로세스는 남지 않는다
  const probe = Promise.race([
    started,
    new Promise<never>((_, reject) => {
      const timer = setTimeout(() => reject(new Error('에이전트가 응답하지 않습니다')), PROBE_TIMEOUT_MS)
      timer.unref?.()
    }),
  ]).finally(() => probing.delete(key))
  probing.set(key, probe)
  return probe
}

/** 탭을 닫았다 — 유휴 타이머를 기다리지 않고 지금 접는다 */
export function disposeSession(runtime: string, tab: string) {
  const key = keyOf(runtime, tab)
  const pending = sessions.get(key)
  if (!pending) return
  sessions.delete(key)
  void pending.then((session) => session.dispose()).catch(() => {})
}

/** 워크스페이스가 바뀌면 전부 접는다 — 세션의 cwd는 뜰 때 정해지므로 옛 폴더에 매여 있다.
 *  아직 핸드셰이크 중이라 sessions에 Promise로만 있는 것도 live로 잡히므로 같이 죽는다. */
export function disposeAllSessions() {
  sessions.clear()
  for (const session of [...live]) session.dispose()
}

// 서버가 정상 종료하면 자식도 데려간다. SIGINT/SIGTERM은 serve.ts가 잡아 여기로 온다(vite dev는
// vite가 잡아 process.exit을 부르므로 이 훅으로 들어온다).
const EXIT_HANDLER_KEY = Symbol.for('mew.agentAcp.exitHandler')
const previousExitHandler = (globalThis as Record<symbol, (() => void) | undefined>)[EXIT_HANDLER_KEY]
if (previousExitHandler) process.off('exit', previousExitHandler)
const exitHandler = () => disposeAllSessions()
;(globalThis as Record<symbol, (() => void) | undefined>)[EXIT_HANDLER_KEY] = exitHandler
process.on('exit', exitHandler)

/** 그 pid가 지금 떠 있는지. EPERM은 남의 프로세스라 못 건드리는 것 = 살아 있다 */
function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** 그 프로세스에 박힌 주인 pid(= AgentSession 소유 프로세스). 표식이 없으면 null, 환경을 못 읽으면(맥 등) undefined */
function ownerOf(pid: number): number | null | undefined {
  try {
    const entry = fs
      .readFileSync(`/proc/${pid}/environ`, 'utf8')
      .split('\0')
      .find((line) => line.startsWith(`${OWNER_ENV}=`))
    return entry ? Number(entry.slice(OWNER_ENV.length + 1)) || null : null
  } catch {
    return undefined
  }
}

type ProcessRow = { pid: number; ppid: number; args: string }

function processTable(): ProcessRow[] {
  let snapshot: string
  try {
    snapshot = execFileSync('ps', ['-eo', 'pid=,ppid=,args='], { encoding: 'utf8' })
  } catch {
    return [] // ps가 없는 환경 — 청소는 있으면 좋은 것이지 서버가 뜨는 조건은 아니다
  }
  return snapshot
    .split('\n')
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter((m) => m !== null)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), args: m[3] }))
}

/**
 * 서버가 SIGKILL로 죽으면 위의 어느 것도 돌지 못해 어댑터와 그 밑 CLI가 통째로 남는다 —
 * 2026-08-10에 6일치 고아 28개가 3.4GB를 물고 있었다. 뜰 때 한 번 걷어낸다.
 *
 * 고아 판정은 **주인 표식**으로 한다(MEW_AGENT_OWNER = AgentSession 소유 프로세스 pid): 그 pid가
 * 죽어 있으면 지난 실행이 남긴 것이고, 살아 있으면 독립 감독이나 지금 mew가 소유하므로 건드리지 않는다.
 * PPID 1로 보지 않는 이유 — WSL은 부모를 잃은 프로세스를 PID 1이 아니라 중간의 `/init` 릴레이가
 * 거둬 가서 영영 안 잡힌다. 반대로 감독과 서버는 멀쩡히 일하면서도 부모가 없을 수 있다. 그래서 PPID 1
 * 규칙은 환경을 못 읽는 곳(맥)에서만, 명령줄이 어댑터 실행 명령 그대로 끝날 때만 쓴다. 이름 일부(`agent`,
 * node 경로)로 고르면 살아 있는 감독과 서버까지 죽는다.
 *
 * 그룹(-pid)으로 보내지 않는다: 이 변경 전에 뜬 고아는 그룹 리더가 아니라서, 그 그룹에
 * 지금 이 서버가 들어 있을 수도 있다. 스냅샷에서 자손을 직접 훑어 하나씩 보낸다.
 *
 * 테스트는 자기가 만든 프로세스만 `rows`로 넘긴다 — 전체 목록을 넘기면 개발자가 쓰는 mew에 신호가 간다.
 */
export function reapOrphanAgents(rows: ProcessRow[] = processTable()): number[] {
  const commands = Object.values(RUNTIMES).flatMap((runtime) => {
    const spec = runtime.spec?.()
    return spec ? [[spec.cmd, ...spec.args].join(' ')] : []
  })
  const doomed = new Set<number>()
  const collect = (pid: number) => {
    if (pid === process.pid || doomed.has(pid)) return
    doomed.add(pid)
    for (const row of rows) if (row.ppid === pid) collect(row.pid)
  }
  for (const row of rows) {
    const owner = ownerOf(row.pid)
    // 표식이 있으면 그것만 본다 — 어댑터든 그 밑 CLI든 주인이 죽었으면 남은 것이다
    const orphan = owner
      ? !pidAlive(owner)
      : owner === undefined && row.ppid === 1 && commands.some((command) => row.args.endsWith(command))
    if (orphan) collect(row.pid)
  }
  for (const pid of doomed) {
    try {
      process.kill(pid)
    } catch {
      /* 이미 죽었다 */
    }
  }
  if (doomed.size) console.log(`[mew:agent] 부모 잃은 에이전트 프로세스 ${doomed.size}개를 정리했습니다`)
  return [...doomed]
}
