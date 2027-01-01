import { useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Clock,
  Crown,
  EditPencil,
  GitBranch,
  NavArrowDown,
  NavArrowUp,
  Plus,
  Trash,
} from 'iconoir-react'
import { ConfirmDialog, HoverTipLayer, SelectField } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { useUiLocale } from '@mew/ui/i18n'
import { useWorkspaceApi } from '../api/workspace-api-context'
import {
  DEFAULT_MAX_DISPATCHES,
  DEFAULT_MAX_PARALLEL,
  DEFAULT_TEAM_ICON,
  MAX_DISPATCHES_LIMIT,
  MAX_PARALLEL_LIMIT,
  MAX_TEAM_MEMBERS,
  createBuiltInTeamTemplates,
  type AgentTeamConfig,
  type AgentTeamIconId,
  type AgentTeamInput,
  type AgentTeamMember,
  type AgentTeamMode,
  type AgentTeamPermission,
} from '../../shared/agent-teams'
import { AgentChoiceFields } from './AgentChoiceFields'
import { DEFAULT_RUNTIME_ID, runtimeOf } from './agentRuntimes'
import { AGENT_TEAM_ICONS, AgentTeamGlyph, resolveTeamIcon, teamIconLabel } from './agent-team-icons'
import { SettingsGroup, SettingsList, SettingsSearch } from './agent-settings-list'

export function permissionOptions(): Array<{ value: AgentTeamPermission; label: string }> {
  return [
    { value: 'full', label: uiText('전체 허용') },
    { value: 'read-only', label: uiText('읽기 전용') },
    { value: 'default', label: uiText('기본 권한') },
  ]
}

export function permissionLabel(permission: AgentTeamPermission): string {
  return permissionOptions().find(option => option.value === permission)?.label ?? permission
}

export function emptyTeamMember(index: number, runtime = DEFAULT_RUNTIME_ID, permission: AgentTeamPermission = 'full'): AgentTeamMember {
  return {
    id: `member-${index + 1}`,
    name: index === 0 ? uiText('에이전트 1') : uiText('에이전트 {p0}', { p0: String(index + 1) }),
    role: '',
    runtime,
    modelId: '',
    permission,
  }
}

export function emptyTeamDraft(mode: AgentTeamMode = 'coordinator'): AgentTeamInput {
  return {
    name: '',
    icon: DEFAULT_TEAM_ICON,
    role: '',
    mode,
    ...(mode === 'coordinator'
      ? { lead: { ...emptyTeamMember(0, DEFAULT_RUNTIME_ID, 'read-only'), id: 'lead', name: uiText('헤드 에이전트') } }
      : {}),
    members: [
      mode === 'pipeline'
        ? { ...emptyTeamMember(0, DEFAULT_RUNTIME_ID, 'read-only'), id: 'stage-1', name: uiText('설계자') }
        : { ...emptyTeamMember(0, DEFAULT_RUNTIME_ID, 'full'), id: 'worker-1', name: uiText('구현자') },
    ],
    maxDispatches: DEFAULT_MAX_DISPATCHES,
    maxParallel: DEFAULT_MAX_PARALLEL,
    isolateWorktree: true,
  }
}

export function teamToDraft(team: AgentTeamConfig): AgentTeamInput {
  const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = team
  return {
    ...rest,
    icon: resolveTeamIcon(team.icon),
    role: team.role ?? '',
    members: team.members.map(member => ({ ...member })),
    ...(team.lead ? { lead: { ...team.lead } } : {}),
  }
}

function ModeSchematic({ mode, active }: { mode: AgentTeamMode; active: boolean }) {
  const stroke = active ? 'var(--color-accent)' : 'currentColor'
  if (mode === 'coordinator') {
    return (
      <svg width="36" height="24" viewBox="0 0 36 24" fill="none" aria-hidden="true" className="shrink-0">
        <path d="M18 8 C18 13, 7 11, 7 16" stroke={stroke} strokeWidth="1.5" strokeLinecap="round" opacity={active ? 0.9 : 0.45} />
        <path d="M18 8 L18 16" stroke={stroke} strokeWidth="1.5" strokeLinecap="round" opacity={active ? 0.9 : 0.45} />
        <path d="M18 8 C18 13, 29 11, 29 16" stroke={stroke} strokeWidth="1.5" strokeLinecap="round" opacity={active ? 0.9 : 0.45} />
        <circle cx="18" cy="5.5" r="3" fill={stroke} opacity={active ? 1 : 0.65} />
        <circle cx="7" cy="18.5" r="2.2" fill={stroke} opacity={active ? 0.75 : 0.45} />
        <circle cx="18" cy="18.5" r="2.2" fill={stroke} opacity={active ? 0.75 : 0.45} />
        <circle cx="29" cy="18.5" r="2.2" fill={stroke} opacity={active ? 0.75 : 0.45} />
      </svg>
    )
  }
  return (
    <svg width="36" height="24" viewBox="0 0 36 24" fill="none" aria-hidden="true" className="shrink-0">
      <path d="M9 12 C11 12, 12 12, 14 12" stroke={stroke} strokeWidth="1.5" strokeLinecap="round" opacity={active ? 0.9 : 0.45} />
      <path d="M22 12 C24 12, 25 12, 27 12" stroke={stroke} strokeWidth="1.5" strokeLinecap="round" opacity={active ? 0.9 : 0.45} />
      <circle cx="6" cy="12" r="2.6" fill={stroke} opacity={active ? 0.85 : 0.5} />
      <circle cx="18" cy="12" r="2.6" fill={stroke} opacity={active ? 0.95 : 0.55} />
      <circle cx="30" cy="12" r="2.6" fill={stroke} opacity={active ? 0.85 : 0.5} />
    </svg>
  )
}

function CoordinatorConnectors({ count }: { count: number }) {
  const columns = count <= 1 ? 1 : 2
  const width = 280
  const height = 22
  const centers = columns === 1 ? [width / 2] : [width * 0.25, width * 0.75]
  return (
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true" className="mx-auto hidden h-5 w-full text-edge-bright sm:block">
      {centers.map((x, idx) => (
        <path
          key={idx}
          d={`M ${width / 2} 0 C ${width / 2} ${height * 0.55}, ${x} ${height * 0.45}, ${x} ${height}`}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  )
}

function AgentNodeChip({
  member,
  badge,
  selected,
  isLead = false,
  nodeId,
  onSelect,
}: {
  member: AgentTeamMember
  badge: string
  selected: boolean
  isLead?: boolean
  nodeId: string
  onSelect: () => void
}) {
  const runtime = runtimeOf(member.runtime)
  return (
    <button
      type="button"
      data-team-node={nodeId}
      aria-pressed={selected}
      onClick={onSelect}
      className={`group flex min-w-0 items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-accent ${selected
        ? 'border-accent bg-surface-deep/50 dark:bg-surface/75'
        : 'border-edge-strong bg-surface-deep/50 hover:border-edge-bright dark:bg-surface/75'}`}
    >
      <span className={`flex size-6 shrink-0 items-center justify-center rounded-md ${isLead ? 'bg-accent/12 text-accent' : 'bg-surface-raised text-ink-secondary'}`}>
        <runtime.Glyph />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-center gap-1">
          {isLead && <Crown width={11} height={11} className="shrink-0 text-accent" aria-hidden="true" />}
          <span className="truncate text-xs font-medium text-ink">{member.name || badge}</span>
        </span>
        <span className="truncate text-[10px] text-ink-muted">
          {runtime.label}{member.modelId ? ` · ${member.modelId}` : ''} · {permissionLabel(member.permission)}
        </span>
      </span>
    </button>
  )
}

const TEMPLATE_TOKENS = ['{{task}}', '{{prev.summary}}', '{{git.changedFiles}}'] as const

export function AgentTeamEditor({
  draft,
  isNew,
  busy = false,
  error = null,
  portalContainer,
  onChange,
  onSave,
  onCancel,
  onDelete,
}: {
  draft: AgentTeamInput
  isNew: boolean
  busy?: boolean
  error?: string | null
  portalContainer?: HTMLElement | null
  onChange: (next: AgentTeamInput) => void
  onSave: () => void
  onCancel: () => void
  onDelete?: () => void
}) {
  useUiLocale()
  const [iconPickerOpen, setIconPickerOpen] = useState(false)
  const [selectedNode, setSelectedNode] = useState<'lead' | number>(() => draft.mode === 'coordinator' ? 'lead' : 0)
  const templates = useMemo(() => createBuiltInTeamTemplates(DEFAULT_RUNTIME_ID, DEFAULT_RUNTIME_ID), [])
  const perms = permissionOptions()

  const activeNode: 'lead' | number = draft.mode === 'coordinator'
    ? (selectedNode === 'lead' ? 'lead' : Math.min(typeof selectedNode === 'number' ? selectedNode : 0, Math.max(0, draft.members.length - 1)))
    : Math.min(typeof selectedNode === 'number' ? selectedNode : 0, Math.max(0, draft.members.length - 1))

  const selectedMember = activeNode === 'lead' ? draft.lead : draft.members[activeNode]
  const currentIcon = resolveTeamIcon(draft.icon)

  const setMode = (mode: AgentTeamMode) => {
    const nextLead = mode === 'coordinator'
      ? (draft.lead ?? { ...emptyTeamMember(0, DEFAULT_RUNTIME_ID, 'read-only'), id: 'lead', name: uiText('헤드 에이전트') })
      : draft.lead
    onChange({ ...draft, mode, ...(nextLead ? { lead: nextLead } : {}) })
    setSelectedNode(mode === 'coordinator' ? 'lead' : 0)
  }

  const updateSelectedMember = (next: AgentTeamMember) => {
    if (activeNode === 'lead') {
      onChange({ ...draft, lead: next })
      return
    }
    onChange({
      ...draft,
      members: draft.members.map((item, idx) => idx === activeNode ? next : item),
    })
  }

  const addMember = () => {
    if (draft.members.length >= MAX_TEAM_MEMBERS) return
    const nextIndex = draft.members.length
    const nextMember = emptyTeamMember(nextIndex, DEFAULT_RUNTIME_ID, 'full')
    onChange({ ...draft, members: [...draft.members, nextMember] })
    setSelectedNode(nextIndex)
  }

  const moveMember = (index: number, delta: -1 | 1) => {
    const target = index + delta
    if (target < 0 || target >= draft.members.length) return
    const next = [...draft.members]
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved)
    onChange({ ...draft, members: next })
    setSelectedNode(target)
  }

  const removeMember = (index: number) => {
    if (draft.members.length <= 1) return
    const next = draft.members.filter((_, idx) => idx !== index)
    onChange({ ...draft, members: next })
    setSelectedNode(Math.min(index, next.length - 1))
  }

  const inspectorTitle = activeNode === 'lead'
    ? uiText('헤드 에이전트')
    : draft.mode === 'pipeline'
      ? uiText('단계 {p0}', { p0: String(activeNode + 1) })
      : uiText('워커 {p0}', { p0: String(activeNode + 1) })

  return (
    <div data-agent-team-editor className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3">
        {error && <p role="alert" className="rounded border border-danger/40 bg-surface/90 px-2.5 py-1.5 text-xs text-danger select-text">{error}</p>}

        {isNew && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-ink-muted">{uiText('템플릿으로 시작')}</div>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {templates.map(template => (
                <button
                  key={template.name}
                  type="button"
                  disabled={busy}
                  data-team-template-fill={template.mode}
                  onClick={() => {
                    onChange({
                      ...template,
                      members: template.members.map(item => ({ ...item })),
                      ...(template.lead ? { lead: { ...template.lead } } : {}),
                    })
                    setSelectedNode(template.mode === 'coordinator' ? 'lead' : 0)
                  }}
                  className="flex items-center gap-2 rounded-lg border border-dashed border-edge-strong bg-surface-deep/40 px-2.5 py-2 text-left transition-colors hover:border-edge-bright hover:bg-ink/5 disabled:opacity-40 dark:bg-surface/40"
                >
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-accent/10 text-accent">
                    <AgentTeamGlyph icon={template.icon} size={15} />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-xs font-medium text-ink">{template.name}</span>
                    <span className="truncate text-[11px] text-ink-muted">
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

        {/* Identity: Icon + Name + Team Role */}
        <div className="space-y-2">
          <div className="flex items-end gap-2">
            <div>
              <div className="mb-1 text-[11px] font-medium text-ink-muted">{uiText('아이콘')}</div>
              <button
                type="button"
                data-team-icon-trigger
                aria-expanded={iconPickerOpen}
                aria-label={uiText('팀 아이콘 선택: {p0}', { p0: teamIconLabel(currentIcon) })}
                data-tip={uiText('팀 아이콘 선택')}
                disabled={busy}
                onClick={() => setIconPickerOpen(open => !open)}
                className={`flex size-8 items-center justify-center rounded-md border text-accent transition-colors focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40 pointer-coarse:size-9 ${iconPickerOpen
                  ? 'border-accent bg-accent/10'
                  : 'border-edge-strong bg-surface-deep/75 hover:border-edge-bright dark:bg-surface'}`}
              >
                <AgentTeamGlyph icon={currentIcon} size={16} />
              </button>
            </div>
            <div className="min-w-0 flex-1">
              <div className="mb-1 text-[11px] font-medium text-ink-muted">{uiText('팀 이름')}</div>
              <input
                type="text"
                aria-label={uiText('팀 이름')}
                value={draft.name}
                disabled={busy}
                placeholder={uiText('예: 계획 → 구현 → 리뷰')}
                onChange={event => onChange({ ...draft, name: event.target.value })}
                className="min-h-8 w-full rounded-md border border-edge-strong bg-surface-deep/75 px-2.5 text-xs text-ink placeholder:text-ink-muted dark:bg-surface pointer-coarse:min-h-9"
              />
            </div>
          </div>

          {iconPickerOpen && (
            <div data-team-icon-grid role="listbox" aria-label={uiText('팀 아이콘 목록')} className="grid grid-cols-8 gap-1 rounded-lg border border-edge bg-surface/75 p-2">
              {AGENT_TEAM_ICONS.map(iconId => {
                const active = currentIcon === iconId
                const label = teamIconLabel(iconId)
                return (
                  <button
                    key={iconId}
                    type="button"
                    role="option"
                    aria-selected={active}
                    data-team-icon-option={iconId}
                    aria-label={label}
                    data-tip={label}
                    onClick={() => {
                      onChange({ ...draft, icon: iconId as AgentTeamIconId })
                      setIconPickerOpen(false)
                    }}
                    className={`flex h-8 items-center justify-center rounded-md border transition-colors focus-visible:outline-2 focus-visible:outline-accent ${active
                      ? 'border-accent bg-accent/12 text-accent'
                      : 'border-transparent text-ink-secondary hover:bg-ink/10 hover:text-ink'}`}
                  >
                    <AgentTeamGlyph icon={iconId} size={16} />
                  </button>
                )
              })}
            </div>
          )}

          <div>
            <div className="mb-1 text-[11px] font-medium text-ink-muted">{uiText('팀 역할')}</div>
            <textarea
              aria-label={uiText('팀 역할')}
              rows={2}
              disabled={busy}
              value={draft.role ?? ''}
              placeholder={uiText('이 팀의 전문 분야와 전반적인 작업 목표를 입력하세요 (선택)')}
              onChange={event => onChange({ ...draft, role: event.target.value })}
              className="w-full resize-y rounded-md border border-edge-strong bg-surface-deep/75 px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-muted dark:bg-surface"
            />
          </div>
        </div>

        {/* Orchestration Mode */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-ink-muted">{uiText('협업 방식')}</div>
          <div role="radiogroup" aria-label={uiText('오케스트레이션 모드')} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {([
              ['coordinator', uiText('헤드 에이전트 총괄'), uiText('헤드가 작업을 분석해 워커들에게 동적 분배')],
              ['pipeline', uiText('노드 순차 연결'), uiText('에이전트를 노드처럼 이어 순서대로 전달')],
            ] as const).map(([mode, heading, subtitle]) => {
              const active = draft.mode === mode
              return (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-team-mode-option={mode}
                  disabled={busy}
                  onClick={() => setMode(mode)}
                  className={`flex items-center gap-2.5 rounded-lg border p-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40 ${active
                    ? 'border-accent bg-accent/8'
                    : 'border-edge bg-surface/60 hover:border-edge-bright hover:bg-surface/90'}`}
                >
                  <ModeSchematic mode={mode} active={active} />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-xs font-semibold text-ink">{heading}</span>
                    <span className="text-[11px] leading-snug text-ink-secondary">{subtitle}</span>
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Visual Interactive Topology Canvas */}
        <div data-team-topology={draft.mode} className="space-y-2 rounded-lg border border-edge bg-surface/50 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink">
              {draft.mode === 'coordinator' ? uiText('에이전트 구성') : uiText('실행 노드 연결')}
            </span>
            <span className="text-[11px] text-ink-muted">{uiText('노드를 눌러 세부 설정')}</span>
          </div>

          {draft.mode === 'coordinator' ? (
            <div className="flex flex-col items-center">
              {draft.lead && (
                <div className="w-full max-w-xs">
                  <AgentNodeChip
                    member={draft.lead}
                    badge={uiText('헤드 에이전트')}
                    selected={activeNode === 'lead'}
                    isLead
                    nodeId="lead"
                    onSelect={() => setSelectedNode('lead')}
                  />
                </div>
              )}
              <CoordinatorConnectors count={draft.members.length + (draft.members.length < MAX_TEAM_MEMBERS ? 1 : 0)} />
              <div className="grid w-full grid-cols-1 gap-1.5 sm:grid-cols-2">
                {draft.members.map((member, index) => (
                  <AgentNodeChip
                    key={`${member.id}-${index}`}
                    member={member}
                    badge={uiText('워커 {p0}', { p0: String(index + 1) })}
                    selected={activeNode === index}
                    nodeId={`member-${index}`}
                    onSelect={() => setSelectedNode(index)}
                  />
                ))}
                {draft.members.length < MAX_TEAM_MEMBERS && (
                  <button
                    type="button"
                    data-team-add-member
                    disabled={busy}
                    onClick={addMember}
                    className="flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-dashed border-edge-strong px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-bright hover:bg-ink/5 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40"
                  >
                    <Plus width={14} height={14} aria-hidden="true" />
                    <span>{uiText('워커 추가')}</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              {draft.members.map((member, index) => (
                <div key={`${member.id}-${index}`} className="flex max-w-full items-center gap-1.5">
                  <AgentNodeChip
                    member={member}
                    badge={uiText('단계 {p0}', { p0: String(index + 1) })}
                    selected={activeNode === index}
                    nodeId={`member-${index}`}
                    onSelect={() => setSelectedNode(index)}
                  />
                  {index < draft.members.length - 1 && (
                    <span className="flex shrink-0 items-center gap-0.5 text-ink-muted" aria-hidden="true">
                      {member.pauseAfter && (
                        <span className="flex size-4 items-center justify-center rounded-full bg-orange-500/15 text-orange-500" title={uiText('완료 후 승인 대기')}>
                          <Clock width={10} height={10} />
                        </span>
                      )}
                      <ArrowRight width={13} height={13} />
                    </span>
                  )}
                </div>
              ))}
              {draft.members.length < MAX_TEAM_MEMBERS && (
                <button
                  type="button"
                  data-team-add-member
                  disabled={busy}
                  onClick={addMember}
                  className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-dashed border-edge-strong px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-edge-bright hover:bg-ink/5 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40"
                >
                  <Plus width={14} height={14} aria-hidden="true" />
                  <span>{uiText('단계 추가')}</span>
                </button>
              )}
            </div>
          )}

          {/* Execution & Guardrail Options */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-edge pt-2 text-xs">
            <label className="flex cursor-pointer items-center gap-1.5 text-ink-secondary">
              <input
                type="checkbox"
                checked={draft.isolateWorktree !== false}
                disabled={busy}
                onChange={event => onChange({ ...draft, isolateWorktree: event.target.checked })}
                className="accent-accent"
              />
              <GitBranch width={12} height={12} aria-hidden="true" />
              <span>{uiText('격리 워크트리 사용')}</span>
            </label>
            {draft.mode === 'coordinator' && (
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5 text-[11px] text-ink-muted">
                  <span>{uiText('최대 워커 호출')}</span>
                  <input
                    type="number"
                    min={1}
                    max={MAX_DISPATCHES_LIMIT}
                    value={draft.maxDispatches ?? DEFAULT_MAX_DISPATCHES}
                    disabled={busy}
                    onChange={event => onChange({ ...draft, maxDispatches: Number(event.target.value) || DEFAULT_MAX_DISPATCHES })}
                    className="h-6 w-14 rounded border border-edge-strong bg-surface-deep/75 px-1.5 text-xs tabular-nums text-ink dark:bg-surface"
                  />
                </label>
                <label className="flex items-center gap-1.5 text-[11px] text-ink-muted">
                  <span>{uiText('최대 병렬 워커')}</span>
                  <input
                    type="number"
                    min={1}
                    max={MAX_PARALLEL_LIMIT}
                    value={draft.maxParallel ?? DEFAULT_MAX_PARALLEL}
                    disabled={busy}
                    onChange={event => onChange({ ...draft, maxParallel: Number(event.target.value) || DEFAULT_MAX_PARALLEL })}
                    className="h-6 w-14 rounded border border-edge-strong bg-surface-deep/75 px-1.5 text-xs tabular-nums text-ink dark:bg-surface"
                  />
                </label>
              </div>
            )}
          </div>
        </div>

        {/* Focused Selected-Agent Inspector */}
        {selectedMember && (
          <div
            data-team-member-editor={activeNode === 'lead' ? 'lead' : String(activeNode)}
            className="space-y-2.5 rounded-lg border border-edge bg-surface/75 p-3"
          >
            <div className="flex items-center gap-1.5">
              <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold ${activeNode === 'lead' ? 'bg-accent/12 text-accent' : 'bg-surface-raised text-ink-secondary'}`}>
                {activeNode === 'lead' && <Crown width={11} height={11} aria-hidden="true" />}
                {inspectorTitle}
              </span>
              <input
                type="text"
                aria-label={`${inspectorTitle} ${uiText('이름')}`}
                value={selectedMember.name}
                disabled={busy}
                placeholder={uiText('역할 이름')}
                onChange={event => updateSelectedMember({ ...selectedMember, name: event.target.value })}
                className="min-h-7 min-w-0 flex-1 rounded-md border border-edge-strong bg-surface-deep/75 px-2 text-xs text-ink placeholder:text-ink-muted dark:bg-surface pointer-coarse:min-h-8"
              />
              {activeNode !== 'lead' && draft.mode === 'pipeline' && (
                <>
                  <button
                    type="button"
                    disabled={busy || activeNode === 0}
                    aria-label={uiText('위로 이동')}
                    data-tip={uiText('앞으로 이동')}
                    onClick={() => moveMember(activeNode, -1)}
                    className="flex size-6 items-center justify-center rounded text-ink-secondary hover:bg-ink/10 hover:text-ink disabled:opacity-35"
                  >
                    <NavArrowUp width={14} height={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={busy || activeNode === draft.members.length - 1}
                    aria-label={uiText('아래로 이동')}
                    data-tip={uiText('뒤로 이동')}
                    onClick={() => moveMember(activeNode, 1)}
                    className="flex size-6 items-center justify-center rounded text-ink-secondary hover:bg-ink/10 hover:text-ink disabled:opacity-35"
                  >
                    <NavArrowDown width={14} height={14} aria-hidden="true" />
                  </button>
                </>
              )}
              {activeNode !== 'lead' && (
                <button
                  type="button"
                  disabled={busy || draft.members.length <= 1}
                  aria-label={uiText('구성원 삭제')}
                  data-tip={uiText('구성원 삭제')}
                  onClick={() => removeMember(activeNode)}
                  className="flex size-6 items-center justify-center rounded text-ink-secondary hover:bg-ink/10 hover:text-danger disabled:opacity-35"
                >
                  <Trash width={14} height={14} aria-hidden="true" />
                </button>
              )}
            </div>

            <AgentChoiceFields
              label={inspectorTitle}
              portalContainer={portalContainer}
              value={{
                runtime: selectedMember.runtime,
                modelId: selectedMember.modelId,
                thinkingId: selectedMember.thinkingId,
                thinkingConfigId: selectedMember.thinkingConfigId,
              }}
              disabled={busy}
              onChange={choice => {
                if (!choice) return
                updateSelectedMember({
                  ...selectedMember,
                  runtime: choice.runtime,
                  modelId: choice.modelId,
                  thinkingId: choice.thinkingId,
                  thinkingConfigId: choice.thinkingConfigId,
                })
              }}
            />

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                <div className="mb-1 text-xs text-ink-muted">{uiText('권한')}</div>
                <SelectField
                  portalContainer={portalContainer}
                  label={`${inspectorTitle} ${uiText('권한')}`}
                  value={selectedMember.permission}
                  disabled={busy}
                  options={perms}
                  onChange={value => updateSelectedMember({ ...selectedMember, permission: value as AgentTeamPermission })}
                />
              </div>
              {activeNode !== 'lead' && draft.mode === 'pipeline' && (
                <label className="flex cursor-pointer items-center gap-2 self-end pb-1.5 text-xs text-ink-secondary">
                  <input
                    type="checkbox"
                    checked={!!selectedMember.pauseAfter}
                    disabled={busy}
                    onChange={event => updateSelectedMember({ ...selectedMember, pauseAfter: event.target.checked })}
                    className="accent-accent"
                  />
                  <span>{uiText('완료 후 승인 대기')}</span>
                </label>
              )}
            </div>

            <div>
              <div className="mb-1 flex flex-wrap items-center justify-between gap-1">
                <span className="text-xs text-ink-muted">{uiText('역할 지시')}</span>
                {activeNode !== 'lead' && draft.mode === 'pipeline' && (
                  <div className="flex flex-wrap gap-1">
                    {TEMPLATE_TOKENS.map(token => (
                      <button
                        key={token}
                        type="button"
                        disabled={busy}
                        onClick={() => updateSelectedMember({
                          ...selectedMember,
                          role: selectedMember.role ? `${selectedMember.role} ${token}` : token,
                        })}
                        className="rounded bg-surface-raised px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary hover:bg-ink/10 hover:text-ink"
                      >{token}</button>
                    ))}
                  </div>
                )}
              </div>
              <textarea
                aria-label={`${inspectorTitle} ${uiText('역할 지시')}`}
                rows={3}
                disabled={busy}
                value={selectedMember.role}
                placeholder={activeNode === 'lead'
                  ? uiText('워커에게 작업을 어떻게 분배하고 취합할지 작성하세요.')
                  : uiText('이 에이전트가 수행할 역할이나 프롬프트 템플릿({{task}}, {{prev.summary}})을 작성하세요.')}
                onChange={event => updateSelectedMember({ ...selectedMember, role: event.target.value })}
                className="w-full resize-y rounded-md border border-edge-strong bg-surface-deep/75 px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-muted dark:bg-surface"
              />
            </div>
          </div>
        )}
      </div>

      <footer className="flex shrink-0 items-center gap-2 border-t border-edge px-3 py-2">
        {onDelete && (
          <button
            type="button"
            disabled={busy}
            onClick={onDelete}
            className="inline-flex min-h-8 items-center gap-1 rounded-md px-2 text-xs text-danger hover:bg-danger/10 disabled:opacity-40"
          >
            <Trash width={13} height={13} aria-hidden="true" />
            <span>{uiText('삭제')}</span>
          </button>
        )}
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="min-h-8 rounded-md border border-edge-strong px-3 text-xs text-ink-secondary hover:bg-ink/10 hover:text-ink disabled:opacity-40"
          >{uiText('취소')}</button>
          <button
            type="button"
            data-team-save-button
            disabled={busy || !draft.name.trim()}
            onClick={onSave}
            className="min-h-8 rounded-md bg-accent px-3 text-xs font-medium text-ink-on-accent hover:bg-accent-strong disabled:opacity-40"
          >{uiText('저장')}</button>
        </div>
      </footer>
    </div>
  )
}

/** Team roster & editor embedded in Agent Settings (AgentGuidanceSettings). */
export function AgentTeamManager({
  teams,
  loading = false,
  portalContainer,
  onTeamsChanged,
}: {
  teams: AgentTeamConfig[]
  loading?: boolean
  portalContainer?: HTMLElement | null
  onTeamsChanged: (next: AgentTeamConfig[]) => void
}) {
  useUiLocale()
  const api = useWorkspaceApi()
  const [search, setSearch] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const [editing, setEditing] = useState<{ id: string | null; draft: AgentTeamInput } | null>(null)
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

  const saveEdit = async () => {
    if (!editing) return
    setBusy(true); setError(null)
    try {
      if (editing.id) {
        const { team } = await api.updateAgentTeam(editing.id, editing.draft)
        onTeamsChanged(teams.map(item => item.id === team.id ? team : item))
      } else {
        const { team } = await api.createAgentTeam(editing.draft)
        onTeamsChanged([team, ...teams])
      }
      window.dispatchEvent(new CustomEvent('mew:agent-teams-changed'))
      setEditing(null)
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

  const applyTemplate = async (template: AgentTeamInput) => {
    setBusy(true); setError(null)
    try {
      const { team } = await api.createAgentTeam(template)
      onTeamsChanged([team, ...teams])
      window.dispatchEvent(new CustomEvent('mew:agent-teams-changed'))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  if (editing) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-1.5 border-b border-edge px-1 pb-2">
          <button
            type="button"
            aria-label={uiText('목록으로')}
            onClick={() => { setEditing(null); setError(null) }}
            className="flex size-7 items-center justify-center rounded-full text-ink-secondary hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
          >
            <ArrowLeft width={14} height={14} aria-hidden="true" />
          </button>
          <span className="text-xs font-semibold text-ink">
            {editing.id ? uiText('에이전트 팀 편집') : uiText('새 에이전트 팀')}
          </span>
        </div>
        <AgentTeamEditor
          draft={editing.draft}
          isNew={editing.id === null}
          busy={busy}
          error={error}
          portalContainer={portalContainer}
          onChange={draft => setEditing({ ...editing, draft })}
          onSave={() => void saveEdit()}
          onCancel={() => { setEditing(null); setError(null) }}
          onDelete={editing.id ? () => {
            const target = teams.find(item => item.id === editing.id)
            if (target) setDeleteTarget(target)
          } : undefined}
        />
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
    )
  }

  return (
    <HoverTipLayer className="flex min-h-0 flex-1 flex-col gap-2.5" portalTarget={portalContainer}>
      <div className="flex items-center gap-2">
        {teams.length > 0 && (
          <SettingsSearch
            inputRef={searchRef}
            label={uiText('에이전트 팀 검색')}
            placeholder={uiText('팀 이름·역할 검색')}
            value={search}
            onChange={setSearch}
          />
        )}
        <button
          type="button"
          data-team-settings-create
          disabled={busy}
          onClick={() => { setError(null); setEditing({ id: null, draft: emptyTeamDraft('coordinator') }) }}
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-accent px-3 text-xs font-medium text-ink-on-accent hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40"
        >
          <Plus width={14} height={14} aria-hidden="true" />
          <span>{uiText('새 팀')}</span>
        </button>
      </div>

      {error && <p role="alert" className="rounded border border-danger/40 bg-surface/90 p-2 text-xs text-danger select-text">{error}</p>}

      {loading && teams.length === 0 ? (
        <p role="status" className="py-4 text-center text-xs text-ink-muted">{uiText('팀 목록을 불러오는 중…')}</p>
      ) : filtered.length > 0 ? (
        <SettingsGroup label={uiText('저장된 팀')} meta={filtered.length}>
          <SettingsList>
            {filtered.map(team => {
              const flow = team.mode === 'pipeline'
                ? team.members.map(m => m.name).join(' → ')
                : `${team.lead?.name ?? uiText('리더')} ⇄ ${team.members.map(m => m.name).join(' · ')}`
              return (
                <li key={team.id} data-team-settings-row={team.id} className="relative flex min-h-12 items-center gap-2.5 px-2.5 py-2 hover:bg-ink/10">
                  <button
                    type="button"
                    aria-label={uiText('{p0} 편집', { p0: team.name })}
                    onClick={() => { setError(null); setEditing({ id: team.id, draft: teamToDraft(team) }) }}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent"
                  >
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent">
                      <AgentTeamGlyph icon={team.icon} size={16} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate font-medium text-ink">{team.name}</span>
                        <span className="shrink-0 rounded bg-surface-raised px-1.5 py-0.5 text-[10px] text-ink-secondary">
                          {team.mode === 'pipeline' ? uiText('순차') : uiText('동적')}
                        </span>
                      </span>
                      {team.role && <span className="truncate text-[11px] text-ink-secondary">{team.role}</span>}
                      <span className="truncate text-[11px] text-ink-muted">{flow}</span>
                    </span>
                  </button>
                  <div className="relative z-10 flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      aria-label={uiText('{p0} 편집', { p0: team.name })}
                      data-tip={uiText('편집')}
                      onClick={() => { setError(null); setEditing({ id: team.id, draft: teamToDraft(team) }) }}
                      className="flex size-7 items-center justify-center rounded text-ink-secondary hover:bg-ink/10 hover:text-ink"
                    >
                      <EditPencil width={14} height={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={uiText('{p0} 삭제', { p0: team.name })}
                      data-tip={uiText('삭제')}
                      onClick={() => setDeleteTarget(team)}
                      className="flex size-7 items-center justify-center rounded text-ink-secondary hover:bg-ink/10 hover:text-danger"
                    >
                      <Trash width={14} height={14} aria-hidden="true" />
                    </button>
                  </div>
                </li>
              )
            })}
          </SettingsList>
        </SettingsGroup>
      ) : (
        <div className="space-y-3 py-4 text-center">
          <p className="text-xs text-ink-muted">
            {query ? uiText('검색 결과가 없습니다') : uiText('저장된 에이전트 팀이 없습니다')}
          </p>
          {!query && (
            <div className="grid grid-cols-1 gap-1.5 text-left sm:grid-cols-2">
              {templates.map(template => (
                <button
                  key={template.name}
                  type="button"
                  disabled={busy}
                  data-team-template={template.mode}
                  onClick={() => void applyTemplate(template)}
                  className="flex items-center gap-2 rounded-lg border border-dashed border-edge-strong bg-surface/60 p-2.5 hover:border-edge-bright hover:bg-ink/5 disabled:opacity-40"
                >
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent">
                    <AgentTeamGlyph icon={template.icon} size={16} />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-xs font-medium text-ink">{template.name}</span>
                    <span className="truncate text-[11px] text-ink-muted">
                      {template.mode === 'pipeline' ? uiText('순차 파이프라인') : uiText('동적 코디네이터')}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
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
    </HoverTipLayer>
  )
}
