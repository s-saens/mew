import { useEffect, useMemo, useState } from 'react'

type Lookup<T> = (query: string, signal: AbortSignal) => Promise<T[]>

/** Keep local candidates synchronous. Only the extra page waits for typing to pause. */
export function useFileMentionSearch<T>(query: string, search?: Lookup<T>) {
  const lookup = useMemo(() => query && search ? { query, search } : null, [query, search])
  const [page, setPage] = useState<{ lookup: typeof lookup; items: T[] } | null>(null)
  useEffect(() => {
    if (!lookup) return
    let request: AbortController | undefined
    const refresh = () => {
      window.clearTimeout(timer)
      request?.abort()
      const controller = new AbortController()
      request = controller
      void lookup.search(lookup.query, controller.signal).catch(() => []).then(items => {
        if (!controller.signal.aborted) setPage({ lookup, items })
      })
    }
    const timer = window.setTimeout(refresh, 60)
    const invalidate = () => { setPage(null); refresh() }
    window.addEventListener('mew:permissions-changed', invalidate)
    return () => {
      window.clearTimeout(timer)
      request?.abort()
      window.removeEventListener('mew:permissions-changed', invalidate)
    }
  }, [lookup])
  const items = page?.lookup === lookup ? page.items : undefined
  return { items, loading: !!lookup && !items }
}
