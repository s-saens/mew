import { useEffect, useRef, useState } from 'react'
import { hasUiMessage, uiText } from '@mew/ui/i18n-core'
import { LoadingIndicator } from '@mew/ui/loading-indicator'
import { mountRemoteAppPreview, type RemoteAppPreview as Preview } from '../utils/port-preview-remote.ts'

export default function RemoteAppPreview({ preview }: { preview: Preview }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [state, setState] = useState<'loading' | 'ready' | { error: string }>('loading')
  useEffect(() => {
    const controller = new AbortController()
    const close = () => controller.abort()
    void mountRemoteAppPreview(frame.current!, preview, controller.signal).then(() => {
      if (!controller.signal.aborted) setState('ready')
    }, cause => {
      if (!controller.signal.aborted) setState({ error: cause instanceof Error ? cause.message : String(cause) })
    })
    window.addEventListener('pagehide', close)
    return () => { window.removeEventListener('pagehide', close); close() }
  }, [preview])
  return <main className="fixed inset-0 bg-surface-deep text-ink">
    {state === 'loading' && <div className="pointer-events-none absolute inset-0 grid place-items-center"><LoadingIndicator /></div>}
    {typeof state === 'object' && <p role="alert" className="p-3 text-sm">{hasUiMessage(state.error) ? uiText(state.error) : state.error}</p>}
    <iframe ref={frame} title={new URL(preview.url).host} referrerPolicy="no-referrer" hidden={typeof state === 'object'} className="h-full w-full border-0" />
  </main>
}
