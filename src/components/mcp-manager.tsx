import { useWorkspaceApi } from '../api/workspace-api-context.tsx'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, BookStack, Cloud, EditPencil, Folder, Globe, NavArrowRight, Plus, PlugTypeA, RefreshDouble, Settings, Trash, WarningTriangle, Xmark } from 'iconoir-react'
import { canAutoFocusInput, SelectField, useOverlayDismiss } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { useUiLocale } from '@mew/ui/i18n'

import { SettingsCard, SettingsCardGrid, SettingsChip, SettingsGroup, SettingsSwitch, SettingsTabs } from './agent-settings-cards'
import { SharedMcpConnection } from './shared-mcp-connection'
import { mcpManagerCopy } from './mcp-manager-copy'
import { buildMcpConnectionConfig, McpCloudflareFields, McpConnectionFields, McpGroupFields, type McpConnectionMode } from './mcp-manager-fields'
import type { McpManagedGroup, McpManagedServer, McpManagementInventory, McpManagementMutation, McpUsageScope, McpUsageState } from '../../shared/mcp-management'
import type { SharedMcpConnectionStatus } from '../../shared/shared-mcp'

const button = 'inline-flex shrink-0 min-h-7 items-center justify-center gap-1.5 rounded px-2 text-xs text-ink-secondary hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40 pointer-coarse:min-h-9'
const input = 'min-h-8 min-w-0 rounded border border-edge-strong bg-surface px-2.5 text-xs text-ink placeholder:text-ink-secondary pointer-coarse:min-h-9'
const primary = `${button} bg-accent text-ink-on-accent hover:bg-accent-strong`
type Selection = { kind: 'server'; id: string } | { kind: 'group'; id: string } | null
type Draft = 'connection' | 'group' | 'rename' | 'cloudflare' | null
type MutationInput = McpManagementMutation extends infer M ? M extends McpManagementMutation ? Omit<M, 'cwd' | 'revision'> : never : never
type CachedStatus = Pick<SharedMcpConnectionStatus, 'status' | 'error' | 'toolCount' | 'checkedAt'>

function enabledIn(usage: McpUsageState, scope: McpUsageScope) { return scope === 'common' ? usage.common : usage.project ?? usage.common }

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
  onOpenSources: () => void
}) {
  const { fetchMcpManagement, mutateMcpManagement } = useWorkspaceApi()
  const copy = mcpManagerCopy[useUiLocale()]
  const [inventory, setInventory] = useState<McpManagementInventory | null>(null)
  const [scope, setScope] = useState<McpUsageScope>('project'), [search, setSearch] = useState('')
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const [selection, setSelection] = useState<Selection>(() => initialServer ? { kind: 'server', id: initialServer } : null)
  const [draft, setDraft] = useState<Draft>(null), [name, setName] = useState('')
  const [connectionMode, setConnectionMode] = useState<McpConnectionMode>('url')
  const [url, setUrl] = useState(''), [json, setJson] = useState('')
  const [command, setCommand] = useState(''), [argsText, setArgsText] = useState(''), [cwdText, setCwdText] = useState(''), [envText, setEnvText] = useState('')
  const [autoConnectTarget, setAutoConnectTarget] = useState<string | null>(null)
  const [selectedMembers, setSelectedMembers] = useState<Set<string>>(() => new Set())
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [reload, setReload] = useState(0)
  const [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [confirmation, setConfirmation] = useState<{ text: string; label: string; action: () => void } | null>(null)
  const [statuses, setStatuses] = useState<Record<string, CachedStatus>>({})
  const dialog = useRef<HTMLDivElement>(null), searchRef = useRef<HTMLInputElement>(null), headingRef = useRef<HTMLHeadingElement>(null), confirmRef = useRef<HTMLButtonElement>(null)
  const listId = useId(), confirmationId = useId()
  const canManage = inventory?.canManage === true
  const canChangeUsage = scope === 'project' || canManage
  const showingDetail = !!selection || !!draft
  const server = selection?.kind === 'server' ? inventory?.servers.find(item => item.name === selection.id) : undefined
  const group = selection?.kind === 'group' ? inventory?.groups.find(item => item.id === selection.id) : undefined
  const selectedGroup = server?.groupId ? inventory?.groups.find(group => group.id === server.groupId) : undefined
  const groupGate = selectedGroup ? enabledIn(selectedGroup.usage, scope) : true
  const reset = () => {
    setSelection(null); setDraft(null); setName(''); setConnectionMode('url')
    setUrl(''); setJson(''); setCommand(''); setArgsText(''); setCwdText(''); setEnvText('')
    setSelectedMembers(new Set()); setError(''); setAutoConnectTarget(null)
  }
  const guarded = (action: () => void) => {
    if (busy) return
    if (draft) setConfirmation({ text: copy.dirty, label: copy.discard, action })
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
    if (!draft) return
    const prevent = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', prevent)
    return () => window.removeEventListener('beforeunload', prevent)
  }, [draft])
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
  }, [showingDetail, selection?.id, draft])

  async function run(action: () => Promise<unknown>, after?: () => void) {
    if (busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      await action()
      const next = await fetchMcpManagement(cwd)
      setInventory(next); setStatuses({}); setDraft(null)
      after?.(); setNotice(copy.saved)
      window.dispatchEvent(new Event('mew:harness-changed'))
    } catch (cause) { setError(cause instanceof Error ? cause.message : uiText('변경하지 못했습니다')) }
    finally { setBusy(false) }
  }
  function mutate(value: MutationInput, after?: () => void) {
    if (!inventory) return
    void run(() => mutateMcpManagement({ ...value, cwd, revision: inventory.revision } as McpManagementMutation), after)
  }
  function usage(target: 'server' | 'group', id: string, enabled: boolean | null) { guarded(() => mutate({ action: 'usage', scope, target, id, enabled })) }
  function startDraft(value: Draft) {
    guarded(() => {
      reset(); setDraft(value)
      if (value === 'connection') { setJson('{\n  "type": "http",\n  "url": ""\n}') }
      if (value === 'cloudflare') setName(inventory?.cloudflare.existingUnified ?? inventory?.cloudflare.suggestedName ?? 'cloudflare')
    })
  }
  function openServer(item: McpManagedServer, autoConnect = false) {
    guarded(() => {
      reset()
      setSelection({ kind: 'server', id: item.name })
      if (autoConnect && canManage) setAutoConnectTarget(item.name)
    })
  }
  function openGroup(item: McpManagedGroup) { guarded(() => { reset(); setSelection({ kind: 'group', id: item.id }) }) }
  function toggleMember(value: string) { setSelectedMembers(previous => { const next = new Set(previous); if (next.has(value)) next.delete(value); else next.add(value); return next }) }
  function changeConnectionMode(nextMode: McpConnectionMode) {
    if (nextMode === 'json' && connectionMode !== 'json') {
      setJson(buildMcpConnectionConfig({ mode: connectionMode, url, json, command, argsText, cwdText, envText }))
    }
    setConnectionMode(nextMode)
  }
  function saveConnection(connectImmediately: boolean) {
    const trimmedName = name.trim()
    const content = buildMcpConnectionConfig({ mode: connectionMode, url, json, command, argsText, cwdText, envText })
    mutate({ action: 'create-server', scope, name: trimmedName, content }, () => {
      reset()
      setSelection({ kind: 'server', id: trimmedName })
      if (connectImmediately && canManage) setAutoConnectTarget(trimmedName)
    })
  }
  function saveDraft() {
    if (draft === 'group') mutate({ action: 'create-group', name, members: [...selectedMembers] }, reset)
    if (draft === 'rename' && group) mutate({ action: 'rename-group', id: group.id, name })
    if (draft === 'cloudflare') mutate({ action: 'consolidate-cloudflare', name, disable: cloudflareReady ? [...selectedMembers] : [], scope }, () => { reset(); if (!cloudflareReady) setSelection({ kind: 'server', id: name }) })
    if (draft === 'connection') saveConnection(false)
  }
  const connectionFormReady = connectionMode === 'json' ? !!json.trim() : connectionMode === 'stdio' ? !!command.trim() : !!url.trim()
  const matches = (item: McpManagedServer) => `${item.name} ${item.endpoint}`.toLocaleLowerCase().includes(search.toLocaleLowerCase())
  const grouped = inventory?.groups.filter(group => !search || group.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()) || inventory.servers.some(server => server.groupId === group.id && matches(server))) ?? []
  const ungrouped = inventory?.servers.filter(server => !server.groupId && matches(server)) ?? []
  const unifiedName = inventory?.cloudflare.existingUnified
  const unifiedServer = inventory?.servers.find(server => server.name === unifiedName)
  const cloudflareReady = (unifiedName ? statuses[unifiedName] ?? unifiedServer?.connection : undefined)?.status === 'connected'
  const expectedNextSession = inventory
    ? inventory.servers.filter(item => item.effectiveEnabled && (statuses[item.name]?.status ?? item.connection?.status) === 'connected').map(item => item.name).sort()
    : null
  const sessionSyncVisible = sessionMcpServers !== undefined && expectedNextSession !== null
  const hasSessionDiff = sessionSyncVisible && !sameNameList(sessionMcpServers, expectedNextSession)

  function readiness(item: McpManagedServer) {
    const connection = statuses[item.name] ?? item.connection
    return !connection ? copy.unknown : connection.status === 'connected' ? copy.ready : connection.status === 'needs_auth' ? copy.login : connection.status === 'error' ? copy.error : connection.status === 'connecting' ? copy.connecting : copy.disconnected
  }
  function switchControl(target: 'server' | 'group', id: string, state: McpUsageState, label = id) {
    const enabled = enabledIn(state, scope)
    return <SettingsSwitch checked={enabled} label={`${label} ${target === 'group' ? copy.groupUse : copy.use}`} disabled={busy || loading || !canChangeUsage} onChange={() => usage(target, id, !enabled)} />
  }
  function serverCard(item: McpManagedServer, gate = true) {
    const status = statuses[item.name] ?? item.connection
    const enabledHere = gate && enabledIn(item.usage, scope)
    const needsConnect = !!status && status.status !== 'connected' && status.status !== 'connecting'
    const quickActionLabel = status?.status === 'needs_auth' ? copy.loginNow : status?.status === 'error' ? copy.reconnectNow : copy.connectNow
    const iconColor = !enabledHere ? 'text-ink-muted' : status?.status === 'connected' ? 'text-success' : status?.status === 'error' ? 'text-danger' : status?.status === 'needs_auth' ? 'text-orange-500' : 'text-ink-secondary'
    return <SettingsCard key={item.name} icon={PlugTypeA} iconClassName={iconColor} title={item.name} selected={selection?.kind === 'server' && selection.id === item.name} dimmed={!enabledHere} onOpen={() => openServer(item)}
      footer={<>
        <SettingsChip>{item.endpoint.replace(/^https?:\/\//, '')}</SettingsChip>
        <span className="flex shrink-0 items-center">
          {canManage && needsConnect && <button type="button" className={`${button} pointer-events-auto px-1.5`} aria-label={`${item.name} ${quickActionLabel}`} data-tip={quickActionLabel} disabled={busy} onClick={() => openServer(item, true)}>{status?.status === 'error' ? <RefreshDouble width={14} height={14} aria-hidden /> : <PlugTypeA width={14} height={14} aria-hidden />}</button>}
          {switchControl('server', item.name, item.usage)}
        </span>
      </>}>
      <span className="flex min-w-0 items-center gap-1 text-[11px] leading-4">
        <span className={status?.status === 'error' ? 'text-danger-ink' : status?.status === 'connected' ? 'text-success-ink' : 'text-ink-secondary'}>{!gate ? copy.groupOff : readiness(item)}</span>
        {gate && status?.status === 'connected' && typeof status.toolCount === 'number' && <span className="truncate text-ink-secondary tabular-nums">· {copy.toolsUnit} {status.toolCount}</span>}
        {enabledHere && needsConnect && <WarningTriangle width={12} height={12} aria-hidden className="shrink-0 text-ink-secondary" />}
      </span>
    </SettingsCard>
  }
  const title = draft === 'connection' ? copy.add : draft === 'group' ? copy.createGroup : draft === 'rename' ? copy.rename : draft === 'cloudflare' ? copy.cloudflareTitle : server?.name ?? group?.name ?? ''
  const currentUsage = server?.usage ?? group?.usage

  return createPortal(<div data-cmd-overlay data-size="settings" className="mew-dialog-overlay fixed inset-0 z-[1100] flex items-center justify-center bg-black/50" onMouseDown={event => { if (event.target === event.currentTarget) close() }}>
    <div ref={dialog} role="dialog" aria-modal="true" aria-label={uiText('에이전트 확장 관리')} className="flex h-[80vh] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-edge-bright bg-surface-deep text-ink shadow-2xl max-md:h-full max-md:rounded-none" onKeyDown={event => {
      if (event.key !== 'Tab') return
      const root = confirmation ? dialog.current?.querySelector('[role="alertdialog"]') : dialog.current
      const nodes = Array.from(root?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]') ?? []).filter(node => node.getClientRects().length && !node.closest('[inert]'))
      const first = nodes[0], last = nodes.at(-1)
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }}>
      <header inert={confirmation ? true : undefined} className="flex shrink-0 items-center gap-3 border-b border-edge px-3 py-1">
        <h2 className="min-w-0 truncate text-sm font-semibold max-[359px]:sr-only">{uiText('에이전트 확장')}</h2>
        <SettingsTabs label={uiText('확장 종류')} className="shrink-0" value="mcp" onChange={value => { if (value === 'skills') guarded(onSwitchSkills) }} options={[{ value: 'skills', label: 'Skills', icon: BookStack }, { value: 'mcp', label: 'MCP', icon: PlugTypeA }]} />
        <button type="button" className={`${button} ml-auto`} aria-label={copy.close} data-tip={copy.close} disabled={busy} onClick={close}><Xmark width={14} height={14} aria-hidden /></button>
      </header>
      {confirmation && <div role="alertdialog" aria-label={uiText('변경 확인')} aria-describedby={confirmationId} className="flex flex-wrap items-center gap-2 border-b border-edge bg-surface-raised px-3 py-2"><p id={confirmationId} className="min-w-0 flex-1 text-sm">{confirmation.text}</p><button type="button" className={button} onClick={() => setConfirmation(null)}>{copy.confirmCancel}</button><button ref={confirmRef} type="button" className={`${button} text-danger-ink`} onClick={() => { const action = confirmation.action; setConfirmation(null); action() }}>{confirmation.label}</button></div>}
      {error && <div role="alert" className="shrink-0 border-b border-edge px-3 py-2 text-xs text-danger-ink">{error}<button type="button" className={`${button} ml-1`} disabled={busy} onClick={() => guarded(() => setReload(value => value + 1))}>{uiText('다시 불러오기')}</button></div>}
      {notice && <p role="status" className="shrink-0 border-b border-edge px-3 py-2 text-xs text-ink-secondary">{notice}</p>}
      {sessionSyncVisible && <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-edge bg-surface-raised px-3 py-1.5 text-xs">
        <span className="min-w-0 flex-1 truncate text-ink-secondary">
          {sessionMcpServers.length ? `${copy.sessionLoaded}: ${sessionMcpServers.join(', ')}` : copy.sessionNone}
          {hasSessionDiff ? ` · ${copy.sessionPending}` : ''}
        </span>
        {hasSessionDiff && onApplyMcpChanges && <button type="button" className={primary} disabled={!canApplyMcpChanges || busy} data-tip={!canApplyMcpChanges ? copy.applyBusyHint : undefined} onClick={() => guarded(() => { onApplyMcpChanges(); onClose() })}>
          <RefreshDouble width={14} height={14} aria-hidden />{canReloadSession ? copy.applyReload : copy.applyNew}
        </button>}
      </div>}
      <div className="flex min-h-0 flex-1" inert={confirmation ? true : undefined}>
        <aside className={`min-h-0 min-w-0 flex-col ${showingDetail ? 'hidden border-r border-edge md:flex md:w-80 md:shrink-0' : 'flex flex-1'}`}>
          <div className="flex gap-1 p-2 pb-1.5"><input ref={searchRef} className={`${input} w-full`} value={search} aria-label={copy.search} placeholder={copy.search} onChange={event => setSearch(event.target.value)} /><button type="button" className={button} aria-label={uiText('새로고침')} data-tip={uiText('새로고침')} disabled={busy || loading} onClick={() => guarded(() => setReload(value => value + 1))}><RefreshDouble width={16} height={16} aria-hidden /></button><button type="button" className={button} aria-label={copy.add} data-tip={copy.add} disabled={busy || loading || !canManage} onClick={() => startDraft('connection')}><Plus width={16} height={16} aria-hidden /></button></div>
          <div className="flex items-center gap-1 border-b border-edge px-2 pb-2"><SettingsTabs label={copy.scope} value={scope} disabled={busy || loading} className="flex-1" onChange={value => guarded(() => setScope(value))} options={[{ value: 'common', label: copy.common, icon: Globe }, { value: 'project', label: copy.project, icon: Folder }]} /><button type="button" className={button} aria-label={copy.createGroup} data-tip={copy.createGroup} disabled={!canManage || loading || busy} onClick={() => startDraft('group')}><Folder width={16} height={16} aria-hidden /><Plus width={12} height={12} aria-hidden /></button></div>
          <div aria-label="MCP" aria-busy={loading} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-2">
            {loading && !inventory ? <p role="status" className="m-auto text-xs text-ink-secondary">{uiText('불러오는 중…')}</p> : <>
              {!grouped.length && !ungrouped.length && <p className="m-auto py-8 text-center text-xs text-ink-secondary">{search ? copy.noResults : copy.empty}</p>}
              {grouped.map((item, index) => {
                const allMembers = inventory!.servers.filter(server => server.groupId === item.id)
                const members = !search || item.name.toLocaleLowerCase().includes(search.toLocaleLowerCase()) ? allMembers : allMembers.filter(matches)
                const isExpanded = !collapsed.has(item.id) || !!search
                const gate = enabledIn(item.usage, scope)
                const enabledCount = gate ? allMembers.filter(server => enabledIn(server.usage, scope)).length : 0
                const readyCount = gate ? allMembers.filter(server => enabledIn(server.usage, scope) && (statuses[server.name]?.status ?? server.connection?.status) === 'connected').length : 0
                return <SettingsGroup key={item.id} role="region" label={item.name} icon={item.id === 'cloudflare' ? Cloud : Folder}
                  meta={`${enabledCount}/${allMembers.length} ${copy.used}${enabledCount > 0 ? ` · ${readyCount} ${copy.readyCount}` : ''}`}
                  toggle={{ expanded: isExpanded, label: `${item.name} ${isExpanded ? uiText('접기') : uiText('펼치기')}`, controls: `${listId}-${index}`, onToggle: () => setCollapsed(previous => { const next = new Set(previous); if (next.has(item.id)) next.delete(item.id); else next.add(item.id); return next }) }}
                  actions={<><button type="button" className={`${button} px-1.5`} aria-label={`${item.name} ${copy.manage}`} data-tip={copy.manage} disabled={busy} onClick={() => openGroup(item)}><Settings width={14} height={14} aria-hidden /></button>{switchControl('group', item.id, item.usage, item.name)}</>}>
                  {members.length ? <SettingsCardGrid>{members.map(member => serverCard(member, gate))}</SettingsCardGrid> : <p className="px-1 pb-1 text-xs text-ink-secondary">{copy.emptyGroup}</p>}
                </SettingsGroup>
              })}
              {!!ungrouped.length && (grouped.length
                ? <SettingsGroup label={copy.ungrouped} icon={PlugTypeA} meta={ungrouped.length}><SettingsCardGrid>{ungrouped.map(item => serverCard(item))}</SettingsCardGrid></SettingsGroup>
                : <SettingsCardGrid>{ungrouped.map(item => serverCard(item))}</SettingsCardGrid>)}
            </>}
          </div>
          <footer className="flex shrink-0 flex-wrap items-center gap-x-1 border-t border-edge px-2 py-1">
            <button type="button" className={button} disabled={busy || loading || !canManage} onClick={() => startDraft('cloudflare')}><Cloud width={14} height={14} aria-hidden />{copy.addCloudflare}</button>
            <button type="button" className={button} disabled={busy} onClick={() => guarded(onOpenSources)}>{copy.external}<NavArrowRight width={12} height={12} aria-hidden /></button>
            <p className="min-w-0 basis-60 grow px-1 pb-1 text-[11px] leading-4 text-ink-secondary">{copy.sessionHint}</p>
          </footer>
        </aside>
        {showingDetail && <main className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className="shrink-0 space-y-2 border-b border-edge p-3">
              <div className="flex items-center gap-1"><button type="button" className={`${button} -ml-1`} aria-label={uiText('목록으로')} data-tip={uiText('목록으로')} disabled={busy} onClick={() => guarded(reset)}><ArrowLeft width={16} height={16} aria-hidden /></button><h3 ref={headingRef} tabIndex={-1} className="min-w-0 flex-1 break-words text-sm font-semibold outline-none">{title}</h3>
                {group && !group.suggested && !draft && canManage && <><button type="button" className={button} aria-label={copy.rename} data-tip={copy.rename} disabled={busy} onClick={() => { setName(group.name); setDraft('rename') }}><EditPencil width={16} height={16} aria-hidden /></button><button type="button" className={`${button} text-danger-ink`} aria-label={copy.removeGroup} data-tip={copy.removeGroup} disabled={busy} onClick={() => setConfirmation({ text: copy.removeGroupConfirm, label: copy.remove, action: () => mutate({ action: 'remove-group', id: group.id }, reset) })}><Trash width={16} height={16} aria-hidden /></button></>}
              </div>
              {currentUsage && !draft && <><div className="flex flex-wrap items-center gap-2"><span className="min-w-0 flex-1 text-xs text-ink-secondary">{scope === 'common' ? copy.common : currentUsage.project === null ? copy.inherited : copy.overridden}</span>{group ? switchControl('group', group.id, group.usage, group.name) : server ? switchControl('server', server.name, server.usage) : null}{scope === 'project' && currentUsage.project !== null && <button type="button" className={button} disabled={busy} onClick={() => usage(server ? 'server' : 'group', server?.name ?? group!.id, null)}>{copy.reset}</button>}</div>{server && !groupGate && <p className="text-xs text-ink-secondary">{copy.groupOff}. {copy.groupHint}</p>}</>}
              {group && !draft && <><p className="text-xs leading-relaxed text-ink-secondary">{copy.groupHint}</p><p className="text-[11px] leading-relaxed text-ink-secondary">{copy.groupStructureHint}</p></>}
              {draft === 'cloudflare' && <p className="text-xs leading-relaxed text-ink-secondary">{copy.cloudflareHint}</p>}
              {!canManage && <p className="text-xs text-ink-secondary">{copy.readonly}</p>}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {draft === 'connection' ? <McpConnectionFields copy={copy} mode={connectionMode} name={name} url={url} json={json} command={command} argsText={argsText} cwdText={cwdText} envText={envText} scope={scope} busy={busy} onMode={changeConnectionMode} onName={setName} onUrl={setUrl} onJson={setJson} onCommand={setCommand} onArgsText={setArgsText} onCwdText={setCwdText} onEnvText={setEnvText} />
                : draft === 'group' || draft === 'rename' ? <McpGroupFields copy={copy} name={name} busy={busy} onName={setName} servers={draft === 'group' ? inventory?.servers : undefined} selectedMembers={selectedMembers} onToggleMember={toggleMember} />
                : draft === 'cloudflare' && inventory ? <McpCloudflareFields copy={copy} preview={inventory.cloudflare} name={name} scope={scope} busy={busy} ready={cloudflareReady} selectedMembers={selectedMembers} onName={setName} onToggleMember={toggleMember} />
                  : server ? <>
                    <SharedMcpConnection
                      key={`${server.name}:${reload}`}
                      name={server.name}
                      canManage={canManage}
                      logoutLabel={copy.logout}
                      effectiveEnabled={server.effectiveEnabled}
                      autoConnect={autoConnectTarget === server.name}
                      onAutoConnectConsumed={() => setAutoConnectTarget(current => current === server.name ? null : current)}
                      onStatusChange={value => setStatuses(previous => ({ ...previous, [server.name]: { status: value.status, error: value.error, toolCount: value.toolCount, checkedAt: value.checkedAt } }))}
                    />
                    <div className="space-y-3 p-3"><SelectField compact label={copy.group} value={server.groupId ?? ''} disabled={busy || !canManage} onChange={value => mutate({ action: 'assign', names: [server.name], groupId: value || null })} options={[{ value: '', label: copy.ungrouped }, ...(inventory?.groups.map(group => ({ value: group.id, label: group.name })) ?? [])]} />
                      <dl className="space-y-1 text-xs"><dt className="text-ink-secondary">{copy.endpoint}</dt><dd className="select-text break-all leading-relaxed">{server.endpoint}</dd></dl><p className="text-[11px] leading-relaxed text-ink-secondary">{copy.sharedHint}</p><button type="button" className={`${button} -ml-2`} disabled={busy} onClick={() => guarded(onOpenSources)}><Settings width={14} height={14} aria-hidden />{copy.sources}</button><p className="text-[11px] leading-relaxed text-ink-secondary">{copy.externalHint}</p>
                    </div>
                  </> : group ? <div className="space-y-2 p-3"><h4 className="text-xs font-semibold text-ink">{copy.members}</h4>{!group.members.length && <p className="text-xs leading-relaxed text-ink-secondary">{copy.membersEmpty}</p>}<SettingsCardGrid>{inventory?.servers.filter(server => server.groupId === group.id).map(item => serverCard(item, enabledIn(group.usage, scope)))}</SettingsCardGrid>{group.id === 'cloudflare' && canManage && <div className="border-t border-edge pt-1"><button type="button" className={button} disabled={busy} onClick={() => startDraft('cloudflare')}><Cloud width={16} height={16} aria-hidden />{copy.cloudflare}</button></div>}</div> : null}
            </div>
            {draft && <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-edge p-2">
              <button type="button" className={button} disabled={busy} onClick={() => guarded(() => { setDraft(null); if (draft !== 'rename') reset() })}>{uiText('취소')}</button>
              {draft === 'connection' && <button type="button" className={button} disabled={busy || !name.trim() || !canManage || !connectionFormReady} onClick={() => saveConnection(true)}><PlugTypeA width={14} height={14} aria-hidden />{copy.saveAndConnect}</button>}
              <button type="button" className={primary} disabled={busy || !name.trim() || !canManage || draft === 'connection' && !connectionFormReady} onClick={saveDraft}>{busy ? uiText('저장 중…') : draft === 'cloudflare' ? cloudflareReady ? copy.cloudflareApply : unifiedName ? copy.cloudflareConnect : copy.cloudflareStart : uiText('저장')}</button>
            </footer>}
        </main>}
      </div>
    </div>
  </div>, document.body)
}
