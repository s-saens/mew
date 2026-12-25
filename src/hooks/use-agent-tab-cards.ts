import { useEffect, useMemo, useState } from 'react'
import type { AgentTabCard } from '../../shared/agent-tabs.ts'
import { json } from '../api/response.ts'
import { useWorkspaceApi } from '../api/workspace-api-context.tsx'
import type { AgentTabPreviewTarget } from '../utils/agent-tab-previews.ts'

const matches = (target: AgentTabPreviewTarget, card: AgentTabCard) => target.id === card.id
  && target.runtime === card.runtime && target.cwd === card.cwd && target.sessionId === card.sessionId
const active = (card: AgentTabCard) => card.busy || card.awaitingApproval || card.backgroundTasks > 0

/** Refresh the visible grid in one request, independently of the two saved-history read slots. */
export function useAgentTabCards(account: string, workspace: string | null, targets: AgentTabPreviewTarget[], visible: boolean) {
  const { fetch } = useWorkspaceApi()
  const scope = useMemo(() => ({ account, workspace, fetch }), [account, workspace, fetch])
  const [snapshot, setSnapshot] = useState<{ scope: typeof scope; cards: AgentTabCard[] }>()
  const signature = JSON.stringify(targets)
  useEffect(() => {
    if (!visible || !scope.workspace || signature === '[]') return
    const requested = JSON.parse(signature) as AgentTabPreviewTarget[]
    const workspace = scope.workspace
    let timer: number | undefined
    let pending: AbortController | undefined
    let cards: AgentTabCard[] = []
    let nextIdleRead = 0
    const read = async (all = false) => {
      if (pending || document.hidden) return
      window.clearTimeout(timer)
      // Older supervisors attach a regular listener for a read. Polling them while idle would keep them alive.
      const now = Date.now()
      const full = all || now >= nextIdleRead || !cards.some(active)
      const idleLegacy = new Set(cards.filter(card => card.legacy && !active(card)).map(card => card.id))
      const ids = full ? requested.map(tab => tab.id).filter(id => all || !idleLegacy.has(id)) : cards.filter(active).map(card => card.id)
      if (!ids.length) return
      if (full) nextIdleRead = now + 5000
      const controller = new AbortController()
      pending = controller
      const timeout = window.setTimeout(() => controller.abort(), 5000)
      try {
        const query = new URLSearchParams({ workspace, tabs: ids.join(',') })
        const result = await scope.fetch(`/api/user-ui/agent-tabs/cards?${query}`, { signal: controller.signal }).then(json<{ cards: AgentTabCard[] }>)
        if (controller.signal.aborted || !Array.isArray(result.cards)) return
        const next = [...cards.filter(card => !ids.includes(card.id)), ...result.cards.filter(card => requested.some(target => matches(target, card)))]
        cards = next
        setSnapshot(previous => previous?.scope === scope && JSON.stringify(previous.cards) === JSON.stringify(next)
          ? previous : { scope, cards: next })
      } catch { /* Saved previews stay available during connection recovery. */ }
      finally {
        window.clearTimeout(timeout)
        if (pending === controller) {
          pending = undefined
          timer = window.setTimeout(() => void read(), cards.some(active) ? 750 : 5000)
        }
      }
    }
    const resume = () => { void read(true) }
    const pause = () => {
      window.clearTimeout(timer)
      pending?.abort()
      pending = undefined
    }
    const visibility = () => { if (document.hidden) pause(); else resume() }
    resume()
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('focus', resume)
    window.addEventListener('online', resume)
    return () => {
      pause()
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('focus', resume)
      window.removeEventListener('online', resume)
    }
  }, [scope, signature, visible])

  return snapshot?.scope === scope ? snapshot.cards.filter(card => targets.some(target => matches(target, card))) : []
}
