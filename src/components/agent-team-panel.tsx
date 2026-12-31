import { landingLabel } from './landing-status'
import { useMemo, useState } from 'react'
import { Check, EditPencil, GitBranch, Group, NavArrowDown, NavArrowUp, Play, Plus, Trash, Xmark } from 'iconoir-react'
import { HoverTipLayer, SelectField } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { useWorkspaceApi } from '../api/workspace-api-context'
import {
  DEFAULT_MAX_DISPATCHES,
  DEFAULT_MAX_PARALLEL,
  MAX_DISPATCHES_LIMIT,
  MAX_PARALLEL_LIMIT,
  MAX_TEAM_MEMBERS,
  createBuiltInTeamTemplates,
  type AgentTeamConfig,
  type AgentTeamInput,
  type AgentTeamMember,
  type AgentTeamMode,
  type AgentTeamPermission,
  type AgentTeamRun,
  type AgentTeamStepRun,
} from '../../shared/agent-teams'
import { AgentChoiceFields } from './AgentChoiceFields'
import { DEFAULT_RUNTIME_ID, runtimeOf } from './agentRuntimes'

const PERMISSION_OPTIONS: Array<{ value: AgentTeamPermission; label: string }> = [
  { value: 'full', label: uiText('전체 허용') },
  { value: 'read-only', label: uiText('읽기 전용') },
  { value: 'default', label: uiText('기본 권한') },
]

function permissionLabel(permission: AgentTeamPermission): string {
  return PERMISSION_OPTIONS.find(option => option.value === permission)?.label ?? permission
}

function runStateBadge(state: AgentTeamRun['state'] | AgentTeamStepRun['state']): { label: string; className: string } {
  if (state === 'running') return { label: uiText('실행 중'), className: 'bg-accent/15 text-accent' }
  if (state === 'waiting_approval') return { label: uiText('승인 대기'), className: 'bg-orange-500/15 text-orange-500' }
  if (state === 'succeeded') return { label: uiText('완료'), className: 'bg-emerald-500/15 text-emerald-500' }
  if (state === 'failed') return { label: uiText('실패'), className: 'bg-danger/15 text-danger' }
  if (state === 'cancelled') return { label: uiText('취소됨'), className: 'bg-surface-raised text-ink-muted' }
  if (state === 'skipped') return { label: uiText('건너뜀'), className: 'bg-surface-raised text-ink-muted' }
  return { label: uiText('대기'), className: 'bg-surface-raised text-ink-muted' }
}

function emptyMember(index: number, runtime = DEFAULT_RUNTIME_ID, permission: AgentTeamPermission = 'full'): AgentTeamMember {
  return {
    id: `member-${index + 1}`,
    name: index === 0 ? uiText('에이전트 1') : uiText('에이전트 {p0}', { p0: String(index + 1) }),
    role: '',
    runtime,
    modelId: '',
    permission,
  }
}

function emptyTeamDraft(mode: AgentTeamMode = 'pipeline'): AgentTeamInput {
  return {
    name: '',
    mode,
    ...(mode === 'coordinator' ? { lead: { ...emptyMember(0, DEFAULT_RUNTIME_ID, 'read-only'), id: 'lead', name: uiText('리더') } } : {}),
    members: [emptyMember(0)],
    maxDispatches: DEFAULT_MAX_DISPATCHES,
    maxParallel: DEFAULT_MAX_PARALLEL,
    isolateWorktree: true,
  }
}

function MemberEditor({
  member,
  title,
  mode,
  index,
  total,
  isLead = false,
  disabled = false,
  onChange,
  onMove,
  onRemove,
}: {
  member: AgentTeamMember
  title: string
  mode: AgentTeamMode
  index: number
  total: number
  isLead?: boolean
  disabled?: boolean
  onChange: (next: AgentTeamMember) => void
  onMove?: (delta: -1 | 1) => void
  onRemove?: () => void
}) {
  return (
    <div data-team-member-editor={isLead ? 'lead' : String(index)} className="rounded-lg border border-edge bg-surface p-2.5 space-y-2">
      <div className="flex items-center gap-1.5">
        <span className="text-[11px] font-semibold text-ink-muted">{title}</span>
        <input
          type="text"
          aria-label={`${title} ${uiText('이름')}`}
          value={member.name}
          disabled={disabled}
          placeholder={uiText('역할 이름')}
          onChange={event => onChange({ ...member, name: event.target.value })}
          className="min-h-7 min-w-0 flex-1 rounded border border-edge bg-surface-deep px-2 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
        />
        {!isLead && mode === 'pipeline' && onMove && <>
          <button type="button" disabled={disabled || index === 0} aria-label={uiText('위로 이동')} data-tip={uiText('위로 이동')}
            onClick={() => onMove(-1)}
            className="flex size-6 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised hover:text-ink disabled:opacity-35">
            <NavArrowUp width={14} height={14} aria-hidden="true" />
          </button>
          <button type="button" disabled={disabled || index === total - 1} aria-label={uiText('아래로 이동')} data-tip={uiText('아래로 이동')}
            onClick={() => onMove(1)}
            className="flex size-6 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised hover:text-ink disabled:opacity-35">
            <NavArrowDown width={14} height={14} aria-hidden="true" />
          </button>
        </>}
        {!isLead && onRemove && (
          <button type="button" disabled={disabled || total <= 1} aria-label={uiText('구성원 삭제')} data-tip={uiText('구성원 삭제')}
            onClick={onRemove}
            className="flex size-6 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised hover:text-danger disabled:opacity-35">
            <Trash width={14} height={14} aria-hidden="true" />
          </button>
        )}
      </div>

      <AgentChoiceFields
        label={title}
        value={{ runtime: member.runtime, modelId: member.modelId, thinkingId: member.thinkingId, thinkingConfigId: member.thinkingConfigId }}
        disabled={disabled}
        onChange={choice => {
          if (!choice) return
          onChange({ ...member, runtime: choice.runtime, modelId: choice.modelId, thinkingId: choice.thinkingId, thinkingConfigId: choice.thinkingConfigId })
        }}
      />

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div>
          <div className="mb-1 text-xs text-ink-muted">{uiText('권한')}</div>
          <SelectField
            label={`${title} ${uiText('권한')}`}
            value={member.permission}
            disabled={disabled}
            options={PERMISSION_OPTIONS}
            onChange={value => onChange({ ...member, permission: value as AgentTeamPermission })}
          />
        </div>
        {!isLead && mode === 'pipeline' && (
          <label className="flex cursor-pointer items-center gap-2 self-end pb-1.5 text-xs text-ink-secondary">
            <input
              type="checkbox"
              checked={!!member.pauseAfter}
              disabled={disabled}
              onChange={event => onChange({ ...member, pauseAfter: event.target.checked })}
              className="accent-accent"
            />
            <span>{uiText('완료 후 승인 대기')}</span>
          </label>
        )}
      </div>

      <div>
        <div className="mb-1 text-xs text-ink-muted">{uiText('역할 지시')}</div>
        <textarea
          aria-label={`${title} ${uiText('역할 지시')}`}
          rows={2}
          disabled={disabled}
          value={member.role}
          placeholder={isLead
            ? uiText('워커에게 작업을 어떻게 분배하고 취합할지 작성하세요.')
            : uiText('이 에이전트가 수행할 역할이나 프롬프트 템플릿({{task}}, {{prev.summary}})을 작성하세요.')}
          onChange={event => onChange({ ...member, role: event.target.value })}
          className="w-full resize-y rounded border border-edge bg-surface-deep px-2 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
        />
      </div>
    </div>
  )
}

export function AgentTeamPickerPopup({
  workspacePath,
  workspaceLabel,
  teams,
  loading = false,
  onTeamsChanged,
  onStarted,
  onClose,
}: {
  workspacePath: string
  workspaceLabel?: string
  teams: AgentTeamConfig[]
  loading?: boolean
  onTeamsChanged: (next: AgentTeamConfig[]) => void
  onStarted: (run: AgentTeamRun) => void
  onClose: () => void
}) {
  const api = useWorkspaceApi()
  const [selectedId, setSelectedId] = useState<string>(() => teams[0]?.id ?? '')
  const [task, setTask] = useState('')
  const [isolateWorktree, setIsolateWorktree] = useState<boolean | null>(null)
  const [editing, setEditing] = useState<{ id: string | null; draft: AgentTeamInput } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const templates = useMemo(() => createBuiltInTeamTemplates(DEFAULT_RUNTIME_ID, DEFAULT_RUNTIME_ID), [])

  const selectedTeam = teams.find(team => team.id === selectedId) ?? teams[0] ?? null
  const effectiveSelectedId = selectedTeam?.id ?? ''
  const effectiveIsolateWorktree = isolateWorktree ?? (selectedTeam?.isolateWorktree !== false)

  const applyTemplate = async (template: AgentTeamInput) => {
    setBusy(true); setError(null)
    try {
      const { team } = await api.createAgentTeam(template)
      const next = [team, ...teams]
      onTeamsChanged(next)
      setSelectedId(team.id)
      setIsolateWorktree(team.isolateWorktree !== false)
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
        setSelectedId(team.id)
      } else {
        const { team } = await api.createAgentTeam(editing.draft)
        onTeamsChanged([team, ...teams])
        setSelectedId(team.id)
      }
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
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const launch = async () => {
    if (!selectedTeam || !task.trim()) return
    setBusy(true); setError(null)
    try {
      const { run } = await api.startAgentTeamRun(selectedTeam.id, {
        workspacePath,
        task: task.trim(),
        isolateWorktree: effectiveIsolateWorktree,
      })
      onStarted(run)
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
        className="absolute inset-x-2 top-2 mx-auto flex max-h-[calc(100%-1rem)] max-w-2xl flex-col overflow-hidden rounded-lg border border-edge-bright bg-surface-deep shadow-xl"
      >
        <header className="flex h-9 shrink-0 items-center gap-1.5 border-b border-edge px-3">
          <Group width={15} height={15} className="shrink-0 text-accent" aria-hidden="true" />
          <h2 className="min-w-0 flex-1 truncate text-xs font-semibold text-ink">
            {editing ? (editing.id ? uiText('에이전트 팀 편집') : uiText('새 에이전트 팀')) : title}
          </h2>
          {!editing && (
            <button
              type="button"
              data-team-create-button
              disabled={busy}
              onClick={() => { setError(null); setEditing({ id: null, draft: emptyTeamDraft('pipeline') }) }}
              className="inline-flex h-6 items-center gap-1 rounded border border-edge px-2 text-xs text-ink hover:bg-surface-raised disabled:opacity-40"
            >
              <Plus width={13} height={13} aria-hidden="true" />
              <span>{uiText('새 팀')}</span>
            </button>
          )}
          <button
            type="button"
            aria-label={uiText('닫기')}
            data-tip={uiText('닫기')}
            onClick={editing ? () => { setEditing(null); setError(null) } : onClose}
            className="flex size-6 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised hover:text-ink"
          >
            <Xmark width={15} height={15} aria-hidden="true" />
          </button>
        </header>

        {error && <p role="alert" className="border-b border-edge bg-danger/8 px-3 py-1.5 text-xs text-danger">{error}</p>}

        {editing ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <div className="mb-1 text-xs text-ink-muted">{uiText('팀 이름')}</div>
                  <input
                    type="text"
                    aria-label={uiText('팀 이름')}
                    value={editing.draft.name}
                    disabled={busy}
                    placeholder={uiText('예: 계획 → 구현 → 리뷰')}
                    onChange={event => setEditing({ ...editing, draft: { ...editing.draft, name: event.target.value } })}
                    className="min-h-8 w-full rounded border border-edge bg-surface px-2.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
                  />
                </div>
                <div>
                  <div className="mb-1 text-xs text-ink-muted">{uiText('오케스트레이션 모드')}</div>
                  <div role="radiogroup" aria-label={uiText('오케스트레이션 모드')} className="grid grid-cols-2 gap-1 rounded border border-edge bg-surface p-0.5">
                    {([['pipeline', uiText('순차 파이프라인')], ['coordinator', uiText('동적 코디네이터')]] as const).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        role="radio"
                        aria-checked={editing.draft.mode === mode}
                        data-team-mode-option={mode}
                        disabled={busy}
                        onClick={() => setEditing({
                          ...editing,
                          draft: {
                            ...editing.draft,
                            mode,
                            lead: mode === 'coordinator'
                              ? (editing.draft.lead ?? { ...emptyMember(0, DEFAULT_RUNTIME_ID, 'read-only'), id: 'lead', name: uiText('리더') })
                              : editing.draft.lead,
                          },
                        })}
                        className={`min-h-7 rounded px-2 text-xs font-medium transition-colors ${editing.draft.mode === mode
                          ? 'bg-accent text-ink-on-accent'
                          : 'text-ink-secondary hover:bg-surface-raised hover:text-ink'}`}
                      >{label}</button>
                    ))}
                  </div>
                </div>
              </div>

              {editing.draft.mode === 'coordinator' && (
                <div className="grid grid-cols-2 gap-2 rounded-lg border border-edge bg-surface p-2.5">
                  <label className="flex flex-col gap-1 text-xs text-ink-muted">
                    <span>{uiText('최대 워커 호출')}</span>
                    <input
                      type="number"
                      min={1}
                      max={MAX_DISPATCHES_LIMIT}
                      value={editing.draft.maxDispatches ?? DEFAULT_MAX_DISPATCHES}
                      disabled={busy}
                      onChange={event => setEditing({ ...editing, draft: { ...editing.draft, maxDispatches: Number(event.target.value) || DEFAULT_MAX_DISPATCHES } })}
                      className="min-h-7 rounded border border-edge bg-surface-deep px-2 text-xs tabular-nums text-ink focus:border-accent focus:outline-none"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs text-ink-muted">
                    <span>{uiText('최대 병렬 워커')}</span>
                    <input
                      type="number"
                      min={1}
                      max={MAX_PARALLEL_LIMIT}
                      value={editing.draft.maxParallel ?? DEFAULT_MAX_PARALLEL}
                      disabled={busy}
                      onChange={event => setEditing({ ...editing, draft: { ...editing.draft, maxParallel: Number(event.target.value) || DEFAULT_MAX_PARALLEL } })}
                      className="min-h-7 rounded border border-edge bg-surface-deep px-2 text-xs tabular-nums text-ink focus:border-accent focus:outline-none"
                    />
                  </label>
                </div>
              )}

              {editing.draft.mode === 'coordinator' && editing.draft.lead && (
                <MemberEditor
                  member={editing.draft.lead}
                  title={uiText('리더 에이전트')}
                  mode="coordinator"
                  index={0}
                  total={1}
                  isLead
                  disabled={busy}
                  onChange={lead => setEditing({ ...editing, draft: { ...editing.draft, lead } })}
                />
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-ink">
                    {editing.draft.mode === 'pipeline' ? uiText('실행 단계 (순서대로 진행)') : uiText('워커 에이전트 목록')}
                  </span>
                  <button
                    type="button"
                    disabled={busy || editing.draft.members.length >= MAX_TEAM_MEMBERS}
                    onClick={() => setEditing({
                      ...editing,
                      draft: { ...editing.draft, members: [...editing.draft.members, emptyMember(editing.draft.members.length)] },
                    })}
                    className="inline-flex h-6 items-center gap-1 rounded border border-edge px-2 text-xs text-ink hover:bg-surface-raised disabled:opacity-40"
                  >
                    <Plus width={13} height={13} aria-hidden="true" />
                    <span>{editing.draft.mode === 'pipeline' ? uiText('단계 추가') : uiText('워커 추가')}</span>
                  </button>
                </div>
                {editing.draft.members.map((member, index) => (
                  <MemberEditor
                    key={`${member.id}-${index}`}
                    member={member}
                    title={editing.draft.mode === 'pipeline'
                      ? uiText('단계 {p0}', { p0: String(index + 1) })
                      : uiText('워커 {p0}', { p0: String(index + 1) })}
                    mode={editing.draft.mode}
                    index={index}
                    total={editing.draft.members.length}
                    disabled={busy}
                    onChange={next => setEditing({
                      ...editing,
                      draft: { ...editing.draft, members: editing.draft.members.map((item, idx) => idx === index ? next : item) },
                    })}
                    onMove={delta => {
                      const target = index + delta
                      if (target < 0 || target >= editing.draft.members.length) return
                      const next = [...editing.draft.members]
                      const [moved] = next.splice(index, 1)
                      next.splice(target, 0, moved)
                      setEditing({ ...editing, draft: { ...editing.draft, members: next } })
                    }}
                    onRemove={() => setEditing({
                      ...editing,
                      draft: { ...editing.draft, members: editing.draft.members.filter((_, idx) => idx !== index) },
                    })}
                  />
                ))}
              </div>
            </div>
            <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-edge px-3 py-2">
              <button type="button" disabled={busy} onClick={() => { setEditing(null); setError(null) }}
                className="min-h-8 rounded border border-edge px-3 text-xs text-ink hover:bg-surface-raised disabled:opacity-40">{uiText('취소')}</button>
              <button type="button" data-team-save-button disabled={busy || !editing.draft.name.trim()} onClick={() => void saveEdit()}
                className="min-h-8 rounded bg-accent px-3 text-xs font-medium text-ink-on-accent hover:bg-accent-strong disabled:opacity-40">{uiText('저장')}</button>
            </footer>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
              {loading && !teams.length ? (
                <p role="status" className="text-xs text-ink-muted">{uiText('팀 목록을 불러오는 중…')}</p>
              ) : null}

              {teams.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-ink-muted">{uiText('저장된 팀')}</div>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {teams.map(team => {
                      const selected = team.id === effectiveSelectedId
                      const summary = team.mode === 'pipeline'
                        ? team.members.map(m => `${m.name}(${runtimeOf(m.runtime).label})`).join(' → ')
                        : `${team.lead?.name ?? uiText('리더')} → ${team.members.map(m => m.name).join(', ')}`
                      return (
                        <div
                          key={team.id}
                          role="button"
                          tabIndex={0}
                          data-agent-team-option={team.id}
                          aria-pressed={selected}
                          onClick={() => { setSelectedId(team.id); setIsolateWorktree(team.isolateWorktree !== false) }}
                          onKeyDown={event => {
                            if (event.key !== 'Enter' && event.key !== ' ') return
                            event.preventDefault()
                            setSelectedId(team.id)
                            setIsolateWorktree(team.isolateWorktree !== false)
                          }}
                          className={`flex cursor-pointer flex-col gap-1 rounded-lg border p-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-accent ${selected
                            ? 'border-accent bg-accent/8'
                            : 'border-edge bg-surface hover:border-edge-bright hover:bg-surface-raised/40'}`}
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink">{team.name}</span>
                            <span className="shrink-0 rounded bg-surface-raised px-1.5 py-0.5 text-[10px] text-ink-secondary">
                              {team.mode === 'pipeline' ? uiText('순차') : uiText('동적')}
                            </span>
                            <button
                              type="button"
                              aria-label={uiText('{p0} 편집', { p0: team.name })}
                              data-tip={uiText('편집')}
                              onClick={event => {
                                event.stopPropagation()
                                const { id, createdAt: _c, updatedAt: _u, ...draft } = team
                                setEditing({ id, draft })
                              }}
                              className="flex size-6 items-center justify-center rounded text-ink-secondary hover:bg-surface-hover hover:text-ink"
                            ><EditPencil width={13} height={13} aria-hidden="true" /></button>
                            <button
                              type="button"
                              aria-label={uiText('{p0} 삭제', { p0: team.name })}
                              data-tip={uiText('삭제')}
                              onClick={event => { event.stopPropagation(); void removeTeam(team.id) }}
                              className="flex size-6 items-center justify-center rounded text-ink-secondary hover:bg-surface-hover hover:text-danger"
                            ><Trash width={13} height={13} aria-hidden="true" /></button>
                          </div>
                          <p className="line-clamp-2 text-[11px] text-ink-muted">{summary}</p>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-ink-muted">{uiText('기본 템플릿으로 빠르게 추가')}</div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {templates.map(template => (
                    <button
                      key={template.name}
                      type="button"
                      disabled={busy}
                      data-team-template={template.mode}
                      onClick={() => void applyTemplate(template)}
                      className="flex flex-col gap-0.5 rounded-lg border border-dashed border-edge bg-surface/60 p-2 text-left hover:border-edge-bright hover:bg-surface-raised/40 disabled:opacity-40"
                    >
                      <div className="flex items-center gap-1.5">
                        <Plus width={13} height={13} className="text-accent" aria-hidden="true" />
                        <span className="truncate text-xs font-medium text-ink">{template.name}</span>
                        <span className="ml-auto rounded bg-surface-raised px-1.5 py-0.5 text-[10px] text-ink-secondary">
                          {template.mode === 'pipeline' ? uiText('순차') : uiText('동적')}
                        </span>
                      </div>
                      <span className="text-[11px] text-ink-muted">
                        {template.mode === 'pipeline'
                          ? uiText('설계(승인 대기) → 구현 → 리뷰')
                          : uiText('리더가 조사·구현·검증 워커에 동적 분배')}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {selectedTeam && (
                <div className="space-y-2 rounded-lg border border-edge bg-surface p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-ink">{uiText('작업 목표')}</span>
                    <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-ink-secondary">
                      <input
                        type="checkbox"
                        checked={effectiveIsolateWorktree}
                        disabled={busy}
                        onChange={event => setIsolateWorktree(event.target.checked)}
                        className="accent-accent"
                      />
                      <GitBranch width={12} height={12} aria-hidden="true" />
                      <span>{uiText('격리 워크트리 사용')}</span>
                    </label>
                  </div>
                  <textarea
                    aria-label={uiText('작업 목표')}
                    rows={3}
                    disabled={busy}
                    value={task}
                    placeholder={uiText('선택한 에이전트 팀이 수행할 작업을 입력하세요…')}
                    onChange={event => setTask(event.target.value)}
                    onKeyDown={event => {
                      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                        event.preventDefault()
                        void launch()
                      }
                    }}
                    className="w-full resize-y rounded border border-edge bg-surface-deep px-2.5 py-2 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
                  />
                </div>
              )}
            </div>

            <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-edge px-3 py-2">
              <button type="button" onClick={onClose}
                className="min-h-8 rounded border border-edge px-3 text-xs text-ink hover:bg-surface-raised">{uiText('닫기')}</button>
              <button
                type="button"
                data-team-launch-button
                disabled={busy || !selectedTeam || !task.trim()}
                onClick={() => void launch()}
                className="inline-flex min-h-8 items-center gap-1.5 rounded bg-accent px-3 text-xs font-medium text-ink-on-accent hover:bg-accent-strong disabled:opacity-40"
              >
                <Play width={14} height={14} aria-hidden="true" />
                <span>{uiText('팀 실행')}</span>
              </button>
            </footer>
          </div>
        )}
      </div>
    </HoverTipLayer>
  )
}

export function AgentTeamRunPopup({
  run,
  onUpdated,
  onOpenWorktreeSlot,
  onClose,
}: {
  run: AgentTeamRun
  onUpdated: (next: AgentTeamRun) => void
  onOpenWorktreeSlot?: (slotId: string) => void
  onClose: () => void
}) {
  const api = useWorkspaceApi()
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const badge = runStateBadge(run.state)

  const handleResume = async () => {
    setBusy(true); setError(null)
    try {
      const { run: next } = await api.resumeAgentTeamRun(run.runId, note.trim() || undefined)
      setNote('')
      onUpdated(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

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
        className="absolute inset-x-2 top-2 mx-auto flex max-h-[calc(100%-1rem)] max-w-2xl flex-col overflow-hidden rounded-lg border border-edge-bright bg-surface-deep shadow-xl"
      >
        <header className="flex h-9 shrink-0 items-center gap-1.5 border-b border-edge px-3">
          <Group width={15} height={15} className="shrink-0 text-accent" aria-hidden="true" />
          <h2 className="min-w-0 flex-1 truncate text-xs font-semibold text-ink">{run.teamName}</h2>
          <span className="shrink-0 rounded bg-surface-raised px-1.5 py-0.5 text-[10px] text-ink-secondary">
            {run.mode === 'pipeline' ? uiText('순차 파이프라인') : uiText('동적 코디네이터')}
          </span>
          <span role="status" className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${badge.className}`}>{badge.label}</span>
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
            className="flex size-6 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised hover:text-ink"
          >
            <Xmark width={15} height={15} aria-hidden="true" />
          </button>
        </header>

        {error && <p role="alert" className="border-b border-edge bg-danger/8 px-3 py-1.5 text-xs text-danger">{error}</p>}

        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
          <div className="rounded-lg border border-edge bg-surface p-2.5">
            <div className="text-[11px] font-medium text-ink-muted">{uiText('작업 목표')}</div>
            <p className="mt-1 whitespace-pre-wrap break-words text-xs text-ink">{run.task}</p>
          </div>

          {run.state === 'waiting_approval' && (
            <div data-team-approval-bar className="rounded-lg border border-orange-500/40 bg-orange-500/8 p-2.5 space-y-2">
              <div className="text-xs font-semibold text-orange-500">{uiText('다음 단계 진행 승인이 필요합니다')}</div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  aria-label={uiText('승인 메모')}
                  value={note}
                  disabled={busy}
                  placeholder={uiText('다음 단계에 전달할 메모 (선택)')}
                  onChange={event => setNote(event.target.value)}
                  className="min-h-8 min-w-0 flex-1 rounded border border-edge bg-surface px-2.5 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
                />
                <button
                  type="button"
                  data-team-approve-button
                  disabled={busy}
                  onClick={() => void handleResume()}
                  className="inline-flex min-h-8 shrink-0 items-center justify-center gap-1 rounded bg-accent px-3 text-xs font-medium text-ink-on-accent hover:bg-accent-strong disabled:opacity-40"
                >
                  <Check width={14} height={14} aria-hidden="true" />
                  <span>{uiText('승인하고 계속')}</span>
                </button>
              </div>
            </div>
          )}

          {run.error && (
            <div role="alert" className="rounded-lg border border-danger/30 bg-danger/8 p-2.5 text-xs text-danger break-words">{run.error}</div>
          )}

          <div className="space-y-2">
            {run.steps.map((step, index) => {
              const stepBadge = runStateBadge(step.state)
              const kindLabel = step.kind === 'lead'
                ? uiText('리더')
                : step.kind === 'dispatch'
                  ? uiText('워커 호출')
                  : uiText('단계 {p0}', { p0: String(index + 1) })
              return (
                <div key={step.id} data-team-step={step.id} className="rounded-lg border border-edge bg-surface p-2.5 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-surface-raised px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">{kindLabel}</span>
                    <span className="text-xs font-medium text-ink">{step.memberName}</span>
                    <span className="text-[11px] text-ink-muted">
                      {runtimeOf(step.runtime).label}{step.modelId ? ` · ${step.modelId}` : ''}
                    </span>
                    <span className="rounded bg-surface-raised px-1.5 py-0.5 text-[10px] text-ink-secondary">{permissionLabel(step.permission)}</span>
                    {step.slotId && step.slotId !== run.slotId && onOpenWorktreeSlot && (
                      <button
                        type="button"
                        onClick={() => onOpenWorktreeSlot(step.slotId!)}
                        className="inline-flex items-center gap-1 rounded border border-edge px-1.5 py-0.5 text-[10px] text-ink-secondary hover:bg-surface-raised hover:text-ink"
                      >
                        <GitBranch width={10} height={10} aria-hidden="true" />
                        <span>{step.slotId}</span>
                      </button>
                    )}
                    <span className={`ml-auto rounded px-1.5 py-0.5 text-[10px] font-medium ${stepBadge.className}`}>{stepBadge.label}</span>
                  </div>

                  {step.kind === 'dispatch' && (
                    <p className="text-[11px] text-ink-secondary break-words">{step.task}</p>
                  )}

                  {(step.summary || step.outputTail) && (
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded border border-edge/60 bg-surface-deep p-2 font-mono text-[11px] text-ink-secondary">
                      {step.summary || step.outputTail}
                    </pre>
                  )}

                  {step.changedFiles && step.changedFiles.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {step.changedFiles.slice(0, 12).map(file => (
                        <span key={file} className="rounded bg-surface-raised px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">{file}</span>
                      ))}
                      {step.changedFiles.length > 12 && (
                        <span className="text-[10px] text-ink-muted">+{step.changedFiles.length - 12}</span>
                      )}
                    </div>
                  )}

                  {step.error && <p className="text-xs text-danger break-words">{step.error}</p>}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </HoverTipLayer>
  )
}
