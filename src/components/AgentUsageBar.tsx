import { useEffect, useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { NavArrowDown, StatsUpSquare } from 'iconoir-react'
import { uiText } from '@mew/ui/i18n-core'
import { shortestQuota, type QuotaWindow } from '../../shared/agent-quota'
import type { RuntimeAccount } from '../../shared/agent-access'
import type { AgentRuntimeStatus } from '../api/client'
import { useRuntimeInstall } from '../hooks/use-runtime-install'
import { useI18n } from '../i18n'
import type { AgentTab } from '../utils/agentTabs'
import type { AgentTabInfo } from './agent-session-grid'
import { cachedAgentRuntimes, refreshAgentRuntimes, subscribeAgentRuntimes } from '../utils/agentPickerCache'
import { loadRuntimeOrder } from '../utils/agent-runtime-options'
import { RUNTIMES, orderAgentRuntimes, runtimeOf } from './agentRuntimes'
import { copy, interval, quotaPeriod, readRuntimeStatus, storedOptIn, storeOptIn, storeRuntimeStatus, type RuntimeStatus } from '../utils/agent-usage'
import { RuntimeAccountSection } from './runtime-account-section'
import { RuntimeSettingsButton } from './RuntimeSettingsModal'
import { RuntimeUpdateAction, runtimeUpdateIds, useRuntimeUpdates } from './runtime-update-actions'
import { QuotaMeter, QuotaRows, useQuotaPopup } from './AgentQuotaBattery'

const labels = {
  ko: { title: '에이전트 런타임 및 구독 한도', signedOut: '로그인 필요', show: '상단바에 표시', sessions: '열린 세션 토큰', estimate: 'API 환산 비용', limit: '최대 3개', unknown: '사용량 정보 없음' },
  en: { title: 'Agent runtimes and subscription limits', signedOut: 'Sign in required', show: 'Show in bar', sessions: 'Open session tokens', estimate: 'API cost estimate', limit: 'Up to 3', unknown: 'Usage unavailable' },
  ja: { title: 'エージェントランタイムと契約上限', signedOut: 'ログインが必要です', show: '上部に表示', sessions: '開いているセッションのトークン', estimate: 'API 換算費用', limit: '最大3件', unknown: '使用量不明' },
  'zh-CN': { title: '代理运行时和订阅额度', signedOut: '需要登录', show: '在顶栏显示', sessions: '已打开会话的令牌数', estimate: 'API 估算费用', limit: '最多3个', unknown: '暂无用量信息' },
}
const supported = new Set(['codex', 'claude', 'kimi', 'antigravity', 'cursor'])
const agents = RUNTIMES.filter(item => item.surface === 'acp').map(item => item.id)
type Status = RuntimeStatus | null
type Infos = Record<string, AgentTabInfo>

function loadIds(key: string) {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (Array.isArray(ids)) return [...new Set<string>(ids.filter(id => agents.includes(id)))]
  } catch { /* Use defaults when storage is unavailable. */ }
  return null
}

function saveIds(key: string, ids: string[] | null) {
  try {
    if (ids) localStorage.setItem(key, JSON.stringify(ids))
    else localStorage.removeItem(key)
  } catch { /* The selection still applies to this panel. */ }
}

function useRuntimeAccounts(account: string, enabled: boolean, live: string, optedIn: boolean, open: boolean) {
  const [runtimes, setRuntimes] = useState<AgentRuntimeStatus[] | null>(cachedAgentRuntimes)
  const [statuses, setStatuses] = useState<Record<string, Status>>({})
  const [now, setNow] = useState(Date.now)
  useEffect(() => subscribeAgentRuntimes(setRuntimes), [])
  useEffect(() => {
    if (!enabled) return
    const refresh = () => {
      if (document.hidden) return
      setNow(Date.now())
      void refreshAgentRuntimes().catch(() => { /* Live sessions can still supply runtime IDs. */ })
    }
    refresh()
    const timer = window.setInterval(refresh, interval)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [enabled])
  const installed = (runtimes ?? []).filter(item => item.installed && supported.has(item.id)).map(item => item.id)
  const ids = [...new Set([...installed, ...live.split(',')])].filter(id => supported.has(id) && (id !== 'antigravity' || optedIn)).join(',')
  useEffect(() => {
    if (!enabled || !ids) return
    let current = true
    const refresh = () => {
      if (document.hidden) return
      setNow(Date.now())
      for (const id of ids.split(',')) void readRuntimeStatus(id, account).then(status => {
        if (current) setStatuses(previous => ({ ...previous, [id]: status }))
      })
    }
    refresh()
    const timer = window.setInterval(refresh, interval)
    const clock = window.setInterval(() => { if (!document.hidden) setNow(Date.now()) }, 30_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      current = false
      window.clearInterval(timer)
      window.clearInterval(clock)
      document.removeEventListener('visibilitychange', refresh)
    }
  // Opening the popup asks again for signed-out runtimes; other results come from the shared cache.
  }, [account, enabled, ids, open])
  const accept = (id: string, status: RuntimeStatus) => {
    storeRuntimeStatus(id, account, status)
    setStatuses(previous => ({ ...previous, [id]: status }))
  }
  return { runtimes, installed, statuses, now, accept }
}

function sessionTotals(sessions: AgentTabInfo[]) {
  const byId = new Map(sessions.map(session => [session.sessionId, session.usage]))
  const usage = [...byId.values()].filter(value => !!value)
  if (!usage.length) return null
  return {
    tokens: usage.reduce((sum, row) => sum + row.input + row.output + row.cacheRead + row.cacheWrite, 0),
    cost: usage.every(row => typeof row.cost === 'number') ? usage.reduce((sum, row) => sum + row.cost!, 0) : null,
  }
}

type SessionTotals = ReturnType<typeof sessionTotals>

function RuntimeDetails({ id, label, status, windows, now, totals, api, barToggle, quotaOptIn, updates, onAccount }: {
  id: string
  label: string
  status?: AgentRuntimeStatus
  windows: QuotaWindow[]
  now: number
  totals: SessionTotals
  api: boolean
  barToggle?: { checked: boolean; disabled: boolean; onChange: () => void }
  quotaOptIn?: { on: boolean; onToggle: () => void }
  updates: ReturnType<typeof useRuntimeUpdates>
  onAccount: (account: RuntimeAccount) => void
}) {
  const { locale } = useI18n()
  const c = labels[locale] ?? labels.en
  const q = copy[locale] ?? copy.en
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const perform = async (operation: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try { await operation() }
    catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(false) }
  }
  const installed = !!status?.installed
  const versions = installed ? runtimeUpdateIds(id).flatMap(updateId => updates.status?.items.filter(item => item.id === updateId && item.current) ?? []) : []
  return <>
    {windows.length > 0 ? <QuotaRows windows={windows} now={now} />
      : installed && supported.has(id) && !api && !totals && quotaOptIn?.on !== false && <span className="text-ink-secondary">{c.unknown}</span>}
    {totals && <div className="mt-1 text-ink-secondary tabular-nums">
      <div className="flex justify-between gap-2">{c.sessions}<span>{totals.tokens.toLocaleString(locale)}</span></div>
      {totals.cost !== null && <div className="flex justify-between gap-2">{c.estimate}<span>${totals.cost.toFixed(4)}</span></div>}
    </div>}
    {quotaOptIn && <div className="mt-1 flex items-center justify-between gap-2 text-ink-secondary">{q.cliAccount}
      <button type="button" className="rounded p-1 text-accent hover:bg-surface-raised" onClick={quotaOptIn.onToggle}>{quotaOptIn.on ? q.optOut : q.optIn}</button>
    </div>}
    {installed && <div className="[&_*]:text-xs"><RuntimeAccountSection runtimeId={id} label={label} logoutable={status.logoutable} disabled={busy || status.installing}
      perform={perform} onAccount={onAccount} /></div>}
    {error && <p role="alert" className="select-text break-words pb-2 text-danger">{error}</p>}
    {versions.length > 0 && <dl className="pb-1 text-ink-secondary">
      {versions.map(item => <div key={item.id} className="flex justify-between gap-2"><dt className="min-w-0 truncate">{item.label}</dt>
        <dd className="shrink-0 tabular-nums">{item.current}{item.available && item.latest ? ` → ${item.latest}` : ''}</dd></div>)}
    </dl>}
    <div className="flex min-h-7 items-center gap-2">
      {barToggle && <label className="flex cursor-pointer items-center gap-1.5">
        <input type="checkbox" checked={barToggle.checked} disabled={barToggle.disabled} onChange={barToggle.onChange} className="size-4 accent-accent" />
        {c.show}<span className="text-ink-secondary">{c.limit}</span>
      </label>}
      <span className="ml-auto"><RuntimeSettingsButton runtimeId={id} label={label} /></span>
    </div>
  </>
}

export function AgentUsageBar({ account, enabled, tabs, infos, canViewSessions }: { account: string; enabled: boolean; tabs: AgentTab[]; infos: Infos; canViewSessions: boolean }) {
  const { locale } = useI18n()
  const c = labels[locale] ?? labels.en
  const q = copy[locale] ?? copy.en
  const recentKey = 'mew:agent-usage-recent:' + account
  const selectionKey = 'mew:agent-usage-selection:' + account
  const optKey = 'mew:agent-quota-opt-in:' + account + ':antigravity'
  const [optedIn, setOptedIn] = useState(() => storedOptIn(optKey))
  const [recent, setRecent] = useState(() => loadIds(recentKey) ?? [])
  const [selection, setSelection] = useState(() => loadIds(selectionKey))
  const [open, setOpen] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  const detailsId = useId()
  const installation = useRuntimeInstall()
  const updates = useRuntimeUpdates(open)
  const { buttonRef, popupRef, popupId, position } = useQuotaPopup(open, setOpen)
  const connected = tabs.flatMap(({ id, runtime }) => {
    const info = infos[id]
    return runtime && info?.connected && info.sessionId ? [{ runtime, info }] : []
  })
  const [previous, setPrevious] = useState<string[]>([])
  const keys = connected.map(({ runtime, info }) => runtime + ':' + info.sessionId)
  if (keys.length !== previous.length || keys.some((key, index) => previous[index] !== key)) {
    setPrevious(keys)
    const added = connected.filter((_, index) => !previous.includes(keys[index])).map(item => item.runtime)
    if (added.length) setRecent([...new Set([...added.reverse(), ...recent])])
  }
  useEffect(() => { saveIds(recentKey, recent) }, [recentKey, recent])
  const live = [...new Set(connected.map(item => item.runtime))]
  const { runtimes, installed, statuses, now, accept } = useRuntimeAccounts(account, enabled, live.join(','), optedIn, open)
  // Signing in continues in a new session, from here or from the settings dialog above this popup.
  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    window.addEventListener('mew:open-agent-runtime', close)
    return () => window.removeEventListener('mew:open-agent-runtime', close)
  }, [open])
  const available = new Set([...installed, ...live])
  const describe = (id: string) => {
    const agy = id === 'antigravity'
    const status = agy && !optedIn ? null : statuses[id]
    const windows = status?.quota ?? []
    const api = status?.authentication === 'api_key'
    const subscription = !api && status?.subscription !== 'free' && (windows.length > 0 || status?.authentication === 'connected')
    const signedOut = status?.authentication === 'signed_out'
    const sessions = connected.filter(item => item.runtime === id).map(item => item.info)
    const { Glyph, label } = runtimeOf(id)
    return { id, agy, api, subscription, signedOut, windows, Glyph, label, plan: status?.plan,
      quota: shortestQuota(windows, now, sessions[0]?.model),
      totals: sessionTotals(sessions),
      showable: !signedOut && (subscription || api || agy || live.includes(id) || status?.authentication === 'connected') }
  }
  // Recently connected runtimes come first in the bar; the popup keeps the order of the new-session list.
  const rows = [...new Set([...recent, ...live, ...installed])].filter(id => available.has(id)).map(describe).filter(row => row.showable)
  const selected = selection === null ? rows.filter(row => row.subscription).slice(0, 3)
    : selection.flatMap(id => rows.filter(row => row.id === id)).slice(0, 3)
  const choose = (ids: string[] | null) => { setSelection(ids); saveIds(selectionKey, ids) }
  if (!enabled && open) setOpen(false)
  if (!enabled) return null
  return <>
    <button type="button" data-agent-usage ref={buttonRef} aria-label={c.title} aria-haspopup="dialog" aria-expanded={open}
      aria-controls={open ? popupId : undefined} onClick={() => setOpen(value => !value)}
      className="flex h-8 min-w-7 items-center gap-2 overflow-x-auto rounded px-1 hover:bg-surface-raised focus-visible:outline-2 focus-visible:outline-accent">
      {!selected.length && <StatsUpSquare width={16} height={16} />}
      {selected.map(({ id, Glyph, label, quota, api, totals }) => {
        const detail = quota ? q.remaining.replace('{period}', quotaPeriod(locale)(quota)).replace('{value}', String(Math.floor(quota.remainingPercent)))
          + (quota.resetsAt ? ' · ' + q.reset + ' ' + new Date(quota.resetsAt).toLocaleString(locale) : '') : q.unavailable
        return <span key={id} data-usage-runtime={id} className="flex shrink-0 items-center gap-1">
          {api ? <><span className="flex size-4 items-center justify-center"><Glyph /></span>
            <span className="rounded-full border border-edge-bright px-1 text-[11px] tabular-nums" data-tip={label + ' · ' + c.sessions}>{totals ? Intl.NumberFormat(locale, { notation: 'compact' }).format(totals.tokens) : 'API'}</span></>
            : <QuotaMeter label={label + ' · ' + detail} quota={quota} glyph={<Glyph />} />}
        </span>
      })}
    </button>
    {open && createPortal(<div ref={popupRef} id={popupId} role="dialog" tabIndex={-1} aria-label={c.title} style={position}
      className="fixed z-[1199] w-[22rem] overflow-y-auto overscroll-contain rounded-lg border border-edge-bright bg-surface px-3 text-xs text-ink shadow-xl outline-none">
      <div className="py-2"><strong>{c.title}</strong></div>
      {orderAgentRuntimes(loadRuntimeOrder()).map(runtime => {
        const { id, Glyph, label, windows, quota, plan, api, signedOut, totals, agy } = describe(runtime.id)
        const status = runtimes?.find(item => item.id === id)
        const isExpanded = expanded === id
        const checked = selected.some(item => item.id === id)
        const percent = quota ? `${Math.floor(quota.remainingPercent)}%` : null
        const summary = !runtimes ? '' : !status?.installed ? uiText(status?.installing ? '설치 중…' : '설치되지 않음')
          : signedOut ? c.signedOut : api ? 'API' : [plan, percent].filter(Boolean).join(' · ')
        return <section key={id} data-usage-detail={id} className="border-t border-edge">
          <div className="relative isolate flex min-h-9 items-center gap-1.5 pointer-coarse:min-h-10">
            <button type="button" aria-label={summary ? `${label} · ${summary}` : label} aria-expanded={isExpanded} aria-controls={isExpanded ? detailsId : undefined}
              onClick={() => setExpanded(isExpanded ? null : id)}
              className="absolute -inset-x-2 inset-y-0 rounded hover:bg-surface-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent" />
            <span className="pointer-events-none relative flex size-4 shrink-0 items-center justify-center"><Glyph /></span>
            <span className="pointer-events-none relative shrink-0 font-medium">{label}</span>
            <span className="pointer-events-none relative min-w-0 flex-1 truncate text-right tabular-nums text-ink-secondary">{summary}</span>
            <RuntimeUpdateAction runtimeId={id} runtimeLabel={label} installed={!!status?.installed} canViewSessions={canViewSessions}
              updates={updates} installation={{ status, ...installation }} />
            <NavArrowDown aria-hidden width={14} height={14} className={`pointer-events-none relative shrink-0 text-ink-muted ${isExpanded ? 'rotate-180' : ''}`} />
          </div>
          {isExpanded && <div id={detailsId} className="pb-2 pt-1">
            <RuntimeDetails id={id} label={label} status={status} windows={windows} now={now} totals={totals} api={api} updates={updates}
              barToggle={rows.some(row => row.id === id) ? { checked, disabled: !checked && selected.length >= 3,
                onChange: () => choose([...selected.map(item => item.id).filter(value => value !== id), ...(checked ? [] : [id])]) } : undefined}
              quotaOptIn={agy && status?.installed ? { on: optedIn, onToggle: () => { storeOptIn(optKey, !optedIn); setOptedIn(!optedIn) } } : undefined}
              onAccount={({ authentication, plan, quota, subscription }) => accept(id, { authentication, plan, quota, subscription })} />
          </div>}
        </section>
      })}
    </div>, document.body)}
  </>
}
