import {
  Brain,
  Check,
  EditPencil,
  GitBranch,
  Globe,
  Group,
  Page,
  Search,
  Terminal as TerminalIcon,
  Trash,
  Xmark,
} from 'iconoir-react'
import { uiText } from '@mew/ui/i18n-core'
import type { AgentTeamStepRun, AgentTeamStepTool } from '../../shared/agent-teams'
import { formatToolRow, type FormattedToolRow, type NormalizedToolKind } from '../utils/agent-tool-format'
import { runtimeOf } from './agentRuntimes'
import { permissionLabel } from './agent-team-editor'

type OpenWorkspaceFile = (project: string, path: string, line: number | null) => void
type TeamToolKind = NormalizedToolKind | 'team'

const TEAM_MCP_TOOL_RE = /^(?:Tool:\s*)?(?:mcp__mew-team__|mcp\.mew-team\.|mew-team(?:: |[./]))(team_list_members|team_dispatch|team_wait|team_status)$/

export interface FormattedTeamTool extends Omit<FormattedToolRow, 'kind'> {
  kind: TeamToolKind
}

function teamMcpName(title: string): 'team_list_members' | 'team_dispatch' | 'team_wait' | 'team_status' | null {
  const match = title.trim().match(TEAM_MCP_TOOL_RE)
  return (match?.[1] as 'team_list_members' | 'team_dispatch' | 'team_wait' | 'team_status' | undefined) ?? null
}

export function formatTeamTool(
  tool: AgentTeamStepTool,
  workspacePath?: string | null,
  fallbackWorkspacePath?: string | null,
): FormattedTeamTool {
  const mcp = teamMcpName(tool.title)
  if (mcp === 'team_list_members') {
    return { kind: 'team', label: uiText('팀원 목록 확인'), mono: false }
  }
  if (mcp === 'team_dispatch') {
    return {
      kind: 'team',
      label: tool.display?.summary
        ? uiText('{p0}에게 작업 분배', { p0: tool.display.summary })
        : uiText('워커 작업 분배'),
      mono: false,
      ...(tool.display?.query ? { query: tool.display.query } : {}),
    }
  }
  if (mcp === 'team_wait') {
    return { kind: 'team', label: uiText('워커 결과 대기'), mono: false }
  }
  if (mcp === 'team_status') {
    return { kind: 'team', label: uiText('워커 상태 확인'), mono: false }
  }
  const basePath = tool.display?.path && workspacePath && tool.display.path.startsWith(workspacePath)
    ? workspacePath
    : (fallbackWorkspacePath ?? workspacePath)
  const formatted = formatToolRow(
    {
      id: tool.id,
      title: tool.title,
      kind: tool.kind ?? 'other',
      status: tool.status,
      ...(tool.display ? { display: tool.display } : {}),
    },
    basePath,
  )
  if (formatted.kind === 'execute' && !formatted.command && tool.display?.command && tool.display.command !== formatted.label) {
    return { ...formatted, command: tool.display.command }
  }
  return formatted
}

export function TeamToolKindIcon({ kind, className }: { kind: TeamToolKind; className: string }) {
  if (kind === 'read') return <Page aria-hidden="true" className={className} />
  if (kind === 'search') return <Search aria-hidden="true" className={className} />
  if (kind === 'edit' || kind === 'move') return <EditPencil aria-hidden="true" className={className} />
  if (kind === 'delete') return <Trash aria-hidden="true" className={className} />
  if (kind === 'execute') return <TerminalIcon aria-hidden="true" className={className} />
  if (kind === 'fetch') return <Globe aria-hidden="true" className={className} />
  if (kind === 'think') return <Brain aria-hidden="true" className={className} />
  if (kind === 'team') return <Group aria-hidden="true" className={className} />
  return <span aria-hidden="true" className="inline-block size-1.5 rounded-full bg-current" />
}

function isToolActive(status: AgentTeamStepTool['status']): boolean {
  return status === 'pending' || status === 'in_progress'
}

function toolStatusLabel(tool: AgentTeamStepTool): string {
  if (tool.denied) return uiText('권한 거부')
  if (tool.status === 'pending') return uiText('대기')
  if (tool.status === 'in_progress') return uiText('실행 중')
  if (tool.status === 'completed') return uiText('완료')
  if (tool.status === 'failed') return uiText('실패')
  return uiText('취소됨')
}

export function summarizeStepTools(step: AgentTeamStepRun, workspacePath?: string | null) {
  const tools = step.tools ?? []
  const counts = { read: 0, search: 0, edit: 0, execute: 0, team: 0, other: 0 }
  let denied = 0
  let failed = 0
  let running = 0
  for (const tool of tools) {
    const formatted = formatTeamTool(tool, workspacePath)
    if (formatted.kind === 'read') counts.read++
    else if (formatted.kind === 'search' || formatted.kind === 'fetch') counts.search++
    else if (formatted.kind === 'edit' || formatted.kind === 'delete' || formatted.kind === 'move') counts.edit++
    else if (formatted.kind === 'execute') counts.execute++
    else if (formatted.kind === 'team') counts.team++
    else counts.other++

    if (tool.denied) denied++
    if (tool.status === 'failed') failed++
    else if (isToolActive(tool.status)) running++
  }

  const parts: string[] = []
  if (counts.team > 0) parts.push(uiText('분배 {p0}', { p0: String(counts.team) }))
  if (counts.read > 0) parts.push(uiText('읽기 {p0}', { p0: counts.read }))
  if (counts.search > 0) parts.push(uiText('검색 {p0}', { p0: counts.search }))
  if (counts.edit > 0) parts.push(uiText('수정 {p0}', { p0: counts.edit }))
  if (counts.execute > 0) parts.push(uiText('실행 {p0}', { p0: counts.execute }))
  if (counts.other > 0) parts.push(uiText('도구 {p0}', { p0: String(counts.other) }))

  const totalCount = Math.max(step.toolCount ?? 0, tools.length)
  return { tools, counts, parts, denied, failed, running, totalCount }
}

function pickCardPreviewTools(tools: AgentTeamStepTool[], max: number): AgentTeamStepTool[] {
  if (tools.length <= max) return tools
  const picked = new Set<number>()
  for (let i = tools.length - 1; i >= 0 && picked.size < max; i--) {
    if (isToolActive(tools[i].status) || tools[i].denied || tools[i].status === 'failed') picked.add(i)
  }
  for (let i = tools.length - 1; i >= 0 && picked.size < max; i--) {
    picked.add(i)
  }
  return [...picked].sort((a, b) => a - b).map(index => tools[index])
}

/** Compact live action preview rendered directly inside teammate cards so parallel work is readable at a glance. */
export function TeammateCardTicker({
  step,
  workspacePath,
  fallbackWorkspacePath,
  maxLines = 2,
}: {
  step: AgentTeamStepRun
  workspacePath?: string | null
  fallbackWorkspacePath?: string | null
  maxLines?: number
}) {
  const tools = step.tools ?? []
  const previewTools = pickCardPreviewTools(tools, maxLines)

  if (previewTools.length > 0) {
    return (
      <div data-team-card-ticker={step.id} className="space-y-0.5 pt-0.5">
        {previewTools.map(tool => {
          const formatted = formatTeamTool(tool, workspacePath, fallbackWorkspacePath)
          const active = isToolActive(tool.status)
          const failed = tool.status === 'failed' || tool.denied
          return (
            <div key={tool.id} className="flex min-w-0 items-center gap-1.5 text-[10.5px]">
              <TeamToolKindIcon
                kind={formatted.kind}
                className={`size-3 shrink-0 ${failed ? 'text-danger' : active ? 'text-accent' : 'text-ink-muted'}`}
              />
              <span
                className={`min-w-0 truncate ${formatted.mono ? 'font-mono text-[10px]' : ''} ${failed
                  ? 'text-danger'
                  : active
                    ? 'text-ink'
                    : 'text-ink-secondary'}`}
              >
                {formatted.label}
              </span>
              {formatted.pathText && (
                <span className="max-w-[45%] shrink-0 truncate rounded bg-surface-raised/80 px-1 py-px font-mono text-[9.5px] text-ink-muted">
                  {formatted.pathText}
                </span>
              )}
              {formatted.diff && (
                <span className="inline-flex shrink-0 gap-0.5 font-mono text-[9.5px] tabular-nums">
                  {formatted.diff.added > 0 && <span className="text-success">+{formatted.diff.added}</span>}
                  {formatted.diff.removed > 0 && <span className="text-danger">-{formatted.diff.removed}</span>}
                </span>
              )}
              <span className="ml-auto flex shrink-0 items-center">
                {tool.denied ? (
                  <span className="rounded bg-danger/12 px-1 py-px text-[9.5px] font-medium text-danger">
                    {uiText('권한 거부')}
                  </span>
                ) : failed ? (
                  <Xmark width={10} height={10} strokeWidth={2.2} className="text-danger" aria-hidden="true" />
                ) : active ? (
                  <span aria-hidden="true" className="agent-work-spinner" />
                ) : (
                  <Check width={10} height={10} strokeWidth={2.4} className="text-success/80" aria-hidden="true" />
                )}
              </span>
            </div>
          )
        })}
      </div>
    )
  }

  if (step.state === 'running' && (step.thought || step.activity || step.outputTail)) {
    const line = step.thought || step.activity || step.outputTail?.trim().split('\n').at(-1) || ''
    return (
      <div className="flex min-w-0 items-center gap-1.5 pt-0.5 text-[10.5px] text-accent">
        {step.thought
          ? <Brain aria-hidden="true" className="size-3 shrink-0" />
          : <span aria-hidden="true" className="agent-work-spinner shrink-0" />}
        <span className="min-w-0 truncate">{line}</span>
      </div>
    )
  }

  return null
}

/** Full structured tool timeline + live thought + output inspector for a selected team member. */
export function TeammateInspector({
  step,
  stateBadge,
  runSlotId,
  project = '.workspace',
  workspacePath,
  fallbackWorkspacePath,
  renderMarkdownContent,
  onOpenFile,
  onOpenWorktreeSlot,
  onClose,
}: {
  step: AgentTeamStepRun
  stateBadge: { label: string; className: string }
  runSlotId?: string | null
  project?: string
  workspacePath?: string | null
  fallbackWorkspacePath?: string | null
  renderMarkdownContent: (text: string, cwd?: string | null) => React.ReactNode
  onOpenFile?: OpenWorkspaceFile
  onOpenWorktreeSlot?: (slotId: string) => void
  onClose?: () => void
}) {
  const runtime = runtimeOf(step.runtime)
  const effectiveCwd = step.cwd || workspacePath
  const summary = summarizeStepTools(step, effectiveCwd)
  const content = step.summary || step.outputTail || ''

  return (
    <div
      data-team-step-detail={step.id}
      className="space-y-2 rounded-lg border border-edge bg-surface-deep/55 p-2.5 text-xs dark:bg-surface-deep/75"
    >
      {/* Teammate Identity Header */}
      <div className="flex items-start gap-1.5">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <span className="flex size-4 shrink-0 items-center justify-center text-ink-secondary">
            <runtime.Glyph />
          </span>
          <span className="font-semibold text-ink">{step.memberName}</span>
          <span className="text-[11px] text-ink-muted">
            {runtime.label}{step.modelId ? ` · ${step.modelId}` : ''}
          </span>
          <span className="rounded bg-surface-raised px-1.5 py-0.5 text-[10px] text-ink-secondary">
            {permissionLabel(step.permission)}
          </span>
          {step.slotId && step.slotId !== runSlotId && onOpenWorktreeSlot && (
            <button
              type="button"
              onClick={() => onOpenWorktreeSlot(step.slotId!)}
              className="inline-flex items-center gap-1 rounded border border-edge px-1.5 py-0.5 text-[10px] text-ink-secondary hover:bg-surface-raised hover:text-ink"
            >
              <GitBranch width={10} height={10} aria-hidden="true" />
              <span>{step.slotId}</span>
            </button>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${stateBadge.className}`}>
            {stateBadge.label}
          </span>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={uiText('상세 닫기')}
              className="flex size-5 items-center justify-center rounded text-ink-muted hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
            >
              <Xmark width={12} height={12} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Assigned Subtask for Coordinator Workers */}
      {step.kind === 'dispatch' && step.task && (
        <div className="rounded-md border border-edge/60 bg-surface/65 px-2.5 py-1.5 text-[11px]">
          <span className="mr-1.5 text-[10px] font-medium text-ink-muted">{uiText('할당된 작업')}</span>
          <span className="text-ink-secondary break-words">{step.task}</span>
        </div>
      )}

      {/* Structured Tool Activity Timeline */}
      {summary.tools.length > 0 ? (
        <div data-team-tool-list={step.id} className="overflow-hidden rounded-md border border-edge/70 bg-surface/65">
          <div className="flex flex-wrap items-center gap-1.5 border-b border-edge/60 px-2.5 py-1 text-[10.5px] text-ink-muted">
            <span className="font-medium text-ink-secondary">{uiText('작업 기록')}</span>
            {summary.parts.length > 0 && (
              <span className="truncate">{summary.parts.join(' · ')}</span>
            )}
            {summary.denied > 0 && (
              <span className="rounded bg-danger/12 px-1.5 py-px text-[10px] font-medium text-danger">
                {uiText('거부 {p0}', { p0: String(summary.denied) })}
              </span>
            )}
            <span className="ml-auto shrink-0 tabular-nums">
              {uiText('도구 {p0}', { p0: String(summary.totalCount) })}
            </span>
          </div>
          <div className="max-h-52 divide-y divide-edge/50 overflow-y-auto overscroll-contain px-2.5">
            {summary.totalCount > summary.tools.length && (
              <div className="py-1 text-[10.5px] text-ink-muted">
                {uiText('이전 단계 {p0}', { p0: summary.totalCount - summary.tools.length })}
              </div>
            )}
            {summary.tools.map(tool => {
              const formatted = formatTeamTool(tool, effectiveCwd, fallbackWorkspacePath)
              const active = isToolActive(tool.status)
              const failed = tool.status === 'failed' || tool.denied
              return (
                <div key={tool.id} data-team-tool={tool.id} className="flex min-w-0 items-start gap-2 py-1.5 text-xs">
                  <TeamToolKindIcon
                    kind={formatted.kind}
                    className={`mt-0.5 size-3.5 shrink-0 ${failed ? 'text-danger' : active ? 'text-accent' : 'text-ink-muted'}`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <span
                        className={`select-text min-w-0 break-words [overflow-wrap:anywhere] ${formatted.mono ? 'font-mono text-[11px]' : ''} ${active
                          ? 'text-ink-bright'
                          : failed
                            ? 'text-danger'
                            : 'text-ink-secondary'}`}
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
                          <span title={formatted.fullPath} className="agent-work-chip max-w-full truncate text-ink-muted">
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
                        <span className="inline-flex shrink-0 gap-1 font-mono text-[10.5px] tabular-nums">
                          {formatted.diff.added > 0 && <span className="text-success">+{formatted.diff.added}</span>}
                          {formatted.diff.removed > 0 && <span className="text-danger">-{formatted.diff.removed}</span>}
                        </span>
                      )}

                      {formatted.exitCode != null && formatted.exitCode !== 0 && (
                        <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-danger">
                          exit {formatted.exitCode}
                        </span>
                      )}
                    </div>

                    {formatted.command && (
                      <div className="mt-0.5 flex items-center gap-1 truncate font-mono text-[10.5px] text-ink-muted">
                        <span aria-hidden="true" className="text-accent/70">$</span>
                        <span className="truncate">{formatted.command}</span>
                      </div>
                    )}
                  </div>

                  <span
                    className={`mt-0.5 inline-flex shrink-0 items-center gap-1 text-[10px] ${tool.denied
                      ? 'rounded bg-danger/12 px-1.5 py-px font-medium text-danger'
                      : failed
                        ? 'text-danger'
                        : active
                          ? 'text-accent'
                          : 'text-ink-muted'}`}
                  >
                    {active && <span aria-hidden="true" className="agent-work-spinner" />}
                    {!active && !failed && !tool.denied && (
                      <Check width={10} height={10} strokeWidth={2.4} className="text-success/85" aria-hidden="true" />
                    )}
                    <span>{toolStatusLabel(tool)}</span>
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      ) : step.state === 'running' && step.activity ? (
        <div className="flex items-center gap-1.5 rounded-md border border-edge/60 bg-surface/65 px-2.5 py-1.5 text-[11px] text-accent">
          <span aria-hidden="true" className="agent-work-spinner shrink-0" />
          <span className="min-w-0 truncate">{step.activity}</span>
        </div>
      ) : null}

      {/* Live Thought Snippet */}
      {step.state === 'running' && step.thought && (
        <div data-team-step-thought className="flex items-start gap-1.5 rounded-md bg-surface/50 px-2.5 py-1.5 text-[11px] text-ink-muted">
          <Brain aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-accent/80" />
          <span className="line-clamp-2 min-w-0 break-words">{step.thought}</span>
        </div>
      )}

      {/* Markdown Output / Report */}
      {content && (
        <div className="max-h-60 overflow-y-auto overscroll-contain rounded-md border border-edge/60 bg-surface/60 px-2.5 py-2">
          {renderMarkdownContent(content, effectiveCwd)}
        </div>
      )}

      {/* Changed Files */}
      {step.changedFiles && step.changedFiles.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {step.changedFiles.slice(0, 12).map(file => (
            onOpenFile ? (
              <button
                key={file}
                type="button"
                onClick={() => onOpenFile(project, file, null)}
                className="rounded bg-surface-raised px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
              >
                {file}
              </button>
            ) : (
              <span key={file} className="rounded bg-surface-raised px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">{file}</span>
            )
          ))}
          {step.changedFiles.length > 12 && (
            <span className="text-[10px] text-ink-muted">+{step.changedFiles.length - 12}</span>
          )}
        </div>
      )}

      {step.error && (
        <p role="alert" className="rounded-md border border-danger/30 bg-danger/8 px-2.5 py-1.5 text-xs text-danger break-words">
          {step.error}
        </p>
      )}
    </div>
  )
}
