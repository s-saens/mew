import { useEffect, useState } from 'react'
import { uiText } from '@mew/ui/i18n-core'
import { useUiLocale } from '@mew/ui/i18n'
import { useWorkspaceApi } from '../api/workspace-api-context'
import { json } from '../api/response'

type Backend = { id: string; installed: boolean; installable?: boolean }
type Backends = { backends: Backend[] }

/** New terminals open herdr-core directly. It is installed on demand, and the system shell covers hosts without it. */
export function TerminalLauncher({ onSelect }: { onSelect: (id: string) => void }) {
  const { fetch } = useWorkspaceApi()
  useUiLocale()
  const [installing, setInstalling] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let alive = true
    const load = async () => {
      let hc = (await fetch('/api/terminal-backends').then(json<Backends>)).backends.find(item => item.id === 'hc')
      if (!hc?.installed && hc?.installable) {
        if (alive) setInstalling(true)
        hc = (await fetch('/api/terminal-backends/hc/install', { method: 'POST' }).then(json<Backends>)).backends.find(item => item.id === 'hc')
      }
      if (alive) onSelect(hc?.installed ? 'hc' : 'shell')
    }
    void load()
      .catch((err: unknown) => { if (alive) setError(err instanceof Error ? err.message : String(err)) })
      .finally(() => { if (alive) setInstalling(false) })
    return () => { alive = false }
  // onSelect changes every parent render; one launch per mount or retry is intended.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetch, retry])
  return <div className="flex min-h-0 flex-1 items-center justify-center p-4">
    {error
      ? <div className="select-text whitespace-pre-wrap text-xs text-danger">{error} <button type="button" className="rounded px-1.5 py-0.5 text-ink-secondary hover:bg-surface-raised" onClick={() => { setError(null); setRetry(value => value + 1) }}>{uiText('다시 연결')}</button></div>
      : <div className="text-xs text-ink-muted" aria-busy="true">{installing ? uiText('설치 중…') : uiText('확인 중…')}</div>}
  </div>
}
