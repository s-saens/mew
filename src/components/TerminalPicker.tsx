import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Terminal } from 'iconoir-react'
import { uiText } from '@mew/ui/i18n-core'
import { useUiLocale } from '@mew/ui/i18n'
import { useWorkspaceApi } from '../api/workspace-api-context'
import { json } from '../api/response'
import { runtimeOf } from './agentRuntimes'

type Backend = { id: string; label: string; installed: boolean; installable?: boolean; installing?: boolean }

export function TerminalPicker({ onSelect }: { onSelect: (id: string) => void }) {
  const { fetch } = useWorkspaceApi()
  useUiLocale()
  const [backends, setBackends] = useState<Backend[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [installError, setInstallError] = useState<string | null>(null)
  const [installingId, setInstallingId] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  const ref = useRef<HTMLDivElement>(null)
  const aliveRef = useRef(true)
  useEffect(() => {
    aliveRef.current = true
    ref.current?.focus({ preventScroll: true })
    return () => { aliveRef.current = false }
  }, [])
  useEffect(() => {
    let alive = true
    void fetch('/api/terminal-backends').then(json<{ backends: Backend[] }>).then(result => {
      if (alive) setBackends(result.backends)
    }).catch((err: unknown) => { if (alive) setError(err instanceof Error ? err.message : String(err)) })
    return () => { alive = false }
  }, [fetch, retry])
  const installBackend = (id: string) => {
    if (installingId) return
    setInstallError(null)
    setInstallingId(id)
    void fetch(`/api/terminal-backends/${encodeURIComponent(id)}/install`, { method: 'POST' })
      .then(json<{ backends: Backend[] }>)
      .then(result => {
        if (!aliveRef.current) return
        setBackends(result.backends)
      })
      .catch((err: unknown) => {
        if (!aliveRef.current) return
        setInstallError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (aliveRef.current) setInstallingId(null)
      })
  }
  const selectNumber = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.repeat || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    const defaultSelection = event.key === 'Enter' && event.target === event.currentTarget
    if (!defaultSelection && !/^[1-9]$/.test(event.key)) return
    const backend = defaultSelection ? backends?.find(item => item.id === 'hc') : backends?.[Number(event.key) - 1]
    if (!backend?.installed) return
    event.preventDefault()
    onSelect(backend.id)
  }
  return <div ref={ref} tabIndex={-1} onKeyDown={selectNumber} className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-4 outline-none">
    <div className="flex w-full max-w-xl flex-col gap-2">
      {backends?.map((backend, index) => {
        const label = runtimeOf(backend.id).label
        const busy = installingId === backend.id || backend.installing === true
        return <div key={backend.id} className="flex items-center gap-1.5">
          <button type="button" disabled={!backend.installed} onClick={() => onSelect(backend.id)} className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-md border border-edge bg-surface px-2.5 py-1.5 text-left enabled:hover:bg-surface-raised focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center text-ink-secondary"><Terminal /></span>
            <span className="min-w-0 flex-1 truncate text-sm text-ink">{label}</span>
            {!backend.installed && !backend.installable && <span className="text-xs text-ink-muted">{uiText('설치되지 않음')}</span>}
            {index < 9 && <kbd aria-hidden="true" className="text-xs tabular-nums text-ink-muted">{index + 1}</kbd>}
          </button>
          {!backend.installed && backend.installable && <button
            type="button"
            disabled={installingId !== null || backend.installing === true}
            aria-label={`${label} ${uiText('설치')}`}
            onClick={() => installBackend(backend.id)}
            className="min-h-10 shrink-0 rounded-md border border-edge bg-surface px-2.5 py-1.5 text-xs text-accent hover:bg-surface-raised focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
          >
            {busy ? uiText('설치 중…') : uiText('설치')}
          </button>}
        </div>
      })}
      {!backends && !error && <div className="py-8 text-center text-xs text-ink-muted">{uiText('확인 중…')}</div>}
      {installError && <div className="select-text whitespace-pre-wrap text-xs text-danger">{installError}</div>}
      {error && <div className="text-xs text-danger">{error} <button type="button" className="rounded px-1.5 py-0.5 text-ink-secondary hover:bg-surface-raised" onClick={() => { setError(null); setRetry(value => value + 1) }}>{uiText('다시 연결')}</button></div>}
    </div>
  </div>
}
