import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import type { TreeNode } from '@mew/editor'
import type { WorkspaceClient } from '../api/client'
import { WORKSPACE_PROJECT } from '../utils/active-project'

/** Keep the session's shallow root ready between mentions. Read all Documents only on demand. */
export function useAgentMentionTree(
  api: Pick<WorkspaceClient, 'fetchTree' | 'fetchFullTree'> | undefined,
  project: typeof WORKSPACE_PROJECT | 'docs',
  menuOpen: boolean,
) {
  const source = project === 'docs' && !menuOpen ? undefined : api
  const lookup = useMemo(() => {
    if (!source) return null
    return (signal: AbortSignal) => project === 'docs'
      ? source.fetchFullTree(project, signal)
      : source.fetchTree(project, '', signal)
  }, [source, project])
  const [result, setResult] = useState<{ lookup: typeof lookup; nodes: TreeNode[] }>()
  const retry = useRef<(() => void) | null>(null)
  const isMenuOpen = useEffectEvent(() => menuOpen)
  useEffect(() => {
    if (!lookup) return
    let controller: AbortController
    const clear = () => {
      controller.abort()
      retry.current = null
      setResult(undefined)
    }
    const load = () => {
      retry.current = null
      const prefetch = !isMenuOpen()
      const request = new AbortController()
      controller = request
      void lookup(request.signal).then(nodes => {
        if (!request.signal.aborted) setResult({ lookup, nodes })
      }, () => {
        if (request.signal.aborted) return
        // The menu may have opened while the failed prefetch was in flight.
        if (prefetch && isMenuOpen()) load()
        else retry.current = load
      })
    }
    const refresh = () => { clear(); load() }
    load()
    window.addEventListener('mew:permissions-changed', refresh)
    return () => {
      clear()
      window.removeEventListener('mew:permissions-changed', refresh)
    }
  }, [lookup])

  useEffect(() => {
    if (menuOpen) retry.current?.()
  }, [menuOpen])
  return result?.lookup === lookup ? result.nodes : undefined
}
