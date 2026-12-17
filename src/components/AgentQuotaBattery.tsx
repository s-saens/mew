import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { getFixedPopupLayout, useOverlayDismiss } from '@mew/ui'
import { fetchAgentRuntimeAccount } from '../api/client'
import { useI18n } from '../i18n'
import { shortestQuota, type QuotaWindow } from '../../shared/agent-quota'

const interval = 5 * 60_000
const reads = new Map<string, { at: number; value: QuotaWindow[]; pending?: Promise<QuotaWindow[]> }>()
function read(runtime: string, account: string): Promise<QuotaWindow[]> {
  const key = `${account}:${runtime}`
  const previous = reads.get(key)
  if (previous?.pending) return previous.pending
  if (previous && Date.now() - previous.at < interval) return Promise.resolve(previous.value)
  const entry = { at: Date.now(), value: [] as QuotaWindow[], pending: undefined as Promise<QuotaWindow[]> | undefined }
  entry.pending = fetchAgentRuntimeAccount(runtime).then(result => result.account.quota ?? []).catch(() => [])
    .then(value => {
      entry.value = value; entry.at = Date.now(); entry.pending = undefined
      if (reads.size > 30) for (const [oldKey, old] of reads) { if (oldKey !== key && !old.pending) { reads.delete(oldKey); break } }
      return value
    })
  reads.set(key, entry)
  return entry.pending
}

// Antigravity quota runs the separate `agy` CLI headlessly, so each browser opts in per account.
const optInRuntimes = new Set(['antigravity'])
const storedOptIn = (key: string) => { try { return localStorage.getItem(key) === '1' } catch { return false } }
const storeOptIn = (key: string, on: boolean) => {
  try { if (on) localStorage.setItem(key, '1'); else localStorage.removeItem(key) } catch { /* the in-memory choice still applies */ }
}

const copy = {
  ko: { title: '전체 구독 한도', remaining: '구독 한도 {period} · {value}% 남음', unavailable: '구독 잔여량을 확인할 수 없음', reset: '초기화', minute: '분', hour: '시간', day: '일', week: '주', optIn: '구독 잔여량 조회 켜기', cliAccount: 'agy CLI 계정 기준', optOut: '잔여량 조회 끄기' },
  en: { title: 'All subscription limits', remaining: 'Subscription quota {period} · {value}% remaining', unavailable: 'Subscription quota unavailable', reset: 'Resets', minute: 'm', hour: 'h', day: 'd', week: 'w', optIn: 'Turn on quota checks', cliAccount: 'Based on the agy CLI account', optOut: 'Turn off quota checks' },
  ja: { title: '契約の全上限', remaining: '契約上限 {period} · 残り{value}%', unavailable: '契約の残量を確認できません', reset: 'リセット', minute: '分', hour: '時間', day: '日', week: '週', optIn: '残量の確認をオンにする', cliAccount: 'agy CLI のアカウント基準', optOut: '残量の確認をオフにする' },
  'zh-CN': { title: '全部订阅额度', remaining: '订阅额度 {period} · 剩余{value}%', unavailable: '无法查询订阅余额', reset: '重置', minute: '分钟', hour: '小时', day: '天', week: '周', optIn: '开启余额查询', cliAccount: '基于 agy CLI 账户', optOut: '关闭余额查询' },
}

export function AgentQuotaBattery({ runtime, account, enabled, model }: { runtime: string; account: string; enabled: boolean; model?: string | null }) {
  const { locale } = useI18n()
  const key = `${account}:${runtime}`
  const [open, setOpen] = useState(false)
  const optInKey = optInRuntimes.has(runtime) ? `mew:agent-quota-opt-in:${key}` : null
  const [optIns, setOptIns] = useState<Record<string, boolean>>({})
  const allowed = !optInKey || (optIns[optInKey] ?? storedOptIn(optInKey))
  const choose = (on: boolean) => {
    if (!optInKey) return
    storeOptIn(optInKey, on)
    setOptIns(value => ({ ...value, [optInKey]: on }))
  }
  const buttonRef = useRef<HTMLButtonElement>(null)
  const popupRef = useRef<HTMLDivElement>(null)
  const popupId = useId()
  const [position, setPosition] = useState<CSSProperties>()
  const close = useCallback(() => { setOpen(false); buttonRef.current?.focus({ preventScroll: true }) }, [])
  useOverlayDismiss(open && close, { outside: () => popupRef.current, outsideIgnore: () => buttonRef.current })
  useEffect(() => { setOpen(false) }, [key, enabled])
  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const button = buttonRef.current?.getBoundingClientRect()
      const popup = popupRef.current
      if (!button || !popup) return
      const { bounds, toStyle } = getFixedPopupLayout(document.body)
      const maxWidth = Math.max(0, bounds.width - 16)
      const above = button.top - bounds.top - 12
      const below = bounds.bottom - button.bottom - 12
      const maxHeight = Math.max(0, above, below)
      // Constrain max bounds before measuring so content-hugging popups stay inside the viewport.
      const limits = toStyle({ maxWidth, maxHeight })
      popup.style.maxWidth = `${limits.maxWidth}px`
      popup.style.maxHeight = `${limits.maxHeight}px`
      const width = Math.min(popup.getBoundingClientRect().width, maxWidth)
      const next = toStyle({
        left: Math.max(bounds.left + 8, Math.min(button.right - width, bounds.right - width - 8)),
        maxWidth, maxHeight,
        ...(above >= below ? { bottom: window.innerHeight - button.top + 4 } : { top: button.bottom + 4 }),
      })
      setPosition(previous => previous && Object.keys(next).length === Object.keys(previous).length && Object.keys(next).every(key => previous[key as keyof CSSProperties] === next[key as keyof CSSProperties]) ? previous : next)
    }
    place()
    popupRef.current?.focus({ preventScroll: true })
    const observer = new ResizeObserver(place)
    if (buttonRef.current) observer.observe(buttonRef.current)
    if (popupRef.current) observer.observe(popupRef.current)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    window.visualViewport?.addEventListener('resize', place)
    window.visualViewport?.addEventListener('scroll', place)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
      window.visualViewport?.removeEventListener('resize', place)
      window.visualViewport?.removeEventListener('scroll', place)
    }
  }, [open])
  const [snapshot, setSnapshot] = useState<{ key: string; windows: QuotaWindow[] }>({ key, windows: [] })
  const [now, setNow] = useState(Date.now)
  const supported = ['codex', 'claude', 'kimi', 'antigravity'].includes(runtime)
  useEffect(() => {
    setSnapshot({ key, windows: [] })
    if (!enabled || !supported || !allowed) return
    let alive = true
    const refresh = () => {
      if (document.visibilityState === 'hidden') return
      setNow(Date.now())
      void read(runtime, account).then(windows => { if (alive) { setSnapshot({ key, windows }); setNow(Date.now()) } })
    }
    refresh()
    const timer = window.setInterval(refresh, interval)
    document.addEventListener('visibilitychange', refresh)
    // Expired windows are unknown until the next read, never assumed to be full.
    const clock = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => { alive = false; clearInterval(timer); clearInterval(clock); document.removeEventListener('visibilitychange', refresh) }
  }, [runtime, account, key, enabled, supported, allowed])
  if (!supported) return null
  const windows = snapshot.key === key && enabled ? snapshot.windows : []
  const quota = shortestQuota(windows, now, model)
  const value = quota ? Math.floor(quota.remainingPercent) : null
  const c = copy[locale] ?? copy.en
  const period = (row: QuotaWindow) => {
    const minutes = row.windowMinutes
    const [unit, divisor] = minutes % 10080 === 0 ? ['week', 10080] as const : minutes % 1440 === 0 ? ['day', 1440] as const : minutes % 60 === 0 ? ['hour', 60] as const : ['minute', 1] as const
    return `${minutes / divisor}${c[unit]}${row.name ? ` · ${row.name}` : ''}`
  }
  let label = !allowed ? c.optIn : quota ? c.remaining.replace('{period}', period(quota)).replace('{value}', String(value)) : c.unavailable
  if (quota?.resetsAt) label += ` · ${c.reset} ${new Date(quota.resetsAt).toLocaleString(locale)}`
  return <div className="flex shrink-0 items-center">
    <button ref={buttonRef} type="button" onClick={() => allowed ? setOpen(value => !value) : choose(true)} aria-label={label} aria-expanded={allowed ? open : undefined} aria-controls={open ? popupId : undefined} aria-haspopup={allowed ? 'dialog' : undefined} className="flex items-center rounded-full focus-visible:outline-2 focus-visible:outline-accent">
    <span data-composer-quota-pill role={quota ? 'meter' : 'img'} aria-label={label} aria-valuemin={quota ? 0 : undefined} aria-valuemax={quota ? 100 : undefined} aria-valuenow={value ?? undefined} aria-valuetext={quota ? label : undefined} data-tip={label}
    className="relative my-1 flex h-5 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-edge-bright bg-surface-deep text-[11px] font-medium tabular-nums text-ink">
    {quota && <span aria-hidden="true" className={`absolute inset-y-0 left-0 ${value! <= 10 ? 'bg-danger/25' : value! <= 25 ? 'bg-warning/25' : 'bg-accent/25'}`} style={{ width: `${quota.remainingPercent}%` }} />}
    <span aria-hidden="true" className="relative">{value ?? '—'}</span>
  </span>
    </button>
    {open && createPortal(<div ref={popupRef} id={popupId} role="dialog" tabIndex={-1} aria-label={c.title} className="fixed z-[1201] w-max overflow-y-auto overscroll-contain rounded-lg border border-edge-bright bg-surface p-2 text-xs text-ink shadow-lg outline-none" style={position}>
      <div className="mb-2 font-medium">{c.title}</div>
      {windows.length ? <div className="grid grid-cols-[minmax(0,auto)_minmax(4rem,1fr)_auto] items-center gap-x-2">
        {[...windows].sort((a, b) => a.windowMinutes - b.windowMinutes).map((row, index) => {
          const valid = !row.resetsAt || Date.parse(row.resetsAt) > now
          const gap = index > 0 ? 'mt-2' : ''
          return <Fragment key={index}>
            <span className={`${gap} min-w-0 truncate`} title={period(row)}>{period(row)}</span>
            <div className={`${gap} h-1 overflow-hidden rounded-full bg-surface-deep`}><div className="h-full rounded-full bg-accent" style={{ width: valid ? `${row.remainingPercent}%` : '0%' }} /></div>
            <span className={`${gap} text-right tabular-nums`}>{valid ? `${Math.floor(row.remainingPercent)}%` : '—'}</span>
            {row.resetsAt && <div className="col-span-3 text-ink-secondary">{c.reset} {new Date(row.resetsAt).toLocaleString(locale)}</div>}
          </Fragment>
        })}
      </div> : <div className="text-ink-secondary">{c.unavailable}</div>}
      {optInKey && <div className="mt-2 flex items-center justify-between gap-2 border-t border-edge pt-2">
        <span className="min-w-0 text-ink-secondary">{c.cliAccount}</span>
        <button type="button" onClick={() => { choose(false); close() }} className="shrink-0 rounded px-1.5 py-0.5 text-ink-secondary hover:bg-surface-deep hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">{c.optOut}</button>
      </div>}
    </div>, document.body)}
  </div>
}
