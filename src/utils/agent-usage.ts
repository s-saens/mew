import { fetchAgentRuntimeAccount } from '../api/client'
import type { QuotaWindow } from '../../shared/agent-quota'
import type { RuntimeAccount } from '../../shared/agent-access'

export const interval = 5 * 60_000
export type RuntimeStatus = Pick<RuntimeAccount, 'authentication' | 'plan' | 'quota' | 'subscription'>
type Status = RuntimeStatus | null
const reads = new Map<string, { at: number; value: Status; pending?: Promise<Status> }>()
export function readRuntimeStatus(runtime: string, account: string): Promise<Status> {
  const key = `${account}:${runtime}`
  const previous = reads.get(key)
  if (previous?.pending) return previous.pending
  // A signed-out result is read again, because the user may have just signed in elsewhere.
  if (previous && previous.value?.authentication !== 'signed_out' && Date.now() - previous.at < interval) return Promise.resolve(previous.value)
  const entry = { at: Date.now(), value: null as Status, pending: undefined as Promise<Status> | undefined }
  entry.pending = fetchAgentRuntimeAccount(runtime).then(({ account: { authentication, plan, quota, subscription } }) => ({ authentication, plan, quota, subscription })).catch(() => null)
    .then(value => {
      entry.value = value; entry.at = Date.now(); entry.pending = undefined
      if (reads.size > 30) for (const [oldKey, old] of reads) { if (oldKey !== key && !old.pending) { reads.delete(oldKey); break } }
      return value
    })
  reads.set(key, entry)
  return entry.pending
}

/** Shares a result that another view already read from the provider. */
export function storeRuntimeStatus(runtime: string, account: string, value: RuntimeStatus) {
  reads.set(`${account}:${runtime}`, { at: Date.now(), value })
}

// Antigravity quota runs the separate `agy` CLI headlessly, so each browser opts in per account.
export const storedOptIn = (key: string) => { try { return localStorage.getItem(key) === '1' } catch { return false } }
export const storeOptIn = (key: string, on: boolean) => {
  try { if (on) localStorage.setItem(key, '1'); else localStorage.removeItem(key) } catch { /* the in-memory choice still applies */ }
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
