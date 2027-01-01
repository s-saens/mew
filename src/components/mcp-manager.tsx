import { useWorkspaceApi } from '../api/workspace-api-context.tsx'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, BookStack, Download, NavArrowRight, Plus, PlugTypeA, RefreshDouble, Settings, Xmark } from 'iconoir-react'
import { canAutoFocusInput, useOverlayDismiss } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { useUiLocale } from '@mew/ui/i18n'

import { popupBackdrop, popupBox, popupContainer, pressedBackdrop, roundButton, SettingsGroup, SettingsList, SettingsRow, SettingsSearch, SettingsSwitch, SettingsTabs } from './agent-settings-list'
import { SharedMcpConnection } from './shared-mcp-connection'
import { mcpManagerCopy } from './mcp-manager-copy'
import { buildMcpConnectionConfig, McpConnectionFields, McpServicePicker, type McpConnectionMode, type McpRemotePreset } from './mcp-manager-fields'
import { reachUsage, usageReach, UsageSelect, useUsageCopy, type UsageReach } from './agent-usage-select'
import type { McpManagedServer, McpManagementInventory, McpManagementMutation } from '../../shared/mcp-management'
import type { SharedMcpConnectionStatus } from '../../shared/shared-mcp'

const button = 'inline-flex shrink-0 min-h-7 items-center justify-center gap-1.5 rounded px-2 text-xs text-ink-secondary hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40 pointer-coarse:min-h-9'
const primary = `${button} mew-accent-button`
type MutationInput = McpManagementMutation extends infer M ? M extends McpManagementMutation ? Omit<M, 'cwd' | 'revision'> : never : never
type CachedStatus = Pick<SharedMcpConnectionStatus, 'status' | 'error' | 'toolCount' | 'checkedAt'>

function sameNameList(a: string[], b: string[]) {
  if (a.length !== b.length) return false
  const sortedA = [...a].sort(), sortedB = [...b].sort()
  return sortedA.every((value, index) => value === sortedB[index])
}

export function McpManager({
  cwd,
  initialServer,
  sessionMcpServers,
  canReloadSession,
  canApplyMcpChanges,
  onApplyMcpChanges,
  onClose,
  onSwitchSkills,
  onOpenSources,
}: {
  cwd: string
  initialServer?: string
  sessionMcpServers?: string[]
  canReloadSession?: boolean
  canApplyMcpChanges?: boolean
  onApplyMcpChanges?: () => void
  onClose: () => void
  onSwitchSkills: () => void
  onOpenSources: (serverName?: string) => void
}) {
  const { fetchMcpManagement, mutateMcpManagement } = useWorkspaceApi()
  const copy = mcpManagerCopy[useUiLocale()], usageCopy = useUsageCopy()
  const [inventory, setInventory] = useState<McpManagementInventory | null>(null)
  const [search, setSearch] = useState('')
  const [selectedName, setSelectedName] = useState<string | null>(initialServer ?? null)
  const [adding, setAdding] = useState(false), [custom, setCustom] = useState(false), [name, setName] = useState('')
  const [addReach, setAddReach] = useState<UsageReach>('here')
  const [connectionMode, setConnectionMode] = useState<McpConnectionMode>('url')
  const [url, setUrl] = useState(''), [json, setJson] = useState('')
  const [command, setCommand] = useState(''), [argsText, setArgsText] = useState(''), [cwdText, setCwdText] = useState(''), [envText, setEnvText] = useState('')
  const [autoConnectTarget, setAutoConnectTarget] = useState<string | null>(null)
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [reload, setReload] = useState(0)
  const [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [confirmation, setConfirmation] = useState<{ text: string; label: string; action: () => void } | null>(null)
  const [statuses, setStatuses] = useState<Record<string, CachedStatus>>({})
  const dialog = useRef<HTMLDivElement>(null), searchRef = useRef<HTMLInputElement>(null), headingRef = useRef<HTMLHeadingElement>(null), confirmRef = useRef<HTMLButtonElement>(null)
  const confirmationId = useId()
  const canManage = inventory?.canManage === true
  const server = inventory?.servers.find(item => item.name === selectedName)
  const showingDetail = !!selectedName || adding
  const dirty = adding && custom && [name, url, json, command, argsText, cwdText, envText].some(value => value.trim())
  const reset = () => {
    setSelectedName(null); setAdding(false); setCustom(false); setName(''); setConnectionMode('url'); setAddReach('here')
    setUrl(''); setJson(''); setCommand(''); setArgsText(''); setCwdText(''); setEnvText('')
    setError(''); setAutoConnectTarget(null)
  }
  const guarded = (action: () => void) => {
    if (busy) return
    if (dirty) setConfirmation({ text: copy.dirty, label: copy.discard, action })
    else action()
  }
  const close = () => { if (confirmation) setConfirmation(null); else guarded(onClose) }
  useOverlayDismiss(close)
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    return () => { if (opener?.isConnected) opener.focus() }
  }, [])
  useEffect(() => {
    if (!confirmation) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    confirmRef.current?.focus()
    return () => { if (previous?.isConnected) previous.focus() }
  }, [confirmation])
  useEffect(() => {
    if (!dirty) return
    const prevent = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', prevent)
    return () => window.removeEventListener('beforeunload', prevent)
  }, [dirty])
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true); setError('')
    fetchMcpManagement(cwd, controller.signal).then(next => {
      if (controller.signal.aborted) return
      setInventory(next); setStatuses({})
    }).catch(cause => { if (!controller.signal.aborted) setError(cause.message) }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [cwd, reload, fetchMcpManagement])
  useEffect(() => {
    if (!showingDetail) { if (canAutoFocusInput()) searchRef.current?.focus() }
    else if (window.matchMedia('(max-width: 767px)').matches) headingRef.current?.focus()
  }, [showingDetail, selectedName, adding])

  async function run(changes: MutationInput[], after?: () => void) {
    if (busy || !inventory) return
    setBusy(true); setError(''); setNotice('')
    let current = inventory
    try {
      for (const change of changes) {
        await mutateMcpManagement({ ...change, cwd, revision: current.revision } as McpManagementMutation)
        current = await fetchMcpManagement(cwd)
        setInventory(current); setStatuses({})
      }
      after?.(); setNotice(copy.saved)
      window.dispatchEvent(new Event('mew:harness-changed'))
    } catch (cause) { setError(cause instanceof Error ? cause.message : uiText('변경하지 못했습니다')) }
    finally { setBusy(false) }
  }
  /** Group switches saved by earlier versions still gate their members, so they count toward what the user sees. */
  const groupUsage = (item: McpManagedServer) => inventory?.groups.find(group => group.id === item.groupId)?.usage
  const reachOf = (item: McpManagedServer) => usageReach(item.usage.common && (groupUsage(item)?.common ?? true), item.effectiveEnabled)
  function setReach(item: McpManagedServer, reach: UsageReach) {
    const current = reachUsage(reachOf(item)), next = reachUsage(reach), group = groupUsage(item)
    const changes: MutationInput[] = []
    if (canManage && next.common !== current.common) changes.push({ action: 'usage', scope: 'common', target: 'server', id: item.name, enabled: next.common })
    const project = next.here === next.common && (group?.project ?? null) === null ? null : next.here
    if (item.usage.project !== project || next.here && group?.project === false) changes.push({ action: 'usage', scope: 'project', target: 'server', id: item.name, enabled: project })
    if (changes.length) guarded(() => void run(changes))
  }
  /** The row switch changes every project for a shared connection and only this one when the project has its own choice. */
  function toggle(item: McpManagedServer) {
    const scope = !canManage || item.usage.project !== null || (groupUsage(item)?.project ?? null) !== null ? 'project' : 'common'
    guarded(() => void run([{ action: 'usage', scope, target: 'server', id: item.name, enabled: !item.effectiveEnabled }]))
  }
  function startAdding() { guarded(() => { reset(); setNotice(''); setAdding(true) }) }
  function openServer(item: McpManagedServer, autoConnect = false) {
    guarded(() => {
      reset(); setSelectedName(item.name)
      if (autoConnect && canManage) setAutoConnectTarget(item.name)
    })
  }
  function addServer(serverName: string, content: string, connect: boolean) {
    void run([{ action: 'create-server', scope: addReach === 'all' ? 'common' : 'project', name: serverName, content }], () => {
      reset(); setSelectedName(serverName)
      if (connect) setAutoConnectTarget(serverName)
    })
  }
  function pickService(preset: McpRemotePreset, existing?: McpManagedServer) {
    if (existing) { openServer(existing); return }
    let serverName = preset.name
    for (let suffix = 2; inventory?.servers.some(item => item.name === serverName); suffix++) serverName = `${preset.name}-${suffix}`
    guarded(() => addServer(serverName, JSON.stringify({ type: 'http', url: preset.url }, null, 2), true))
  }
  function changeConnectionMode(nextMode: McpConnectionMode) {
    if (nextMode === 'json' && connectionMode !== 'json') {
      setJson(buildMcpConnectionConfig({ mode: connectionMode, url, json, command, argsText, cwdText, envText }))
    }
    setConnectionMode(nextMode)
  }
  function saveCustom(connect: boolean) {
    addServer(name.trim(), buildMcpConnectionConfig({ mode: connectionMode, url, json, command, argsText, cwdText, envText }), connect)
  }
  const connectionFormReady = connectionMode === 'json' ? !!json.trim() : connectionMode === 'stdio' ? !!command.trim() : !!url.trim()
  const matches = (item: McpManagedServer) => `${item.name} ${item.endpoint}`.toLocaleLowerCase().includes(search.toLocaleLowerCase())
  const statusOf = (item: McpManagedServer) => (statuses[item.name] ?? item.connection)?.status
  const visible = inventory?.servers.filter(matches) ?? []
  const sections = [
    { label: copy.attention, items: visible.filter(item => item.effectiveEnabled && statusOf(item) !== 'connected') },
    { label: copy.active, items: visible.filter(item => item.effectiveEnabled && statusOf(item) === 'connected') },
    { label: copy.inactive, items: visible.filter(item => !item.effectiveEnabled) },
  ].filter(section => section.items.length)
  const expectedNextSession = inventory
    ? inventory.servers.filter(item => item.effectiveEnabled && statusOf(item) === 'connected').map(item => item.name).sort()
    : null
  const hasSessionDiff = sessionMcpServers !== undefined && expectedNextSession !== null && !sameNameList(sessionMcpServers, expectedNextSession)

  function serverRow(item: McpManagedServer) {
    const connection = statuses[item.name] ?? item.connection, status = connection?.status, reach = reachOf(item)
    const actionLabel = status === 'needs_auth' ? copy.loginNow : status === 'error' ? copy.reconnectNow : copy.connectNow
    const state = status === 'connected' ? { dot: 'bg-success', text: copy.readyRow }
      : status === 'connecting' ? { dot: 'bg-ink-muted', text: copy.connectingRow }
        : status === 'error' ? { dot: 'bg-danger', text: copy.errorRow }
          : status === 'needs_auth' ? { dot: 'bg-orange-500', text: copy.loginRow } : { dot: 'bg-ink-muted', text: copy.attentionRow }
    return <SettingsRow key={item.name} icon={PlugTypeA} title={item.name} selected={selectedName === item.name} dimmed={!item.effectiveEnabled} onOpen={() => openServer(item)}
      end={<>
        {!showingDetail && reach !== 'off' && <span className="max-sm:hidden">{usageCopy[reach]}</span>}
        {canManage && selectedName !== item.name && item.effectiveEnabled && status !== 'connected' && status !== 'connecting' && <button type="button" className={`${button} pointer-events-auto border border-edge-bright !text-ink`} aria-label={`${item.name} ${actionLabel}`} disabled={busy} onClick={() => openServer(item, true)}>{actionLabel}</button>}
        <SettingsSwitch checked={item.effectiveEnabled} label={`${item.name} ${copy.use}`} disabled={busy || loading} onChange={() => toggle(item)} />
      </>}>
      {item.effectiveEnabled && <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-ink-secondary">
        <span className={`size-1.5 shrink-0 rounded-full ${state.dot}`} aria-hidden />
        <span className={`truncate ${status === 'error' ? 'text-danger-ink' : status === 'connected' ? 'text-success-ink' : ''}`}>{state.text}</span>
        {status === 'connected' && typeof connection?.toolCount === 'number' && <span className="shrink-0 tabular-nums">{copy.toolsUnit} {connection.toolCount}</span>}
      </span>}
    </SettingsRow>
  }
  const addButton = <button type="button" className={`${primary} !rounded-full px-3`} disabled={busy || loading || !canManage} onClick={startAdding}><Plus width={14} height={14} aria-hidden />{copy.add}</button>

  return createPortal(<div data-cmd-overlay data-popup-backdrop className={popupBackdrop} onMouseDown={event => { if (pressedBackdrop(event.target)) close() }}>
    <div ref={dialog} role="dialog" aria-modal="true" aria-label={uiText('에이전트 확장 관리')} className={`${popupContainer} ${showingDetail ? 'max-w-5xl' : 'max-w-xl'}`} onKeyDown={event => {
      if (event.key !== 'Tab') return
      const root = confirmation ? dialog.current?.querySelector('[role="alertdialog"]') : dialog.current
      const nodes = Array.from(root?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]') ?? []).filter(node => node.getClientRects().length && !node.closest('[inert]'))
      const first = nodes[0], last = nodes.at(-1)
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }}>
      <header inert={confirmation ? true : undefined} className="flex shrink-0 items-center gap-2">
        <h2 className="sr-only">{uiText('에이전트 확장')}</h2>
        <SettingsTabs label={uiText('확장 종류')} className="shrink-0" value="mcp" onChange={value => { if (value === 'skills') guarded(onSwitchSkills) }} options={[{ value: 'skills', label: 'Skills', icon: BookStack }, { value: 'mcp', label: 'MCP', icon: PlugTypeA }]} />
        <button type="button" className={`${roundButton} ml-auto`} aria-label={copy.close} data-tip={copy.close} disabled={busy} onClick={close}><Xmark width={14} height={14} aria-hidden /></button>
      </header>
      {confirmation && <div role="alertdialog" aria-label={uiText('변경 확인')} aria-describedby={confirmationId} className="flex shrink-0 flex-wrap items-center gap-2 rounded-lg border border-edge-bright bg-surface-raised/95 px-3 py-2"><p id={confirmationId} className="min-w-0 flex-1 text-sm">{confirmation.text}</p><button type="button" className={button} onClick={() => setConfirmation(null)}>{copy.confirmCancel}</button><button ref={confirmRef} type="button" className={`${button} !text-danger-ink`} onClick={() => { const action = confirmation.action; setConfirmation(null); action() }}>{confirmation.label}</button></div>}
      {error && <div role="alert" className="shrink-0 rounded border border-danger/40 bg-surface/90 px-3 py-1.5 text-xs text-danger-ink">{error}<button type="button" className={`${button} ml-1`} disabled={busy} onClick={() => guarded(() => setReload(value => value + 1))}>{uiText('다시 불러오기')}</button></div>}
      {notice && <p role="status" className="shrink-0 px-1 text-xs text-ink-secondary">{notice}</p>}
      {hasSessionDiff && <div className={`flex shrink-0 flex-wrap items-center gap-2 px-3 py-1.5 text-xs ${popupBox}`}>
        <span className="min-w-0 flex-1 text-ink-secondary">{copy.sessionPending}</span>
        {onApplyMcpChanges && <button type="button" className={`${button} border border-edge-bright !text-ink`} disabled={!canApplyMcpChanges || busy} data-tip={!canApplyMcpChanges ? copy.applyBusyHint : undefined} onClick={() => guarded(() => { onApplyMcpChanges(); onClose() })}>
          <RefreshDouble width={14} height={14} aria-hidden />{canReloadSession ? copy.applyReload : copy.applyNew}
        </button>}
      </div>}
      <div className="flex min-h-0 flex-1 justify-center gap-3" inert={confirmation ? true : undefined}>
        <aside className={`min-h-0 min-w-0 flex-col gap-2 ${showingDetail ? 'hidden md:flex md:w-80 md:shrink-0' : 'flex w-full'}`}>
          {!showingDetail && <p className="shrink-0 px-1 text-xs text-ink-secondary">{copy.intro}</p>}
          <div className="flex shrink-0 items-center gap-1.5"><SettingsSearch inputRef={searchRef} label={copy.search} value={search} onChange={setSearch} /><button type="button" className={roundButton} aria-label={uiText('새로고침')} data-tip={uiText('새로고침')} disabled={busy || loading} onClick={() => guarded(() => setReload(value => value + 1))}><RefreshDouble width={16} height={16} aria-hidden /></button>{!showingDetail && addButton}</div>
          <div aria-label="MCP" aria-busy={loading} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain">
            {loading && !inventory ? <p role="status" className="m-auto text-xs text-ink-secondary">{uiText('불러오는 중…')}</p> : <>
              {!sections.length && <p className="m-auto py-8 text-center text-xs text-ink-secondary">{search ? copy.noResults : copy.empty}</p>}
              {sections.map(section => <SettingsGroup key={section.label} role="region" label={section.label} meta={section.items.length}><SettingsList>{section.items.map(serverRow)}</SettingsList></SettingsGroup>)}
            </>}
          </div>
          <footer className="flex shrink-0 flex-wrap items-center gap-x-1">
            {showingDetail && !adding && <button type="button" className={button} disabled={busy || loading || !canManage} onClick={startAdding}><Plus width={14} height={14} aria-hidden />{copy.add}</button>}
            <button type="button" className={button} disabled={busy} onClick={() => guarded(() => onOpenSources())}><Download width={14} height={14} aria-hidden />{copy.external}<NavArrowRight width={12} height={12} aria-hidden /></button>
            {inventory && !canManage && <p className="px-1 text-[11px] text-ink-secondary">{copy.readonly}</p>}
          </footer>
        </aside>
        {showingDetail && <main className={`flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${popupBox}`}>
          <div className="flex shrink-0 items-center gap-1 border-b border-edge p-3"><button type="button" className={`${button} -ml-1`} aria-label={uiText('목록으로')} data-tip={uiText('목록으로')} disabled={busy} onClick={() => guarded(reset)}><ArrowLeft width={16} height={16} aria-hidden /></button><h3 ref={headingRef} tabIndex={-1} className="min-w-0 flex-1 break-words text-sm font-semibold outline-none">{adding ? copy.add : selectedName}</h3></div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {adding ? <div className="space-y-4 p-3">
              <UsageSelect value={addReach} options={['here', 'all']} disabled={busy} onChange={setAddReach} />
              <section aria-label={copy.chooseService} className="space-y-2">
                <h4 className="text-xs font-semibold text-ink">{copy.chooseService}</h4>
                <p className="text-xs leading-relaxed text-ink-secondary">{copy.addHint}</p>
                <McpServicePicker copy={copy} servers={inventory?.servers ?? []} busy={busy || !canManage} onPick={pickService} />
              </section>
              <section aria-label={copy.custom} className="space-y-2">
                <h4 className="text-xs font-semibold text-ink">{copy.custom}</h4>
                {custom
                  ? <McpConnectionFields copy={copy} mode={connectionMode} name={name} url={url} json={json} command={command} argsText={argsText} cwdText={cwdText} envText={envText} busy={busy} onMode={changeConnectionMode} onName={setName} onUrl={setUrl} onJson={setJson} onCommand={setCommand} onArgsText={setArgsText} onCwdText={setCwdText} onEnvText={setEnvText} />
                  : <div className="flex flex-wrap gap-1.5">{([['url', copy.typeUrl], ['stdio', copy.typeStdio], ['json', copy.typeJson]] as const).map(([mode, label]) => <button key={mode} type="button" className={`${button} border border-edge-bright`} disabled={busy} onClick={() => { setCustom(true); changeConnectionMode(mode) }}>{label}</button>)}
                    <button type="button" className={`${button} border border-edge-bright`} disabled={busy} onClick={() => guarded(() => onOpenSources())}><Download width={14} height={14} aria-hidden />{copy.external}</button></div>}
              </section>
            </div> : server ? <>
              <SharedMcpConnection
                key={`${server.name}:${reload}`}
                name={server.name}
                canManage={canManage}
                logoutLabel={copy.logout}
                autoConnect={autoConnectTarget === server.name}
                onAutoConnectConsumed={() => setAutoConnectTarget(current => current === server.name ? null : current)}
                onStatusChange={value => setStatuses(previous => ({ ...previous, [server.name]: { status: value.status, error: value.error, toolCount: value.toolCount, checkedAt: value.checkedAt } }))}
              />
              <div className="space-y-3 p-3">
                <UsageSelect value={reachOf(server)} options={canManage ? undefined : reachUsage(reachOf(server)).common ? ['all', 'except'] : ['here', 'off']} disabled={busy || loading} onChange={reach => setReach(server, reach)} />
                <dl className="flex gap-3 text-xs"><dt className="shrink-0 text-ink-secondary">{copy.endpoint}</dt><dd className="min-w-0 select-text break-all">{server.endpoint}</dd></dl>
                <p className="text-[11px] leading-relaxed text-ink-secondary">{copy.sharedHint}</p>
                {canManage && <button type="button" className={`${button} -ml-2`} disabled={busy} onClick={() => guarded(() => onOpenSources(server.name))}><Settings width={14} height={14} aria-hidden />{copy.edit}</button>}
              </div>
            </> : null}
          </div>
          {adding && custom && <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-edge p-2">
            <button type="button" className={button} disabled={busy} onClick={() => guarded(reset)}>{uiText('취소')}</button>
            <button type="button" className={button} disabled={busy || !name.trim() || !canManage || !connectionFormReady} onClick={() => saveCustom(false)}>{copy.addOnly}</button>
            <button type="button" className={primary} disabled={busy || !name.trim() || !canManage || !connectionFormReady} onClick={() => saveCustom(true)}><PlugTypeA width={14} height={14} aria-hidden />{busy ? uiText('저장 중…') : copy.addAndConnect}</button>
          </footer>}
        </main>}
      </div>
    </div>
  </div>, document.body)
}
