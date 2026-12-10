import { uiText } from '@mew/ui/i18n-core'
import type { ToolDiffSummary } from '../../shared/agent-display.ts'
import type { InnerItem, PlanEntry, ToolEntry } from './agentFold.ts'

export type NormalizedToolKind =
  | 'read'
  | 'search'
  | 'edit'
  | 'execute'
  | 'fetch'
  | 'delete'
  | 'move'
  | 'think'
  | 'other'

export type FormattedToolRow = {
  kind: NormalizedToolKind
  label: string
  mono: boolean
  command?: string
  pathText?: string
  fullPath?: string
  openablePath?: string
  query?: string
  diff?: ToolDiffSummary
  exitCode?: number
}

export type WorkSummary = {
  totalTools: number
  completedTools: number
  runningTools: number
  failedTools: number
  thoughtCount: number
  counts: {
    read: number
    search: number
    edit: number
    execute: number
    other: number
  }
  diff: ToolDiffSummary | null
  planTotal: number
  planDone: number
  /** Settled work units over all known units: plan entries when a plan exists, otherwise tool calls. */
  progress: { done: number; total: number } | null
  liveTools: ToolEntry[]
  hiddenTools: number
  latestThought: string | null
  latestIsThought: boolean
}

const GENERIC_RUNNING_RE = /^Running\s+([a-zA-Z0-9_.-]+)$/

const GENERIC_TOOL_META: Record<string, { kind: NormalizedToolKind; verb: () => string }> = {
  view_file: { kind: 'read', verb: () => uiText('읽기') },
  read_file: { kind: 'read', verb: () => uiText('읽기') },
  view_file_outline: { kind: 'read', verb: () => uiText('읽기') },
  view_code_item: { kind: 'read', verb: () => uiText('읽기') },
  edit_file: { kind: 'edit', verb: () => uiText('수정') },
  replace_file_content: { kind: 'edit', verb: () => uiText('수정') },
  multi_replace_file_content: { kind: 'edit', verb: () => uiText('수정') },
  write_to_file: { kind: 'edit', verb: () => uiText('작성') },
  write_file: { kind: 'edit', verb: () => uiText('작성') },
  search_directory: { kind: 'search', verb: () => uiText('검색') },
  grep_search: { kind: 'search', verb: () => uiText('검색') },
  find_file: { kind: 'search', verb: () => uiText('파일 찾기') },
  find_by_name: { kind: 'search', verb: () => uiText('파일 찾기') },
  list_directory: { kind: 'search', verb: () => uiText('목록') },
  list_dir: { kind: 'search', verb: () => uiText('목록') },
  search_web: { kind: 'fetch', verb: () => uiText('웹 검색') },
  read_url_content: { kind: 'fetch', verb: () => uiText('웹 읽기') },
  fetch_url: { kind: 'fetch', verb: () => uiText('웹 읽기') },
  run_command: { kind: 'execute', verb: () => uiText('명령') },
  invoke_subagent: { kind: 'other', verb: () => uiText('서브에이전트') },
}

const VALID_KINDS = new Set<NormalizedToolKind>([
  'read', 'search', 'edit', 'execute', 'fetch', 'delete', 'move', 'think', 'other',
])

const SHELL_WRAPPER_RE = /^(?:\/\S+\/)?(?:ba|z|da|k|fi|a)?sh\s+-(?:l?c|c)\s+/

function genericToolName(title: string): string | null {
  const match = title.trim().match(GENERIC_RUNNING_RE)
  return match ? match[1].toLowerCase() : null
}

export function resolveToolKind(tool: ToolEntry): NormalizedToolKind {
  const generic = genericToolName(tool.title)
  if (generic && GENERIC_TOOL_META[generic]) return GENERIC_TOOL_META[generic].kind
  if (tool.kind && VALID_KINDS.has(tool.kind as NormalizedToolKind)) {
    return tool.kind as NormalizedToolKind
  }
  if (tool.display?.diff) return 'edit'
  if (tool.display?.command) return 'execute'
  return 'other'
}

export function formatWorkspacePath(rawPath: string, workspacePath?: string | null): { display: string; relPath: string | null } {
  const normalized = rawPath.replace(/\\/g, '/').replace(/\/+$/, '') || rawPath
  if (workspacePath) {
    const base = workspacePath.replace(/\\/g, '/').replace(/\/+$/, '')
    if (base) {
      if (normalized === base) return { display: '.', relPath: '.' }
      if (normalized.startsWith(`${base}/`)) {
        const rel = normalized.slice(base.length + 1)
        return { display: rel, relPath: rel }
      }
    }
  }
  const segments = normalized.split('/').filter(Boolean)
  if (segments.length > 3) {
    return { display: `…/${segments.slice(-3).join('/')}`, relPath: null }
  }
  return { display: normalized, relPath: !normalized.startsWith('/') ? normalized : null }
}

function formatLineRange(line?: number, endLine?: number): string {
  if (line == null) return ''
  if (endLine != null && endLine > line) return `:${line}-${endLine}`
  return `:${line}`
}

export function formatToolRow(tool: ToolEntry, workspacePath?: string | null): FormattedToolRow {
  const kind = resolveToolKind(tool)
  const display = tool.display
  const generic = genericToolName(tool.title)

  let label = tool.title
  let mono = false
  let command: string | undefined

  if (generic) {
    const meta = GENERIC_TOOL_META[generic]
    if (display?.summary) {
      label = display.summary
    } else if (kind === 'execute' && display?.command) {
      label = display.command
      mono = true
    } else if (meta) {
      label = meta.verb()
    } else {
      label = generic.replace(/_/g, ' ')
    }
  } else if (kind === 'execute') {
    if (display?.summary) {
      label = display.summary
      if (display.command && display.command !== display.summary) command = display.command
    } else if (display?.command && (tool.title.includes('\n') || SHELL_WRAPPER_RE.test(tool.title) || tool.title.length > 100)) {
      label = display.command
      mono = true
    } else {
      mono = SHELL_WRAPPER_RE.test(tool.title) || tool.title.includes(' && ') || tool.title.includes(' | ')
    }
  }

  let pathText: string | undefined
  let fullPath: string | undefined
  let openablePath: string | undefined
  if (display?.path) {
    const formatted = formatWorkspacePath(display.path, workspacePath)
    const suffix = formatLineRange(display.line, display.endLine)
    // Skip redundant '.' when we already have a descriptive summary or query
    if (formatted.display !== '.' || (!display.summary && !display.query)) {
      pathText = `${formatted.display}${suffix}`
      fullPath = display.path
      if (formatted.relPath && formatted.relPath !== '.' && (kind === 'read' || kind === 'edit')) {
        openablePath = formatted.relPath
      }
    }
  }

  const query = display?.query && !label.includes(display.query) ? display.query : undefined

  return {
    kind,
    label,
    mono,
    ...(command ? { command } : {}),
    ...(pathText ? { pathText, fullPath } : {}),
    ...(openablePath ? { openablePath } : {}),
    ...(query ? { query } : {}),
    ...(display?.diff ? { diff: display.diff } : {}),
    ...(display?.exitCode != null ? { exitCode: display.exitCode } : {}),
  }
}

export function compactThoughtPreview(text: string, max = 160): string {
  const cleaned = text.replace(/\s+/g, ' ').trim()
  if (cleaned.length <= max) return cleaned
  return `${cleaned.slice(0, Math.max(1, max - 1)).trimEnd()}…`
}

export function summarizeWorkDetails(details: InnerItem[], plan?: PlanEntry[]): WorkSummary {
  const allTools: ToolEntry[] = []
  let thoughtCount = 0
  let latestThought: string | null = null
  let latestIsThought = false

  for (const detail of details) {
    if (detail.kind === 'thought') {
      const trimmed = detail.text.trim()
      if (trimmed) {
        thoughtCount++
        latestThought = compactThoughtPreview(trimmed)
        latestIsThought = true
      }
    } else if (detail.kind === 'tool_group') {
      for (const tool of detail.tools) allTools.push(tool)
      if (detail.tools.length > 0) latestIsThought = false
    }
  }

  const counts = { read: 0, search: 0, edit: 0, execute: 0, other: 0 }
  let completedTools = 0
  let runningTools = 0
  let failedTools = 0
  let diffAdded = 0
  let diffRemoved = 0

  for (const tool of allTools) {
    const kind = resolveToolKind(tool)
    if (kind === 'read') counts.read++
    else if (kind === 'search' || kind === 'fetch') counts.search++
    else if (kind === 'edit' || kind === 'delete' || kind === 'move') counts.edit++
    else if (kind === 'execute') counts.execute++
    else counts.other++

    if (tool.status === 'failed') failedTools++
    else if (tool.status === 'pending' || tool.status === 'in_progress') runningTools++
    else completedTools++

    if (tool.display?.diff) {
      diffAdded += tool.display.diff.added
      diffRemoved += tool.display.diff.removed
    }
  }

  const totalTools = allTools.length
  const planTotal = plan?.length ?? 0
  const planDone = plan ? plan.filter(entry => entry.status === 'completed').length : 0

  const progress = planTotal > 0
    ? { done: planDone, total: planTotal }
    : totalTools > 0
      ? { done: completedTools + failedTools, total: totalTools }
      : null

  // Pick up to 4 most relevant tools for the compact live feed:
  // prioritize currently running/pending tools + most recent completed/failed tools in chronological order.
  const MAX_LIVE = 4
  let liveTools: ToolEntry[]
  if (totalTools <= MAX_LIVE) {
    liveTools = allTools
  } else {
    const activeIndexes = new Set<number>()
    for (let i = allTools.length - 1; i >= 0 && activeIndexes.size < MAX_LIVE; i--) {
      if (allTools[i].status === 'in_progress' || allTools[i].status === 'pending') activeIndexes.add(i)
    }
    for (let i = allTools.length - 1; i >= 0 && activeIndexes.size < MAX_LIVE; i--) {
      activeIndexes.add(i)
    }
    liveTools = [...activeIndexes].sort((a, b) => a - b).map(i => allTools[i])
  }

  return {
    totalTools,
    completedTools,
    runningTools,
    failedTools,
    thoughtCount,
    counts,
    diff: diffAdded > 0 || diffRemoved > 0 ? { added: diffAdded, removed: diffRemoved } : null,
    planTotal,
    planDone,
    progress,
    liveTools,
    hiddenTools: Math.max(0, totalTools - liveTools.length),
    latestThought,
    latestIsThought,
  }
}

export function summaryBreakdownParts(summary: WorkSummary): string[] {
  const parts: string[] = []
  if (summary.counts.read > 0) parts.push(uiText('읽기 {p0}', { p0: summary.counts.read }))
  if (summary.counts.search > 0) parts.push(uiText('검색 {p0}', { p0: summary.counts.search }))
  if (summary.counts.edit > 0) parts.push(uiText('수정 {p0}', { p0: summary.counts.edit }))
  if (summary.counts.execute > 0) parts.push(uiText('실행 {p0}', { p0: summary.counts.execute }))
  if (summary.counts.other > 0) parts.push(uiText('도구 {p0}', { p0: summary.counts.other }))
  if (parts.length === 0 && summary.thoughtCount > 0) parts.push(uiText('생각'))
  return parts
}
