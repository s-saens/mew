import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { StatsUpSquare } from 'iconoir-react'
import { shortestQuota } from '../../shared/agent-quota'
import { fetchAgentRuntimes } from '../api/client'
import { useI18n } from '../i18n'
import type { AgentTab } from '../utils/agentTabs'
import type { AgentTabInfo } from './agent-session-grid'
import { RUNTIMES, runtimeOf } from './agentRuntimes'
import { copy, interval, quotaPeriod, readRuntimeStatus, storedOptIn, storeOptIn } from '../utils/agent-usage'
import { QuotaMeter, QuotaRows, useQuotaPopup } from './AgentQuotaBattery'

const labels = {
  ko: { title: '구독 잔여량 및 API 사용량', recent: '최근 연결 순', show: '상단바에 표시', sessions: '열린 세션 토큰', estimate: 'API 환산 비용', limit: '최대 3개', unknown: '사용량 정보 없음' },
  en: { title: 'Subscription limits and API usage', recent: 'Most recent', show: 'Show in bar', sessions: 'Open session tokens', estimate: 'API cost estimate', limit: 'Up to 3', unknown: 'Usage unavailable' },
  ja: { title: '契約の残量と API 使用量', recent: '接続順に戻す', show: '上部に表示', sessions: '開いているセッションのトークン', estimate: 'API 換算費用', limit: '最大3件', unknown: '使用量不明' },
  'zh-CN': { title: '订阅余额和 API 用量', recent: '最近连接', show: '在顶栏显示', sessions: '已打开会话的令牌数', estimate: 'API 估算费用', limit: '最多3个', unknown: '暂无用量信息' },
}
const supported = new Set(['codex', 'claude', 'kimi', 'antigravity', 'cursor'])
const agents = RUNTIMES.filter(item => item.surface === 'acp').map(item => item.id)
type Status = Awaited<ReturnType<typeof readRuntimeStatus>>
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

function useRuntimeAccounts(account: string, enabled: boolean, live: string, optedIn: boolean) {
  const [installed, setInstalled] = useState<string[]>([])
  const [statuses, setStatuses] = useState<Record<string, Status>>({})
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!enabled) return
    let current = true
    const refresh = () => {
      if (document.hidden) return
      setNow(Date.now())
      void fetchAgentRuntimes().then(({ runtimes }) => {
        if (current) setInstalled(runtimes.filter(item => item.installed && supported.has(item.id)).map(item => item.id))
      }).catch(() => { /* Live sessions can still supply runtime IDs. */ })
    }
    refresh()
    const timer = window.setInterval(refresh, interval)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      current = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [enabled])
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
  }, [account, enabled, ids])
  return { installed, statuses, now }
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

export function AgentUsageBar({ account, enabled, tabs, infos }: { account: string; enabled: boolean; tabs: AgentTab[]; infos: Infos }) {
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
  const { installed, statuses, now } = useRuntimeAccounts(account, enabled, live.join(','), optedIn)
  const available = new Set([...installed, ...live])
  const rows = [...new Set([...recent, ...live, ...installed])].filter(id => available.has(id)).flatMap(id => {
    const agy = id === 'antigravity'
    const status = agy && !optedIn ? null : statuses[id]
    const windows = status?.quota ?? []
    const api = status?.authentication === 'api_key'
    const subscription = !api && status?.subscription !== 'free' && (windows.length > 0 || status?.authentication === 'connected')
    if (status?.authentication === 'signed_out' || !(subscription || api || agy || live.includes(id) || status?.authentication === 'connected')) return []
    const sessions = connected.filter(item => item.runtime === id).map(item => item.info)
    const quota = shortestQuota(windows, now, sessions[0]?.model)
    const { Glyph, label } = runtimeOf(id)
    const totals = sessionTotals(sessions)
    return [{ id, agy, api, subscription, windows, quota, Glyph, label, totals, plan: status?.plan }]
  })
  const selected = selection === null ? rows.filter(row => row.subscription).slice(0, 3)
    : selection.flatMap(id => rows.filter(row => row.id === id)).slice(0, 3)
  const choose = (ids: string[] | null) => { setSelection(ids); saveIds(selectionKey, ids) }
  const visible = enabled && rows.length > 0
  if (!visible && open) setOpen(false)
  if (!visible) return null
  return <>
    <button type="button" data-agent-usage ref={buttonRef} aria-label={c.title} aria-haspopup="dialog" aria-expanded={open}
      aria-controls={open ? popupId : undefined} onClick={() => setOpen(value => !value)}
      className="flex h-8 min-w-7 items-center gap-1.5 overflow-x-auto rounded px-1 hover:bg-surface-raised focus-visible:outline-2 focus-visible:outline-accent">
      {!selected.length && <StatsUpSquare width={16} height={16} />}
      {selected.map(({ id, Glyph, label, quota, api, totals }) => {
        const detail = quota ? q.remaining.replace('{period}', quotaPeriod(locale)(quota)).replace('{value}', String(Math.floor(quota.remainingPercent)))
          + (quota.resetsAt ? ' · ' + q.reset + ' ' + new Date(quota.resetsAt).toLocaleString(locale) : '') : q.unavailable
        return <span key={id} data-usage-runtime={id} className="flex shrink-0 items-center gap-0.5">
          <span className="flex size-4 items-center justify-center"><Glyph /></span>
          {api ? <span className="rounded-full border border-edge-bright px-1 text-[11px] tabular-nums" data-tip={label + ' · ' + c.sessions}>{totals ? Intl.NumberFormat(locale, { notation: 'compact' }).format(totals.tokens) : 'API'}</span>
            : <QuotaMeter label={label + ' · ' + detail} quota={quota} />}
        </span>
      })}
    </button>
    {open && createPortal(<div ref={popupRef} id={popupId} role="dialog" tabIndex={-1} aria-label={c.title} style={position}
      className="fixed z-[1201] w-max min-w-[min(18rem,85vw)] overflow-y-auto overscroll-contain rounded-lg border border-edge-bright bg-surface px-3 text-xs text-ink shadow-xl outline-none">
      <div className="flex items-center justify-between gap-3 py-2">
        <strong>{c.title}</strong>
        <button type="button" aria-pressed={selection === null} onClick={() => choose(null)} className="rounded px-1.5 py-1 text-ink-secondary hover:bg-surface-raised aria-pressed:bg-accent/15 aria-pressed:text-accent">{c.recent}</button>
      </div>
      <div className="pb-2 text-ink-secondary">{c.show} · {c.limit}</div>
      {rows.map(({ id, Glyph, label, windows, plan, api, totals, agy }) => {
        const checked = selected.some(item => item.id === id)
        return <section key={id} data-usage-detail={id} className="border-t border-edge py-2">
          <label className="mb-1.5 flex cursor-pointer items-center gap-1.5">
            <span className="flex size-4 items-center justify-center"><Glyph /></span>
            <span className="font-medium">{label}</span>
            <span className="min-w-0 flex-1 truncate text-ink-secondary">{api ? 'API' : plan}</span>
            <input type="checkbox" aria-label={label + ' · ' + c.show} checked={checked} disabled={!checked && selected.length >= 3}
              onChange={() => choose([...selected.map(item => item.id).filter(value => value !== id), ...(checked ? [] : [id])])} className="size-4 accent-accent" />
          </label>
          {windows.length > 0 ? <QuotaRows windows={windows} now={now} /> : !(agy && !optedIn) && !totals && <span className="text-ink-secondary">{c.unknown}</span>}
          {totals && <div className="mt-1 text-ink-secondary tabular-nums">
            <div className="flex justify-between gap-2">{c.sessions}<span>{totals.tokens.toLocaleString(locale)}</span></div>
            {totals.cost !== null && <div className="flex justify-between gap-2">{c.estimate}<span>${totals.cost.toFixed(4)}</span></div>}
          </div>}
          {agy && <div className="mt-1 flex items-center justify-between gap-2 text-ink-secondary">{q.cliAccount}
            <button type="button" className="rounded p-1 text-accent hover:bg-surface-raised" onClick={() => { storeOptIn(optKey, !optedIn); setOptedIn(!optedIn) }}>{optedIn ? q.optOut : q.optIn}</button>
          </div>}
        </section>
      })}
    </div>, document.body)}
  </>
}
