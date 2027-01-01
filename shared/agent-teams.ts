import type { AgentChoice } from './agent-choice.ts'
import type { ToolDisplayMeta } from './agent-display.ts'
import type { AgentExecutionOptions } from './agent-execution-options.ts'

export type AgentTeamPermission = 'full' | 'read-only' | 'default'
export type AgentTeamMode = 'pipeline' | 'coordinator'
export type AgentTeamRunState = 'running' | 'waiting_approval' | 'succeeded' | 'failed' | 'cancelled'
export type AgentTeamStepState = 'pending' | 'running' | 'waiting_approval' | 'succeeded' | 'failed' | 'cancelled' | 'skipped'
export type AgentTeamToolStatus = 'pending' | 'in_progress' | 'completed' | 'failed' | 'cancelled'

export interface AgentTeamStepTool {
  id: string
  title: string
  kind?: string
  status: AgentTeamToolStatus
  display?: ToolDisplayMeta
  /** True when this tool call was rejected by the member's permission policy (e.g. read-only). */
  denied?: boolean
  startedAt?: number
  finishedAt?: number
}

export const AGENT_TEAM_ICONS = [
  'group',
  'brain',
  'code',
  'sparks',
  'rocket',
  'bug',
  'shield',
  'compass',
  'cpu',
  'flask',
  'book',
  'flash',
  'git',
  'terminal',
  'palette',
  'network',
] as const

export type AgentTeamIconId = (typeof AGENT_TEAM_ICONS)[number]
export const DEFAULT_TEAM_ICON: AgentTeamIconId = 'group'

export function isAgentTeamIcon(value: unknown): value is AgentTeamIconId {
  return typeof value === 'string' && (AGENT_TEAM_ICONS as readonly string[]).includes(value)
}

export interface AgentTeamMember extends AgentChoice {
  id: string
  name: string
  /** Role instructions or prompt template for this agent. */
  role: string
  permission: AgentTeamPermission
  /** Pipeline mode only: pause after completing this stage for owner approval. */
  pauseAfter?: boolean
}

export interface AgentTeamConfig {
  id: string
  name: string
  /** Icon identifier from AGENT_TEAM_ICONS (defaults to 'group'). */
  icon?: AgentTeamIconId
  /** Team-level role / purpose description shown in picker, chat empty state, and shared prompt context. */
  role?: string
  mode: AgentTeamMode
  /** Required in coordinator mode: lead agent that dispatches work to `members`. */
  lead?: AgentTeamMember
  /** Pipeline mode: ordered stages. Coordinator mode: worker roster. */
  members: AgentTeamMember[]
  /** Coordinator mode safety limits (defaults: 12 dispatches, 3 concurrent workers). */
  maxDispatches?: number
  maxParallel?: number
  /** Acquire an isolated worktree slot when running in a Git repo (default: true). */
  isolateWorktree?: boolean
  createdAt: number
  updatedAt: number
}

export type AgentTeamInput = Omit<AgentTeamConfig, 'id' | 'createdAt' | 'updatedAt'>

export interface AgentTeamStepRun {
  id: string
  memberId: string
  memberName: string
  kind: 'stage' | 'lead' | 'dispatch'
  runtime: string
  modelId: string
  permission: AgentTeamPermission
  task: string
  state: AgentTeamStepState
  slotId?: string | null
  cwd?: string
  /** Short live activity label reported while the step is running (latest tool call or thought). */
  activity?: string
  /** Latest thinking snippet reported while the step is running. */
  thought?: string
  /** Number of tool calls observed during this step. */
  toolCount?: number
  /** Bounded chronological list of recent tool calls made by this agent (up to 40). */
  tools?: AgentTeamStepTool[]
  summary?: string
  outputTail?: string
  changedFiles?: string[]
  error?: string
  startedAt?: number
  finishedAt?: number
}

export interface AgentTeamRun {
  verified?: boolean
  landing?: import('./worktree-pool.ts').LandingSummary
  runId: string
  /** Session tab ID that owns this conversational turn, when launched from a team session chat. */
  tabId?: string
  /** 1-based turn index within `tabId`. */
  turnIndex?: number
  teamId: string
  teamName: string
  teamIcon?: AgentTeamIconId
  mode: AgentTeamMode
  account: string
  workspacePath: string
  cwd: string
  slotId?: string | null
  task: string
  state: AgentTeamRunState
  currentStepIndex: number
  steps: AgentTeamStepRun[]
  finalSummary?: string
  error?: string
  startedAt: number
  updatedAt: number
  finishedAt?: number
}

export interface AgentTeamStartRequest {
  workspacePath: string
  task: string
  isolateWorktree?: boolean
  tabId?: string
  execution?: AgentExecutionOptions
}

export const DEFAULT_MAX_DISPATCHES = 12
export const MAX_DISPATCHES_LIMIT = 30
export const DEFAULT_MAX_PARALLEL = 3
export const MAX_PARALLEL_LIMIT = 6
export const MAX_TEAM_MEMBERS = 12

export function isAgentTeamPermission(value: unknown): value is AgentTeamPermission {
  return value === 'full' || value === 'read-only' || value === 'default'
}

export function isAgentTeamMode(value: unknown): value is AgentTeamMode {
  return value === 'pipeline' || value === 'coordinator'
}

export function createBuiltInTeamTemplates(primaryRuntime = 'claude', secondaryRuntime = primaryRuntime): AgentTeamInput[] {
  return [
    {
      name: '계획 → 구현 → 리뷰',
      icon: 'code',
      role: '설계안을 먼저 승인받은 뒤 구현과 코드 리뷰를 순서대로 진행합니다.',
      mode: 'pipeline',
      isolateWorktree: true,
      members: [
        {
          id: 'plan',
          name: '설계자',
          runtime: primaryRuntime,
          modelId: '',
          permission: 'read-only',
          pauseAfter: true,
          role: '코드베이스를 분석하고 작업 목표를 달성하기 위한 간결하고 구체적인 구현 계획을 작성하세요. 파일을 수정하지 마세요.',
        },
        {
          id: 'implement',
          name: '구현자',
          runtime: secondaryRuntime,
          modelId: '',
          permission: 'full',
          role: '앞 단계의 설계 계획을 바탕으로 실제 코드를 구현하고 필요한 테스트를 실행하세요.',
        },
        {
          id: 'review',
          name: '리뷰어',
          runtime: primaryRuntime,
          modelId: '',
          permission: 'read-only',
          role: '변경된 파일과 구현 결과를 검토해 버그, 누락된 경계 조건, 테스트 공백을 구체적으로 정리하세요.',
        },
      ],
    },
    {
      name: '리더 + 병렬 워커',
      icon: 'network',
      role: '헤드 에이전트가 작업을 분석해 조사·구현·검증 워커들에게 동적으로 분배하고 결과를 취합합니다.',
      mode: 'coordinator',
      isolateWorktree: true,
      maxDispatches: DEFAULT_MAX_DISPATCHES,
      maxParallel: DEFAULT_MAX_PARALLEL,
      lead: {
        id: 'lead',
        name: '리더',
        runtime: primaryRuntime,
        modelId: '',
        permission: 'read-only',
        role: '목표를 분석해 필요한 하위 작업을 워커들에게 적절히 분배(team_dispatch)하고 결과를 취합(team_wait)해 최종 보고를 작성하세요.',
      },
      members: [
        {
          id: 'researcher',
          name: '조사관',
          runtime: primaryRuntime,
          modelId: '',
          permission: 'read-only',
          role: '관련 파일, 아키텍처 제약, 테스트 위치를 조사해 핵심 사실만 요약하세요.',
        },
        {
          id: 'builder',
          name: '구현자',
          runtime: secondaryRuntime,
          modelId: '',
          permission: 'full',
          role: '지시받은 범위의 코드 구현과 테스트 검증을 정확히 수행하세요.',
        },
        {
          id: 'reviewer',
          name: '검증자',
          runtime: primaryRuntime,
          modelId: '',
          permission: 'read-only',
          role: '구현 결과를 검토하고 결함, 회귀 위험, 누락 사항을 찾아 보고하세요.',
        },
      ],
    },
  ]
}
