import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { ArrowRight, Crown, EditPencil, GitBranch, NavArrowDown, Send as SendIcon, Square, Trash, Xmark } from 'iconoir-react'
import { ActionMenu, ActionMenuItem, ActionMenuSeparator, HoverTipLayer, canAutoFocusInput, keepFocusOnPress } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { useUiLocale } from '@mew/ui/i18n'
import type { TreeNode } from '@mew/editor'
import type { AgentTeamConfig, AgentTeamRun } from '../../shared/agent-teams'
import { useWorkspaceApi } from '../api/workspace-api-context'
import type { RegisteredProject, WorkspaceClient } from '../api/client'
import { useI18n } from '../i18n'
import { useAgentExecutionOptions } from '../hooks/use-agent-execution-options'
import { useAgentInputDraft } from '../hooks/use-agent-input-draft'
import { useAgentMentionTree } from '../hooks/use-agent-mention-tree'
import { useSkillSuggestions } from './skill-suggestions-cache'
import { cachedProjectCatalog, loadProjectCatalogProgressive } from './project-catalog-cache'
import { agentInputMentionOptions, agentInputProjectMentionOptions } from '../utils/agentInputMentions'
import { WORKSPACE_PROJECT } from '../utils/active-project'
import { agentInputMaxHeight, resizedHeightFromTop } from '../utils/agentInputLayout'
import { isPointInScrollbar } from '../utils/scrollbar-touch'
import { formatDuration, formatTurnTimestamp } from '../utils/agentFold'
import { MentionTextarea, type MentionFileSearch, type MentionOption, type TriggerOptionSet } from './MentionTextarea'
import type { MentionInputHandle } from './agent-composer-input'
import { AgentComposerToggles } from './agent-composer-toggles'
import { AgentMessageTags } from './agent-message-tags'
import { CopyButton } from './copy-button'
import { BUBBLE_DOT, BUBBLE_LABEL } from './agent-bubble-state'
import { DEFAULT_RUNTIME_ID, runtimeOf } from './agentRuntimes'
import { AgentTeamGlyph } from './agent-team-icons'
import { AgentTeamRunDetails, teamRunBubbleState, teamRunHeadline } from './agent-team-panel'
import { landingLabel } from './landing-status'
import type { AgentInputDraftScope } from '../utils/agentInputDrafts'

type OpenWorkspaceFile = (project: string, path: string, line: number | null) => void

const MIN_TEAM_INPUT_HEIGHT = 96

function TeamUserBubble({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false)
  return (
    <div className="ml-3">
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-0.5">
        <div className="col-start-1 flex h-9 items-center">
          <CopyButton text={text} label={uiText('이 질문 복사')} className="size-6 pointer-coarse:size-8" />
        </div>
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => {
            if (window.getSelection()?.toString()) return
            setExpanded(open => !open)
          }}
          className="col-start-2 flex min-w-0 items-start rounded-lg rounded-tr-none bg-surface-raised px-3 py-2 text-left text-ink"
        >
          <span className={`min-w-0 flex-1 break-words [overflow-wrap:anywhere] select-text ${expanded ? 'whitespace-pre-wrap' : 'line-clamp-2'}`}>
            <AgentMessageTags text={text} />
          </span>
        </button>
      </div>
    </div>
  )
}

function TeamEmptyOverview({
  team,
  onEditTeam,
}: {
  team: AgentTeamConfig | null
  onEditTeam?: (team: AgentTeamConfig) => void
}) {
  if (!team) {
    return (
      <div data-agent-empty-state="" className="flex min-h-full items-center justify-center px-3 py-6">
        <div className="w-full max-w-md rounded-xl border border-edge bg-surface/75 p-4 text-center text-xs text-ink-secondary">
          <p className="font-medium text-ink">{uiText('선택한 에이전트 팀을 찾을 수 없습니다')}</p>
          <p className="mt-1 text-ink-muted">{uiText('하단에서 다른 팀을 선택해 대화를 이어가세요.')}</p>
        </div>
      </div>
    )
  }

  return (
    <div data-agent-empty-state="" className="flex min-h-full items-center justify-center px-2 py-6">
      <div data-team-empty-card={team.id} className="w-full max-w-md space-y-3 rounded-xl border border-edge bg-surface/75 p-4 text-left">
        <div className="flex items-start gap-2.5">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent/12 text-accent">
            <AgentTeamGlyph icon={team.icon} size={20} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <h3 className="truncate text-sm font-semibold text-ink">{team.name}</h3>
              <span className="shrink-0 rounded bg-surface-raised px-1.5 py-0.5 text-[10px] text-ink-secondary">
                {team.mode === 'pipeline' ? uiText('순차 파이프라인') : uiText('동적 코디네이터')}
              </span>
            </div>
            {team.role && (
              <p className="mt-1 text-xs leading-relaxed text-ink-secondary">{team.role}</p>
            )}
          </div>
          {onEditTeam && (
            <button
              type="button"
              aria-label={uiText('{p0} 편집', { p0: team.name })}
              data-tip={uiText('팀 설정 편집')}
              onClick={() => onEditTeam(team)}
              className="flex size-7 shrink-0 items-center justify-center rounded-md text-ink-secondary hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
            >
              <EditPencil width={14} height={14} aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="rounded-lg border border-edge bg-surface-deep/45 p-2.5 dark:bg-surface-deep/65">
          {team.mode === 'coordinator' ? (
            <div className="space-y-2">
              {team.lead && (
                <div className="flex items-center gap-1.5 text-xs">
                  <span className="inline-flex items-center gap-1 rounded-md bg-accent/12 px-2 py-1 font-medium text-accent">
                    <Crown width={12} height={12} aria-hidden="true" />
                    <span className="flex size-3.5 items-center justify-center">
                      {(() => { const R = runtimeOf(team.lead!.runtime); return <R.Glyph /> })()}
                    </span>
                    <span>{team.lead.name}</span>
                  </span>
                  <span className="text-[11px] text-ink-muted">{uiText('헤드 총괄')}</span>
                </div>
              )}
              <div className="ml-3 flex flex-wrap gap-1.5 border-l-2 border-accent/25 pl-2.5">
                {team.members.map(member => {
                  const R = runtimeOf(member.runtime)
                  return (
                    <span key={member.id} className="inline-flex items-center gap-1 rounded-md border border-edge bg-surface/80 px-2 py-0.5 text-[11px] text-ink">
                      <span className="flex size-3.5 items-center justify-center text-ink-secondary"><R.Glyph /></span>
                      <span>{member.name}</span>
                    </span>
                  )
                })}
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              {team.members.map((member, index) => {
                const R = runtimeOf(member.runtime)
                return (
                  <div key={member.id} className="flex items-center gap-1">
                    <span className="inline-flex items-center gap-1 rounded-md border border-edge bg-surface/80 px-2 py-0.5 text-[11px] text-ink">
                      <span className="flex size-3.5 items-center justify-center text-ink-secondary"><R.Glyph /></span>
                      <span>{member.name}</span>
                    </span>
                    {index < team.members.length - 1 && (
                      <ArrowRight width={11} height={11} className="text-ink-muted" aria-hidden="true" />
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * Unified Team Chat Session View.
 * Shares the exact visual layout, translucent popup surface, floating composer mode,
 * and mention/toggle ergonomics of AgentSessionView while showcasing live multi-agent teamwork.
 */
export function AgentTeamSessionView({
  cacheAccount = 'local',
  tabId,
  teamId,
  team,
  teams,
  runs,
  workspacePath,
  cwd,
  project,
  tree,
  otherProjectApi,
  workspaceTree,
  focusedFilePath,
  view = 'chat',
  popup = true,
  active,
  visible,
  focusRequest = 0,
  worktreeSupported = false,
  verifiedLanding = false,
  draftScope,
  heading,
  onDismiss,
  onRunStarted,
  onRunUpdated,
  onRunsCleared,
  onSwitchTeam,
  onEditTeam,
  onOpenWorktreeSlot,
  onOpenFile,
  onOpenProject,
}: {
  cacheAccount?: string
  tabId: string
  teamId: string
  team: AgentTeamConfig | null
  teams: AgentTeamConfig[]
  runs: AgentTeamRun[]
  workspacePath: string
  cwd: string
  project: string
  tree: TreeNode[]
  otherProjectApi?: WorkspaceClient
  workspaceTree?: TreeNode[]
  focusedFilePath: string | null
  view?: 'chat' | 'composer'
  popup?: boolean
  active: boolean
  visible: boolean
  focusRequest?: number
  worktreeSupported?: boolean
  verifiedLanding?: boolean
  draftScope?: AgentInputDraftScope
  heading?: ReactNode
  onDismiss?: () => void
  onRunStarted: (run: AgentTeamRun) => void
  onRunUpdated: (run: AgentTeamRun) => void
  onRunsCleared: (tabId: string) => void
  onSwitchTeam?: (team: AgentTeamConfig) => void
  onEditTeam?: (team: AgentTeamConfig) => void
  onOpenWorktreeSlot?: (slotId: string) => void
  onOpenFile: OpenWorkspaceFile
  onOpenProject?: (workspacePath: string) => void
}) {
  const uiLocale = useUiLocale()
  const { t } = useI18n()
  const api = useWorkspaceApi()
  const sessionRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<MentionInputHandle | null>(null)
  const switchBtnRef = useRef<HTMLButtonElement>(null)

  const effectiveDraftScope = useMemo<AgentInputDraftScope>(
    () => draftScope ?? { account: cacheAccount, workspacePath, projectPath: workspacePath },
    [draftScope, cacheAccount, workspacePath],
  )
  const [draft, setDraft] = useAgentInputDraft(tabId, effectiveDraftScope)
  const [execution, setExecution] = useAgentExecutionOptions(cacheAccount, workspacePath, tabId)
  const [isolateOverride, setIsolateOverride] = useState<boolean | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [switchMenu, setSwitchMenu] = useState<{ x: number; y: number; trigger: HTMLButtonElement } | null>(null)
  const [inputHeight, setInputHeight] = useState(0)
  const [showScrollBottom, setShowScrollBottom] = useState(false)
  const [mentionTrigger, setMentionTrigger] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())

  const orderedRuns = useMemo(() => [...runs].sort((a, b) => a.startedAt - b.startedAt), [runs])
  const activeRun = useMemo(() => orderedRuns.find(run => run.state === 'running' || run.state === 'waiting_approval') ?? null, [orderedRuns])
  const busy = activeRun?.state === 'running' || submitting
  const isolateWorktree = verifiedLanding || (isolateOverride ?? (team?.isolateWorktree !== false))

  useEffect(() => {
    if (!activeRun || activeRun.state !== 'running') return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [activeRun])

  useEffect(() => {
    if (focusRequest > 0 && active && visible && canAutoFocusInput()) {
      inputRef.current?.focus()
    }
  }, [focusRequest, active, visible])

  const prevRunCount = useRef(orderedRuns.length)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    if (orderedRuns.length > prevRunCount.current) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    }
    prevRunCount.current = orderedRuns.length
  }, [orderedRuns.length])

  // Mentions (@ files, # projects, / skills) — identical to AgentSessionView!
  const mentionApi = otherProjectApi ?? api
  const { fetchProjectRegistry, fetchSkills, searchWorkspaceMentionPaths } = mentionApi
  const mentionsEnabled = visible && active
  const fileMenuOpen = mentionsEnabled && mentionTrigger === '@'
  const otherRoot = useAgentMentionTree(mentionsEnabled ? otherProjectApi : undefined, WORKSPACE_PROJECT, fileMenuOpen)
  const documentsMentionTree = useAgentMentionTree(mentionApi, 'docs', fileMenuOpen)
  const fileMentionOptions = useMemo<MentionOption[]>(
    () => agentInputMentionOptions(tree, project, focusedFilePath, documentsMentionTree, uiLocale, otherRoot ?? workspaceTree),
    [tree, project, focusedFilePath, documentsMentionTree, uiLocale, otherRoot, workspaceTree],
  )
  const searchMentionFiles = useCallback<MentionFileSearch>(async (query, signal) => {
    const paths = await searchWorkspaceMentionPaths(query, signal)
    return agentInputMentionOptions(paths.map(path => ({
      name: path.slice(path.lastIndexOf('/') + 1), path, type: 'file',
    })), WORKSPACE_PROJECT)
  }, [searchWorkspaceMentionPaths])
  const fileSearch = mentionsEnabled ? searchMentionFiles : undefined
  const [projects, setProjects] = useState<RegisteredProject[]>(() => cachedProjectCatalog(fetchProjectRegistry) ?? [])
  const [prevProjectFetch, setPrevProjectFetch] = useState(() => fetchProjectRegistry)
  if (prevProjectFetch !== fetchProjectRegistry) {
    setPrevProjectFetch(() => fetchProjectRegistry)
    setProjects(cachedProjectCatalog(fetchProjectRegistry) ?? [])
  }
  useEffect(() => {
    if (!mentionsEnabled || mentionTrigger !== '#') return
    const controller = new AbortController()
    loadProjectCatalogProgressive(fetchProjectRegistry, setProjects, controller.signal)
    return () => controller.abort()
  }, [fetchProjectRegistry, mentionsEnabled, mentionTrigger])
  const projectMentionOptions = useMemo(
    () => agentInputProjectMentionOptions(projects, workspacePath, tree),
    [projects, workspacePath, tree],
  )
  const skillRuntime = team?.lead?.runtime ?? team?.members[0]?.runtime ?? DEFAULT_RUNTIME_ID
  const skills = useSkillSuggestions(fetchSkills, cwd || workspacePath, skillRuntime, mentionsEnabled && mentionTrigger === '/')
  const mentionTriggers = useMemo<TriggerOptionSet[]>(() => [
    {
      trigger: '/',
      options: skills.map(skill => ({
        id: skill.name,
        label: skill.name,
        hint: skill.description,
        insert: `/${skill.name}`,
      })),
    },
    { trigger: '#', options: projectMentionOptions },
  ], [skills, projectMentionOptions])

  const handleScroll = () => {
    const el = scrollRef.current
    if (!el) return
    setShowScrollBottom(el.scrollHeight - el.scrollTop - el.clientHeight > 64)
  }

  const scrollToLatest = () => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  }

  const submit = async () => {
    const text = draft.trim()
    if (!text || submitting || !team || activeRun) return
    setSubmitting(true)
    setError(null)
    try {
      const { run } = await api.startAgentTeamRun(team.id, {
        workspacePath,
        task: text,
        isolateWorktree,
        tabId,
        execution,
      })
      setDraft('')
      onRunStarted(run)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  const stopActiveRun = async () => {
    if (!activeRun) return
    setError(null)
    try {
      const { run } = await api.cancelAgentTeamRun(activeRun.runId)
      onRunUpdated(run)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const clearConversation = async () => {
    if (clearing || !orderedRuns.length) return
    setClearing(true)
    setError(null)
    try {
      await api.clearAgentTeamSessionRuns(tabId)
      onRunsCleared(tabId)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setClearing(false)
    }
  }

  const maxInputHeight = () => {
    const sessionHeight = sessionRef.current?.getBoundingClientRect().height ?? window.innerHeight
    return agentInputMaxHeight(sessionHeight)
  }

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    const pointerId = event.pointerId
    const startY = event.clientY
    const startH = inputHeight || MIN_TEAM_INPUT_HEIGHT
    const limit = maxInputHeight()
    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return
      setInputHeight(resizedHeightFromTop(startH, startY, moveEvent.clientY, MIN_TEAM_INPUT_HEIGHT, limit))
    }
    const onEnd = (endEvent: PointerEvent) => {
      if (endEvent.pointerId !== pointerId) return
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
  }

  const resizeWithKeyboard = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    const delta = event.key === 'ArrowUp' ? 16 : -16
    setInputHeight(current => Math.min(maxInputHeight(), Math.max(MIN_TEAM_INPUT_HEIGHT, (current || MIN_TEAM_INPUT_HEIGHT) + delta)))
  }

  const memberCount = team ? team.members.length + (team.mode === 'coordinator' && team.lead ? 1 : 0) : 0
  const showContextControls = popup && orderedRuns.length > 0

  return (
    <div
      ref={sessionRef}
      data-agent-session
      data-agent-team-session={teamId}
      data-agent-view={view}
      tabIndex={-1}
      className={`relative flex h-full min-h-0 w-full flex-col outline-none [container-type:size] ${popup ? '' : 'overflow-hidden'} ${view === 'chat' && !popup ? 'bg-surface-deep' : ''}`}
    >
      {/* Conversation region (hidden in floating composer mode while keeping layout metrics aligned) */}
      <div className={`relative flex min-h-0 flex-1 flex-col ${view === 'chat' ? '' : 'invisible'}`}>
        <div
          data-agent-chat-card={popup ? '' : undefined}
          className={`flex min-h-0 flex-1 flex-col ${popup ? 'mew-overlay-surface overflow-hidden rounded-none bg-transparent' : ''}`}
        >
          {!popup && heading && (
            <div data-agent-toolbar className="flex h-8 shrink-0 items-center justify-between border-b border-edge bg-surface px-3">
              <div className="flex min-w-0 flex-1 items-center gap-1">{heading}</div>
              {orderedRuns.length > 0 && (
                <button
                  type="button"
                  disabled={clearing}
                  onClick={() => void clearConversation()}
                  aria-label={uiText('대화 비우기')}
                  data-tip={uiText('대화 비우기')}
                  className="flex size-6 items-center justify-center rounded text-ink-secondary hover:bg-surface-hover hover:text-ink disabled:opacity-40"
                >
                  <Trash width={14} height={14} aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          <div data-agent-conversation className="relative isolate flex min-h-0 flex-1 flex-col">
            <div
              ref={scrollRef}
              tabIndex={0}
              onScroll={handleScroll}
              onClick={event => {
                if (!(event.target instanceof Element)) return
                const selection = event.currentTarget.ownerDocument.defaultView?.getSelection()
                if (popup && onDismiss && event.detail > 0 && event.currentTarget.contains(event.target)
                  && (event.target === event.currentTarget || event.target.hasAttribute('data-agent-empty-state'))
                  && (!selection || selection.isCollapsed)) {
                  if (isPointInScrollbar(event.currentTarget, event.clientX, event.clientY)) return
                  onDismiss()
                }
              }}
              data-popup={popup ? '' : undefined}
              className={`min-h-0 flex-1 space-y-3 overflow-y-auto px-3 pt-3 text-sm outline-none ${showContextControls ? 'pb-10' : 'pb-3'}`}
            >
              {orderedRuns.length === 0 ? (
                <TeamEmptyOverview team={team} onEditTeam={onEditTeam} />
              ) : (
                orderedRuns.map(run => {
                  const state = teamRunBubbleState(run.state)
                  const durationMs = run.finishedAt != null
                    ? Math.max(0, run.finishedAt - run.startedAt)
                    : Math.max(0, now - run.startedAt)
                  return (
                    <div key={run.runId} data-team-turn={run.runId} className="space-y-3">
                      <TeamUserBubble text={run.task} />
                      <div
                        data-agent-turn
                        data-team-turn-state={run.state}
                        className="min-w-0 rounded-lg rounded-tl-none border border-edge bg-surface/75"
                      >
                        <div data-team-turn-header className="flex flex-wrap items-center gap-1.5 border-b border-edge/60 px-3 py-1.5 text-[11px] text-ink-muted">
                          <span
                            className={`size-1.5 shrink-0 rounded-full ${BUBBLE_DOT[state]} ${run.state === 'running' ? 'animate-pulse motion-reduce:animate-none' : ''}`}
                            title={BUBBLE_LABEL[state]}
                            aria-label={BUBBLE_LABEL[state]}
                          />
                          <AgentTeamGlyph icon={run.teamIcon ?? team?.icon} size={13} className="shrink-0 text-accent" />
                          <span className="min-w-0 truncate font-medium text-ink-secondary">{teamRunHeadline(run)}</span>
                          <span className="shrink-0 tabular-nums">· {formatDuration(durationMs)}</span>
                          {run.landing && (
                            <span role="status" data-team-landing={run.landing.phase} className="shrink-0 rounded bg-surface-raised px-1.5 py-0.5 text-[10px] text-ink-secondary">
                              {landingLabel(run.landing)}
                            </span>
                          )}
                          <span className="ml-auto shrink-0 tabular-nums">{formatTurnTimestamp(run.finishedAt ?? run.startedAt)}</span>
                        </div>

                        <div className="p-3">
                          <AgentTeamRunDetails
                            run={run}
                            team={teams.find(candidate => candidate.id === run.teamId) ?? team}
                            project={project}
                            now={now}
                            onUpdated={onRunUpdated}
                            onOpenFile={onOpenFile}
                            onOpenWorktreeSlot={onOpenWorktreeSlot}
                          />
                        </div>

                        {(run.finalSummary || (run.slotId && run.landing?.phase !== 'integrated' && onOpenWorktreeSlot) || run.state === 'running') && (
                          <div className="flex items-center justify-end gap-1 border-t border-edge/50 px-2 py-1">
                            {run.slotId && run.landing?.phase !== 'integrated' && onOpenWorktreeSlot && (
                              <button
                                type="button"
                                onClick={() => onOpenWorktreeSlot(run.slotId!)}
                                className="mr-auto inline-flex h-6 items-center gap-1 rounded border border-edge px-2 text-[11px] text-ink-secondary hover:bg-surface-raised hover:text-ink"
                              >
                                <GitBranch width={12} height={12} aria-hidden="true" />
                                <span>{uiText('워크트리 검토')}</span>
                              </button>
                            )}
                            {run.state === 'running' && (
                              <button
                                type="button"
                                onClick={() => void stopActiveRun()}
                                aria-label={uiText('중단')}
                                data-tip={uiText('중단')}
                                className="flex size-6 items-center justify-center rounded text-ink-secondary hover:bg-surface-hover hover:text-ink"
                              >
                                <span className="size-2 rounded-[1px] bg-current" />
                              </button>
                            )}
                            {run.finalSummary && (
                              <CopyButton text={run.finalSummary} label={uiText('이 답변 복사')} className="size-6" />
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })
              )}
            </div>

            {orderedRuns.length > 0 && (
              <HoverTipLayer className={`pointer-events-none absolute bottom-2 z-30 ${popup ? 'inset-x-0 flex justify-center px-2' : 'right-2'}`}>
                <button
                  type="button"
                  data-agent-scroll-to-bottom
                  onClick={scrollToLatest}
                  inert={!showScrollBottom}
                  aria-hidden={!showScrollBottom}
                  tabIndex={showScrollBottom ? 0 : -1}
                  aria-label={uiText('최신 메시지로 이동')}
                  data-tip={uiText('최신 메시지로 이동')}
                  className={`mew-overlay-surface flex size-8 items-center justify-center rounded-full border border-edge-bright bg-surface-raised text-ink-bright shadow-lg transition-opacity duration-150 ease-out motion-reduce:transition-none hover:border-ink-secondary focus-visible:outline-2 focus-visible:outline-accent ${showScrollBottom ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'}`}
                >
                  <NavArrowDown width={16} height={16} aria-hidden="true" />
                </button>
              </HoverTipLayer>
            )}
          </div>
        </div>
      </div>

      {/* Composer — identical visual rhythm & interaction to AgentSessionView */}
      <div
        data-agent-composer
        data-keep-keyboard
        style={inputHeight ? { minHeight: `${inputHeight}px`, maxHeight: `${inputHeight}px` } : undefined}
        className={`relative flex shrink-0 flex-col gap-0.5 ${popup ? 'pt-2' : `border-t p-2 ${view === 'chat' ? 'border-edge' : 'pointer-events-auto border-transparent'}`}`}
      >
        {error && (
          <p role="alert" className="pointer-events-auto mb-1 rounded border border-danger/40 bg-surface/90 px-2.5 py-1 text-xs text-danger">
            {error}
          </p>
        )}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-1">
          <AgentComposerToggles
            worktree={{
              active: isolateWorktree,
              supported: worktreeSupported,
              automatic: verifiedLanding,
              disabled: !!activeRun || submitting,
              onToggle: () => {
                setIsolateOverride(!isolateWorktree)
                return true
              },
            }}
            execution={execution}
            onExecutionChange={setExecution}
            floating={view === 'composer'}
          >
            {showContextControls && (
              <div data-agent-context-controls className="contents text-xs tabular-nums text-ink-muted">
                <div className="col-start-2 flex items-center gap-1">
                  <span className="text-[11px] text-ink-muted">
                    {uiText('{p0}턴', { p0: String(orderedRuns.length) })}
                  </span>
                  <button
                    type="button"
                    data-agent-context-clear
                    disabled={clearing}
                    onClick={() => void clearConversation()}
                    aria-label={uiText('대화 비우기')}
                    data-tip={uiText('대화 비우기')}
                    className="flex h-6 w-7 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-surface-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40"
                  >
                    <Trash width={13} height={13} aria-hidden="true" />
                  </button>
                </div>
                <button
                  type="button"
                  disabled={clearing}
                  onClick={() => void clearConversation()}
                  aria-label={uiText('대화 비우기')}
                  data-tip={uiText('대화 비우기')}
                  className="col-start-3 flex h-6 w-7 shrink-0 justify-self-end items-center justify-center rounded-md transition-colors hover:bg-surface-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40"
                >
                  <Xmark width={14} height={14} aria-hidden="true" />
                </button>
              </div>
            )}
          </AgentComposerToggles>

          <div
            data-agent-input
            data-agent-popup-input={popup ? '' : undefined}
            className={`pointer-events-auto relative flex min-h-0 flex-1 flex-col rounded-2xl ${popup || view === 'composer' ? 'mew-overlay-surface bg-surface shadow-[0_0_0_1px_var(--color-edge-bright)]' : 'bg-surface'}`}
          >
            {/* Top resize handle */}
            <div
              role="separator"
              aria-label={uiText('입력창 높이 조절')}
              aria-orientation="horizontal"
              tabIndex={0}
              onPointerDown={startResize}
              onDoubleClick={() => setInputHeight(0)}
              onKeyDown={resizeWithKeyboard}
              className="group absolute inset-x-4 -top-1 z-20 h-2.5 cursor-row-resize touch-none outline-none"
              title={uiText('끌어서 입력창 높이 조절')}
            >
              <span className="pointer-events-none absolute inset-x-0 top-[3px] h-0.5 rounded-full bg-transparent group-hover:bg-accent group-focus-visible:bg-accent" />
            </div>

            <div data-agent-composer-editor className="relative flex min-h-[62px] flex-1 [--agent-composer-bottom-inset:12px]">
              <MentionTextarea
                key={`${tabId}:${team?.id ?? 'none'}`}
                mentionsEnabled={mentionsEnabled}
                autoFocus={focusRequest > 0}
                imageCapable
                onOpenFile={onOpenFile}
                onOpenProject={onOpenProject}
                value={draft}
                onChange={setDraft}
                options={fileMentionOptions}
                searchFiles={fileSearch}
                onTriggerChange={setMentionTrigger}
                maxResults={Infinity}
                triggers={mentionTriggers}
                onSubmit={() => void submit()}
                rows={2}
                placeholder={activeRun?.state === 'waiting_approval'
                  ? uiText('위 승인 카드에서 다음 단계 진행을 승인해 주세요…')
                  : team
                    ? uiText('{p0}에게 작업을 지시하세요…', { p0: team.name })
                    : t('common.textInput')}
                className="block min-h-0 w-full flex-1 resize-none rounded bg-transparent pt-1 pr-0.5 pl-3.5 text-sm text-ink outline-none placeholder:text-ink-muted"
                style={{ height: '100%' }}
                submitHint={uiText('Ctrl+Enter로 전송')}
                submitShortcut="mod-enter"
                inputRef={inputRef}
              />
            </div>

            <div data-agent-composer-actions className="mx-1 mb-1 flex shrink-0 items-center justify-between gap-1">
              <div className="flex min-w-0 flex-1 items-center gap-1">
                <button
                  ref={switchBtnRef}
                  type="button"
                  data-team-composer-badge
                  aria-haspopup="menu"
                  aria-expanded={!!switchMenu}
                  disabled={!!activeRun || (!teams.length && !team)}
                  onPointerDown={keepFocusOnPress}
                  onClick={event => {
                    if (switchMenu) { setSwitchMenu(null); return }
                    const trigger = event.currentTarget
                    const rect = trigger.getBoundingClientRect()
                    setSwitchMenu({ x: rect.left, y: rect.top - 4, trigger })
                  }}
                  className="inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-lg px-2 text-xs text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
                >
                  <AgentTeamGlyph icon={team?.icon} size={14} className="shrink-0 text-accent" />
                  <span className="truncate font-medium text-ink">{team?.name ?? uiText('에이전트 팀')}</span>
                  {memberCount > 0 && (
                    <span className="shrink-0 text-[11px] tabular-nums text-ink-muted">
                      {uiText('{p0}명', { p0: String(memberCount) })}
                    </span>
                  )}
                  <NavArrowDown width={12} height={12} className="shrink-0 text-ink-muted" aria-hidden="true" />
                </button>

                {switchMenu && (
                  <ActionMenu
                    x={switchMenu.x}
                    y={switchMenu.y}
                    above
                    trigger={switchMenu.trigger}
                    outsideIgnore={() => switchMenu.trigger}
                    label={uiText('에이전트 팀 선택')}
                    onClose={() => setSwitchMenu(null)}
                  >
                    {teams.map(item => (
                      <ActionMenuItem
                        key={item.id}
                        icon={<AgentTeamGlyph icon={item.icon} size={14} />}
                        checked={item.id === team?.id}
                        onClick={() => {
                          setSwitchMenu(null)
                          if (item.id !== team?.id) onSwitchTeam?.(item)
                        }}
                      >
                        {item.name}
                      </ActionMenuItem>
                    ))}
                    {team && onEditTeam && (
                      <>
                        {teams.length > 0 && <ActionMenuSeparator />}
                        <ActionMenuItem
                          icon={<EditPencil width={14} height={14} />}
                          onClick={() => {
                            setSwitchMenu(null)
                            onEditTeam(team)
                          }}
                        >
                          {uiText('팀 설정 편집')}
                        </ActionMenuItem>
                      </>
                    )}
                  </ActionMenu>
                )}
              </div>

              {busy ? (
                <button
                  type="button"
                  data-agent-stop
                  onPointerDown={keepFocusOnPress}
                  onClick={() => void stopActiveRun()}
                  aria-label={uiText('중단')}
                  data-tip={uiText('중단')}
                  className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-danger/15 text-danger transition-colors hover:bg-danger/25 focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <Square width={14} height={14} fill="currentColor" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  data-agent-send
                  disabled={!draft.trim() || !team || !!activeRun}
                  onPointerDown={keepFocusOnPress}
                  onClick={() => void submit()}
                  aria-label={uiText('전송')}
                  data-tip={uiText('전송')}
                  className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-accent text-ink-on-accent transition-colors hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40"
                >
                  <SendIcon width={15} height={15} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
