import { Fragment, useCallback, useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { useOverlayDismiss } from '@mew/ui'
import { copy, interval, quotaPeriod, readRuntimeStatus, storedOptIn, storeOptIn } from '../utils/agent-usage'
import { useAnchoredPopup } from '../hooks/use-anchored-popup'
import { useI18n } from '../i18n'
import { shortestQuota, type QuotaWindow } from '../../shared/agent-quota'

const optInRuntimes = new Set(['antigravity'])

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
  const { buttonRef, popupRef, popupId, position, close } = useQuotaPopup(open, setOpen)
  useEffect(() => { setOpen(false) }, [key, enabled])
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
      void readRuntimeStatus(runtime, account).then(status => { if (alive) { setSnapshot({ key, windows: status?.quota ?? [] }); setNow(Date.now()) } })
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
  const period = quotaPeriod(locale)
  let label = !allowed ? c.optIn : quota ? c.remaining.replace('{period}', period(quota)).replace('{value}', String(value)) : c.unavailable
  if (quota?.resetsAt) label += ` · ${c.reset} ${new Date(quota.resetsAt).toLocaleString(locale)}`
  return <div className="flex shrink-0 items-center">
    <button ref={buttonRef} type="button" onClick={() => allowed ? setOpen(value => !value) : choose(true)} aria-label={label} aria-expanded={allowed ? open : undefined} aria-controls={open ? popupId : undefined} aria-haspopup={allowed ? 'dialog' : undefined} className="flex items-center rounded-full focus-visible:outline-2 focus-visible:outline-accent">
    <QuotaMeter quota={quota} label={label} />
    </button>
    {open && createPortal(<div ref={popupRef} id={popupId} role="dialog" tabIndex={-1} aria-label={c.title} className="fixed z-[1201] w-max overflow-y-auto overscroll-contain rounded-lg border border-edge-bright bg-surface p-2 text-xs text-ink shadow-lg outline-none" style={position}>
      <div className="mb-2 font-medium">{c.title}</div>
      <QuotaRows windows={windows} now={now} />
      {optInKey && <div className="mt-2 flex items-center justify-between gap-2 border-t border-edge pt-2">
        <span className="min-w-0 text-ink-secondary">{c.cliAccount}</span>
        <button type="button" onClick={() => { choose(false); close() }} className="shrink-0 rounded px-1.5 py-0.5 text-ink-secondary hover:bg-surface-deep hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">{c.optOut}</button>
      </div>}
    </div>, document.body)}
  </div>
}

export function useQuotaPopup(open: boolean, setOpen: (value: boolean) => void) {
  const buttonRef = useRef<HTMLButtonElement>(null)
  const popupRef = useRef<HTMLDivElement>(null)
  const popupId = useId()
  const close = useCallback(() => { setOpen(false); buttonRef.current?.focus({ preventScroll: true }) }, [setOpen])
  useOverlayDismiss(open && close, { outside: () => popupRef.current, outsideIgnore: () => buttonRef.current })
  const position = useAnchoredPopup(open, buttonRef, popupRef)
  return { buttonRef, popupRef, popupId, position, close }
}

export function QuotaRows({ windows, now }: { windows: QuotaWindow[]; now: number }) {
  const { locale } = useI18n()
  const c = copy[locale] ?? copy.en
  const period = quotaPeriod(locale)
  return windows.length ? <div className="grid grid-cols-[minmax(0,auto)_minmax(4rem,1fr)_auto] items-center gap-x-2">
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
      </div> : <div className="text-ink-secondary">{c.unavailable}</div>
}

export function QuotaMeter({ quota, label, variant = 'pill' }: { quota: QuotaWindow | null; label: string; variant?: 'pill' | 'glyph' }) {
  const value = quota ? Math.floor(quota.remainingPercent) : null
  const percent = quota ? Math.max(0, Math.min(100, quota.remainingPercent)) : 0
  if (variant === 'glyph') {
    const tone = value === null ? undefined : value <= 10 ? 'danger' : value <= 25 ? 'warning' : 'success'
    const style = quota ? ({ '--quota-pct': `${percent}%` } as CSSProperties) : undefined
    return <span data-quota-glyph data-quota-tone={tone} role={quota ? 'meter' : 'img'} aria-label={label}
      aria-valuemin={quota ? 0 : undefined} aria-valuemax={quota ? 100 : undefined} aria-valuenow={value ?? undefined} aria-valuetext={quota ? label : undefined} data-tip={label}
      className={`quota-glyph-gauge shrink-0 font-bold tabular-nums ${quota ? '' : 'text-ink-muted'}`} style={style}>
      {value ?? '—'}
    </span>
  }
  return <span data-composer-quota-pill role={quota ? 'meter' : 'img'} aria-label={label} aria-valuemin={quota ? 0 : undefined} aria-valuemax={quota ? 100 : undefined} aria-valuenow={value ?? undefined} aria-valuetext={quota ? label : undefined} data-tip={label}
    className="relative my-1 flex h-5 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-edge-bright bg-surface-deep text-[11px] font-medium tabular-nums text-ink">
    {quota && <span aria-hidden="true" className={`absolute inset-y-0 left-0 ${value! <= 10 ? 'bg-danger/25' : value! <= 25 ? 'bg-warning/25' : 'bg-accent/25'}`} style={{ width: `${percent}%` }} />}
    <span aria-hidden="true" className="relative">{value ?? '—'}</span>
  </span>
}
