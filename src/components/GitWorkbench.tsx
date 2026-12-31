import { useWorkspaceApi } from '../api/workspace-api-context'
import type { GitRemoteProgress } from '../../shared/git-remote-progress'
import { uiText } from '@mew/ui/i18n-core'
import { useUiLocale } from '@mew/ui/i18n'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { ActionMenu, ActionMenuItem, HoverTipLayer, useDialog } from '@mew/ui'
import { createPortal } from 'react-dom'
import { Copy, GitBranch, GitCherryPickCommit, Label, ArrowDown, ArrowUp, Check, GitCommit, Github, OpenNewWindow, NavArrowRight, Search, Trash, Undo, Xmark } from 'iconoir-react'
import { relativeCommitTime } from '../utils/git-time'
import { graphLayout, type GraphRow } from '../utils/git-graph'
import { graphBranchTargets, type GraphBranchTargets } from '../utils/git-graph-branches'

import { filterGitChanges } from '../utils/git-change-filter'
import { filterGitHistory } from '../utils/git-history-filter'
import { adjacentGitWorkbenchTab, DEFAULT_GIT_WORKBENCH_VIEW, type GitWorkbenchNavigation, type GitWorkbenchTab, type GitWorkbenchView } from '../utils/git-workbench-navigation'
import type { GitDiffTarget } from '../utils/git-diff-tabs'
import { GitCommitComposer } from './git-commit-composer'
import { GitPullRequests } from './git-pull-requests'
import { GitWorkbenchTabs } from './git-workbench-tabs'
import { GitChangesMenu } from './git-changes-menu'
import { GitBranchPicker } from './git-branch-picker'
import { GitBranchSwitchOverlay } from './git-branch-switch-overlay'
import { GitAiCommitDialog } from './git-ai-commit-dialog'
import { gitAiCommitActive, type GitAiCommitJob } from '../../shared/git-ai-commit'
import { GitActiveAgentsError, type GitActiveAgentsChallenge, type GitBranchRef, type GitChangedFile, type GitCommitAction, type GitCommitDetail, type GitLogEntry, type GitRepositoryInfo, type GitWorkingTreeDetail } from '../api/client'

const LANE_GAP = 10
const ROW_HEIGHT = 28
const GRAPH_COLORS = ['#5da9ff', '#f28b82', '#81c995', '#fdd663', '#c58af9', '#78d9ec', '#ff8bcb']

function GraphCell({ row, targets, width, disabled, onSelect, isolated = false }: { row: GraphRow; targets: GraphBranchTargets; width: number; disabled: boolean; onSelect: (branches: GitBranchRef[], x: number, y: number) => void; isolated?: boolean }) {
  useUiLocale()
  const x = (lane: number) => 8 + lane * LANE_GAP
  const mid = ROW_HEIGHT / 2
  const activate = (event: ReactMouseEvent<SVGElement> | ReactKeyboardEvent<SVGElement>, branches: GitBranchRef[]) => {
    event.stopPropagation()
    if (disabled) return
    const rect = event.currentTarget.getBoundingClientRect()
    onSelect(branches, 'clientX' in event && event.detail ? event.clientX : rect.left, 'clientY' in event && event.detail ? event.clientY : rect.bottom)
  }
  const interaction = (branches: GitBranchRef[]) => ({
    role: 'button', tabIndex: disabled ? -1 : 0, 'aria-disabled': disabled || undefined,
    'aria-label': uiText('브랜치 전환: {name}', { name: branches.map(branch => branch.name).join(', ') }),
    'data-tip': branches.map(branch => branch.name).join('\n'), 'data-graph-branch': true,
    className: `${disabled ? '' : 'cursor-pointer'} focus-visible:outline-2 focus-visible:outline-accent`,
    onClick: (event: ReactMouseEvent<SVGElement>) => activate(event, branches),
    onKeyDown: (event: ReactKeyboardEvent<SVGElement>) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(event, branches) } },
  })
  const incoming = `M ${x(row.lane)} 0 L ${x(row.lane)} ${mid}`
  const edgePath = (edge: GraphRow['edges'][number]) => `M ${x(edge.from)} ${edge.commit ? mid : 0} C ${x(edge.from)} ${mid}, ${x(edge.to)} ${mid}, ${x(edge.to)} ${ROW_HEIGHT}`
  return <svg width={width} height={ROW_HEIGHT} className="block shrink-0" aria-label={uiText('브랜치 그래프')}>
    {!isolated && row.incoming && <path d={incoming} stroke={GRAPH_COLORS[row.lane % GRAPH_COLORS.length]} strokeWidth="1.25" fill="none" />}
    {(isolated ? [] : row.edges).map((edge, index) => <path key={index} d={edgePath(edge)} stroke={GRAPH_COLORS[edge.from % GRAPH_COLORS.length]} strokeWidth="1.25" fill="none" />)}
    <circle cx={x(row.lane)} cy={mid} r="3" fill={GRAPH_COLORS[row.lane % GRAPH_COLORS.length]} stroke="var(--color-surface)" strokeWidth="1" />
    {!isolated && row.incoming && targets.node.length > 0 && <path d={incoming} stroke="transparent" strokeWidth="8" fill="none" {...interaction(targets.node)} />}
    {(isolated ? [] : row.edges).map((edge, index) => targets.edges[index].length > 0 && <path key={index} d={edgePath(edge)} stroke="transparent" strokeWidth="8" fill="none" {...interaction(targets.edges[index])} />)}
    {targets.node.length > 0 && <circle cx={x(row.lane)} cy={mid} r="5" fill="transparent" {...interaction(targets.node)} />}
  </svg>
}

function shortDate(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date)
}

function statusLabel(status: string): string {
  if (status === '??') return '?'
  const [index = ' ', working = ' '] = status
  if (index === ' ') return working
  if (working === ' ' || working === index) return index
  return `${index}${working}`
}

function statusColor(mark: string): string {
  switch (mark) {
    case 'A': case '?': return 'text-success-ink'
    case 'D': case 'U': return 'text-danger-ink'
    case 'M': case 'T': return 'text-warning-ink'
    case 'R': case 'C': return 'text-syntax-property'
    default: return 'text-ink-secondary'
  }
}

/** The floating commit card covers the end of the list, so rows are visible only down to its top edge. */
function visibleListBottom(scroll: HTMLElement) {
  return scroll.parentElement?.querySelector('[data-git-commit-input]')?.getBoundingClientRect().top ?? scroll.getBoundingClientRect().bottom
}

function ChangedFiles({ files, onOpen, compact = false, selected, onToggle, disabled, highlighted, onHighlight, onMenu }: {
  files: GitChangedFile[]; onOpen: (file: GitChangedFile) => void; compact?: boolean
  selected?: Set<string>; onToggle?: (path: string) => void; disabled?: boolean
  highlighted?: Set<string>; onHighlight?: (path: string, event: ReactMouseEvent) => void
  onMenu?: (path: string, x: number, y: number) => void
}) {
  useUiLocale()
  const selectionDrag = useRef<{ pointerId: number; startY: number; startX: number; startIndex: number; checked: boolean; dragging: boolean; y: number; visited: Set<string> } | null>(null)
  const suppressClick = useRef(false)
  const scrollFrame = useRef<number | null>(null)
  const selectAtPointer = useRef<(list: HTMLDivElement, y: number) => void>(() => {})
  const stopAutoScroll = () => {
    if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current)
    scrollFrame.current = null
  }
  useEffect(() => {
    selectionDrag.current = null
    stopAutoScroll()
    return stopAutoScroll
  }, [files, disabled])
  const selectRange = (index: number) => {
    const drag = selectionDrag.current
    if (!drag || !selected || !onToggle || disabled) return
    for (let i = Math.min(drag.startIndex, index); i <= Math.max(drag.startIndex, index); i++) {
      const path = files[i]?.path
      if (path === undefined || drag.visited.has(path)) continue
      drag.visited.add(path)
      if (selected.has(path) !== drag.checked) onToggle(path)
    }
  }
  useLayoutEffect(() => {
    selectAtPointer.current = (list, y) => {
      const scroll = list.closest<HTMLElement>('[data-git-scroll="changes"]')
      const viewport = scroll?.getBoundingClientRect()
      const visibleY = scroll && viewport ? Math.max(viewport.top, Math.min(visibleListBottom(scroll) - 1, y)) : y
      const rows = list.querySelectorAll<HTMLElement>('[data-git-selection-row]')
      let index = 0
      rows.forEach((row, i) => {
        if (visibleY >= row.getBoundingClientRect().top) index = i
      })
      selectRange(index)
    }
  })
  const startAutoScroll = (list: HTMLDivElement) => {
    if (scrollFrame.current !== null) return
    const scroll = list.closest<HTMLElement>('[data-git-scroll="changes"]')
    if (!scroll) return
    let previousTime: number | null = null
    const tick = (time: number) => {
      scrollFrame.current = null
      const drag = selectionDrag.current
      if (!drag?.dragging) return
      const { top } = scroll.getBoundingClientRect(), bottom = visibleListBottom(scroll)
      const edge = Math.min(40, (bottom - top) / 3)
      if (edge <= 0) return
      const strength = drag.y < top + edge
        ? -Math.min(1, (top + edge - drag.y) / edge)
        : drag.y > bottom - edge ? Math.min(1, (drag.y - bottom + edge) / edge) : 0
      if (!strength) return
      const elapsed = previousTime === null ? 16 : Math.min(32, time - previousTime)
      previousTime = time
      const before = scroll.scrollTop
      scroll.scrollTop += strength * elapsed * 0.48
      selectAtPointer.current(list, drag.y)
      if (scroll.scrollTop !== before) scrollFrame.current = requestAnimationFrame(tick)
    }
    scrollFrame.current = requestAnimationFrame(tick)
  }
  const moveSelection = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = selectionDrag.current
    if (!drag || drag.pointerId !== event.pointerId || disabled) return
    if (!drag.dragging && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) return
    drag.dragging = true
    drag.y = event.clientY
    suppressClick.current = true
    event.preventDefault()
    selectAtPointer.current(event.currentTarget, drag.y)
    startAutoScroll(event.currentTarget)
  }
  const finishSelection = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (selectionDrag.current?.pointerId !== event.pointerId) return
    selectionDrag.current = null
    stopAutoScroll()
    if (event.type === 'pointercancel') suppressClick.current = false
  }
  if (files.length === 0) return <div className="p-6 text-center text-xs text-ink-muted">{uiText("변경된 파일이 없습니다.")}</div>
  return (
    <div onPointerMove={moveSelection} onPointerUp={event => { moveSelection(event); finishSelection(event) }} onPointerCancel={finishSelection} onLostPointerCapture={finishSelection}
      onClickCapture={event => { if (suppressClick.current && event.detail > 0) { event.preventDefault(); event.stopPropagation(); suppressClick.current = false } }}>
      {files.map((file, index) => (
        <div key={file.path} data-git-selection-row data-git-highlighted={highlighted?.has(file.path) || undefined}
          className={`flex items-center ${highlighted?.has(file.path) ? 'bg-accent/15' : ''}`}
          onContextMenu={event => { if (onMenu) { event.preventDefault(); onMenu(file.path, event.clientX, event.clientY) } }}
          onKeyDown={event => {
            if (onMenu && (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) {
              event.preventDefault()
              const bounds = event.currentTarget.getBoundingClientRect()
              onMenu(file.path, bounds.left + 24, bounds.bottom)
            }
          }}>
          {selected && onToggle && <label className="flex shrink-0 cursor-pointer touch-none items-center self-stretch pl-3 pr-1"
            onPointerDown={event => {
              if (disabled || !event.isPrimary || event.button !== 0) return
              suppressClick.current = false
              selectionDrag.current = { pointerId: event.pointerId, startY: event.clientY, startX: event.clientX, startIndex: index, checked: !selected.has(file.path), dragging: false, y: event.clientY, visited: new Set() }
              event.currentTarget.setPointerCapture(event.pointerId)
            }}>
            <input type="checkbox" checked={selected.has(file.path)} disabled={disabled} onChange={() => onToggle(file.path)} aria-label={uiText("{p0} 커밋에 포함", { p0: file.path })} className="h-4 w-4 accent-accent not-checked:opacity-60 focus-visible:outline-2 focus-visible:outline-accent" />
          </label>}
          <button type="button" data-git-file-button aria-pressed={highlighted ? highlighted.has(file.path) : undefined}
            onClick={event => { if (onHighlight) onHighlight(file.path, event); else onOpen(file) }}
            onDoubleClick={() => { if (onHighlight) onOpen(file) }}
            onKeyDown={event => { if (onHighlight && event.key === 'Enter') { event.preventDefault(); onOpen(file) } }} className={`flex min-w-0 flex-1 items-center text-left text-xs text-ink-secondary hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent select-none ${compact ? 'gap-2 pr-3 py-1.5' : 'gap-2 pr-2 py-1.5'} ${selected && onToggle ? compact ? 'pl-1.5' : 'pl-2.5' : compact ? 'pl-3' : 'pl-2'}`}>
            <span className="shrink-0 rounded bg-ink/5 px-1 py-0.5 text-center font-mono text-[9px]" title={file.status}>
              {statusLabel(file.status).split('').map((mark, index) => <span key={index} className={statusColor(mark)}>{mark}</span>)}
            </span>
            <span className="min-w-0 flex-1 truncate" title={file.previousPath ? `${file.previousPath} → ${file.path}` : file.path}>{file.previousPath ? `${file.previousPath} → ${file.path}` : file.path}</span>
          </button>
          <HoverTipLayer className="flex shrink-0 self-stretch items-center pr-1">
            <button type="button" onClick={() => onOpen(file)} aria-label={uiText("{p0} diff 열기", { p0: file.path })} data-tip={uiText("diff 열기")}
              className="flex size-7 items-center justify-center rounded text-ink-muted hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">
              <NavArrowRight width={14} height={14} aria-hidden="true" />
            </button>
          </HoverTipLayer>
        </div>
      ))}
    </div>
  )
}

function BackIcon() {
  useUiLocale()
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
}

export function GitWorkbench({ project, account, repositoryPath, onNotice, onBack, onOpenDiff, onRevealFile, onOpenWorktree, onPrepareBranchChange, workspacePath, branchHost, actionsHost, visible = true, navigation, nextTabSignal = 0, previousTabSignal = 0 }: {
  project: string
  account?: string
  repositoryPath: string
  onNotice: (message: string) => void
  onBack?: () => void
  onOpenDiff?: (target: GitDiffTarget) => void
  onRevealFile?: (project: string, path: string) => void
  onOpenWorktree?: (path: string) => Promise<void>
  onPrepareBranchChange?: (targetBranch?: string) => Promise<() => void>
  workspacePath?: string
  branchHost?: HTMLElement | null
  actionsHost?: HTMLElement | null
  visible?: boolean
  navigation?: GitWorkbenchNavigation
  nextTabSignal?: number
  previousTabSignal?: number
}) {
  const { fetchGitRepository, fetchGitLog, fetchGitWorkingTree, fetchGitCommit, commitGitWorkingTree, discardGitWorkingTree, runGitCommitAction, runGitBranchAction, runGitRemoteAction, fetchGitAiCommit, subscribeLive } = useWorkspaceApi()
  useUiLocale()
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  const [info, setInfo] = useState<GitRepositoryInfo | null>(null)
  const [commits, setCommits] = useState<GitLogEntry[]>([])
  const [workingTree, setWorkingTree] = useState<GitWorkingTreeDetail>({ files: [] })
  const [localView, setLocalView] = useState<GitWorkbenchView>(DEFAULT_GIT_WORKBENCH_VIEW)
  const view = navigation?.view ?? localView
  const setView = navigation?.onChange ?? setLocalView
  const isPullView = view.kind === 'pulls' || view.kind === 'pull' || view.kind === 'pull-create'
  // Pull request screens stay inside their tab, so header Git actions keep an unfinished PR form.
  const isListView = view.kind === 'graph' || view.kind === 'changes' || isPullView
  const [detail, setDetail] = useState<GitCommitDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [detailLoading, setDetailLoading] = useState(false)
  const [committing, setCommitting] = useState(false)
  const [remoteAction, setRemoteAction] = useState<'pull' | 'push' | null>(null)
  const [remoteFeedback, setRemoteFeedback] = useState<{ action: 'pull' | 'push'; progress: GitRemoteProgress | null; complete: boolean } | null>(null)
  const remoteVersion = useRef(0)
  const remotePending = useRef(false)
  useEffect(() => {
    const invalidate = () => { remoteVersion.current++ }
    invalidate()
    setRemoteFeedback(null)
    setRemoteAction(null)
    remotePending.current = false
    return invalidate
  }, [project, repositoryPath, workspacePath])
  useEffect(() => {
    if (!remoteFeedback?.complete) return
    const timer = window.setTimeout(() => setRemoteFeedback(null), 3000)
    return () => window.clearTimeout(timer)
  }, [remoteFeedback])
  const [actionRunning, setActionRunning] = useState(false)
  const [switchingBranch, setSwitchingBranch] = useState<string | null>(null)
  const [aiJob, setAiJob] = useState<GitAiCommitJob | null>(null)
  const [aiWorkspace, setAiWorkspace] = useState<string | null>(null)
  const aiCommitActive = gitAiCommitActive(aiJob)
  const busy = committing || actionRunning || remoteAction !== null || aiCommitActive
  const [selectedFiles, setSelectedFiles] = useState<Set<string>>(new Set())
  const [highlightedFiles, setHighlightedFiles] = useState<Set<string>>(new Set())
  const highlightAnchor = useRef<string | null>(null)
  const [changesMenu, setChangesMenu] = useState<{ files: string[]; path: string; x: number; y: number } | null>(null)
  const closeChangesMenu = useCallback(() => setChangesMenu(null), [])
  const [historyQuery, setHistoryQuery] = useState('')
  const historySearchRef = useRef<HTMLInputElement>(null)
  const filteredCommits = useMemo(() => filterGitHistory(commits, historyQuery), [commits, historyQuery])
  const commitIndices = useMemo(() => new Map(commits.map((entry, index) => [entry.hash, index])), [commits])
  const [changeQuery, setChangeQuery] = useState('')
  const changeSearchRef = useRef<HTMLInputElement>(null)
  const filteredFiles = useMemo(() => filterGitChanges(workingTree.files, changeQuery), [workingTree.files, changeQuery])
  const filteredSelectedCount = filteredFiles.filter(file => selectedFiles.has(file.path)).length
  const [commitTitle, setCommitTitle] = useState('')
  const [commitDescription, setCommitDescription] = useState('')
  const [aiOpen, setAiOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [refreshError, setRefreshError] = useState<string | null>(null)
  const refreshVersion = useRef(0)
  const [menu, setMenu] = useState<{ commit: GitLogEntry; x: number; y: number } | null>(null)
  const graph = useMemo(() => graphLayout(commits), [commits])
  const graphTargets = useMemo(() => graphBranchTargets(commits, graph.rows), [commits, graph.rows])
  const [graphMenu, setGraphMenu] = useState<{ branches: GitBranchRef[]; x: number; y: number; source: GitLogEntry[] } | null>(null)
  const graphWidth = 16 + (graph.lanes - 1) * LANE_GAP

  const refresh = useCallback(async (selectAll = false) => {
    const version = ++refreshVersion.current
    setLoading(true)
    setError(null)
    setRefreshError(null)
    try {
      const nextInfo = await fetchGitRepository(repositoryPath, project)
      if (version !== refreshVersion.current) return
      setInfo(nextInfo)
      if (!nextInfo.repository) { setCommits([]); setWorkingTree({ files: [] }); setView(DEFAULT_GIT_WORKBENCH_VIEW); return }
      const [log, nextWorkingTree] = await Promise.all([
        fetchGitLog(repositoryPath, project),
        fetchGitWorkingTree(repositoryPath, project),
      ])
      if (version !== refreshVersion.current) return
      setNow(Date.now())
      setCommits(log.commits)
      setWorkingTree(nextWorkingTree)
      setSelectedFiles(current => new Set(nextWorkingTree.files.filter(file => selectAll ? file.currentIp === true : current.has(file.path)).map(file => file.path)))
    } catch (err) {
      if (version === refreshVersion.current) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (version === refreshVersion.current) setLoading(false)
    }
  }, [project, repositoryPath, setView, workspacePath, fetchGitRepository, fetchGitLog, fetchGitWorkingTree])

  useEffect(() => {
    setCommitTitle('')
    setCommitDescription('')
    setSelectedFiles(new Set())
    setHighlightedFiles(new Set())
    highlightAnchor.current = null
    setChangesMenu(null)
    setChangeQuery('')
    setHistoryQuery('')
    setAiOpen(false)
    aiJobRef.current = null
    setAiJob(null)
    setAiWorkspace(null)
  }, [project, repositoryPath])

  useEffect(() => {
    setView(DEFAULT_GIT_WORKBENCH_VIEW)
    setInfo(null)
    setCommits([])
    setWorkingTree({ files: [] })
    void refresh(true)
    return () => { refreshVersion.current++ }
  }, [refresh, setView])

  useEffect(() => {
    if (!visible || loading || busy) return
    return subscribeLive<{ info: GitRepositoryInfo; commits: GitLogEntry[]; workingTree: GitWorkingTreeDetail }>({ kind: 'git', project, path: repositoryPath }, next => {
      setCommits(previous => JSON.stringify(previous) === JSON.stringify(next.commits) ? previous : next.commits)
      setInfo(previous => JSON.stringify(previous) === JSON.stringify(next.info) ? previous : next.info)
      setWorkingTree(previous => JSON.stringify(previous) === JSON.stringify(next.workingTree) ? previous : next.workingTree)
      setSelectedFiles(previous => {
        const paths = new Set(next.workingTree.files.map(file => file.path))
        const kept = [...previous].filter(file => paths.has(file))
        return kept.length === previous.size ? previous : new Set(kept)
      })
      setRefreshError(null)
    }, err => setRefreshError(err.message))
  }, [visible, loading, busy, project, repositoryPath, workspacePath, subscribeLive])

  const effectiveAiWorkspace = aiWorkspace ?? info?.workspace ?? workspacePath ?? null
  const lastFinishedAiJobId = useRef<string>('')
  const aiJobRef = useRef<GitAiCommitJob | null>(null)
  const applyAiJob = useCallback((next: GitAiCommitJob | null) => {
    const previous = aiJobRef.current
    aiJobRef.current = next
    setAiJob(next)
    if (gitAiCommitActive(previous) && next && !gitAiCommitActive(next) && lastFinishedAiJobId.current !== next.id) {
      lastFinishedAiJobId.current = next.id
      if (next.state === 'completed') onNotice(uiText('자동 커밋 완료'))
      else if (next.state === 'failed') setError(next.error ?? uiText('자동 커밋 실패'))
      void refresh()
    }
  }, [onNotice, refresh])

  useEffect(() => {
    if (!visible || !effectiveAiWorkspace || !info?.repository || aiOpen) return
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const check = async () => {
      try {
        const result = await fetchGitAiCommit(project, effectiveAiWorkspace)
        if (disposed) return
        const next = result?.job ?? null
        applyAiJob(next)
        if (gitAiCommitActive(next)) timer = setTimeout(check, 500)
      } catch { /* ignore transient lookup failures while polling */ }
    }
    void check()
    return () => { disposed = true; if (timer) clearTimeout(timer) }
  }, [visible, effectiveAiWorkspace, info?.repository, aiOpen, aiCommitActive, project, fetchGitAiCommit, applyAiJob])

  useEffect(() => {
    if (!aiCommitActive) return
    setChangesMenu(null)
    setMenu(null)
    setGraphMenu(null)
  }, [aiCommitActive])

  useEffect(() => {
    if (view.kind !== 'commit') return
    let alive = true
    setDetail(null)
    setDetailLoading(true)
    setError(null)
    fetchGitCommit(repositoryPath, view.hash, project)
      .then((next) => { if (alive) setDetail(next) })
      .catch((err: unknown) => { if (alive) setError(err instanceof Error ? err.message : String(err)) })
      .finally(() => { if (alive) setDetailLoading(false) })
    return () => { alive = false }
  }, [project, repositoryPath, workspacePath, view, fetchGitCommit])

  useEffect(() => {
    const paths = new Set(workingTree.files.map(file => file.path))
    setHighlightedFiles(previous => {
      const kept = [...previous].filter(path => paths.has(path))
      return kept.length === previous.size ? previous : new Set(kept)
    })
    if (highlightAnchor.current && !paths.has(highlightAnchor.current)) highlightAnchor.current = null
    setChangesMenu(null)
  }, [workingTree.files, changeQuery, busy, visible])

  const openDiff = (file: GitChangedFile, source: GitDiffTarget['source']) => {
    onOpenDiff?.({ project, repositoryPath, source, file })
  }
  // Consume old navigation snapshots without bringing diff back into the Git panel.
  useEffect(() => {
    if (view.kind !== 'diff') return
    onOpenDiff?.({ project, repositoryPath, source: view.source, file: view.file })
    setView(view.source.kind === 'commit' ? { kind: 'commit', hash: view.source.hash } : { kind: 'changes' })
  }, [view, project, repositoryPath, onOpenDiff, setView])

  const switchTab = (tab: GitWorkbenchTab) => {
    if (view.kind === tab) return
    setChangesMenu(null)
    setGraphMenu(null)
    setMenu(null)
    setView({ kind: tab })
  }

  const tabSignals = useRef({ next: nextTabSignal, previous: previousTabSignal })
  useEffect(() => {
    const offset = nextTabSignal - tabSignals.current.next - (previousTabSignal - tabSignals.current.previous)
    tabSignals.current = { next: nextTabSignal, previous: previousTabSignal }
    if (!visible || !info?.repository || aiCommitActive) return
    const tab = adjacentGitWorkbenchTab(view, offset)
    if (tab) switchTab(tab)
  })

  const goBack = () => {
    setError(null)
    if (!navigation?.back()) setView(DEFAULT_GIT_WORKBENCH_VIEW)
  }

  const highlightFile = (path: string, event: ReactMouseEvent) => {
    const additive = event.ctrlKey || event.metaKey
    const anchorIndex = filteredFiles.findIndex(file => file.path === highlightAnchor.current)
    const index = filteredFiles.findIndex(file => file.path === path)
    if (event.shiftKey && anchorIndex >= 0 && index >= 0) {
      const range = filteredFiles.slice(Math.min(anchorIndex, index), Math.max(anchorIndex, index) + 1).map(file => file.path)
      setHighlightedFiles(current => new Set([...(additive ? current : []), ...range]))
    } else {
      highlightAnchor.current = path
      setHighlightedFiles(current => {
        if (!additive) return new Set([path])
        const next = new Set(current)
        if (next.has(path)) next.delete(path); else next.add(path)
        return next
      })
    }
  }

  const showChangesMenu = (path: string, x: number, y: number) => {
    if (busy) return
    const files = highlightedFiles.has(path) ? workingTree.files.filter(file => highlightedFiles.has(file.path)).map(file => file.path) : [path]
    if (!highlightedFiles.has(path)) { setHighlightedFiles(new Set(files)); highlightAnchor.current = path }
    setChangesMenu({ files, path, x, y })
  }

  const commit = async () => {
    if (!commitTitle.trim() || selectedFiles.size === 0 || busy) return
    setCommitting(true)
    setError(null)
    try {
      await commitGitWorkingTree(repositoryPath, commitTitle, commitDescription, project, [...selectedFiles])
      setCommitTitle('')
      setCommitDescription('')
      setSelectedFiles(new Set())
      onNotice(uiText("변경사항을 커밋했습니다"))
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setCommitting(false)
    }
  }

  const dialogs = useDialog()

  const discardPending = useRef(false)
  const discard = async (files = [...selectedFiles]) => {
    if (busy || discardPending.current || !files.length || !info?.workspace) return
    discardPending.current = true
    setChangesMenu(null)
    const workspace = info.workspace
    setActionRunning(true)
    try {
      const confirmed = await dialogs.confirm({
        message: uiText('선택한 파일 {count}개의 변경사항을 취소할까요?', { count: files.length }),
        detail: uiText('커밋되지 않은 변경은 복구할 수 없습니다. 새 파일은 삭제됩니다.') + '\n\n' + files.join('\n'),
        confirmLabel: uiText('변경사항 취소'), danger: true,
      })
      if (!confirmed) return
      setError(null)
      await discardGitWorkingTree(repositoryPath, project, workspace, files)
      onNotice(uiText('선택한 변경사항을 취소했습니다'))
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      discardPending.current = false
      setActionRunning(false)
    }
  }

  const confirmStopAgents = (agents: GitActiveAgentsChallenge) => {
    const runtimes = agents.runtimes.length ? ` (${agents.runtimes.join(', ')})` : ''
    return dialogs.confirm({
      message: uiText('에이전트 작업 중 — 종료하고 전환할까요?'),
      detail: uiText('현재 브랜치에서 워크트리 없이 작업 중인 에이전트 {count}개{runtimes}가 있습니다. 전환하면 해당 에이전트 실행이 종료됩니다.', { count: agents.count, runtimes }),
      confirmLabel: uiText('종료하고 전환'),
      danger: true,
    })
  }

  const act = async (action: GitCommitAction, selected: GitLogEntry) => {
    if (busy) return
    setMenu(null)
    let name: string | undefined
    if (action === 'branch') {
      name = (await dialogs.prompt({ message: uiText("브랜치 만들기"), label: uiText("브랜치 이름"), detail: uiText("{p0}에서 생성", { p0: selected.hash.slice(0, 8) }), confirmLabel: uiText("만들기") }))?.trim()
      if (!name) return
    } else if (action === 'tag') {
      name = (await dialogs.prompt({ message: uiText("태그 만들기"), label: uiText("태그 이름"), detail: uiText("{p0}에 생성", { p0: selected.hash.slice(0, 8) }), confirmLabel: uiText("만들기") }))?.trim()
      if (!name) return
    } else {
      const labels: Record<Exclude<GitCommitAction, 'branch' | 'tag'>, string> = { checkout: uiText("이 커밋을 detached HEAD로 checkout"), 'cherry-pick': uiText("현재 브랜치에 cherry-pick"), revert: uiText("현재 브랜치에서 revert 커밋 생성") }
      if (!(await dialogs.confirm({ message: uiText("{p0}할까요?", { p0: labels[action] }), detail: `${selected.hash.slice(0, 8)} ${selected.subject}`, confirmLabel: uiText("실행"), danger: true }))) return
    }
    if (remotePending.current) return
    setActionRunning(true)
    try {
      let stopAgents = false
      while (true) {
        try {
          await runGitCommitAction(repositoryPath, action, selected.hash, name, project, stopAgents)
          onNotice(uiText("Git 작업을 완료했습니다"))
          await refresh()
          break
        } catch (err) {
          if (action === 'checkout' && !stopAgents && err instanceof GitActiveAgentsError) {
            setActionRunning(false)
            if (!(await confirmStopAgents(err.agents))) break
            if (remotePending.current) break
            stopAgents = true
            setActionRunning(true)
            continue
          }
          setError(err instanceof Error ? err.message : String(err))
          break
        }
      }
    } finally {
      setActionRunning(false)
    }
  }

  const heading = view.kind === 'commit' ? detail?.subject ?? uiText("커밋 상세") : view.kind === 'diff' ? view.file.path : ''

  const changeBranch = async (action: 'switch' | 'create' | 'delete', ref: string, name?: string, stopAgents = false): Promise<void> => {
    if (busy || remotePending.current || loading || aiOpen || !info?.workspace) throw new Error(uiText('Git 작업이 이미 실행 중입니다'))
    remotePending.current = true
    refreshVersion.current++
    setActionRunning(true)
    const target = action === 'delete'
      ? undefined
      : (action === 'create' ? name?.trim() : ref.replace(/^refs\/heads\//, '').replace(/^refs\/remotes\//, '')) || ref
    if (target !== undefined) setSwitchingBranch(target)
    setError(null)
    let release: (() => void) | undefined
    let retryAgents: GitActiveAgentsChallenge | null = null
    try {
      if (action !== 'delete') release = await onPrepareBranchChange?.(target)
      const result = await runGitBranchAction(repositoryPath, action, ref, name, project, info.workspace, stopAgents)
      if (result.worktreePath) {
        if (!onOpenWorktree) throw new Error(uiText('프로젝트를 열 수 없습니다'))
        await onOpenWorktree(result.worktreePath)
        return
      }
      if (!isListView) setView(DEFAULT_GIT_WORKBENCH_VIEW)
      await refresh()
    } catch (err) {
      if (!stopAgents && err instanceof GitActiveAgentsError) {
        retryAgents = err.agents
      } else {
        throw err
      }
    } finally {
      release?.()
      remotePending.current = false
      setActionRunning(false)
      setSwitchingBranch(null)
    }
    if (retryAgents && await confirmStopAgents(retryAgents)) {
      return changeBranch(action, ref, name, true)
    }
  }

  const switchGraphBranch = async (branch: GitBranchRef) => {
    setGraphMenu(null)
    if (!info?.detached && branch.ref === `refs/heads/${info?.branch}`) return
    try { await changeBranch('switch', branch.ref) }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
  }
  const selectGraphBranch = (branches: GitBranchRef[], x: number, y: number) => {
    if (branches.length === 1) void switchGraphBranch(branches[0])
    else setGraphMenu({ branches, x, y, source: commits })
  }

  const syncRemote = async (action: 'pull' | 'push', force = false) => {
    if (busy || remotePending.current || loading || aiOpen || !info?.repository || info.detached || !info.workspace) return
    remotePending.current = true
    const version = ++remoteVersion.current
    const current = () => remoteVersion.current === version
    setRemoteAction(action)
    setRemoteFeedback({ action, progress: null, complete: false })
    setError(null)
    try {
      await runGitRemoteAction(repositoryPath, action, project, info.workspace, progress => {
        if (current()) setRemoteFeedback({ action, progress, complete: false })
      }, force)
      if (!current()) return
      setRemoteFeedback({ action, progress: null, complete: true })
      if (!isListView) setView(DEFAULT_GIT_WORKBENCH_VIEW)
      await refresh()
    } catch (err) {
      if (!current()) return
      setRemoteFeedback(null)
      if (action === 'push' && !force && (err as { code?: string }).code === 'git-push-rejected') {
        remotePending.current = false
        setRemoteAction(null)
        const confirmed = await dialogs.confirm({
          message: uiText('강제로 push할까요?'),
          detail: uiText('원격 브랜치에 로컬에 없는 커밋이 있습니다. 강제 push하면 원격의 해당 커밋이 덮어써져 사라질 수 있습니다.'),
          confirmLabel: uiText('강제 push'), danger: true,
        })
        if (confirmed && current()) return syncRemote('push', true)
      }
      await refresh()
      if (current()) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (current()) {
        remotePending.current = false
        setRemoteAction(null)
      }
    }
  }

  const remoteText = (action: 'pull' | 'push') => {
    if (remoteFeedback?.action !== action) return ''
    if (remoteFeedback.complete) return uiText('완료')
    const progress = remoteFeedback.progress
    if (!progress || progress.phase === 'connecting') return action === 'push' ? uiText('Push 중…') : uiText('Pull 중…')
    if (progress.phase === 'waiting') return uiText('확인 중…')
    const phases = { counting: uiText('준비'), compressing: uiText('압축'), writing: uiText('전송'), receiving: uiText('수신'), resolving: uiText('정리') }
    return `${phases[progress.phase]} ${progress.percent ?? 0}%`
  }

  return (
    <div className="mew-panel-surface @container relative flex h-full min-h-0 min-w-0 flex-1 flex-col bg-surface-deep">
      {dialogs.dialog}
      {branchHost && createPortal(
        <GitBranchPicker key={`${workspacePath ?? ''}:${project}:${repositoryPath}`} info={info} project={project} path={repositoryPath}
          disabled={!visible || loading || aiOpen || !info?.repository || !info.workspace} busy={busy} onAction={changeBranch} />, branchHost)}
      {actionsHost && createPortal(<>
        {(['pull', 'push'] as const).map(action => {
        const finished = remoteFeedback?.action === action && remoteFeedback.complete
        const status = remoteText(action)
        const Icon = finished ? Check : action === 'pull' ? ArrowDown : ArrowUp
        const label = action === 'pull' ? 'Pull' : 'Push'
        return <button key={action} type="button" title={status ? `${label}: ${status}` : label} aria-label={label} aria-busy={remoteAction === action}
          disabled={busy || loading || aiOpen || !info?.repository || info.detached || !info.workspace || !info.remotes?.length}
          onClick={() => { void syncRemote(action) }}
          className={`flex h-6 shrink-0 items-center justify-center gap-1 rounded hover:bg-surface-raised focus-visible:outline-2 focus-visible:outline-accent ${status ? 'px-1 text-[10px] text-accent' : 'w-6 text-ink-secondary hover:text-ink disabled:opacity-40'}`}>
          <Icon width={14} height={14} aria-hidden="true" className={remoteAction === action && !finished ? 'animate-pulse' : undefined} />
          {status && <span role="status" aria-live="polite" aria-atomic="true" className="whitespace-nowrap tabular-nums">{status}</span>}
        </button>
      })}
        {info?.originUrl && <a href={info.originUrl} target="_blank" rel="noopener noreferrer"
          title="origin" aria-label="origin"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">
          {new URL(info.originUrl).hostname === 'github.com'
            ? <Github width={16} height={16} aria-hidden="true" />
            : <OpenNewWindow width={16} height={16} aria-hidden="true" />}
        </a>}
      </>, actionsHost)}
      {aiOpen && <GitAiCommitDialog key={project} project={project} account={account} files={[...selectedFiles]}
        onStarted={(startedJob, startedWorkspace) => { setAiWorkspace(startedWorkspace); applyAiJob(startedJob); setAiOpen(false) }}
        onJobChange={applyAiJob}
        onClose={() => { setAiOpen(false); void refresh() }}
        onFinished={() => { void refresh() }} />}
      {(!isListView || onBack) && <div className="flex h-11 shrink-0 items-center gap-2 border-b border-edge px-3">
        <button type="button" onClick={isListView ? onBack : goBack} className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-surface-hover hover:text-ink" aria-label={isListView ? uiText("저장소 목록") : uiText("뒤로 가기")} title={isListView ? uiText("저장소 목록") : uiText("뒤로 가기")}><BackIcon /></button>
        <span className={`min-w-0 flex-1 truncate font-semibold text-ink ${view.kind === 'diff' ? 'text-[10px]' : 'text-sm'}`} title={heading}>{heading}</span>
      </div>}

      {(error || refreshError) && <div role="alert" className="flex shrink-0 items-center gap-2 border-b border-edge bg-danger/10 px-3 py-2 text-xs text-danger"><span className="select-text min-w-0 flex-1">{error || refreshError}</span><button type="button" onClick={() => { setError(null); setRefreshError(null) }} aria-label={uiText("오류 닫기")}>×</button></div>}

      <div className={`${isListView ? 'flex' : 'hidden'} relative min-h-0 flex-1 flex-col`}>
        {loading && !info ? (
          <div className="p-5 text-center text-xs text-ink-muted">{uiText("변경사항과 커밋을 불러오는 중…")}</div>
        ) : info?.repository === false || !info ? (
          <div className="p-5 text-center text-xs text-ink-secondary">
            <p role="status">{info?.repository === false ? uiText("현재 프로젝트에 Git 저장소가 없습니다.") : uiText("Git 정보를 불러오지 못했습니다.")}</p>
            <button type="button" onClick={() => void refresh()} disabled={loading} className="mt-3 rounded border border-edge-strong px-3 py-2 hover:bg-surface-hover disabled:opacity-40">{uiText("새로고침")}</button>
          </div>
        ) : (
          <GitWorkbenchTabs key={`${project}:${repositoryPath}`} active={isPullView ? 'pulls' : view.kind === 'changes' ? 'changes' : 'graph'}
            onChange={switchTab} changesCount={workingTree.files.length} loading={loading} disabled={aiCommitActive}
            history={<>
              <div className="flex h-9 shrink-0 items-center gap-1.5 px-2 text-[11px] @min-[400px]:px-3">
                <HoverTipLayer className="flex h-7 min-w-0 flex-1 items-center gap-1 rounded-full bg-ink/5 px-2.5 text-ink-secondary">
                  <Search width={12} height={12} aria-hidden="true" className="hidden shrink-0 @min-[400px]:block" />
                  <input ref={historySearchRef} type="text" role="searchbox" value={historyQuery} onChange={event => setHistoryQuery(event.target.value)}
                    onKeyDown={event => {
                      if (event.key === 'Escape' && !event.nativeEvent.isComposing && historyQuery) {
                        event.preventDefault()
                        event.stopPropagation()
                        setHistoryQuery('')
                      }
                    }}
                    aria-label={uiText("커밋 기록 검색")} placeholder={uiText("검색")} title={uiText("커밋 제목·작성자·해시·브랜치/태그 검색 (*, ?)")} autoComplete="off" spellCheck={false}
                    className="h-full w-full min-w-0 flex-1 bg-transparent text-[11px] text-ink outline-none placeholder:text-ink-secondary" />
                  {historyQuery.trim() && <span role="status" aria-label={uiText("{count}개 표시", { count: filteredCommits.length })} className="hidden shrink-0 text-[10px] tabular-nums @min-[480px]:inline">{filteredCommits.length}</span>}
                  {historyQuery && <button type="button" onClick={() => { setHistoryQuery(''); historySearchRef.current?.focus() }} aria-label={uiText("검색 지우기")} data-tip={uiText("검색 지우기")}
                    className="flex size-6 shrink-0 items-center justify-center rounded-full hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">
                    <Xmark width={12} height={12} aria-hidden="true" />
                  </button>}
                </HoverTipLayer>
                {info.detached && <span className="shrink-0 text-warning-ink">detached</span>}
                {!!info.ahead && <span className="shrink-0 text-ink-muted">↑{info.ahead}</span>}
                {!!info.behind && <span className="shrink-0 text-ink-muted">↓{info.behind}</span>}
              </div>
              <div className="min-h-0 flex-1 overflow-auto overscroll-contain" data-git-scroll="history">
                <HoverTipLayer>
                  {commits.length === 0 ? (
                    <div className="p-5 text-center text-xs text-ink-muted">{uiText("아직 커밋이 없습니다")}</div>
                  ) : filteredCommits.length === 0 ? (
                    <div role="status" className="p-5 text-center text-xs text-ink-muted">{uiText("검색 결과가 없습니다")}</div>
                  ) : filteredCommits.map((entry) => (
                    <div key={entry.hash} className="flex w-full items-center gap-2 pr-2 text-left text-[13px] hover:bg-ink/10" style={{ height: ROW_HEIGHT, minWidth: graphWidth + 220 }}>
                      <GraphCell row={graph.rows[commitIndices.get(entry.hash)!]} targets={graphTargets[commitIndices.get(entry.hash)!]} width={graphWidth} isolated={!!historyQuery.trim()} disabled={busy || loading || aiOpen || !info.workspace} onSelect={selectGraphBranch} />
                      <button data-git-commit type="button"
                        onClick={() => setView({ kind: 'commit', hash: entry.hash })}
                        onContextMenu={(event) => { event.preventDefault(); setMenu({ commit: entry, x: event.clientX, y: event.clientY }) }}
                        title={`${entry.subject}\n${entry.author} · ${shortDate(entry.date)} · ${entry.hash}${entry.refs.length ? `\n${entry.refs.join(', ')}` : ''}`}
                        className="flex h-full min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-accent"
                      >
                        <span className="min-w-16 flex-1 truncate text-ink">{entry.subject}</span>
                        {entry.refs.length > 0 && <span className="hidden max-w-24 shrink-0 truncate rounded bg-ink/5 px-1 text-[11px] text-accent @min-[480px]:inline">{entry.refs[0].replace(/^HEAD -> /, '')}{entry.refs.length > 1 ? ` +${entry.refs.length - 1}` : ''}</span>}
                        <time dateTime={entry.date} className="shrink-0 whitespace-nowrap text-[12px] tabular-nums text-ink-secondary">{relativeCommitTime(entry.date, now)}</time>
                        <span className="shrink-0 font-mono text-[12px] text-ink-secondary">{entry.hash.slice(0, 7)}</span>
                        <span className="max-w-12 shrink-0 truncate text-[12px] text-ink-secondary @min-[480px]:max-w-20">{entry.author}</span>
                      </button>
                    </div>
                  ))}
                </HoverTipLayer>
              </div>
            </>}
            changes={<>
              <div className="flex h-9 shrink-0 items-center gap-1.5 px-2 text-xs @min-[400px]:px-3">
                <input type="checkbox" aria-label={uiText("변경 파일 전체 선택")} checked={filteredFiles.length > 0 && filteredSelectedCount === filteredFiles.length} ref={node => { if (node) node.indeterminate = filteredSelectedCount > 0 && filteredSelectedCount < filteredFiles.length }} disabled={busy || filteredFiles.length === 0} onChange={event => {
                  const checked = event.target.checked
                  setSelectedFiles(current => {
                    const next = new Set(current)
                    for (const file of filteredFiles) { if (checked) next.add(file.path); else next.delete(file.path) }
                    return next
                  })
                }} className="h-4 w-4 shrink-0 accent-accent not-checked:not-indeterminate:opacity-60 focus-visible:outline-2 focus-visible:outline-accent" />
                <span className="shrink-0 whitespace-nowrap text-[10px] tabular-nums text-ink-muted"><span role="status" aria-label={uiText("{count}개 선택", { count: selectedFiles.size })}>{selectedFiles.size}</span> / {workingTree.files.length}</span>
                <HoverTipLayer className="flex h-7 min-w-0 flex-1 items-center gap-1 rounded-full bg-ink/5 px-2.5 text-ink-secondary">
                  <Search width={12} height={12} aria-hidden="true" className="hidden shrink-0 @min-[400px]:block" />
                  <input ref={changeSearchRef} type="text" role="searchbox" value={changeQuery} onChange={event => setChangeQuery(event.target.value)}
                    onKeyDown={event => {
                      if (event.key === 'Escape' && !event.nativeEvent.isComposing && changeQuery) {
                        event.preventDefault()
                        event.stopPropagation()
                        setChangeQuery('')
                      }
                    }}
                    aria-label={uiText("변경 파일 검색")} placeholder={uiText("검색")} title={uiText("파일 경로 검색 (*, ?)")} autoComplete="off" spellCheck={false}
                    className="h-full w-full min-w-0 flex-1 bg-transparent text-[11px] text-ink outline-none placeholder:text-ink-secondary" />
                  {changeQuery.trim() && <span role="status" aria-label={uiText("{count}개 표시", { count: filteredFiles.length })} className="hidden shrink-0 text-[10px] tabular-nums @min-[480px]:inline">{filteredFiles.length}</span>}
                  {changeQuery && <button type="button" onClick={() => { setChangeQuery(''); changeSearchRef.current?.focus() }} aria-label={uiText("검색 지우기")} data-tip={uiText("검색 지우기")}
                    className="flex size-5 shrink-0 items-center justify-center rounded-full hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent @min-[400px]:size-6">
                    <Xmark width={12} height={12} aria-hidden="true" />
                  </button>}
                </HoverTipLayer>
                {selectedFiles.size > 0 && <HoverTipLayer className="shrink-0">
                  <button type="button" onClick={() => void discard()} disabled={busy} aria-label={uiText('선택한 변경사항 취소')} data-tip={uiText('선택한 변경사항 취소')}
                    className="flex size-7 cursor-pointer items-center justify-center rounded text-danger hover:bg-danger/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:cursor-default disabled:opacity-40">
                    <Trash width={14} height={14} aria-hidden="true" />
                  </button>
                </HoverTipLayer>}
              </div>
              {/* The composer floats: rows scroll behind it, and the end of the list still clears it. */}
              <div className="relative flex min-h-0 flex-1 flex-col">
                <div className="min-h-0 flex-1 scroll-pb-(--git-composer-height) overflow-y-auto overscroll-contain pb-(--git-composer-height)" data-git-scroll="changes">
                  {changeQuery.trim() && filteredFiles.length === 0
                    ? <div role="status" className="px-3 py-5 text-center text-xs text-ink-muted">{uiText("검색 결과가 없습니다.")}</div>
                    : <ChangedFiles compact files={filteredFiles} highlighted={highlightedFiles} onHighlight={highlightFile} onMenu={showChangesMenu} selected={selectedFiles} disabled={busy} onToggle={path => setSelectedFiles(current => { const next = new Set(current); if (next.has(path)) next.delete(path); else next.add(path); return next })} onOpen={file => openDiff(file, { kind: 'working' })} />}
                </div>
                <GitCommitComposer title={commitTitle} description={commitDescription} selectedCount={selectedFiles.size}
                  busy={busy} committing={committing} onTitleChange={setCommitTitle} onDescriptionChange={setCommitDescription}
                  onSubmit={() => { void commit() }} onOpenAiCommit={() => setAiOpen(true)} />
              </div>
            </>}
            pulls={<GitPullRequests project={project} repositoryPath={repositoryPath} info={info} view={view} visible={visible} disabled={busy}
              onView={setView} onNotice={onNotice} onBack={() => { if (!navigation?.back({ kind: 'pulls' })) setView({ kind: 'pulls' }) }} />} />
        )}
        {aiCommitActive && (
          <div role="status" aria-live="polite" data-git-ai-overlay
            className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 bg-surface/75 px-4 text-center backdrop-blur-[1px]">
            <span aria-hidden="true" className="agent-work-spinner" />
            <p className="text-sm font-medium text-ink">{uiText('AI가 커밋하는 중')}</p>
            {aiJob?.agentName && <p className="max-w-full truncate text-xs text-ink-secondary">{aiJob.agentName}</p>}
            <button type="button" onClick={() => setAiOpen(true)}
              className="rounded-md border border-edge-strong bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent">
              {uiText('진행 보기')}
            </button>
          </div>
        )}
      </div>

      {view.kind === 'commit' && (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {detailLoading ? (
            <div className="p-5 text-center text-xs text-ink-muted">{uiText("커밋을 불러오는 중…")}</div>
          ) : detail && (
            <>
              <div className="border-b border-edge p-4">
                <div className="select-text font-medium text-ink">{detail.subject}</div>
                {detail.body && <div className="select-text mt-2 whitespace-pre-wrap text-xs text-ink-secondary">{detail.body}</div>}
                <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-ink-muted"><span>{detail.author} &lt;{detail.email}&gt;</span><span>{shortDate(detail.date)}</span><button type="button" className="font-mono hover:text-ink" onClick={() => void navigator.clipboard.writeText(detail.hash)}>{detail.hash}</button></div>
              </div>
              <ChangedFiles files={detail.files} onOpen={file => openDiff(file, { kind: 'commit', hash: detail.hash })} />
            </>
          )}
        </div>
      )}

      {changesMenu && <GitChangesMenu x={changesMenu.x} y={changesMenu.y} onClose={closeChangesMenu}
        onReveal={onRevealFile ? () => { onRevealFile(project, [repositoryPath, changesMenu.path].filter(Boolean).join('/')); setChangesMenu(null) } : undefined}
        onInclude={() => { setSelectedFiles(current => new Set([...current, ...changesMenu.files])); setChangesMenu(null) }}
        onExclude={() => { setSelectedFiles(current => new Set([...current].filter(path => !changesMenu.files.includes(path)))); setChangesMenu(null) }}
        onDiscard={() => { void discard(changesMenu.files) }} />}

      {graphMenu && graphMenu.source === commits && <ActionMenu x={graphMenu.x} y={graphMenu.y} onClose={() => setGraphMenu(null)}>
        {graphMenu.branches.map(branch => <ActionMenuItem key={branch.ref} icon={<GitBranch />} disabled={busy || loading || aiOpen} onClick={() => void switchGraphBranch(branch)}>{branch.name}</ActionMenuItem>)}
      </ActionMenu>}

      {menu && <ActionMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
        <ActionMenuItem icon={<Copy />} onClick={() => { void navigator.clipboard.writeText(menu.commit.hash) }}>{uiText('커밋 해시 복사')}</ActionMenuItem>
        <ActionMenuItem icon={<GitBranch />} onClick={() => void act('branch', menu.commit)}>{uiText('여기서 브랜치 생성')}</ActionMenuItem>
        <ActionMenuItem icon={<Label />} onClick={() => void act('tag', menu.commit)}>{uiText('여기에 태그 생성')}</ActionMenuItem>
        <ActionMenuItem icon={<GitCommit />} onClick={() => void act('checkout', menu.commit)}>{uiText('이 커밋 checkout')}</ActionMenuItem>
        <ActionMenuItem icon={<GitCherryPickCommit />} onClick={() => void act('cherry-pick', menu.commit)}>Cherry-pick</ActionMenuItem>
        <ActionMenuItem icon={<Undo />} onClick={() => void act('revert', menu.commit)}>{uiText('Revert 커밋 생성')}</ActionMenuItem>
      </ActionMenu>}
      {!onPrepareBranchChange && switchingBranch !== null && <GitBranchSwitchOverlay branch={switchingBranch} />}
    </div>
  )
}
