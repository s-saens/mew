import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Brain,
  Check,
  EditPencil,
  Globe,
  List,
  NavArrowRight,
  Page,
  Search,
  Terminal as TerminalIcon,
  Trash,
  Xmark,
} from 'iconoir-react'
import { uiText } from '@mew/ui/i18n-core'
import { useI18n } from '../i18n.tsx'
import type { InnerItem, PlanEntry, ToolEntry } from '../utils/agentFold.ts'
import {
  formatToolRow,
  summarizeWorkDetails,
  summaryBreakdownParts,
  type NormalizedToolKind,
} from '../utils/agent-tool-format.ts'

type OpenWorkspaceFile = (project: string, path: string, line: number | null) => void

function statusLabel(status: string): string {
  if (status === 'pending') return uiText('대기')
  if (status === 'in_progress') return uiText('실행 중')
  if (status === 'completed') return uiText('완료')
  if (status === 'failed') return uiText('실패')
  if (status === 'cancelled') return uiText('중단됨')
  return status
}

function isToolActive(status: string): boolean {
  return status === 'pending' || status === 'in_progress'
}

function hasTextSelection(): boolean {
  return !!window.getSelection()?.toString()
}

function ToolKindIcon({ kind, className }: { kind: NormalizedToolKind; className: string }) {
  if (kind === 'read') return <Page aria-hidden="true" className={className} />
  if (kind === 'search') return <Search aria-hidden="true" className={className} />
  if (kind === 'edit' || kind === 'move') return <EditPencil aria-hidden="true" className={className} />
  if (kind === 'delete') return <Trash aria-hidden="true" className={className} />
  if (kind === 'execute') return <TerminalIcon aria-hidden="true" className={className} />
  if (kind === 'fetch') return <Globe aria-hidden="true" className={className} />
  if (kind === 'think') return <Brain aria-hidden="true" className={className} />
  return <span aria-hidden="true" className="inline-block size-1.5 rounded-full bg-current" />
}

function ProgressTrack({ done, total }: { done: number; total: number }) {
  const percent = Math.round((done / total) * 100)
  return (
    <div
      role="progressbar"
      aria-label={uiText('작업 진행')}
      aria-valuenow={percent}
      className="h-0.5 overflow-hidden rounded-full bg-edge"
    >
      <div
        className="h-full rounded-full bg-accent transition-[width] motion-reduce:transition-none"
        style={{ width: `${percent}%` }}
      />
    </div>
  )
}

function PlanChecklist({ entries, compact }: { entries: PlanEntry[]; compact: boolean }) {
  const visibleEntries = useMemo(() => {
    if (!compact || entries.length <= 4) return entries
    const activeIndex = entries.findIndex(entry => entry.status === 'in_progress')
    if (activeIndex < 0) return entries.slice(-4)
    const start = Math.max(0, Math.min(activeIndex - 1, entries.length - 4))
    return entries.slice(start, start + 4)
  }, [compact, entries])

  return (
    <div data-agent-work-plan className="space-y-1">
      <div className="flex items-center gap-2 text-[11px] font-medium text-ink-secondary">
        <List aria-hidden="true" className="size-3.5 shrink-0 text-ink-muted" />
        {uiText('작업 계획')}
      </div>
      <div className="space-y-1">
        {visibleEntries.map((entry, idx) => {
          const active = entry.status === 'in_progress'
          const completed = entry.status === 'completed'
          return (
            <div
              key={`${idx}:${entry.content}`}
              className={`flex items-start gap-2 rounded px-1 py-0.5 text-xs ${
                active ? 'bg-surface-raised' : ''
              }`}
            >
              {completed ? (
                <span
                  aria-hidden="true"
                  className="mt-0.5 inline-flex size-3.5 shrink-0 items-center justify-center text-success"
                >
                  <Check className="size-2.5" strokeWidth={2.5} />
                </span>
              ) : active ? (
                <span aria-hidden="true" className="mt-1 flex size-3.5 shrink-0 items-center justify-center">
                  <span className="size-1.5 rounded-full bg-accent" />
                </span>
              ) : (
                <span
                  aria-hidden="true"
                  className="mt-0.5 inline-flex size-3.5 shrink-0 items-center justify-center"
                >
                  <span className="size-2 rounded-full border border-edge-bright" />
                </span>
              )}
              <span
                className={`min-w-0 flex-1 break-words [overflow-wrap:anywhere] ${
                  active
                    ? 'font-medium text-ink-bright'
                    : completed
                      ? 'text-ink-muted line-through'
                      : 'text-ink-secondary'
                }`}
              >
                {entry.content}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function ToolRow({
  tool,
  project,
  workspacePath,
  onOpenFile,
  compact,
}: {
  tool: ToolEntry
  project: string
  workspacePath?: string | null
  onOpenFile?: OpenWorkspaceFile
  compact: boolean
}) {
  const formatted = formatToolRow(tool, workspacePath)
  const active = isToolActive(tool.status)
  const failed = tool.status === 'failed'

  return (
    <div className="flex min-w-0 items-start gap-2 py-1.5 text-xs">
      <ToolKindIcon
        kind={formatted.kind}
        className={`mt-0.5 size-3.5 shrink-0 ${failed ? 'text-danger' : 'text-ink-muted'}`}
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
          <span
            className={`select-text min-w-0 break-words [overflow-wrap:anywhere] ${
              formatted.mono ? 'font-mono text-[11px]' : ''
            } ${
              active
                ? 'font-normal text-ink-bright'
                : failed
                  ? 'text-danger'
                  : 'text-ink-secondary'
            } ${compact ? 'line-clamp-1' : ''}`}
          >
            {formatted.label}
          </span>

          {formatted.pathText && (
            formatted.openablePath && onOpenFile ? (
              <button
                type="button"
                title={formatted.fullPath}
                onClick={event => {
                  event.stopPropagation()
                  onOpenFile(project, formatted.openablePath!, tool.display?.line ?? null)
                }}
                className="agent-work-chip agent-work-chip-button max-w-full truncate text-ink-soft focus-visible:outline-2 focus-visible:outline-accent"
              >
                {formatted.pathText}
              </button>
            ) : (
              <span
                title={formatted.fullPath}
                className="agent-work-chip max-w-full truncate text-ink-muted"
              >
                {formatted.pathText}
              </span>
            )
          )}

          {formatted.query && (
            <span className="agent-work-chip max-w-full truncate text-ink-secondary">
              {formatted.query}
            </span>
          )}

          {formatted.diff && (
            <span className="inline-flex shrink-0 gap-1 font-mono text-[11px] tabular-nums">
              {formatted.diff.added > 0 && <span className="text-success">+{formatted.diff.added}</span>}
              {formatted.diff.removed > 0 && <span className="text-danger">-{formatted.diff.removed}</span>}
            </span>
          )}

          {formatted.exitCode != null && formatted.exitCode !== 0 && (
            <span className="shrink-0 font-mono text-[11px] tabular-nums text-danger">
              exit {formatted.exitCode}
            </span>
          )}
        </div>

        {!compact && formatted.command && (
          <div className="mt-1 flex items-center gap-1 truncate font-mono text-[11px] text-ink-muted">
            <span aria-hidden="true" className="text-accent/70">$</span>
            <span className="truncate">{formatted.command}</span>
          </div>
        )}
      </div>

      {compact ? (
        <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
          <span className="sr-only">{statusLabel(tool.status)}</span>
          {failed ? (
            <Xmark aria-hidden="true" className="size-3 text-danger" strokeWidth={2.2} />
          ) : active ? (
            <span aria-hidden="true" className="agent-work-spinner" />
          ) : (
            <Check aria-hidden="true" className="size-3 text-success/85" strokeWidth={2.2} />
          )}
        </span>
      ) : (
        <span
          className={`mt-0.5 inline-flex shrink-0 items-center gap-1 text-[10.5px] ${
            failed ? 'text-danger' : active ? 'text-accent-strong' : 'text-ink-muted'
          }`}
        >
          {active && <span aria-hidden="true" className="agent-work-spinner" />}
          <span>{statusLabel(tool.status)}</span>
        </span>
      )}
    </div>
  )
}

function TimelineToolList({
  tools,
  hiddenCount,
  project,
  workspacePath,
  onOpenFile,
  compact,
}: {
  tools: ToolEntry[]
  hiddenCount: number
  project: string
  workspacePath?: string | null
  onOpenFile?: OpenWorkspaceFile
  compact: boolean
}) {
  return (
    <div className="min-w-0 divide-y divide-edge">
      {hiddenCount > 0 && (
        <div className="pb-1.5 text-[11px] text-ink-muted">
          {uiText('이전 단계 {p0}', { p0: hiddenCount })}
        </div>
      )}
      {tools.map(tool => (
        <ToolRow
          key={tool.id}
          tool={tool}
          project={project}
          workspacePath={workspacePath}
          onOpenFile={onOpenFile}
          compact={compact}
        />
      ))}
    </div>
  )
}

export const AgentWorkDetails = memo(function AgentWorkDetails({
  details,
  plan,
  deferred,
  detailsOpen,
  running,
  workError,
  project,
  workspacePath,
  onToggle,
  onRetry,
  onOpenFile,
}: {
  details: InnerItem[]
  plan?: PlanEntry[]
  deferred: boolean
  detailsOpen: boolean
  running: boolean
  workError?: string
  project: string
  workspacePath?: string | null
  onToggle: () => void
  onRetry: () => void
  onOpenFile?: OpenWorkspaceFile
}) {
  const { t } = useI18n()
  const summary = useMemo(
    () => (deferred ? null : summarizeWorkDetails(details, plan)),
    [deferred, details, plan],
  )
  const breakdown = useMemo(
    () => (summary ? summaryBreakdownParts(summary) : []),
    [summary],
  )
  const isActivelyRunning = running && !deferred
  const showLiveFeed = isActivelyRunning && !detailsOpen && summary != null
    && (summary.totalTools > 0 || summary.thoughtCount > 0 || summary.planTotal > 0)

  const disclosure = useRef<HTMLDivElement>(null)
  const [keepDetails, setKeepDetails] = useState(detailsOpen)
  if (detailsOpen && !keepDetails) setKeepDetails(true)
  if (showLiveFeed && keepDetails) setKeepDetails(false)
  useLayoutEffect(() => {
    if (detailsOpen || !keepDetails) return
    const transitions = disclosure.current?.getAnimations() ?? []
    let cancelled = false
    void Promise.allSettled(transitions.map(animation => animation.finished)).then(() => {
      if (!cancelled) setKeepDetails(false)
    })
    return () => { cancelled = true }
  }, [detailsOpen, keepDetails])

  const progressText = summary?.progress ? `${summary.progress.done}/${summary.progress.total}` : null

  return (
    <div
      data-agent-work-details
      data-running={isActivelyRunning ? 'true' : undefined}
      className="min-w-0 rounded-lg border border-edge bg-surface"
    >
      <button
        type="button"
        aria-expanded={detailsOpen}
        aria-label={uiText('작업 상세')}
        onClick={onToggle}
        className="flex w-full min-w-0 items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
      >
        <NavArrowRight
          aria-hidden="true"
          className={`size-3 shrink-0 text-ink-muted transition-transform duration-150 motion-reduce:transition-none ${
            detailsOpen ? 'rotate-90' : ''
          }`}
        />
        <span className="shrink-0 font-medium text-ink">
          {uiText('작업 상세')}
        </span>
        {summary && !detailsOpen && (
          <span className="flex min-w-0 flex-1 items-center justify-end gap-1.5 text-[11px] text-ink-muted">
            {running && progressText ? (
              <span
                data-agent-work-progress
                className="shrink-0 tabular-nums text-ink-secondary"
              >
                {progressText}
              </span>
            ) : breakdown.length > 0 ? (
              <span className="min-w-0 truncate text-ink-secondary">
                {breakdown.join(' · ')}
              </span>
            ) : null}
            {summary.diff && (
              <span className="hidden shrink-0 gap-1 font-mono tabular-nums sm:inline-flex">
                {summary.diff.added > 0 && <span className="text-success">+{summary.diff.added}</span>}
                {summary.diff.removed > 0 && <span className="text-danger">-{summary.diff.removed}</span>}
              </span>
            )}
            {summary.failedTools > 0 && (
              <span className="shrink-0 text-danger">
                {uiText('실패 {p0}', { p0: summary.failedTools })}
              </span>
            )}
          </span>
        )}
      </button>

      {showLiveFeed && summary && (
        <div
          data-agent-work-live
          onClick={event => {
            if (event.target instanceof Element && event.target.closest('button, a')) return
            if (!hasTextSelection()) onToggle()
          }}
          className="cursor-pointer space-y-2 border-t border-edge px-2.5 py-2"
        >
          {summary.progress && <ProgressTrack {...summary.progress} />}
          {plan && plan.length > 0 && <PlanChecklist entries={plan} compact />}
          {summary.latestThought && (summary.latestIsThought || summary.liveTools.length === 0) && (
            <div className="flex items-start gap-2 text-xs text-ink-secondary">
              <Brain aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-ink-muted" />
              <span className="line-clamp-2 min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
                {summary.latestThought}
              </span>
            </div>
          )}
          {summary.liveTools.length > 0 && (
            <TimelineToolList
              tools={summary.liveTools}
              hiddenCount={summary.hiddenTools}
              project={project}
              workspacePath={workspacePath}
              onOpenFile={onOpenFile}
              compact
            />
          )}
        </div>
      )}

      <div ref={disclosure} className="agent-work-disclosure" inert={!detailsOpen}>
        <div className="min-h-0 overflow-clip">
          {(detailsOpen || keepDetails) && (
            <div
              data-agent-work-details-body
              onClick={event => {
                if (event.target instanceof Element && event.target.closest('button, a')) return
                if (!hasTextSelection()) onToggle()
              }}
              className="space-y-2 border-t border-edge px-2.5 py-2"
            >
              {deferred && (workError ? (
                <div data-agent-work-error className="flex items-center gap-2 text-xs text-ink-secondary">
                  <span>{t('history.contentLoadFailed')}</span>
                  <button
                    type="button"
                    onClick={onRetry}
                    className="agent-work-chip agent-work-chip-button shrink-0 text-ink focus-visible:outline-2 focus-visible:outline-ink"
                  >
                    {uiText('다시 시도')}
                  </button>
                </div>
              ) : (
                <div data-agent-work-loading role="status" className="flex items-center gap-2 text-xs text-ink-muted">
                  <span aria-hidden="true" className="agent-work-spinner" />
                  <span>{uiText('불러오는 중…')}</span>
                </div>
              ))}
              {!deferred && plan && plan.length > 0 && <PlanChecklist entries={plan} compact={false} />}
              {details.map(detail => detail.kind === 'agent' ? (
                <div
                  key={detail.key}
                  data-agent-work-note
                  className="select-text whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-xs text-ink"
                >
                  {detail.text}
                </div>
              ) : deferred ? null : detail.kind === 'thought' ? (
                <div
                  key={detail.key}
                  className="select-text border-l border-edge-bright pl-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-xs text-ink-secondary"
                >
                  {detail.text}
                </div>
              ) : detail.kind === 'tool_group' ? (
                <TimelineToolList
                  key={detail.key}
                  tools={detail.tools}
                  hiddenCount={0}
                  project={project}
                  workspacePath={workspacePath}
                  onOpenFile={onOpenFile}
                  compact={false}
                />
              ) : null)}
            </div>
          )}
        </div>
      </div>
    </div>
  )
})

export const AgentWorkProgress = memo(function AgentWorkProgress({
  details,
  plan,
}: {
  details: InnerItem[]
  plan?: PlanEntry[]
}) {
  const { progress } = useMemo(() => summarizeWorkDetails(details, plan), [details, plan])
  if (!progress) return null

  return (
    <span data-agent-collapsed-progress className="shrink-0 text-[11px] font-medium tabular-nums text-ink-soft">
      <span className="sr-only">{uiText('작업 진행')} </span>
      {progress.done}/{progress.total}
    </span>
  )
})
