import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  Crown,
  EditPencil,
  GitBranch,
  NavArrowRight,
  Plus,
  Settings,
  Xmark,
} from 'iconoir-react'
import { ConfirmDialog, HoverTipLayer } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { useUiLocale } from '@mew/ui/i18n'
import { useWorkspaceApi } from '../api/workspace-api-context'
import {
  createBuiltInTeamTemplates,
  type AgentTeamConfig,
  type AgentTeamInput,
  type AgentTeamRun,
  type AgentTeamStepRun,
} from '../../shared/agent-teams'
import { DEFAULT_RUNTIME_ID, runtimeOf } from './agentRuntimes'
import { AgentTeamGlyph } from './agent-team-icons'
import { AgentTeamEditor, emptyTeamDraft, teamToDraft } from './agent-team-editor'
import { TeammateCardTicker, TeammateInspector, formatTeamTool, summarizeStepTools } from './agent-team-activity'
import { SettingsSearch, roundButton } from './agent-settings-list'
import { landingLabel } from './landing-status'
import { BUBBLE_DOT, BUBBLE_LABEL } from './agent-bubble-state'
import { formatDuration, formatTurnTimestamp } from '../utils/agentFold'
import { renderMarkdown, agentMarkdownHrefFromClick, commandFromAgentMarkdownClick, copyTextFromAgentMarkdownClick, isAgentWorkspaceHref, markAgentMarkdownCopied } from '../utils/agentMarkdown'
import { copyText } from '@mew/ui'
import { externalTabPath } from '../utils/externalFiles'
import { CopyButton } from './copy-button'

type OpenWorkspaceFile = (project: string, path: string, line: number | null) => void

export function TeamMarkdown({
  text,
  workspacePath,
  onOpenFile,
}: {
  text: string
  workspacePath?: string | null
  onOpenFile?: OpenWorkspaceFile
}) {
  const { resolveAgentFileLink, resourceUrl } = useWorkspaceApi()
  const locale = useUiLocale()
  const html = useMemo(() => ({ __html: renderMarkdown(text, locale, 'hidden', { workspacePath, resourceUrl }) }), [text, locale, workspacePath, resourceUrl])
  return (
    <div
      className="select-text mew-agent-markdown prose prose-sm max-w-none break-words [overflow-wrap:anywhere] text-ink dark:prose-invert prose-pre:whitespace-pre-wrap prose-pre:break-words prose-pre:[overflow-wrap:anywhere] prose-pre:bg-surface-deep prose-code:text-ink-secondary"
      onClick={event => {
        const command = commandFromAgentMarkdownClick(event.target)
        if (command !== null) {
          event.preventDefault()
          event.stopPropagation()
          return
        }
        const copied = copyTextFromAgentMarkdownClick(event.target)
        if (copied !== null) {
          event.preventDefault()
          event.stopPropagation()
          void copyText(copied).then(ok => { if (ok) markAgentMarkdownCopied(event.target) })
          return
        }
        const href = agentMarkdownHrefFromClick(event.target)
        if (!href || !isAgentWorkspaceHref(href) || !onOpenFile) return
        event.preventDefault()
        event.stopPropagation()
        void resolveAgentFileLink(href)
          .then(({ target }) => {
            if (!target) return
            if ('external' in target) onOpenFile('.workspace', externalTabPath(target.path), target.line)
            else onOpenFile(target.project, target.path, target.line)
          })
          .catch(console.error)
      }}
      dangerouslySetInnerHTML={html}
    />
  )
}

export function teamRunBubbleState(state: AgentTeamRun['state']): 'awaitingApproval' | 'running' | 'failed' | 'cancelled' | 'done' {
  if (state === 'waiting_approval') return 'awaitingApproval'
  if (state === 'running') return 'running'
  if (state === 'failed') return 'failed'
  if (state === 'cancelled') return 'cancelled'
  return 'done'
}

export function teamRunHeadline(run: AgentTeamRun): string {
  if (run.state === 'waiting_approval') {
    const paused = run.steps[run.currentStepIndex]
    return paused ? uiText('승인 대기 · {p0} 완료', { p0: paused.memberName }) : uiText('승인 대기')
  }
  if (run.state === 'running') {
    if (run.mode === 'pipeline') {
      const idx = Math.min(run.currentStepIndex, Math.max(0, run.steps.length - 1))
      const current = run.steps[idx]
      return current
        ? uiText('{p0}/{p1} 단계 · {p2} 작업 중', { p0: String(idx + 1), p1: String(run.steps.length), p2: current.memberName })
        : uiText('작업 중')
    }
    const activeWorkers = run.steps.filter(step => step.kind === 'dispatch' && step.state === 'running')
    if (activeWorkers.length > 1) {
      return uiText('워커 {p0}명 병렬 작업 중', { p0: String(activeWorkers.length) })
    }
    if (activeWorkers.length === 1) {
      return uiText('{p0} 작업 중', { p0: activeWorkers[0].memberName })
    }
    const lead = run.steps.find(step => step.kind === 'lead')
    return lead ? uiText('{p0} 총괄 중', { p0: lead.memberName }) : uiText('작업 중')
  }
  if (run.state === 'failed') return uiText('실패')
  if (run.state === 'cancelled') return uiText('취소됨')
  if (run.mode === 'pipeline') {
    return uiText('{p0}단계 협업 완료', { p0: String(run.steps.length) })
  }
  const dispatches = run.steps.filter(step => step.kind === 'dispatch').length
  return dispatches > 0
    ? uiText('워커 {p0}회 협업 완료', { p0: String(dispatches) })
    : uiText('완료')
}

export function teamRunGridPreview(run: AgentTeamRun): string {
  const headline = teamRunHeadline(run)
  if (run.state !== 'running') return headline
  const activeWorkers = run.steps.filter(step => step.kind === 'dispatch' && step.state === 'running')
  if (activeWorkers.length > 1) {
    return `${headline} · ${activeWorkers.map(step => step.memberName).join(', ')}`
  }
  const activeStep = activeWorkers[0] ?? run.steps.find(step => step.state === 'running')
  if (!activeStep) return headline
  const latestTool = activeStep.tools?.at(-1)
  if (latestTool) {
    const formatted = formatTeamTool(latestTool, activeStep.cwd || run.cwd || run.workspacePath)
    const detail = formatted.pathText ? `${formatted.label} ${formatted.pathText}` : formatted.label
    return detail ? `${headline} · ${detail}` : headline
  }
  return activeStep.activity ? `${headline} · ${activeStep.activity}` : headline
}

export function stepStateBadge(state: AgentTeamStepRun['state']): { label: string; className: string } {
  if (state === 'running') return { label: uiText('실행 중'), className: 'bg-accent/15 text-accent' }
  if (state === 'waiting_approval') return { label: uiText('승인 대기'), className: 'bg-orange-500/15 text-orange-500' }
  if (state === 'succeeded') return { label: uiText('완료'), className: 'bg-emerald-500/15 text-emerald-500' }
  if (state === 'failed') return { label: uiText('실패'), className: 'bg-danger/15 text-danger' }
  if (state === 'cancelled') return { label: uiText('취소됨'), className: 'bg-surface-raised text-ink-muted' }
  if (state === 'skipped') return { label: uiText('건너뜀'), className: 'bg-surface-raised text-ink-muted' }
  return { label: uiText('대기'), className: 'bg-surface-raised text-ink-muted' }
}

function StepStateIcon({ state, pausedAfter = false }: { state: AgentTeamStepRun['state']; pausedAfter?: boolean }) {
  if (pausedAfter) {
    return <Clock width={12} height={12} className="shrink-0 text-orange-500" aria-hidden="true" />
  }
  if (state === 'running') {
    return <span aria-hidden="true" className="agent-work-spinner shrink-0" />
  }
  if (state === 'succeeded') {
    return <Check width={12} height={12} strokeWidth={2.5} className="shrink-0 text-success" aria-hidden="true" />
  }
  if (state === 'failed') {
    return <Xmark width={12} height={12} strokeWidth={2.2} className="shrink-0 text-danger" aria-hidden="true" />
  }
  return <span aria-hidden="true" className="inline-block size-1.5 shrink-0 rounded-full bg-ink-muted/60" />
}

function StepDuration({ step, now }: { step: AgentTeamStepRun; now: number }) {
  if (!step.startedAt) return null
  const ms = step.finishedAt != null ? Math.max(0, step.finishedAt - step.startedAt) : Math.max(0, now - step.startedAt)
  return <span className="shrink-0 text-[10px] tabular-nums text-ink-muted">{formatDuration(ms)}</span>
}

/** Shared live multi-agent collaboration body used inside both Team Chat turns and standalone legacy Run popups. */
export function AgentTeamRunDetails({
  run,
  team,
  project = '.workspace',
  now,
  onUpdated,
  onOpenFile,
  onOpenWorktreeSlot,
  showFinalAnswer = true,
}: {
  run: AgentTeamRun
  team?: AgentTeamConfig | null
  project?: string
  now: number
  onUpdated?: (next: AgentTeamRun) => void
  onOpenFile?: OpenWorkspaceFile
  onOpenWorktreeSlot?: (slotId: string) => void
  showFinalAnswer?: boolean
}) {
  useUiLocale()
  const api = useWorkspaceApi()
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [userStepPick, setUserStepPick] = useState<string | null | undefined>(undefined)
  const [collabExpanded, setCollabExpanded] = useState<boolean | null>(null)

  const isRunning = run.state === 'running'
  const isWaiting = run.state === 'waiting_approval'
  const isDone = run.state === 'succeeded'

  const leadStep = run.mode === 'coordinator' ? run.steps.find(step => step.kind === 'lead') : undefined
  const dispatches = run.mode === 'coordinator' ? run.steps.filter(step => step.kind === 'dispatch') : []
  const activeDispatches = dispatches.filter(step => step.state === 'running')

  let autoStep: AgentTeamStepRun | undefined
  if (run.state === 'failed') autoStep = run.steps.find(step => step.state === 'failed')
  else if (isWaiting) autoStep = run.steps[run.currentStepIndex]
  else if (isRunning) {
    if (run.mode === 'pipeline') autoStep = run.steps.find(step => step.state === 'running')
    else if (activeDispatches.length === 1) autoStep = activeDispatches[0]
    else if (activeDispatches.length === 0 && leadStep?.state === 'running') autoStep = leadStep
  }

  const inspectedStep = userStepPick === null
    ? undefined
    : typeof userStepPick === 'string'
      ? (run.steps.find(step => step.id === userStepPick) ?? autoStep)
      : (!isDone ? autoStep : undefined)

  const showCollabBody = collabExpanded ?? (!isDone || inspectedStep !== undefined)
  const totalTools = run.steps.reduce((sum, step) => sum + Math.max(step.toolCount ?? 0, step.tools?.length ?? 0), 0)
  const standbyMembers = run.mode === 'coordinator' && team
    ? team.members.filter(member => !dispatches.some(d => d.memberId === member.id))
    : []

  const handleResume = async () => {
    setBusy(true); setActionError(null)
    try {
      const { run: next } = await api.resumeAgentTeamRun(run.runId, note.trim() || undefined)
      setNote('')
      onUpdated?.(next)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleCancel = async () => {
    setBusy(true); setActionError(null)
    try {
      const { run: next } = await api.cancelAgentTeamRun(run.runId)
      onUpdated?.(next)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const toggleStep = (stepId: string) => {
    if (inspectedStep?.id === stepId) {
      setUserStepPick(null)
    } else {
      setUserStepPick(stepId)
      setCollabExpanded(true)
    }
  }

  const renderMarkdownContent = (text: string, cwd?: string | null) => (
    <TeamMarkdown text={text} workspacePath={cwd || run.cwd || run.workspacePath} onOpenFile={onOpenFile} />
  )

  const leadSummary = leadStep ? summarizeStepTools(leadStep, leadStep.cwd || run.cwd || run.workspacePath) : null
  const activePipelineStep = run.mode === 'pipeline' ? run.steps.find(step => step.state === 'running') : undefined
  const errorShownInInspector = Boolean(
    showCollabBody
    && inspectedStep?.error
    && run.error
    && (run.error === inspectedStep.error || run.error === `${inspectedStep.memberName}: ${inspectedStep.error}`),
  )

  return (
    <div data-team-collaboration={run.runId} className="space-y-2.5">
      {actionError && <p role="alert" className="rounded border border-danger/40 bg-danger/8 px-2.5 py-1.5 text-xs text-danger">{actionError}</p>}

      {/* Visual Collaboration Box (tailored for live multi-agent visibility) */}
      <div className="rounded-lg border border-edge bg-surface-deep/40 dark:bg-surface-deep/50">
        <button
          type="button"
          aria-expanded={showCollabBody}
          onClick={() => setCollabExpanded(!showCollabBody)}
          className="flex w-full items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-left text-xs text-ink-secondary hover:bg-ink/5 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
        >
          <NavArrowRight
            width={12}
            height={12}
            aria-hidden="true"
            className={`shrink-0 text-ink-muted transition-transform duration-150 motion-reduce:transition-none ${showCollabBody ? 'rotate-90' : ''}`}
          />
          <span className="font-medium text-ink">{uiText('팀 협업 과정')}</span>
          <span className="min-w-0 flex-1 truncate text-right text-[11px] text-ink-muted">
            {run.mode === 'pipeline'
              ? uiText('{p0}/{p1} 단계', { p0: String(run.steps.filter(s => s.state === 'succeeded').length), p1: String(run.steps.length) })
              : uiText('헤드 + 워커 {p0}회', { p0: String(dispatches.length) })}
            {totalTools > 0 ? ` · ${uiText('도구 {p0}', { p0: String(totalTools) })}` : ''}
          </span>
        </button>

        {/* Pipeline Node Strip — always visible inside the collaboration card */}
        {run.mode === 'pipeline' && (
          <div data-team-flow="pipeline" className="space-y-1.5 border-t border-edge px-2.5 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {run.steps.map((step, index) => {
                const runtime = runtimeOf(step.runtime)
                const pausedHere = isWaiting && index === run.currentStepIndex
                const selected = showCollabBody && inspectedStep?.id === step.id
                const stepTools = Math.max(step.toolCount ?? 0, step.tools?.length ?? 0)
                return (
                  <div key={step.id} className="flex max-w-full items-center gap-1">
                    <button
                      type="button"
                      data-team-step={step.id}
                      aria-pressed={selected}
                      onClick={() => toggleStep(step.id)}
                      className={`inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-accent ${selected
                        ? 'border-accent bg-surface-deep/75 text-ink dark:bg-surface'
                        : step.state === 'running'
                          ? 'border-accent/60 bg-accent/8 text-ink'
                          : step.state === 'failed'
                            ? 'border-danger/45 bg-danger/5 text-ink'
                            : pausedHere
                              ? 'border-orange-500/60 bg-orange-500/10 text-ink'
                              : 'border-edge bg-surface/60 text-ink-secondary hover:border-edge-bright hover:text-ink'}`}
                    >
                      <StepStateIcon state={step.state} pausedAfter={pausedHere} />
                      <span className="flex size-3.5 shrink-0 items-center justify-center"><runtime.Glyph /></span>
                      <span className="truncate font-medium">{step.memberName}</span>
                      {stepTools > 0 && (
                        <span className="shrink-0 rounded bg-surface-raised px-1 py-px text-[9.5px] tabular-nums text-ink-muted">
                          {stepTools}
                        </span>
                      )}
                      <StepDuration step={step} now={now} />
                    </button>
                    {index < run.steps.length - 1 && (
                      <ArrowRight width={12} height={12} className="shrink-0 text-ink-muted" aria-hidden="true" />
                    )}
                  </div>
                )
              })}
            </div>

            {activePipelineStep && (!showCollabBody || inspectedStep?.id !== activePipelineStep.id) && (
              <div className="rounded-md border border-edge/60 bg-surface/60 px-2 py-1">
                <TeammateCardTicker step={activePipelineStep} workspacePath={activePipelineStep.cwd || run.cwd} fallbackWorkspacePath={run.workspacePath} maxLines={1} />
              </div>
            )}
          </div>
        )}

        {/* Coordinator Hub + Workers Strip — compact summary when collapsed, live per-teammate cards when active or expanded */}
        {run.mode === 'coordinator' && leadStep && (
          <div data-team-flow="coordinator" className="space-y-2 border-t border-edge px-2.5 py-2">
            {!showCollabBody ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-team-step={leadStep.id}
                  aria-pressed={false}
                  onClick={() => toggleStep(leadStep.id)}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-edge bg-surface/70 px-2 py-1 text-xs text-ink-secondary hover:border-edge-bright hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <StepStateIcon state={leadStep.state} />
                  <Crown width={11} height={11} className="shrink-0 text-accent" aria-hidden="true" />
                  <span className="truncate font-medium text-ink">{leadStep.memberName}</span>
                  {leadSummary && leadSummary.totalCount > 0 && (
                    <span className="shrink-0 rounded bg-surface-raised px-1 py-px text-[9.5px] tabular-nums text-ink-muted">
                      {leadSummary.totalCount}
                    </span>
                  )}
                  <StepDuration step={leadStep} now={now} />
                </button>
                {dispatches.length > 0 && <span aria-hidden="true" className="text-xs text-ink-muted">⇄</span>}
                {dispatches.map(worker => {
                  const runtime = runtimeOf(worker.runtime)
                  const workerTools = Math.max(worker.toolCount ?? 0, worker.tools?.length ?? 0)
                  return (
                    <button
                      key={worker.id}
                      type="button"
                      data-team-step={worker.id}
                      aria-pressed={false}
                      onClick={() => toggleStep(worker.id)}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-edge bg-surface/60 px-2 py-1 text-xs text-ink-secondary hover:border-edge-bright hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      <StepStateIcon state={worker.state} />
                      <span className="flex size-3.5 shrink-0 items-center justify-center"><runtime.Glyph /></span>
                      <span className="truncate font-medium">{worker.memberName}</span>
                      {workerTools > 0 && (
                        <span className="shrink-0 rounded bg-surface-raised px-1 py-px text-[9.5px] tabular-nums text-ink-muted">
                          {workerTools}
                        </span>
                      )}
                      <StepDuration step={worker} now={now} />
                    </button>
                  )
                })}
              </div>
            ) : (
              <>
                <button
                  type="button"
                  data-team-step={leadStep.id}
                  aria-pressed={inspectedStep?.id === leadStep.id}
                  onClick={() => toggleStep(leadStep.id)}
                  className={`flex w-full flex-col gap-1 rounded-md border px-2.5 py-2 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-accent ${inspectedStep?.id === leadStep.id
                    ? 'border-accent bg-surface-deep/75 dark:bg-surface'
                    : leadStep.state === 'running'
                      ? 'border-accent/50 bg-accent/6'
                      : leadStep.state === 'failed'
                        ? 'border-danger/45 bg-danger/5'
                        : 'border-edge bg-surface/70 hover:border-edge-bright'}`}
                >
                  <div className="flex w-full items-center gap-2">
                    <StepStateIcon state={leadStep.state} />
                    <Crown width={13} height={13} className="shrink-0 text-accent" aria-hidden="true" />
                    <span className="flex size-3.5 shrink-0 items-center justify-center text-ink-secondary">
                      {(() => { const R = runtimeOf(leadStep.runtime); return <R.Glyph /> })()}
                    </span>
                    <span className="font-medium text-ink">{leadStep.memberName}</span>
                    <span className="min-w-0 flex-1 truncate text-[11px] text-ink-muted">
                      {leadStep.state === 'running'
                        ? (activeDispatches.length > 0
                          ? uiText('워커 결과 대기 중…')
                          : leadSummary && leadSummary.parts.length > 0
                            ? leadSummary.parts.join(' · ')
                            : (leadStep.activity || uiText('작업 계획 및 분배 중…')))
                        : (leadSummary && leadSummary.parts.length > 0
                          ? leadSummary.parts.join(' · ')
                          : leadSummary && leadSummary.totalCount > 0
                            ? uiText('도구 {p0}', { p0: String(leadSummary.totalCount) })
                            : runtimeOf(leadStep.runtime).label)}
                    </span>
                    {leadSummary && leadSummary.denied > 0 && (
                      <span className="shrink-0 rounded bg-danger/12 px-1.5 py-px text-[10px] font-medium text-danger">
                        {uiText('거부 {p0}', { p0: String(leadSummary.denied) })}
                      </span>
                    )}
                    <StepDuration step={leadStep} now={now} />
                  </div>
                  {inspectedStep?.id !== leadStep.id && (
                    <TeammateCardTicker step={leadStep} workspacePath={leadStep.cwd || run.cwd} fallbackWorkspacePath={run.workspacePath} maxLines={1} />
                  )}
                </button>

                {inspectedStep?.id === leadStep.id && (
                  <TeammateInspector
                    step={leadStep}
                    stateBadge={stepStateBadge(leadStep.state)}
                    runSlotId={run.slotId}
                    project={project}
                    workspacePath={run.cwd}
                    fallbackWorkspacePath={run.workspacePath}
                    renderMarkdownContent={renderMarkdownContent}
                    onOpenFile={onOpenFile}
                    onOpenWorktreeSlot={onOpenWorktreeSlot}
                    onClose={() => setUserStepPick(null)}
                  />
                )}

                {dispatches.length > 0 && (
                  <div className="ml-3 border-l-2 border-accent/25 pl-2.5">
                    <div className="grid grid-cols-1 gap-1.5 @md:grid-cols-2">
                      {dispatches.map(worker => {
                        const runtime = runtimeOf(worker.runtime)
                        const selected = inspectedStep?.id === worker.id
                        const workerTools = Math.max(worker.toolCount ?? 0, worker.tools?.length ?? 0)
                        return (
                          <button
                            key={worker.id}
                            type="button"
                            data-team-step={worker.id}
                            aria-pressed={selected}
                            onClick={() => toggleStep(worker.id)}
                            className={`flex h-full w-full flex-col gap-1 rounded-md border p-2 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-accent ${selected
                              ? 'border-accent bg-surface-deep/75 dark:bg-surface'
                              : worker.state === 'running'
                                ? 'border-accent/50 bg-accent/6'
                                : worker.state === 'failed'
                                  ? 'border-danger/40 bg-danger/5'
                                  : 'border-edge bg-surface/70 hover:border-edge-bright'}`}
                          >
                            <div className="flex items-center gap-1.5">
                              <StepStateIcon state={worker.state} />
                              <span className="flex size-3.5 shrink-0 items-center justify-center text-ink-secondary">
                                <runtime.Glyph />
                              </span>
                              <span className="min-w-0 flex-1 truncate font-medium text-ink">{worker.memberName}</span>
                              {workerTools > 0 && (
                                <span className="shrink-0 rounded bg-surface-raised px-1 py-px text-[9.5px] tabular-nums text-ink-muted">
                                  {workerTools}
                                </span>
                              )}
                              <StepDuration step={worker} now={now} />
                            </div>
                            <p className="line-clamp-1 text-[11px] text-ink-secondary">{worker.task}</p>
                            <TeammateCardTicker step={worker} workspacePath={worker.cwd || run.cwd} fallbackWorkspacePath={run.workspacePath} maxLines={2} />
                            {worker.state === 'succeeded' && worker.changedFiles && worker.changedFiles.length > 0 && (
                              <span className="text-[10px] text-ink-muted">
                                {uiText('변경 파일 {p0}개', { p0: String(worker.changedFiles.length) })}
                              </span>
                            )}
                            {worker.error && (
                              <p className="truncate text-[10px] text-danger">{worker.error}</p>
                            )}
                          </button>
                        )
                      })}
                    </div>
                    {inspectedStep && dispatches.some(d => d.id === inspectedStep.id) && (
                      <div className="mt-2">
                        <TeammateInspector
                          step={inspectedStep}
                          stateBadge={stepStateBadge(inspectedStep.state)}
                          runSlotId={run.slotId}
                          project={project}
                          workspacePath={run.cwd}
                          fallbackWorkspacePath={run.workspacePath}
                          renderMarkdownContent={renderMarkdownContent}
                          onOpenFile={onOpenFile}
                          onOpenWorktreeSlot={onOpenWorktreeSlot}
                          onClose={() => setUserStepPick(null)}
                        />
                      </div>
                    )}
                  </div>
                )}

                {standbyMembers.length > 0 && (
                  <div data-team-standby-roster className="ml-3 flex flex-wrap items-center gap-1.5 border-l-2 border-edge/60 pl-2.5 text-[11px] text-ink-muted">
                    <span className="text-[10px]">{uiText('호출 대기')}</span>
                    {standbyMembers.map(member => {
                      const runtime = runtimeOf(member.runtime)
                      return (
                        <span
                          key={member.id}
                          className="inline-flex items-center gap-1 rounded border border-edge/70 bg-surface/50 px-1.5 py-0.5 text-[10.5px] text-ink-muted"
                        >
                          <span className="flex size-3 items-center justify-center opacity-75"><runtime.Glyph /></span>
                          <span className="max-w-24 truncate">{member.name}</span>
                        </span>
                      )
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* Pipeline Active or Selected Step Detail */}
        {run.mode === 'pipeline' && showCollabBody && inspectedStep && (
          <div className="border-t border-edge p-2">
            <TeammateInspector
              step={inspectedStep}
              stateBadge={stepStateBadge(inspectedStep.state)}
              runSlotId={run.slotId}
              project={project}
              workspacePath={run.cwd}
              fallbackWorkspacePath={run.workspacePath}
              renderMarkdownContent={renderMarkdownContent}
              onOpenFile={onOpenFile}
              onOpenWorktreeSlot={onOpenWorktreeSlot}
              onClose={() => setUserStepPick(null)}
            />
          </div>
        )}
      </div>

      {/* Inline Approval Gate */}
      {isWaiting && (
        <div data-team-approval-bar className="space-y-2 rounded-lg border border-orange-500/40 bg-orange-500/8 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-orange-500">{uiText('다음 단계 진행 승인이 필요합니다')}</span>
            <button
              type="button"
              data-team-cancel-button
              disabled={busy}
              onClick={() => void handleCancel()}
              className="h-6 rounded border border-danger/40 px-2 text-[11px] font-medium text-danger hover:bg-danger/10 disabled:opacity-40"
            >{uiText('중단')}</button>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              aria-label={uiText('승인 메모')}
              value={note}
              disabled={busy}
              placeholder={uiText('다음 단계에 전달할 메모 (선택)')}
              onChange={event => setNote(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  void handleResume()
                }
              }}
              className="min-h-8 min-w-0 flex-1 rounded-md border border-edge-strong bg-surface-deep/75 px-2.5 text-xs text-ink placeholder:text-ink-muted dark:bg-surface"
            />
            <button
              type="button"
              data-team-approve-button
              disabled={busy}
              onClick={() => void handleResume()}
              className="inline-flex min-h-8 shrink-0 items-center justify-center gap-1 rounded-md bg-accent px-3 text-xs font-medium text-ink-on-accent hover:bg-accent-strong disabled:opacity-40"
            >
              <Check width={14} height={14} aria-hidden="true" />
              <span>{uiText('승인하고 계속')}</span>
            </button>
          </div>
        </div>
      )}

      {run.error && !errorShownInInspector && (
        <div role="alert" className="rounded-lg border border-danger/30 bg-danger/8 p-2.5 text-xs text-danger break-words">
          {run.error}
        </div>
      )}

      {/* Final Synthesized Answer rendered in rich Markdown */}
      {showFinalAnswer && isDone && run.finalSummary && (
        <div data-team-final-answer className="pt-0.5">
          <TeamMarkdown text={run.finalSummary} workspacePath={run.cwd || run.workspacePath} onOpenFile={onOpenFile} />
        </div>
      )}
    </div>
  )
}

function TeamTopologyPills({ team }: { team: AgentTeamConfig }) {
  if (team.mode === 'coordinator') {
    const leadRuntime = team.lead ? runtimeOf(team.lead.runtime) : null
    const visibleWorkers = team.members.slice(0, 4)
    const extra = team.members.length - visibleWorkers.length
    return (
      <div className="flex flex-wrap items-center gap-1 text-[10px] text-ink-muted">
        {team.lead && leadRuntime && (
          <span className="inline-flex items-center gap-1 rounded bg-accent/10 px-1.5 py-0.5 font-medium text-accent">
            <Crown width={10} height={10} aria-hidden="true" />
            <span className="flex size-3 items-center justify-center"><leadRuntime.Glyph /></span>
            <span className="max-w-20 truncate">{team.lead.name}</span>
          </span>
        )}
        <span aria-hidden="true" className="text-ink-muted">⇄</span>
        {visibleWorkers.map(worker => {
          const R = runtimeOf(worker.runtime)
          return (
            <span key={worker.id} className="inline-flex items-center gap-1 rounded bg-surface-raised px-1.5 py-0.5 text-ink-secondary">
              <span className="flex size-3 items-center justify-center"><R.Glyph /></span>
              <span className="max-w-18 truncate">{worker.name}</span>
            </span>
          )
        })}
        {extra > 0 && <span className="text-ink-muted">+{extra}</span>}
      </div>
    )
  }

  const visibleStages = team.members.slice(0, 4)
  const extra = team.members.length - visibleStages.length
  return (
    <div className="flex flex-wrap items-center gap-1 text-[10px] text-ink-muted">
      {visibleStages.map((stage, idx) => {
        const R = runtimeOf(stage.runtime)
        return (
          <span key={stage.id} className="inline-flex items-center gap-1">
            <span className="inline-flex items-center gap-1 rounded bg-surface-raised px-1.5 py-0.5 text-ink-secondary">
              <span className="flex size-3 items-center justify-center"><R.Glyph /></span>
              <span className="max-w-18 truncate">{stage.name}</span>
            </span>
            {idx < visibleStages.length - 1 && <ArrowRight width={10} height={10} aria-hidden="true" />}
          </span>
        )
      })}
      {extra > 0 && <span className="text-ink-muted">+{extra}</span>}
    </div>
  )
}

/**
 * Panel-internal popup opened from the Agent Team + button.
 * Sits directly on the panel's blurred backdrop (per ui-style.md Panel Popup):
 * pick any team to immediately open a chat session cell, or click + to build a new team.
 */
export function AgentTeamPickerPopup({
  workspaceLabel,
  teams,
  loading = false,
  initialEditingTeam = null,
  onTeamsChanged,
  onSelectTeam,
  onOpenSettings,
  onClose,
}: {
  workspaceLabel?: string
  teams: AgentTeamConfig[]
  loading?: boolean
  initialEditingTeam?: AgentTeamConfig | null
  onTeamsChanged: (next: AgentTeamConfig[]) => void
  onSelectTeam: (team: AgentTeamConfig) => void
  onOpenSettings?: () => void
  onClose: () => void
}) {
  useUiLocale()
  const api = useWorkspaceApi()
  const [search, setSearch] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const [editing, setEditing] = useState<{ id: string | null; draft: AgentTeamInput } | null>(() =>
    initialEditingTeam ? { id: initialEditingTeam.id, draft: teamToDraft(initialEditingTeam) } : null,
  )
  const [deleteTarget, setDeleteTarget] = useState<AgentTeamConfig | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const templates = useMemo(() => createBuiltInTeamTemplates(DEFAULT_RUNTIME_ID, DEFAULT_RUNTIME_ID), [])

  const query = search.trim().toLocaleLowerCase()
  const filtered = query
    ? teams.filter(team =>
      team.name.toLocaleLowerCase().includes(query)
      || (team.role ?? '').toLocaleLowerCase().includes(query)
      || team.members.some(member => member.name.toLocaleLowerCase().includes(query)))
    : teams

  const createFromTemplate = async (template: AgentTeamInput) => {
    setBusy(true); setError(null)
    try {
      const { team } = await api.createAgentTeam(template)
      onTeamsChanged([team, ...teams])
      window.dispatchEvent(new CustomEvent('mew:agent-teams-changed'))
      onSelectTeam(team)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const saveEdit = async () => {
    if (!editing) return
    setBusy(true); setError(null)
    try {
      if (editing.id) {
        const { team } = await api.updateAgentTeam(editing.id, editing.draft)
        onTeamsChanged(teams.map(item => item.id === team.id ? team : item))
        window.dispatchEvent(new CustomEvent('mew:agent-teams-changed'))
        setEditing(null)
      } else {
        const { team } = await api.createAgentTeam(editing.draft)
        onTeamsChanged([team, ...teams])
        window.dispatchEvent(new CustomEvent('mew:agent-teams-changed'))
        setEditing(null)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const removeTeam = async (id: string) => {
    setBusy(true); setError(null)
    try {
      await api.deleteAgentTeam(id)
      onTeamsChanged(teams.filter(team => team.id !== id))
      window.dispatchEvent(new CustomEvent('mew:agent-teams-changed'))
      setDeleteTarget(null)
      if (editing?.id === id) setEditing(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const title = workspaceLabel ? `${workspaceLabel} · ${uiText('에이전트 팀')}` : uiText('에이전트 팀')

  return (
    <HoverTipLayer className="contents">
      <div
        data-agent-team-picker
        role="region"
        aria-label={title}
        onClick={event => {
          if (event.target === event.currentTarget) onClose()
        }}
        className="absolute inset-0 z-[1] flex flex-col items-center overflow-hidden p-2 md:p-3"
      >
        {editing ? (
          <div className="flex max-h-full w-full max-w-xl flex-col overflow-hidden rounded-xl border border-edge bg-surface/85 shadow-lg">
            <header className="flex h-10 shrink-0 items-center gap-2 border-b border-edge px-3">
              <button
                type="button"
                aria-label={uiText('목록으로')}
                data-tip={uiText('목록으로')}
                onClick={() => {
                  if (initialEditingTeam) onClose()
                  else { setEditing(null); setError(null) }
                }}
                className="flex size-7 items-center justify-center rounded-full text-ink-secondary hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
              >
                <ArrowLeft width={14} height={14} aria-hidden="true" />
              </button>
              <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">
                {editing.id ? uiText('에이전트 팀 편집') : uiText('새 에이전트 팀')}
              </h2>
              <button
                type="button"
                aria-label={uiText('닫기')}
                data-tip={uiText('닫기')}
                onClick={onClose}
                className={roundButton}
              >
                <Xmark width={14} height={14} aria-hidden="true" />
              </button>
            </header>
            <AgentTeamEditor
              draft={editing.draft}
              isNew={editing.id === null}
              busy={busy}
              error={error}
              onChange={draft => setEditing({ ...editing, draft })}
              onSave={() => void saveEdit()}
              onCancel={() => {
                if (initialEditingTeam) onClose()
                else { setEditing(null); setError(null) }
              }}
              onDelete={editing.id ? () => {
                const target = teams.find(item => item.id === editing.id)
                if (target) setDeleteTarget(target)
              } : undefined}
            />
          </div>
        ) : (
          <div className="flex max-h-full w-full max-w-xl flex-col gap-2">
            {/* Borderless panel-popup header directly over the blurred canvas */}
            <header className="flex h-9 shrink-0 items-center gap-1.5 px-1">
              <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{title}</h2>
              <button
                type="button"
                data-team-create-button
                disabled={busy}
                onClick={() => { setError(null); setEditing({ id: null, draft: emptyTeamDraft('coordinator') }) }}
                aria-label={uiText('새 팀')}
                data-tip={uiText('새 팀 만들기')}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-accent px-2.5 text-xs font-medium text-ink-on-accent hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40"
              >
                <Plus width={14} height={14} aria-hidden="true" />
                <span>{uiText('새 팀')}</span>
              </button>
              {onOpenSettings && (
                <button
                  type="button"
                  data-team-manage-settings
                  aria-label={uiText('에이전트 설정에서 팀 관리')}
                  data-tip={uiText('에이전트 설정에서 팀 관리')}
                  onClick={() => { onClose(); onOpenSettings() }}
                  className={roundButton}
                >
                  <Settings width={14} height={14} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                aria-label={uiText('닫기')}
                data-tip={uiText('닫기')}
                onClick={onClose}
                className={roundButton}
              >
                <Xmark width={14} height={14} aria-hidden="true" />
              </button>
            </header>

            {teams.length >= 4 && (
              <div className="shrink-0">
                <SettingsSearch
                  inputRef={searchRef}
                  label={uiText('에이전트 팀 검색')}
                  placeholder={uiText('팀 이름·역할 검색')}
                  value={search}
                  onChange={setSearch}
                />
              </div>
            )}

            {error && <p role="alert" className="shrink-0 rounded border border-danger/40 bg-surface/90 px-3 py-1.5 text-xs text-danger">{error}</p>}

            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain pb-2">
              {loading && teams.length === 0 ? (
                <p role="status" className="py-8 text-center text-xs text-ink-muted">{uiText('팀 목록을 불러오는 중…')}</p>
              ) : filtered.length > 0 ? (
                <ul data-agent-team-list className="space-y-1.5">
                  {filtered.map(team => (
                    <li key={team.id} className="relative">
                      <div
                        role="button"
                        tabIndex={0}
                        data-agent-team-option={team.id}
                        onClick={() => onSelectTeam(team)}
                        onKeyDown={event => {
                          if (event.target !== event.currentTarget) return
                          if (event.key !== 'Enter' && event.key !== ' ') return
                          event.preventDefault()
                          onSelectTeam(team)
                        }}
                        className="group flex w-full cursor-pointer items-start gap-2.5 rounded-lg border border-edge bg-surface/75 p-2.5 text-left transition-colors hover:border-edge-bright hover:bg-surface-raised/65 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                      >
                        <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent">
                          <AgentTeamGlyph icon={team.icon} size={18} />
                        </span>
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          <div className="flex items-center gap-1.5">
                            <span className="min-w-0 truncate text-xs font-semibold text-ink">{team.name}</span>
                            <span className="shrink-0 rounded bg-surface-raised px-1.5 py-0.5 text-[10px] text-ink-secondary">
                              {team.mode === 'pipeline' ? uiText('순차') : uiText('동적')}
                            </span>
                          </div>
                          {team.role && (
                            <p className="line-clamp-1 text-[11px] text-ink-secondary">{team.role}</p>
                          )}
                          <TeamTopologyPills team={team} />
                        </div>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            aria-label={uiText('{p0} 편집', { p0: team.name })}
                            data-tip={uiText('편집')}
                            onClick={event => {
                              event.stopPropagation()
                              setError(null)
                              setEditing({ id: team.id, draft: teamToDraft(team) })
                            }}
                            className="flex size-7 items-center justify-center rounded-md text-ink-secondary hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
                          >
                            <EditPencil width={14} height={14} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : query ? (
                <p className="py-8 text-center text-xs text-ink-muted">{uiText('검색 결과가 없습니다')}</p>
              ) : (
                <div className="space-y-3 rounded-xl border border-edge bg-surface/75 p-4 text-center">
                  <p className="text-xs text-ink-secondary">{uiText('저장된 에이전트 팀이 없습니다')}</p>
                  <div className="grid grid-cols-1 gap-1.5 text-left sm:grid-cols-2">
                    {templates.map(template => (
                      <button
                        key={template.name}
                        type="button"
                        disabled={busy}
                        data-team-template={template.mode}
                        onClick={() => void createFromTemplate(template)}
                        className="flex items-start gap-2.5 rounded-lg border border-dashed border-edge-strong bg-surface-deep/50 p-2.5 transition-colors hover:border-edge-bright hover:bg-ink/5 disabled:opacity-40 dark:bg-surface/50"
                      >
                        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent">
                          <AgentTeamGlyph icon={template.icon} size={16} />
                        </span>
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-medium text-ink">{template.name}</span>
                            <span className="shrink-0 rounded bg-surface-raised px-1.5 py-0.5 text-[10px] text-ink-secondary">
                              {template.mode === 'pipeline' ? uiText('순차') : uiText('동적')}
                            </span>
                          </span>
                          <span className="line-clamp-2 text-[11px] text-ink-muted">
                            {template.mode === 'pipeline'
                              ? uiText('설계(승인 대기) → 구현 → 리뷰')
                              : uiText('리더가 조사·구현·검증 워커에 동적 분배')}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {deleteTarget && (
          <ConfirmDialog
            message={uiText('{p0} 팀을 삭제할까요?', { p0: deleteTarget.name })}
            confirmLabel={uiText('삭제')}
            danger
            onCancel={() => setDeleteTarget(null)}
            onConfirm={() => void removeTeam(deleteTarget.id)}
          />
        )}
      </div>
    </HoverTipLayer>
  )
}

/** Standalone popup for inspecting legacy/headless team runs that do not belong to a session tab. */
export function AgentTeamRunPopup({
  run,
  onUpdated,
  onOpenWorktreeSlot,
  onOpenFile,
  onClose,
}: {
  run: AgentTeamRun
  onUpdated: (next: AgentTeamRun) => void
  onOpenWorktreeSlot?: (slotId: string) => void
  onOpenFile?: OpenWorkspaceFile
  onClose: () => void
}) {
  useUiLocale()
  const api = useWorkspaceApi()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (run.state !== 'running') return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [run.state])
  const bubbleState = teamRunBubbleState(run.state)
  const durationMs = run.finishedAt != null ? Math.max(0, run.finishedAt - run.startedAt) : Math.max(0, now - run.startedAt)

  const handleCancel = async () => {
    setBusy(true); setError(null)
    try {
      const { run: next } = await api.cancelAgentTeamRun(run.runId)
      onUpdated(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <HoverTipLayer className="contents">
      <div
        data-agent-team-run-popup={run.runId}
        role="region"
        aria-label={run.teamName}
        className="absolute inset-x-2 top-2 z-[1] mx-auto flex max-h-[calc(100%-1rem)] max-w-2xl flex-col overflow-hidden rounded-xl border border-edge-bright bg-surface/90 shadow-xl"
      >
        <header className="flex h-10 shrink-0 items-center gap-1.5 border-b border-edge px-3">
          <span className="flex size-5 shrink-0 items-center justify-center rounded bg-accent/12 text-accent">
            <AgentTeamGlyph icon={run.teamIcon} size={13} />
          </span>
          <h2 className="min-w-0 flex-1 truncate text-xs font-semibold text-ink">{run.teamName}</h2>
          <span role="status" className="inline-flex shrink-0 items-center gap-1.5 rounded bg-surface-raised px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary">
            <span className={`size-1.5 rounded-full ${BUBBLE_DOT[bubbleState]}`} aria-hidden="true" />
            {BUBBLE_LABEL[bubbleState]}
          </span>
          {run.landing && <span role="status" data-team-landing={run.landing.phase} className="shrink-0 text-[11px] text-ink-secondary">{landingLabel(run.landing)}</span>}
          {run.slotId && run.landing?.phase !== 'integrated' && onOpenWorktreeSlot && (
            <button
              type="button"
              onClick={() => onOpenWorktreeSlot(run.slotId!)}
              className="inline-flex h-6 shrink-0 items-center gap-1 rounded border border-edge px-2 text-[11px] text-ink hover:bg-surface-raised"
            >
              <GitBranch width={12} height={12} aria-hidden="true" />
              <span>{uiText('워크트리 검토')}</span>
            </button>
          )}
          {(run.state === 'running' || run.state === 'waiting_approval') && (
            <button
              type="button"
              data-team-cancel-button
              disabled={busy}
              onClick={() => void handleCancel()}
              className="h-6 shrink-0 rounded border border-danger/40 px-2 text-[11px] font-medium text-danger hover:bg-danger/10 disabled:opacity-40"
            >{uiText('중단')}</button>
          )}
          <button
            type="button"
            aria-label={uiText('닫기')}
            data-tip={uiText('닫기')}
            onClick={onClose}
            className={roundButton}
          >
            <Xmark width={14} height={14} aria-hidden="true" />
          </button>
        </header>

        {error && <p role="alert" className="border-b border-edge bg-danger/8 px-3 py-1.5 text-xs text-danger">{error}</p>}

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-sm">
          <div className="ml-3 rounded-lg rounded-tr-none bg-surface-raised px-3 py-2 text-ink">
            <p className="whitespace-pre-wrap break-words">{run.task}</p>
          </div>
          <div className="rounded-lg rounded-tl-none border border-edge bg-surface/75 p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] text-ink-muted">
              <span className={`size-1.5 rounded-full ${BUBBLE_DOT[bubbleState]}`} aria-hidden="true" />
              <span className="font-medium text-ink-secondary">{teamRunHeadline(run)}</span>
              <span className="tabular-nums">· {formatDuration(durationMs)}</span>
              <span className="ml-auto tabular-nums">{formatTurnTimestamp(run.finishedAt ?? run.startedAt)}</span>
            </div>
            <AgentTeamRunDetails
              run={run}
              now={now}
              onUpdated={onUpdated}
              onOpenFile={onOpenFile}
              onOpenWorktreeSlot={onOpenWorktreeSlot}
            />
            {run.finalSummary && (
              <div className="flex justify-end pt-1">
                <CopyButton text={run.finalSummary} label={uiText('이 답변 복사')} className="size-7" />
              </div>
            )}
          </div>
        </div>
      </div>
    </HoverTipLayer>
  )
}

export type { ReactNode }
