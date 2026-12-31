import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, CheckCircle, NavArrowRight, Page, WarningCircle } from 'iconoir-react'
import { DialogFrame, HoverTipLayer } from '@mew/ui'
import { useUiLocale } from '@mew/ui/i18n'
import { getUiLocale, uiText, type UiLocale } from '@mew/ui/i18n-core'
import { useWorkspaceApi } from '../api/workspace-api-context'
import type { AgentChoice } from '../../shared/agent-choice'
import { gitAiCommitActive, type GitAiCommitJob } from '../../shared/git-ai-commit'
import { useAgentChoiceCatalog } from '../hooks/use-agent-choice-catalog'
import { foldEvents, type AgentEvent } from '../utils/agentFold'
import { splitTurnChildren } from '../utils/agent-turn-parts'
import { renderMarkdown } from '../utils/agentMarkdown'
import { refreshAgentRuntimes } from '../utils/agentPickerCache'
import { preferredRuntime } from '../utils/agent-runtime-options'
import { uuid } from '../utils/uuid'
import { AgentComposerChoiceBar } from './agent-composer-choice'
import { AgentWorkDetails } from './agent-work-details'
import { runtimeOf } from './agentRuntimes'
import { PanelCloseButton } from './panel-close-button'

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return minutes > 0 ? uiText('{m}분 {s}초', { m: minutes, s: seconds }) : uiText('{s}초', { s: seconds })
}

function splitPath(file: string): { name: string; dir: string } {
  const index = file.lastIndexOf('/')
  return index < 0 ? { name: file, dir: '' } : { name: file.slice(index + 1), dir: file.slice(0, index + 1) }
}

function statusMeta(job: GitAiCommitJob, active: boolean, stopping: boolean): { text: string; dot: string } {
  if (active) {
    if (stopping) return { text: uiText('중단 중…'), dot: 'bg-warning' }
    if (job.phase === '모델 설정') return { text: uiText('모델 설정 중…'), dot: 'bg-accent animate-pulse motion-reduce:animate-none' }
    if (job.phase === '커밋 실행') return { text: uiText('커밋 실행 중…'), dot: 'bg-accent animate-pulse motion-reduce:animate-none' }
    return { text: uiText('에이전트 준비 중…'), dot: 'bg-accent animate-pulse motion-reduce:animate-none' }
  }
  if (job.state === 'completed') return { text: uiText('자동 커밋 완료'), dot: 'bg-success' }
  if (job.state === 'cancelled') return { text: uiText('작업 중단됨'), dot: 'bg-ink-muted' }
  if (job.state === 'review') return { text: uiText('이전 버전의 검토 작업'), dot: 'bg-ink-muted' }
  return { text: uiText('자동 커밋 실패'), dot: 'bg-danger' }
}

function GitAiCommitHistoryItem({ job, expanded, onToggle, locale, workspace, resourceUrl }: {
  job: GitAiCommitJob
  expanded: boolean
  onToggle: () => void
  locale: UiLocale
  workspace: string | null
  resourceUrl: (path: string) => string
}) {
  const status = statusMeta(job, false, false)
  const runtime = job.runtime ? runtimeOf(job.runtime) : null
  const commits = job.result?.commits ?? []
  const skipped = job.result?.skipped ?? []
  const summary = commits[0]?.title || `${job.agentName} · ${status.text}`
  const elapsedMs = job.finishedAt ? Math.max(0, job.finishedAt - job.startedAt) : null

  const answerHtml = useMemo(() => {
    if (!expanded || !job.events?.length) return null
    const items = foldEvents(job.events as AgentEvent[], locale)
    const turn = items.find(item => item.kind === 'turn')
    if (!turn || turn.kind !== 'turn') return null
    const { answers } = splitTurnChildren(turn.children)
    const text = answers.map(child => child.text).join('\n\n').trim()
    if (!text) return null
    return { __html: renderMarkdown(text, locale, 'hidden', { workspacePath: workspace, resourceUrl }) }
  }, [expanded, job.events, locale, workspace, resourceUrl])

  return (
    <li>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        className="flex w-full cursor-pointer flex-col items-start gap-0.5 rounded-md px-2 py-1.5 text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      >
        <span className="flex w-full min-w-0 items-center gap-1.5">
          <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${status.dot}`} />
          {runtime && (
            <span aria-hidden="true" className="flex shrink-0 items-center text-ink-secondary">
              <runtime.Glyph />
            </span>
          )}
          <span className="min-w-0 flex-1 truncate text-xs text-ink">{summary}</span>
          {commits.length > 1 && (
            <span className="shrink-0 text-[10.5px] tabular-nums text-ink-muted">
              +{commits.length - 1}
            </span>
          )}
          <NavArrowRight
            width={13}
            height={13}
            aria-hidden="true"
            className={`shrink-0 text-ink-muted transition-transform ${expanded ? 'rotate-90' : ''}`}
          />
        </span>
        <span className="flex w-full min-w-0 items-center gap-1.5 pl-3 text-[11px] text-ink-muted">
          <span className="truncate">{job.agentName} · {status.text}</span>
          <span aria-hidden="true">·</span>
          <span className="shrink-0 tabular-nums">{new Date(job.startedAt).toLocaleString(getUiLocale())}</span>
        </span>
      </button>
      {expanded && (
        <div className="space-y-2 py-1.5 pl-5 pr-2 text-xs">
          {elapsedMs != null && (
            <p className="text-[11px] tabular-nums text-ink-muted">{formatElapsed(elapsedMs)}</p>
          )}
          {!!commits.length && (
            <div className="space-y-2">
              {commits.map(commit => (
                <div key={commit.hash} className="space-y-0.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="select-text min-w-0 flex-1 break-words text-xs font-medium text-ink">{commit.title}</p>
                    <span className="select-text shrink-0 font-mono text-[10.5px] text-ink-muted">
                      {commit.hash.slice(0, 7)}
                    </span>
                  </div>
                  {commit.description && (
                    <p className="select-text whitespace-pre-wrap break-words text-[11px] text-ink-secondary">{commit.description}</p>
                  )}
                  <details className="text-[11px] text-ink-muted">
                    <summary className="cursor-pointer hover:text-ink-secondary">{commit.files.length}{uiText('개 파일')}</summary>
                    <div className="mt-1 space-y-0.5 pl-2 font-mono">
                      {commit.files.map(file => <p key={file} className="select-text break-all text-ink-secondary">{file}</p>)}
                    </div>
                  </details>
                </div>
              ))}
            </div>
          )}
          {!!skipped.length && (
            <div className="space-y-0.5 text-[11px] text-ink-secondary">
              {skipped.map(item => (
                <p key={item.file} className="select-text break-words">{uiText('남김 ·')} {item.file}: {item.reason}</p>
              ))}
            </div>
          )}
          {job.error && (
            <p className="whitespace-pre-wrap break-words text-[11px] text-danger">
              {job.error}
            </p>
          )}
          {answerHtml && (
            <div
              className="select-text mew-agent-markdown prose prose-sm max-w-none break-words [overflow-wrap:anywhere] text-xs leading-relaxed text-ink dark:prose-invert prose-p:my-1 prose-ul:my-1 prose-li:my-0.5 prose-pre:whitespace-pre-wrap prose-pre:break-words prose-pre:bg-surface-deep prose-code:text-ink-secondary"
              dangerouslySetInnerHTML={answerHtml}
            />
          )}
        </div>
      )}
    </li>
  )
}

export function GitAiCommitDialog({ project, account = 'local', files, onStarted, onJobChange, onFinished, onClose }: {
  project: string
  account?: string
  files: string[]
  onStarted?: (job: GitAiCommitJob, workspace: string) => void
  onJobChange?: (job: GitAiCommitJob | null) => void
  onFinished: () => void
  onClose: () => void
}) {
  const { fetchWorkspace, fetchGitAiCommit, startGitAiCommit, stopGitAiCommit, fetchAgentTaskBindings, resourceUrl } = useWorkspaceApi()
  const locale = useUiLocale()
  const [workspace, setWorkspace] = useState<string | null>(null)
  const [job, setJob] = useState<GitAiCommitJob | null>(null)
  const [history, setHistory] = useState<GitAiCommitJob[]>([])
  const [historyOpen, setHistoryOpen] = useState(false)
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null)
  const [selected, setSelected] = useState<AgentChoice | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [now, setNow] = useState(Date.now)
  const alive = useRef(true)
  const selectionTouched = useRef(false)
  const retryId = useRef<string | null>(null)
  const notified = useRef('')
  const onFinishedRef = useRef(onFinished)
  onFinishedRef.current = onFinished
  const onJobChangeRef = useRef(onJobChange)
  onJobChangeRef.current = onJobChange
  const onStartedRef = useRef(onStarted)
  onStartedRef.current = onStarted

  const active = gitAiCommitActive(job)
  const catalog = useAgentChoiceCatalog(selected, { resolveDefaults: true })

  useEffect(() => {
    if (!loading) onJobChangeRef.current?.(job)
  }, [job, loading])

  useEffect(() => {
    if (!job || active || job.state === 'review' || notified.current === job.id) return
    notified.current = job.id
    onFinishedRef.current()
  }, [job, active])

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  useEffect(() => {
    let disposed = false
    void Promise.all([
      fetchAgentTaskBindings().catch(() => null),
      refreshAgentRuntimes().catch(() => null),
    ]).then(([bindingsResult, statuses]) => {
      if (disposed || selectionTouched.current) return
      if (bindingsResult?.bindings?.gitCommit) {
        setSelected(bindingsResult.bindings.gitCommit)
        return
      }
      if (Array.isArray(statuses)) {
        const fallback = preferredRuntime(statuses)
        if (fallback) setSelected({ runtime: fallback, modelId: '' })
      }
    })
    return () => { disposed = true }
  }, [fetchAgentTaskBindings])

  useEffect(() => {
    let disposed = false
    setLoading(true)
    setError(null)
    void fetchWorkspace().then(async info => {
      const result = await fetchGitAiCommit(project, info.path)
      if (disposed) return
      setWorkspace(info.path)
      setJob(result.job)
      if (Array.isArray(result.history)) setHistory(result.history)
    }).catch(err => {
      if (!disposed) setError(err instanceof Error ? err.message : String(err))
    }).finally(() => {
      if (!disposed) setLoading(false)
    })
    return () => { disposed = true }
  }, [project, reload, fetchWorkspace, fetchGitAiCommit])

  useEffect(() => {
    if (!active || !workspace) return
    let disposed = false
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const result = await fetchGitAiCommit(project, workspace)
        if (!disposed) {
          setJob(result.job)
          if (Array.isArray(result.history)) setHistory(result.history)
          setError(null)
        }
      } catch (err) {
        if (!disposed) setError(err instanceof Error ? err.message : String(err))
      }
      if (!disposed) timer = setTimeout(poll, 350)
    }
    timer = setTimeout(poll, 250)
    return () => { disposed = true; clearTimeout(timer) }
  }, [active, project, workspace, fetchGitAiCommit])

  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])

  const choose = (next: AgentChoice) => {
    selectionTouched.current = true
    setSelected(next)
    retryId.current = null
  }

  const startCommit = async () => {
    if (!workspace || !selected || busy || active || !files.length) return
    setBusy(true)
    setStopping(false)
    setError(null)
    setDetailsOpen(false)
    retryId.current ??= uuid()
    try {
      const result = await startGitAiCommit(project, workspace, retryId.current, selected, files)
      if (alive.current) {
        retryId.current = null
        if (onStartedRef.current) {
          onStartedRef.current(result.job, workspace)
        } else {
          setJob(result.job)
          setNow(Date.now())
        }
      }
    } catch (err) {
      if (alive.current) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  const stopCommit = async () => {
    if (!workspace || !job || stopping) return
    setStopping(true)
    try {
      await stopGitAiCommit(project, workspace, job.id)
    } catch (err) {
      if (alive.current) {
        setError(err instanceof Error ? err.message : String(err))
        setStopping(false)
      }
    }
  }

  const jobEvents = job?.events
  const turnView = useMemo(() => {
    if (!jobEvents?.length) return null
    const items = foldEvents(jobEvents as AgentEvent[], locale)
    const turn = items.find(item => item.kind === 'turn')
    if (!turn || turn.kind !== 'turn') return null
    const { details, answers } = splitTurnChildren(turn.children)
    const answerText = answers.map(child => child.text).join('\n\n').trim()
    return {
      details,
      plan: turn.plan,
      hasWork: details.length > 0 || (turn.plan?.length ?? 0) > 0,
      answerText,
    }
  }, [jobEvents, locale])

  const answerText = turnView?.answerText
  const answerHtml = useMemo(() => {
    if (!answerText) return null
    return { __html: renderMarkdown(answerText, locale, 'hidden', { workspacePath: workspace, resourceUrl }) }
  }, [answerText, locale, workspace, resourceUrl])

  const previousJobs = useMemo(
    () => history.filter(item => item.id !== job?.id),
    [history, job?.id],
  )
  const fileCount = active ? (job?.files?.length ?? files.length) : files.length
  const status = job ? statusMeta(job, active, stopping) : null
  const jobRuntime = job?.runtime ? runtimeOf(job.runtime) : null
  const elapsedMs = job ? Math.max(0, (active ? now : (job.finishedAt ?? now)) - job.startedAt) : null
  const canStart = !loading && !busy && !!workspace && !!selected && files.length > 0
  const hasLegacyOutput = !!job && !job.events?.length && !!job.output.trim()

  return (
    <DialogFrame labelledBy="git-ai-title" onClose={onClose} className="flex max-h-[85dvh] max-w-lg flex-col text-ink">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-edge px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2 id="git-ai-title" className="truncate text-sm font-semibold">{uiText('AI 자동 커밋')}</h2>
          <span className="shrink-0 rounded-full bg-surface-raised px-2 py-0.5 text-[11px] font-medium tabular-nums text-ink-secondary">
            {fileCount}{uiText('개 파일')}
          </span>
        </div>
        <PanelCloseButton aria-label={uiText('닫기')} onClick={onClose} />
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {loading ? (
          <div role="status" className="flex items-center gap-2 py-6 text-xs text-ink-secondary">
            <span aria-hidden="true" className="agent-work-spinner" />
            <span>{uiText('커밋 작업을 확인하는 중…')}</span>
          </div>
        ) : (
          <>
            {error && (
              <div role="alert" className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-xs text-danger">
                <WarningCircle width={14} height={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <p className="whitespace-pre-wrap break-words">{error}</p>
                  {!workspace && (
                    <button type="button" onClick={() => setReload(value => value + 1)}
                      className="rounded border border-edge-strong bg-surface px-2.5 py-1 text-xs text-ink hover:bg-surface-hover">
                      {uiText('다시 시도')}
                    </button>
                  )}
                </div>
              </div>
            )}

            {job ? (
              <section className="space-y-2.5" aria-label={uiText('커밋 작업')}>
                <div className="rounded-lg border border-edge bg-surface">
                  <div className="flex items-center gap-2 border-b border-edge px-2.5 py-2">
                    <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${status!.dot}`} />
                    {jobRuntime && (
                      <span aria-hidden="true" className="flex shrink-0 items-center text-ink-secondary">
                        <jobRuntime.Glyph />
                      </span>
                    )}
                    <div role="status" className="min-w-0 flex-1 truncate text-xs font-medium text-ink">
                      {job.agentName} · {status!.text}
                    </div>
                    {elapsedMs != null && (
                      <span className="shrink-0 text-[11px] tabular-nums text-ink-muted">
                        {formatElapsed(elapsedMs)}
                      </span>
                    )}
                  </div>

                  <div className="space-y-2.5 p-2.5">
                    {turnView?.hasWork ? (
                      <AgentWorkDetails
                        details={turnView.details}
                        plan={turnView.plan}
                        deferred={false}
                        detailsOpen={detailsOpen}
                        running={active}
                        project={project}
                        workspacePath={workspace}
                        onToggle={() => setDetailsOpen(open => !open)}
                        onRetry={() => {}}
                      />
                    ) : active ? (
                      <div className="flex items-center gap-2 rounded-md bg-surface-deep/60 px-2.5 py-2 text-xs text-ink-secondary">
                        <span aria-hidden="true" className="agent-work-spinner" />
                        <span>{uiText('/commit 스킬로 변경사항을 확인하고 있습니다…')}</span>
                      </div>
                    ) : null}

                    {answerHtml && (
                      <div
                        data-git-ai-answer
                        className="select-text mew-agent-markdown prose prose-sm max-w-none break-words [overflow-wrap:anywhere] text-xs leading-relaxed text-ink dark:prose-invert prose-p:my-1.5 prose-ul:my-1.5 prose-li:my-0.5 prose-pre:whitespace-pre-wrap prose-pre:break-words prose-pre:bg-surface-deep prose-code:text-ink-secondary"
                        dangerouslySetInnerHTML={answerHtml}
                      />
                    )}

                    {job.error && (
                      <p role="alert" className="whitespace-pre-wrap break-words rounded-md border border-danger/30 bg-danger/5 px-2.5 py-2 text-xs text-danger">
                        {job.error}
                      </p>
                    )}

                    {job.state === 'review' && (
                      <p className="text-xs text-ink-secondary">
                        {uiText('이전 버전에서 생성된 검토 대기 작업입니다. 아래에서 새로 실행하세요.')}
                      </p>
                    )}

                    {hasLegacyOutput && (
                      <details className="text-xs text-ink-secondary">
                        <summary className="cursor-pointer py-1 hover:text-ink">{uiText('진행 로그')}</summary>
                        <pre className="mt-1 max-h-48 select-text overflow-auto whitespace-pre-wrap break-words rounded bg-surface-deep p-2.5 font-mono text-[11px]">{job.output}</pre>
                      </details>
                    )}
                  </div>
                </div>

                {!!job.result?.commits?.length && (
                  <div className="overflow-hidden rounded-lg border border-edge bg-surface">
                    <div className="flex items-center gap-1.5 border-b border-edge bg-surface-deep/50 px-2.5 py-1.5 text-[11px] font-medium text-ink-secondary">
                      <CheckCircle width={13} height={13} className="text-success" aria-hidden="true" />
                      <span>{uiText('생성된 커밋')} · {job.result.commits.length}</span>
                    </div>
                    <div className="divide-y divide-edge">
                      {job.result.commits.map(commit => (
                        <div key={commit.hash} className="space-y-1 px-2.5 py-2">
                          <div className="flex items-baseline justify-between gap-2">
                            <p className="select-text min-w-0 flex-1 break-words text-xs font-medium text-ink">{commit.title}</p>
                            <span className="select-text shrink-0 rounded bg-surface-raised px-1.5 py-0.5 font-mono text-[10.5px] text-ink-muted">
                              {commit.hash.slice(0, 7)}
                            </span>
                          </div>
                          {commit.description && (
                            <p className="select-text whitespace-pre-wrap break-words text-[11px] text-ink-secondary">{commit.description}</p>
                          )}
                          <details className="text-[11px] text-ink-muted">
                            <summary className="cursor-pointer hover:text-ink-secondary">{commit.files.length}{uiText('개 파일')}</summary>
                            <div className="mt-1 space-y-0.5 pl-2 font-mono">
                              {commit.files.map(file => <p key={file} className="select-text break-all text-ink-secondary">{file}</p>)}
                            </div>
                          </details>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {!!job.result?.skipped?.length && (
                  <div className="space-y-1 rounded-lg border border-edge bg-surface-deep/40 px-2.5 py-2 text-xs text-ink-secondary">
                    {job.result.skipped.map(item => (
                      <p key={item.file} className="select-text break-words">{uiText('남김 ·')} {item.file}: {item.reason}</p>
                    ))}
                  </div>
                )}

                <p className="text-[11px] text-ink-muted">
                  {uiText('{time} 시작', { time: new Date(job.startedAt).toLocaleString(getUiLocale()) })}
                </p>
              </section>
            ) : (
              <div className="space-y-2">
                {files.length > 0 ? (
                  <ul aria-label={uiText('선택한 파일')} className="max-h-56 space-y-0.5 overflow-y-auto">
                    {files.map(file => {
                      const { name, dir } = splitPath(file)
                      return (
                        <li key={file} className="flex items-center gap-2 rounded-md px-2 py-1 text-xs">
                          <Page width={13} height={13} className="shrink-0 text-ink-muted" aria-hidden="true" />
                          <span className="truncate font-medium text-ink">{name}</span>
                          {dir && <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink-muted">{dir}</span>}
                        </li>
                      )
                    })}
                  </ul>
                ) : (
                  <p className="rounded-lg border border-dashed border-edge px-3 py-6 text-center text-xs text-ink-muted">
                    {uiText('커밋할 파일을 선택하세요.')}
                  </p>
                )}
                <p className="text-xs text-ink-secondary">
                  {uiText('선택한 파일에 /commit 스킬을 바로 실행해 작업 단위로 커밋합니다.')}
                </p>
              </div>
            )}

            {previousJobs.length > 0 && (
              <section aria-label={uiText('이전 작업 히스토리')} className="space-y-1">
                <button
                  type="button"
                  aria-expanded={historyOpen}
                  onClick={() => setHistoryOpen(open => !open)}
                  className="flex w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-xs font-medium text-ink-secondary hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                >
                  <NavArrowRight
                    width={14}
                    height={14}
                    aria-hidden="true"
                    className={`shrink-0 transition-transform ${historyOpen ? 'rotate-90' : ''}`}
                  />
                  <span className="min-w-0 flex-1 truncate">{uiText('이전 작업 히스토리')}</span>
                  <span className="shrink-0 text-[11px] tabular-nums text-ink-muted">
                    {previousJobs.length}
                  </span>
                </button>
                {historyOpen && (
                  <ul className="space-y-0.5">
                    {previousJobs.map(item => (
                      <GitAiCommitHistoryItem
                        key={item.id}
                        job={item}
                        expanded={expandedHistoryId === item.id}
                        onToggle={() => setExpandedHistoryId(id => id === item.id ? null : item.id)}
                        locale={locale}
                        workspace={workspace}
                        resourceUrl={resourceUrl}
                      />
                    ))}
                  </ul>
                )}
              </section>
            )}
          </>
        )}
      </div>

      {!active && catalog.catalog?.failed && (
        <div role="alert" className="flex items-center justify-between gap-2 border-t border-edge bg-danger/5 px-3 py-1.5 text-xs text-danger">
          <span>{uiText('모델 목록을 불러오지 못했습니다')}</span>
          <button type="button" disabled={busy} onClick={catalog.retry}
            className="shrink-0 rounded px-2 py-0.5 text-accent hover:bg-surface-raised disabled:opacity-40">
            {uiText('다시 시도')}
          </button>
        </div>
      )}

      <div className="shrink-0 border-t border-edge bg-surface-deep/60 px-2.5 py-2">
        {active ? (
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-[11px] text-ink-muted">
              {uiText('창을 닫아도 커밋 작업은 계속됩니다.')}
            </span>
            <button type="button" disabled={stopping} onClick={() => void stopCommit()}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-danger/40 px-3 text-xs font-medium text-danger hover:bg-danger/10 focus-visible:outline-2 focus-visible:outline-danger disabled:opacity-40">
              <span aria-hidden="true" className="size-2 rounded-[1px] bg-current" />
              <span>{stopping ? uiText('중단 중…') : uiText('작업 중단')}</span>
            </button>
          </div>
        ) : (
          <HoverTipLayer className="flex items-center gap-2">
            <AgentComposerChoiceBar
              label={uiText('AI 커밋')}
              account={account}
              value={selected}
              catalog={catalog}
              disabled={loading || busy}
              onChange={choose}
            />
            <button type="button" disabled={!canStart} onClick={() => void startCommit()}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-medium text-ink-on-accent hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-default disabled:opacity-40">
              <ArrowUp width={14} height={14} strokeWidth={2} aria-hidden="true" />
              <span>{busy ? uiText('실행 중…') : uiText('커밋 실행')}</span>
            </button>
          </HoverTipLayer>
        )}
      </div>
    </DialogFrame>
  )
}
