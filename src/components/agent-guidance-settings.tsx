import { useWorkspaceApi } from '../api/workspace-api-context.tsx'
import { mewFetch } from '../utils/remote-transport.ts'
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import { AlignLeft, Book, Bug, CheckCircle, ClipboardCheck, CodeBrackets, Community, EditPencil, Folder, GitCommit, Globe, Group, Journal, Label, Link, MultiplePages, NavArrowDown, PageEdit, RefreshDouble, Settings, TestTube, Xmark } from 'iconoir-react'
import { ConfirmDialog, HoverTipLayer, SelectField } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { useI18n } from '../i18n'
import { documentationGuidanceKeys, guidanceOptions, languageGuidanceKeys, type GuidanceKey, type GuidanceSnapshot, type LanguageGuidanceKey } from '../../shared/agent-guidance'
import { defaultAgentCapacityRetrySettings, type AgentCapacityRetrySettings } from '../../shared/agent-capacity-retry'
import type { AgentTeamConfig } from '../../shared/agent-teams'
import { AgentCapacityRetryFields, type CapacityRetryDraft } from './agent-capacity-retry-fields'
import { AgentTeamManager } from './agent-team-editor'
import { AgentPanelPopup } from './agent-panel-popup'
import { popupBox, roundButton, SettingsGroup, SettingsHint, SettingsList, SettingsTabs } from './agent-settings-list'
import { DefaultGuidanceTip } from './agent-default-guidance-tip'
import { guidanceScopeCopy } from './agent-guidance-scope-copy'
import { documentationGuidanceCopy } from './agent-documentation-guidance-copy'

import type { ProjectGuidanceSnapshot } from '../../shared/project-agent-context'
import './agent-guidance-settings.css'

const copy = {
  ko: { title: '에이전트 기본 지침', scope: '모든 프로젝트에 공통으로 적용됩니다. 변경 내용은 다음 요청부터 반영됩니다.', file: '파일 보기', close: '닫기', reload: '다시 불러오기', loading: '불러오는 중…', saving: '저장 중…', saved: '저장했습니다.', error: '지침을 불러오지 못했습니다. 다시 시도하세요.', custom: '직접 편집한 지침', inherit: '별도 지정 안 함', commit: '커밋 방식', always: '매 변경 완료 후 커밋', requested: '요청할 때만 커밋', testing: '테스트 작성', required: '필수 작성', project: '프로젝트 지침에 따름', debugger: '디버거 활용', enabled: '활성화', disabled: '비활성화', subagents: '서브에이전트 위임', automatic: '필요할 때 자동 위임', explicit: '요청할 때만 위임', never: '사용 안 함', detail: '답변 길이', concise: '간결하게', detailed: '자세하게', customHint: '직접 편집한 항목에서 다른 값을 선택하면 해당 지침을 바꿉니다.' },
  en: { title: 'Agent instructions', scope: 'Shared by all projects. Changes apply from the next request.', file: 'View file', close: 'Close', reload: 'Reload', loading: 'Loading…', saving: 'Saving…', saved: 'Saved.', error: 'Could not load instructions. Try again.', custom: 'Custom instructions', inherit: 'Not specified', commit: 'Git commits', always: 'Commit after each completed change', requested: 'Commit only when requested', testing: 'Test writing', required: 'Required', project: 'Follow project instructions', debugger: 'Debugger use', enabled: 'Enabled', disabled: 'Disabled', subagents: 'Subagent delegation', automatic: 'Delegate when useful', explicit: 'Delegate only when requested', never: 'Do not use', detail: 'Response length', concise: 'Concise', detailed: 'Detailed', customHint: 'Choosing another value replaces the custom instructions for that setting.' },
  ja: { title: 'エージェントの基本指針', scope: 'すべてのプロジェクトに共通です。変更は次のリクエストから適用されます。', file: 'ファイルを表示', close: '閉じる', reload: '再読み込み', loading: '読み込み中…', saving: '保存中…', saved: '保存しました。', error: '指針を読み込めませんでした。再試行してください。', custom: '直接編集した指針', inherit: '指定なし', commit: 'コミット方法', always: '変更完了ごとにコミット', requested: '依頼時のみコミット', testing: 'テスト作成', required: '必須', project: 'プロジェクトの指針に従う', debugger: 'デバッガーの活用', enabled: '有効', disabled: '無効', subagents: 'サブエージェントへの委任', automatic: '必要に応じて自動で委任', explicit: '依頼時のみ委任', never: '使用しない', detail: '回答の長さ', concise: '簡潔に', detailed: '詳しく', customHint: '別の値を選ぶと、その項目の直接編集した指針が置き換わります。' },
  'zh-CN': { title: '代理默认指引', scope: '适用于所有项目。更改从下一次请求开始生效。', file: '查看文件', close: '关闭', reload: '重新加载', loading: '加载中…', saving: '保存中…', saved: '已保存。', error: '无法加载指引，请重试。', custom: '自定义指引', inherit: '不指定', commit: '提交方式', always: '每次完成更改后提交', requested: '仅在请求时提交', testing: '测试编写', required: '必须编写', project: '遵循项目指引', debugger: '调试器使用', enabled: '启用', disabled: '禁用', subagents: '子代理委派', automatic: '需要时自动委派', explicit: '仅在请求时委派', never: '不使用', detail: '回复长度', concise: '简洁', detailed: '详细', customHint: '选择其他值将替换该项的自定义指引。' },
}
const button = 'inline-flex min-h-7 shrink-0 items-center justify-center gap-1.5 rounded px-2 text-xs text-ink-secondary hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40 pointer-coarse:min-h-9'
const generalCopy = { ko: '일반', en: 'General', ja: '一般', 'zh-CN': '常规' }
const codeQualityCopy = { ko: '코드 품질', en: 'Code quality', ja: 'コード品質', 'zh-CN': '代码质量' }
const capacityRetryDraft = (value: AgentCapacityRetrySettings): CapacityRetryDraft => ({ delaySeconds: String(value.delaySeconds), maxRetries: String(value.maxRetries) })
const documentationKeys = new Set<GuidanceKey>(documentationGuidanceKeys)
/** Languages live in Settings > Language. */
type PopupGuidanceKey = Exclude<GuidanceKey, LanguageGuidanceKey>
const gitKeys: PopupGuidanceKey[] = ['commit']
const elsewhere = new Set<GuidanceKey>([...gitKeys, ...documentationGuidanceKeys, ...languageGuidanceKeys])
const generalKeys = (Object.keys(guidanceOptions) as GuidanceKey[]).filter((key): key is PopupGuidanceKey => !elsewhere.has(key))
const settingIcons: Record<PopupGuidanceKey, typeof Settings> = {
  detail: AlignLeft, subagents: Community, debugger: Bug, testing: TestTube, codeQuality: CodeBrackets,
  commit: GitCommit,
  documentation: Book, decisionRecords: ClipboardCheck, workRecords: Journal, documentWriting: EditPencil,
  documentStructure: MultiplePages, documentDescriptions: Label, documentLinks: Link, documentChecks: CheckCircle,
}


export async function requestAgentGuidance(init?: RequestInit): Promise<GuidanceSnapshot> {
  const response = await mewFetch('/api/fs/agent-guidance', { cache: 'no-store', ...init })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`)
  return body
}

export function AgentGuidanceButton({
  onOpenFile,
  workspacePath,
  openRequest,
}: {
  onOpenFile: (path: string) => void
  workspacePath?: string | null
  openRequest?: { scope: 'global' | 'project' | 'teams'; id: number } | null
}) {
  const { locale } = useI18n(), text = copy[locale]
  const [open, setOpen] = useState(false)
  const [initialScope, setInitialScope] = useState<'global' | 'project' | 'teams'>('global')
  const [seenRequestId, setSeenRequestId] = useState(0)
  if (openRequest && openRequest.id !== seenRequestId) {
    setSeenRequestId(openRequest.id)
    setInitialScope(openRequest.scope)
    setOpen(true)
  }
  return <>
    <button type="button" aria-label={text.title} title={text.title} data-tip={text.title} onClick={() => { setInitialScope('global'); setOpen(true) }} className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"><Settings width={14} height={14} aria-hidden /></button>
    {open && <AgentGuidanceSettings key={`${workspacePath ?? ''}:${seenRequestId}:${initialScope}`} workspacePath={workspacePath} initialScope={initialScope} onClose={() => setOpen(false)} onOpenFile={onOpenFile} />}
  </>
}

export function AgentGuidanceSettings({
  onClose,
  onOpenFile,
  workspacePath,
  initialScope = 'global',
}: {
  onClose: () => void
  onOpenFile: (path: string) => void
  workspacePath?: string | null
  initialScope?: 'global' | 'project' | 'teams'
}) {
  const { fetchProjectSetup, saveProjectGuidance, fetchAgentTeams } = useWorkspaceApi()
  const { locale } = useI18n(), text = copy[locale], scopeText = guidanceScopeCopy[locale], docText = documentationGuidanceCopy[locale]
  const titleId = useId()
  const [data, setData] = useState<GuidanceSnapshot | null>(null)
  const [scope, setScope] = useState<'global' | 'project' | 'teams'>(initialScope)
  const [teams, setTeams] = useState<AgentTeamConfig[]>([])
  const [teamsLoaded, setTeamsLoaded] = useState(false)
  const [teamsLoading, setTeamsLoading] = useState(false)
  const [globalDraft, setGlobalDraft] = useState('')
  const [retryDraft, setRetryDraft] = useState(() => capacityRetryDraft(defaultAgentCapacityRetrySettings))
  const [projectData, setProjectData] = useState<ProjectGuidanceSnapshot | null>(null)
  const [projectDraft, setProjectDraft] = useState(''), [projectEnabled, setProjectEnabled] = useState(true)
  const [discardAction, setDiscardAction] = useState<(() => void) | null>(null)
  const [reloadVersion, setReloadVersion] = useState(0)
  const [busy, setBusy] = useState(true), [saving, setSaving] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [panel, setPanel] = useState<HTMLDivElement | null>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const pending = useRef(false), generation = useRef(0)
  const restoreFocus = useRef<HTMLElement | null>(null)
  const parkFocus = () => {
    const focused = document.activeElement
    if (focused instanceof HTMLElement && panel?.contains(focused) && focused !== closeButton.current) {
      restoreFocus.current = focused
      closeButton.current?.focus()
    }
  }
  useEffect(() => {
    if (busy) return
    const previous = restoreFocus.current
    restoreFocus.current = null
    if (document.activeElement === closeButton.current && previous?.isConnected && !previous.matches(':disabled')) previous.focus()
  }, [busy])
  const globalDirty = !!data && globalDraft !== (data.instructions ?? '')
  const retryDirty = !!data && JSON.stringify(retryDraft) !== JSON.stringify(capacityRetryDraft(data.capacityRetry ?? defaultAgentCapacityRetrySettings))
  const projectDirty = !!projectData && (projectDraft !== projectData.settings.instructions || projectEnabled !== projectData.settings.enabled)
  const guard = (action: () => void) => { if (!pending.current) { if (globalDirty || projectDirty || retryDirty) setDiscardAction(() => action); else action() } }
  const close = () => guard(onClose)
  useEffect(() => { closeButton.current?.focus() }, [])
  const load = async (target = scope) => {
    const version = ++generation.current
    parkFocus()
    setBusy(true); setError(''); setNotice('')
    if (target === 'teams') setTeamsLoading(true)
    try {
      if (target === 'teams') {
        const result = await fetchAgentTeams()
        if (generation.current === version) {
          setTeams(Array.isArray(result?.teams) ? result.teams : [])
          setTeamsLoaded(true)
        }
      } else if (target === 'project') {
        const next = await fetchProjectSetup()
        if (workspacePath && next.projectRoot !== workspacePath) throw new Error(scopeText.changed)
        if (generation.current === version) { setProjectData(next); setProjectDraft(next.settings.instructions); setProjectEnabled(next.settings.enabled) }
      } else {
        const next = await requestAgentGuidance()
        if (generation.current === version) {
          setData(next); setGlobalDraft(next.instructions ?? '')
          setRetryDraft(capacityRetryDraft(next.capacityRetry ?? defaultAgentCapacityRetrySettings))
          setReloadVersion(current => current + 1)
          window.dispatchEvent(new CustomEvent('mew:external-file-updated', { detail: { path: next.path, content: next.content } }))
        }
      }
    }
    catch (cause) { if (generation.current === version) setError(`${text.error} ${cause instanceof Error ? cause.message : ''}`) }
    finally {
      if (generation.current === version) {
        setBusy(false)
        setTeamsLoading(false)
      }
    }
  }
  useEffect(() => {
    void load()
    const requests = generation
    return () => { requests.current++ }
    // Read current account guidance on every open; project guidance loads on selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  async function update(key: GuidanceKey | 'instructions' | 'capacityRetry', value: string | AgentCapacityRetrySettings) {
    if (!data || pending.current || busy) return
    pending.current = true
    parkFocus()
    setBusy(true); setSaving(true); setError(''); setNotice('')
    const version = ++generation.current
    try {
      const next = await requestAgentGuidance({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, value, revision: data.revision }) })
      window.dispatchEvent(new CustomEvent('mew:external-file-updated', { detail: { path: next.path, content: next.content } }))
      if (generation.current === version) {
        setData(next)
        if (key === 'instructions') setGlobalDraft(next.instructions ?? '')
        if (key === 'capacityRetry') setRetryDraft(capacityRetryDraft(next.capacityRetry ?? defaultAgentCapacityRetrySettings))
        setNotice(text.saved)
      }
    } catch (cause) { if (generation.current === version) setError(cause instanceof Error ? cause.message : text.error) }
    finally { pending.current = false; if (generation.current === version) { setBusy(false); setSaving(false) } }
  }
  const selectScope = (next: 'global' | 'project' | 'teams') => {
    if (pending.current || busy || next === scope) return
    setScope(next); setError(''); setNotice('')
    if ((next === 'project' && !projectData) || (next === 'global' && !data) || (next === 'teams' && !teamsLoaded)) void load(next)
  }
  const saveProject = async () => {
    if (!projectData || pending.current || busy) return
    pending.current = true
    parkFocus(); setBusy(true); setSaving(true); setError(''); setNotice('')
    const version = ++generation.current
    try {
      const next = await saveProjectGuidance({ projectRoot: projectData.projectRoot, revision: projectData.revision, instructions: projectDraft, enabled: projectEnabled })
      if (generation.current === version) { setProjectData(next); setProjectDraft(next.settings.instructions); setProjectEnabled(next.settings.enabled); setNotice(text.saved) }
    } catch (cause) { if (generation.current === version) setError(cause instanceof Error ? cause.message : text.error) }
    finally { pending.current = false; if (generation.current === version) { setBusy(false); setSaving(false) } }
  }
  const saveDrafts = useEffectEvent(() => {
    if (globalDirty) void update('instructions', globalDraft)
    else if (projectDirty) void saveProject()
  })
  useEffect(() => {
    if (busy || error || !globalDirty && !projectDirty) return
    const timer = window.setTimeout(saveDrafts, 400)
    return () => window.clearTimeout(timer)
  }, [busy, error, globalDirty, globalDraft, projectDirty, projectDraft, projectEnabled, data, projectData])
  const labels: Record<string, string> = text
  const settingLabels: Record<PopupGuidanceKey, string> = { ...text, ...docText, codeQuality: codeQualityCopy[locale] }
  const guidanceField = (key: PopupGuidanceKey) => {
    if (!data) return null
    const value = data.settings[key], hasDefault = documentationKeys.has(key) || key === 'codeQuality'
    const active = value !== 'inherit' && value !== 'project'
    const options = [
      ...(value === 'custom' ? [{ value: 'custom', label: text.custom, disabled: true }] : []),
      ...Object.keys(guidanceOptions[key]).map(option => ({ value: option, label: option === 'required' && hasDefault ? docText.required : labels[option],
        leading: option === 'required' && hasDefault ? <DefaultGuidanceTip locale={locale} guidanceKey={key as typeof documentationGuidanceKeys[number] | 'codeQuality'} label={settingLabels[key]} portalContainer={panel} /> : undefined })),
    ]
    const SettingIcon = settingIcons[key], fieldId = `${titleId}-${key}`
    return <li key={key} className="flex items-center gap-2 py-1 pr-1.5 pl-2.5 hover:bg-ink/10">
      <label htmlFor={fieldId} className="flex min-h-7 min-w-0 flex-1 items-center gap-2.5 pointer-coarse:min-h-9">
        <SettingIcon width={16} height={16} className="shrink-0 text-ink-secondary" aria-hidden />
        <span data-guidance-label className="min-w-0 truncate font-medium text-ink">{settingLabels[key]}</span>
      </label>
      <SelectField id={fieldId} compact portalContainer={panel} popupWidth={280} label={settingLabels[key]} value={value} disabled={busy || !!error} onChange={next => void update(key, next)} options={options}
        className="flex w-1/2 min-w-0 shrink-0" triggerClassName="flex min-h-7 w-full min-w-0 items-center gap-1 rounded bg-ink/5 px-2 text-left hover:bg-ink/10 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40 pointer-coarse:min-h-9"
        triggerContent={<>
          <span data-guidance-value className={`min-w-0 flex-1 truncate ${active ? 'text-ink' : 'text-ink-secondary'}`}>{options.find(option => option.value === value)?.label ?? value}</span>
          <NavArrowDown width={12} height={12} className="shrink-0 text-ink-muted" aria-hidden />
        </>} />
    </li>
  }
  const guidanceGroup = (label: string, keys: readonly PopupGuidanceKey[]) => data && <SettingsGroup label={label}>
    <SettingsList>{keys.map(guidanceField)}</SettingsList>
    {keys.some(key => data.settings[key] === 'custom') && <SettingsHint>{text.customHint}</SettingsHint>}
  </SettingsGroup>
  return <AgentPanelPopup labelledBy={titleId} onClose={close}>
    <div ref={setPanel} className="flex min-h-0 flex-1 flex-col gap-2">
      <HoverTipLayer className="contents" portalTarget={panel}>
        <header className="flex shrink-0 items-center gap-2 pl-1">
          <h2 id={titleId} className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-sm font-semibold"><Settings width={14} height={14} aria-hidden />{text.title}</h2>
          <button ref={closeButton} type="button" className={roundButton} aria-label={text.close} data-tip={text.close} aria-disabled={saving} onClick={close}><Xmark width={14} height={14} aria-hidden /></button>
        </header>
        <div className="shrink-0">
          <SettingsTabs label={scopeText.scope} value={scope} disabled={busy} onChange={selectScope}
            options={[
              { value: 'global', label: scopeText.global, icon: Globe },
              { value: 'project', label: scopeText.project, icon: Folder, disabled: !workspacePath },
              { value: 'teams', label: uiText('에이전트 팀'), icon: Group, ...(teamsLoaded ? { count: teams.length } : {}) },
            ]} />
          {scope !== 'teams' && (
            <p className="mt-2 px-1 text-[11px] leading-4 text-ink-secondary">{scope === 'global' ? scopeText.globalHint : scopeText.projectHint}</p>
          )}
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain" aria-busy={busy}>
          {error && <p role="alert" className="rounded border border-danger/40 bg-surface/90 p-2 text-xs text-danger-ink select-text">{error}</p>}
          {data && <div hidden={scope !== 'global'}><div className="flex flex-col gap-3">
            {guidanceGroup(generalCopy[locale], generalKeys)}
            {guidanceGroup('Git', gitKeys)}
            {guidanceGroup(docText.title, documentationGuidanceKeys)}
            <AgentCapacityRetryFields key={reloadVersion} draft={retryDraft} dirty={retryDirty} disabled={busy || !!error} onChange={value => { setRetryDraft(value); setNotice('') }} onSave={value => void update('capacityRetry', value)} />
            <SettingsGroup label={scopeText.instructions}>
              <textarea aria-label={`${scopeText.global} ${scopeText.instructions}`} className="agent-guidance-text" rows={5} maxLength={8000} disabled={busy} value={globalDraft} onChange={event => { setGlobalDraft(event.target.value); setError(''); setNotice('') }} />
            </SettingsGroup>
          </div></div>}
          {scope === 'project' && projectData && <SettingsGroup icon={Folder} label={projectData.projectRoot.split('/').filter(Boolean).at(-1) ?? projectData.projectRoot}>
            <label className={`flex cursor-pointer flex-col gap-1 px-2.5 py-1.5 text-xs hover:bg-ink/10 ${popupBox}`}>
              <span className="flex min-h-7 items-center gap-2">
                <span className="min-w-0 flex-1 font-medium text-ink">{scopeText.enabled}</span>
                <input type="checkbox" role="switch" className="dock-setting-switch shrink-0" checked={projectEnabled} disabled={busy} onChange={event => { setProjectEnabled(event.target.checked); setError(''); setNotice('') }} />
              </span>
              {!projectEnabled && <span className="leading-4 text-ink-secondary">{scopeText.disabled}</span>}
            </label>
            <label className="mt-3 mb-1.5 block px-1 text-xs font-semibold" htmlFor={`${titleId}-project-instructions`}>{scopeText.instructions}</label>
            <textarea id={`${titleId}-project-instructions`} aria-label={`${scopeText.project} ${scopeText.instructions}`} className="agent-guidance-text" rows={9} maxLength={8000} disabled={busy} value={projectDraft} onChange={event => { setProjectDraft(event.target.value); setError(''); setNotice('') }} />
          </SettingsGroup>}
          {scope === 'teams' && (
            <AgentTeamManager
              teams={teams}
              loading={teamsLoading}
              portalContainer={panel}
              onTeamsChanged={setTeams}
            />
          )}
        </div>
        <footer className="flex shrink-0 items-center gap-2">
          {scope === 'global' && <button type="button" className={button} disabled={busy || !data} onClick={() => { if (data) guard(() => { onClose(); onOpenFile(data.path) }) }}><PageEdit width={14} height={14} aria-hidden />{text.file}</button>}
          <p role="status" className="min-w-0 flex-1 text-right text-xs text-ink-secondary">{busy ? saving ? text.saving : text.loading : notice}</p>
          <button type="button" className={roundButton} aria-label={text.reload} data-tip={text.reload} disabled={busy} onClick={() => guard(() => void load())}><RefreshDouble width={14} height={14} aria-hidden /></button>
        </footer>
      </HoverTipLayer>
      {discardAction && <ConfirmDialog message={scopeText.unsaved} confirmLabel={scopeText.discard} cancelLabel={scopeText.cancel} danger onCancel={() => setDiscardAction(null)} onConfirm={() => { const action = discardAction; setDiscardAction(null); action() }} />}
    </div>
  </AgentPanelPopup>
}
