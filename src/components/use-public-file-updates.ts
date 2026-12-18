import { useEffect, useEffectEvent } from 'react'
import { PublicShareError, waitForPublicFile, type PublicShareFile } from '../api/public-share-content.ts'

/** One outstanding read per visible document. Navigation and draft edits cancel the old read. */
export function usePublicFileUpdates<T extends PublicShareFile>(
  url: string, file: T | null, onChange: (next: T) => void, onUnavailable: () => void,
) {
  const change = useEffectEvent(onChange)
  const unavailable = useEffectEvent(onUnavailable)
  useEffect(() => {
    if (!file) return
    let pending: AbortController | undefined
    let timer: ReturnType<typeof setTimeout>
    let retry = 500
    const poll = async () => {
      if (pending || document.hidden) return
      const controller = pending = new AbortController()
      try {
        const next = await waitForPublicFile(url, file, controller.signal)
        if (controller.signal.aborted) return
        if (next && (file.version.tag !== next.version.tag || file.databaseRevision !== next.databaseRevision || file.content !== next.content)) {
          change(next)
          return
        }
        retry = 500
        // Older hosts ignore the conditional request and return the whole file immediately.
        timer = setTimeout(poll, next ? 1500 : 100)
      } catch (error) {
        if (controller.signal.aborted) return
        if (error instanceof PublicShareError && [403, 404, 410, 413, 415].includes(error.status)) {
          unavailable()
          return
        }
        timer = setTimeout(poll, retry)
        retry = Math.min(8000, retry * 2)
      } finally {
        if (pending === controller) pending = undefined
      }
    }
    const stop = () => {
      clearTimeout(timer)
      pending?.abort()
      pending = undefined
    }
    const resume = () => { stop(); void poll() }
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('online', resume)
    void poll()
    return () => {
      stop()
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('online', resume)
    }
  }, [url, file])
}
