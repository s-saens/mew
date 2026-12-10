import { useEffect, useId, useState, type KeyboardEvent } from 'react'
import { Check, Cpu, ProfileCircle, Restart, Settings, Terminal, Trash, Xmark } from 'iconoir-react'
import { ConfirmDialog, DialogFrame, HoverTipLayer } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { useUiLocale } from '@mew/ui/i18n'
import { useWorkspaceApi } from '../api/workspace-api-context'
import type { AgentRuntimeStatus, RuntimeSettingInput, RuntimeSettingView } from '../api/client'
import type { RuntimeRemovalPreview } from '../../shared/agent-runtime-status'
import { SUBSCRIPTION_URLS } from '../../shared/agent-access'
import { useRuntimeInstall } from '../hooks/use-runtime-install'
import { cachedAgentRuntimes, subscribeAgentRuntimes, updateAgentRuntimesCache } from '../utils/agentPickerCache'
import { AgentAccountCard } from './AgentAccountCard'
import { RUNTIMES } from './agentRuntimes'
import { RuntimeInstallAction } from './RuntimeInstallProgress'
import { RuntimeSettingsContent, RuntimeSettingsSkeleton } from './runtime-settings-content'
import { RuntimeLaunchSettings } from './RuntimeLaunchSettings'

const iconButton = 'grid size-10 shrink-0 place-items-center rounded-full text-ink-secondary hover:bg-surface-hover hover:text-ink disabled:opacity-40'
const actionButton = 'inline-flex min-h-9 shrink-0 items-center justify-center rounded-lg border px-3 text-sm font-medium disabled:opacity-40'
const button = actionButton + ' border-edge-strong text-ink hover:bg-surface-hover'
const views = ['overview', 'advanced', 'management'] as const
type View = typeof views[number]
type Action = 'reset' | 'uninstall' | 'logout'

function ComponentStatus({ label, value, ready }: { label: string; value: string; ready?: boolean }) {
  return <div className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
    <dt className="text-ink-secondary">{label}</dt>
    <dd className="flex items-center gap-1.5 text-end font-medium text-ink">
      {ready && <Check aria-hidden width={15} height={15} className="shrink-0 text-success" />}{value}
    </dd>
  </div>
}

export function RuntimeSettingsButton({ runtimeId, label }: { runtimeId: string; label: string }) {
  useUiLocale()
  const [open, setOpen] = useState(false)
  const title = uiText('{p0} 설정', { p0: label })
  return <>
    <HoverTipLayer className="flex shrink-0">
      <button type="button" aria-haspopup="dialog" aria-label={title} data-tip={title}
        onClick={event => { event.stopPropagation(); setOpen(true) }}
        className="grid size-6 place-items-center rounded text-ink-muted hover:bg-surface-hover hover:text-ink">
        <Settings aria-hidden width={15} height={15} />
      </button>
    </HoverTipLayer>
    {open && <RuntimeSettingsModal key={runtimeId} runtimeId={runtimeId} label={label} onClose={() => setOpen(false)} />}
  </>
}

function RuntimeSettingsModal({ runtimeId, label, onClose }: { runtimeId: string; label: string; onClose: () => void }) {
  const api = useWorkspaceApi()
  useUiLocale()
  const id = useId()
  const [view, setView] = useState<View>('overview')
  const [settings, setSettings] = useState<RuntimeSettingView | null>()
  const [settingsError, setSettingsError] = useState<string | null>(null)
  const [runtime, setRuntime] = useState<AgentRuntimeStatus | null>(null)
  const [runtimeLoadFailed, setRuntimeLoadFailed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'uninstall' | 'other' | null>(null)
  const [removalPreview, setRemovalPreview] = useState<RuntimeRemovalPreview | null>(null)
  const [confirm, setConfirm] = useState<Action | null>(null)
  const [accountRevision, setAccountRevision] = useState(0)
  const installation = useRuntimeInstall()
  const installing = installation.installing === runtimeId || runtime?.installing
  const actionsDisabled = !!busy || !!installing
  const Glyph = RUNTIMES.find(item => item.id === runtimeId)?.Glyph ?? Terminal
  const title = uiText('{p0} 설정', { p0: label })
  const tabs = { overview: uiText('개요'), advanced: uiText('고급 실행 설정'), management: uiText('관리') }

  useEffect(() => {
    let alive = true
    void api.fetchAgentRuntimeSetting(runtimeId)
      .then(({ settings }) => { if (alive) setSettings(settings) })
      .catch(err => { if (alive) setSettingsError(err instanceof Error ? err.message : String(err)) })
    return () => { alive = false }
  }, [api, runtimeId])

  useEffect(() => {
    let initial = true
    const accept = (items: AgentRuntimeStatus[]) => {
      const item = items.find(item => item.id === runtimeId)
      setRuntime(item ?? null)
      setRuntimeLoadFailed(!item)
    }
    const unsubscribe = subscribeAgentRuntimes(items => { initial = false; accept(items) })
    void api.fetchAgentRuntimes().then(({ runtimes }) => { if (initial) accept(runtimes) })
      .catch(() => { if (initial) setRuntimeLoadFailed(true) })
    return () => { initial = false; unsubscribe() }
  }, [api, runtimeId])

  const refreshRuntime = async () => updateAgentRuntimesCache((await api.fetchAgentRuntimes()).runtimes)
  async function perform(operation: () => Promise<void>, kind: 'uninstall' | 'other' = 'other') {
    setBusy(kind)
    setError(null)
    try { await operation() }
    catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(null) }
  }
  function save(input: RuntimeSettingInput) {
    void perform(async () => {
      await api.saveAgentRuntimeSetting(runtimeId, input)
      void refreshRuntime().catch(() => {})
      onClose()
    })
  }
  function applyAction(action: Action) {
    setConfirm(null)
    void perform(async () => {
      switch (action) {
        case 'reset':
          await api.deleteAgentRuntimeSetting(runtimeId)
          void refreshRuntime().catch(() => {})
          onClose()
          break
        case 'uninstall': {
          if (!removalPreview) break
          const { status } = await api.uninstallAgentRuntime(runtimeId, removalPreview.revision)
          setRuntime(status)
          const cached = cachedAgentRuntimes()
          if (cached) updateAgentRuntimesCache(cached.map(row => row.id === runtimeId ? status : row))
          void refreshRuntime().catch(() => {})
          break
        }
        case 'logout':
          await api.logoutAgentRuntime(runtimeId)
          setAccountRevision(value => value + 1)
          break
      }
    }, action === 'uninstall' ? action : 'other')
  }
  function confirmRemoval() {
    void perform(async () => {
      setRemovalPreview(await api.previewAgentRuntimeRemoval(runtimeId))
      setConfirm('uninstall')
    })
  }
  function login() {
    onClose()
    window.dispatchEvent(new CustomEvent('mew:open-agent-runtime', { detail: runtimeId }))
  }
  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const targets: Record<string, number> = { Home: 0, End: views.length - 1, ArrowRight: (index + 1) % views.length, ArrowLeft: (index + views.length - 1) % views.length }
    const target = targets[event.key]
    if (target === undefined) return
    event.preventDefault()
    setView(views[target])
    event.currentTarget.ownerDocument.getElementById(id + views[target])?.focus()
  }
  const installedLabel = (installed: boolean) => installed ? uiText('설치됨') : uiText('설치되지 않음')
  function statusLabel() {
    if (busy === 'uninstall' || runtime?.removing) return uiText('삭제 중…')
    if (installing) return uiText('설치 중…')
    if (runtime?.removal) return uiText('Mew에서 제거됨')
    if (runtime) return installedLabel(runtime.installed)
    return runtimeLoadFailed ? uiText('확인 불가') : uiText('설치 상태 확인 중…')
  }
  const status = statusLabel()
  const connector = runtimeId === 'codex' || runtimeId === 'claude'
  const connectorPresent = runtime?.connectorInstalled ?? runtime?.installed
  const cliStatus = runtime?.cliInstalled ?? (connectorPresent ? runtime?.installed : undefined)
  const canRemove = runtime?.uninstallable && !runtime.removal &&
    (runtime.installed || runtime.connectorInstalled || runtime.cliInstalled || runtime.installBlocker || runtime.installation?.state === 'failed')
  const removalDescription = runtime?.removal === 'disconnected' ? uiText('실행 파일을 보존하고 Mew에서 연결을 해제했습니다.')
    : runtime?.removal === 'uninstalled' ? uiText('확인된 설치 파일을 삭제했습니다.')
    : uiText('이 Mew의 모든 계정에 적용됩니다. 삭제할 때 설치 파일의 처리 방법을 확인할 수 있습니다.')
  const hasAccountInfo = Object.hasOwn(SUBSCRIPTION_URLS, runtimeId)
  const confirmCopy = {
    reset: { label: uiText('초기화'), message: uiText('{p0} 실행 설정을 초기화할까요?', { p0: label }), detail: uiText('저장한 실행 파일, 추가 인자와 환경 변수를 지웁니다. 모델 기본값과 공급자 로그인은 유지됩니다.') },
    uninstall: { label: uiText('삭제'), message: uiText('Mew에서 {p0} 런타임을 제거할까요?', { p0: label }),
      detail: removalPreview?.removesFiles
        ? uiText('호스트에서 확인된 설치 파일을 삭제합니다. 다른 앱에서도 이 설치본을 사용할 수 없게 됩니다. 계정, 대화 기록, 실행 설정은 보존합니다.')
        : uiText('Mew에서 연결만 해제합니다. 기존 실행 파일, 계정, 대화 기록, 실행 설정은 보존합니다.') },
    logout: { label: uiText('로그아웃'), message: uiText('{p0}에서 로그아웃할까요?', { p0: label }), detail: undefined },
  }

  const showInstallation = connector || !runtime?.installed || installing || !!runtime.installation || installation.installFailure?.id === runtimeId

  return <DialogFrame labelledBy={id} onClose={onClose} busy={!!busy} overlayClassName="runtime-settings-overlay" className="flex max-h-full max-w-lg flex-col sm:rounded-2xl">
    <RuntimeSettingsContent>
      <header className="flex shrink-0 items-center gap-3 px-4 pb-3 pt-4 sm:px-5">
        <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-xl border border-accent/20 bg-accent/10 text-accent [&>span]:size-6 [&_svg]:size-6"><Glyph /></span>
        <div className="min-w-0 flex-1">
          <h2 id={id} className="break-words text-lg font-semibold leading-tight text-ink-bright">{title}</h2>
          <span role="status" className="mt-1 flex items-center gap-1.5 text-xs font-medium text-ink-secondary">
            <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${installing || busy === 'uninstall' ? 'bg-accent' : runtime?.installed ? 'bg-success' : 'bg-ink-muted'}`} />{status}
          </span>
        </div>
        <button type="button" onClick={onClose} disabled={!!busy} aria-label={uiText('닫기')} data-tip={uiText('닫기')} className={iconButton}><Xmark aria-hidden width={19} height={19} /></button>
      </header>
      <div role="tablist" aria-label={title} className="mx-4 mb-1 grid shrink-0 grid-cols-[1fr_auto_1fr] gap-1 rounded-xl bg-surface-deep/75 p-1 sm:mx-5 sm:grid-cols-3">
        {views.map((tab, index) => <button key={tab} type="button" role="tab" id={id + tab} aria-controls={id + tab + '-panel'} aria-selected={view === tab} tabIndex={view === tab ? 0 : -1}
          onClick={() => setView(tab)} onKeyDown={event => navigate(event, index)}
          className={`min-h-9 rounded-lg px-2 text-sm font-medium leading-tight ${view === tab ? 'bg-surface-raised text-ink-bright shadow-sm ring-1 ring-inset ring-edge-strong' : 'text-ink-secondary hover:bg-surface-raised/60 hover:text-ink'}`}>
          {tabs[tab]}
        </button>)}
      </div>
      {error && <p role="alert" className="shrink-0 break-words border-b border-danger/40 px-4 py-2 text-xs text-danger">{error}</p>}
      <div role="tabpanel" id={id + 'overview-panel'} aria-labelledby={id + 'overview'} hidden={view !== 'overview'} className="min-h-0 divide-y divide-edge overflow-y-auto overscroll-contain px-4 sm:px-5">
        {!runtime && !runtimeLoadFailed && <RuntimeSettingsSkeleton />}
        {runtimeLoadFailed && <p role="alert" className="py-4 text-sm text-danger">{uiText('설치 상태를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.')}</p>}
        {runtime && <>
          {showInstallation && <section className="py-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <Cpu aria-hidden width={17} height={17} className="shrink-0 text-ink-secondary" />
              <h3 className="mr-auto text-sm font-semibold text-ink">{uiText('설치 상태')}</h3>
              <RuntimeInstallAction runtimeId={runtimeId} label={label} status={runtime} disabled={!!busy} primary {...installation} />
            </div>
            {connector && <dl className="mt-2 rounded-lg border border-edge-strong/60 px-3 py-1">
              <ComponentStatus label={uiText('연결 프로그램')} value={installedLabel(!!connectorPresent)} ready={connectorPresent} />
              {runtimeId === 'claude' && runtime.cliInstalled === undefined
                ? <ComponentStatus label="Claude CLI" value={uiText('별도 설치 불필요')} />
                : <ComponentStatus label={runtimeId === 'codex' ? 'Codex CLI' : 'Claude CLI'} value={cliStatus === undefined ? uiText('확인 불가') : installedLabel(cliStatus)} ready={cliStatus} />}
            </dl>}
          </section>}
          {runtime.installed && (hasAccountInfo
            ? <AgentAccountCard key={accountRevision} runtime={runtimeId} settingsActions={{ onLogin: login, onLogout: runtime.logoutable ? () => setConfirm('logout') : undefined, disabled: actionsDisabled }} />
            : <section className="flex flex-wrap items-center gap-2 py-4">
              <ProfileCircle aria-hidden width={17} height={17} className="shrink-0 text-ink-secondary" />
              <h3 className="mr-auto text-sm font-semibold text-ink">{uiText('계정')}</h3>
              <button type="button" disabled={actionsDisabled} className={button} onClick={login}>{uiText('로그인')}</button>
              {runtime.logoutable && <button type="button" disabled={actionsDisabled} className={button} onClick={() => setConfirm('logout')}>{uiText('로그아웃')}</button>}
            </section>)}
        </>}
      </div>
      <div role="tabpanel" id={id + 'advanced-panel'} aria-labelledby={id + 'advanced'} hidden={view !== 'advanced'} className={view === 'advanced' ? 'flex min-h-0 flex-col' : undefined}>
        {settingsError ? <p role="alert" className="p-4 text-sm text-danger">{settingsError}</p>
          : settings === undefined ? <div className="px-4 sm:px-5"><RuntimeSettingsSkeleton /></div>
          : <RuntimeLaunchSettings runtimeId={runtimeId} settings={settings} onSave={save} busy={!!busy} />}
      </div>
      <div role="tabpanel" id={id + 'management-panel'} aria-labelledby={id + 'management'} hidden={view !== 'management'} className="min-h-0 divide-y divide-edge overflow-y-auto overscroll-contain px-4 sm:px-5">
        <div className="flex items-start gap-3 py-4">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-raised text-ink-secondary"><Restart aria-hidden width={16} height={16} /></span>
          <div className="min-w-0 flex-1"><h3 className="text-sm font-semibold text-ink">{uiText('실행 설정')}</h3>
            <p className="mt-1 text-xs leading-relaxed text-ink-secondary">{uiText('저장한 실행 설정을 기본값으로 되돌립니다.')}</p></div>
          <button type="button" aria-label={uiText('실행 설정 초기화')} className={button} disabled={actionsDisabled || settings === undefined} onClick={() => setConfirm('reset')}>{uiText('초기화')}</button>
        </div>
        <div className="flex items-start gap-3 py-4">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-danger/10 text-danger"><Trash aria-hidden width={16} height={16} /></span>
          <div className="min-w-0 flex-1"><h3 className="text-sm font-semibold text-ink">{uiText('런타임 삭제')}</h3>
            <p className="mt-1 text-xs leading-relaxed text-ink-secondary">{removalDescription}</p></div>
          <button type="button" aria-label={uiText('런타임 삭제')} className={actionButton + ' border-danger/35 text-danger hover:bg-danger/10'} disabled={actionsDisabled || !canRemove} onClick={confirmRemoval}>{uiText('삭제')}</button>
        </div>
      </div>
    </RuntimeSettingsContent>
    {confirm && <ConfirmDialog {...confirmCopy[confirm]} confirmLabel={confirmCopy[confirm].label} danger onConfirm={() => applyAction(confirm)} onCancel={() => setConfirm(null)} />}
  </DialogFrame>
}

export type { RuntimeSettingView }
