import { fetchAgentRuntimeAccount } from '../api/client'
import type { QuotaWindow } from '../../shared/agent-quota'
import type { RuntimeAccount } from '../../shared/agent-access'

/**
 * The one model of runtime sign-in and subscription quota, and the only code that reads it from the server.
 * Views subscribe with `useRuntimeStatuses`; they never fetch, cache, or keep refresh timers themselves.
 * Only runtimes that a mounted view watches are read.
 */
export type RuntimeStatus = Pick<RuntimeAccount, 'authentication' | 'plan' | 'quota' | 'subscription'>
type Snapshot = { now: number; statuses: Record<string, RuntimeStatus | null>; optIns: Record<string, boolean> }
type Watcher = { account: string; runtimes: string[]; notify: () => void }

/** Runtimes whose account the server can read. */
export const statusRuntimes = new Set(['codex', 'claude', 'kimi', 'antigravity', 'cursor'])
const maxAge = 5 * 60_000
const tick = 30_000
let snapshot: Snapshot = { now: Date.now(), statuses: {}, optIns: {} }
let stop: (() => void) | null = null
const watchers = new Set<Watcher>()
const reads = new Map<string, { at: number; pending: boolean }>()

const statusKey = (account: string, runtime: string) => `${account}:${runtime}`
const optInKey = (account: string, runtime: string) => `mew:agent-quota-opt-in:${account}:${runtime}`
const storedOptIn = (key: string) => { try { return localStorage.getItem(key) === '1' } catch { return false } }

export const runtimeStatusSnapshot = () => snapshot

// Antigravity quota runs the separate `agy` CLI headlessly, so each browser opts in per account.
export function quotaOptedIn(state: Snapshot, account: string, runtime: string) {
  const key = optInKey(account, runtime)
  return runtime !== 'antigravity' || (state.optIns[key] ?? storedOptIn(key))
}

export function runtimeStatus(state: Snapshot, account: string, runtime: string) {
  return quotaOptedIn(state, account, runtime) ? state.statuses[statusKey(account, runtime)] ?? null : null
}

function publish(change: Partial<Snapshot>) {
  snapshot = { ...snapshot, ...change }
  for (const { notify } of [...watchers]) notify()
}

function read(account: string, runtime: string, recheckSignedOut: boolean) {
  if (!statusRuntimes.has(runtime) || !quotaOptedIn(snapshot, account, runtime)) return
  const key = statusKey(account, runtime)
  const previous = reads.get(key)
  if (previous?.pending) return
  const stale = recheckSignedOut && snapshot.statuses[key]?.authentication === 'signed_out'
  if (previous && !stale && Date.now() - previous.at < maxAge) return
  const entry = { at: Date.now(), pending: true }
  reads.set(key, entry)
  void fetchAgentRuntimeAccount(runtime)
    .then(({ account: { authentication, plan, quota, subscription } }) => ({ authentication, plan, quota, subscription }))
    .catch(() => null)
    .then(status => {
      // A result stored while this read was running is newer.
      if (reads.get(key) !== entry) return
      storeRuntimeStatus(runtime, account, status)
    })
}

/** Reads what the mounted views need. Signed-out runtimes are asked again, because the user may have just signed in elsewhere. */
export function refreshRuntimeStatuses(recheckSignedOut = true) {
  if (document.hidden) return
  // Expired windows are unknown until the next read, never assumed to be full.
  publish({ now: Date.now() })
  for (const { account, runtimes } of [...watchers]) for (const runtime of runtimes) read(account, runtime, recheckSignedOut)
}

function start() {
  const timer = window.setInterval(() => refreshRuntimeStatuses(false), tick)
  const onVisible = () => refreshRuntimeStatuses()
  document.addEventListener('visibilitychange', onVisible)
  return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible) }
}

export function watchRuntimeStatuses(account: string, runtimes: string[], notify: () => void) {
  const watcher = { account, runtimes, notify }
  watchers.add(watcher)
  if (!stop) { stop = start(); publish({ now: Date.now() }) }
  if (!document.hidden) for (const runtime of runtimes) read(account, runtime, true)
  return () => {
    watchers.delete(watcher)
    if (!watchers.size) { stop?.(); stop = null }
  }
}

/** Accepts a result that another view, such as the account card, just read from the provider. */
export function storeRuntimeStatus(runtime: string, account: string, status: RuntimeStatus | null) {
  const key = statusKey(account, runtime)
  reads.set(key, { at: Date.now(), pending: false })
  publish({ now: Date.now(), statuses: { ...snapshot.statuses, [key]: status } })
}

export function setQuotaOptIn(account: string, runtime: string, on: boolean) {
  const key = optInKey(account, runtime)
  try { if (on) localStorage.setItem(key, '1'); else localStorage.removeItem(key) } catch { /* the in-memory choice still applies */ }
  publish({ optIns: { ...snapshot.optIns, [key]: on } })
  if (on) read(account, runtime, true)
}

export const copy = {
  ko: { title: '전체 구독 한도', remaining: '구독 한도 {period} · {value}% 남음', unavailable: '구독 잔여량을 확인할 수 없음', reset: '초기화', minute: '분', hour: '시간', day: '일', week: '주', optIn: '구독 잔여량 조회 켜기', cliAccount: 'agy CLI 계정 기준', optOut: '잔여량 조회 끄기' },
  en: { title: 'All subscription limits', remaining: 'Subscription quota {period} · {value}% remaining', unavailable: 'Subscription quota unavailable', reset: 'Resets', minute: 'm', hour: 'h', day: 'd', week: 'w', optIn: 'Turn on quota checks', cliAccount: 'Based on the agy CLI account', optOut: 'Turn off quota checks' },
  ja: { title: '契約の全上限', remaining: '契約上限 {period} · 残り{value}%', unavailable: '契約の残量を確認できません', reset: 'リセット', minute: '分', hour: '時間', day: '日', week: '週', optIn: '残量の確認をオンにする', cliAccount: 'agy CLI のアカウント基準', optOut: '残量の確認をオフにする' },
  'zh-CN': { title: '全部订阅额度', remaining: '订阅额度 {period} · 剩余{value}%', unavailable: '无法查询订阅余额', reset: '重置', minute: '分钟', hour: '小时', day: '天', week: '周', optIn: '开启余额查询', cliAccount: '基于 agy CLI 账户', optOut: '关闭余额查询' },
}

export function quotaPeriod(locale: keyof typeof copy) {
  const c = copy[locale] ?? copy.en
  return (row: QuotaWindow) => {
    const minutes = row.windowMinutes
    const [unit, divisor] = minutes % 10080 === 0 ? ['week', 10080] as const : minutes % 1440 === 0 ? ['day', 1440] as const : minutes % 60 === 0 ? ['hour', 60] as const : ['minute', 1] as const
    return `${minutes / divisor}${c[unit]}${row.name ? ` · ${row.name}` : ''}`
  }
}

/** The tooltip and accessible name shared by every quota view. */
export function quotaLabel(locale: keyof typeof copy, quota: QuotaWindow | null) {
  const c = copy[locale] ?? copy.en
  if (!quota) return c.unavailable
  return c.remaining.replace('{period}', quotaPeriod(locale)(quota)).replace('{value}', String(Math.floor(quota.remainingPercent)))
    + (quota.resetsAt ? ` · ${c.reset} ${new Date(quota.resetsAt).toLocaleString(locale)}` : '')
}
