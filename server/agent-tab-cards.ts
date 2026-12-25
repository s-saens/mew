import { HistoryIndex } from '../shared/agent-history.ts'
import type { AgentTabCard } from '../shared/agent-tabs.ts'
import { agentCard } from './agent-card.ts'
import { AgentTabPreviewError, savedAgentCardTargets } from './agent-tab-preview.ts'
import type { AgentEvent } from './agentAcp.ts'
import { connectExistingAgentHost, type AgentHostClient } from './agentHost.ts'
import type { RequestAuth } from './reqAuth.ts'

type Target = ReturnType<typeof savedAgentCardTargets>['targets'][number]

/** A slow or missing host must not hold the other cards behind the normal IPC handshake timeout. */
async function readCard(target: Target, connect: typeof connectExistingAgentHost): Promise<AgentTabCard | null> {
  let client: AgentHostClient | undefined
  let done = false
  let timer: NodeJS.Timeout | undefined
  try {
    return await new Promise<AgentTabCard | null>(resolve => {
      const skip = () => resolve(null)
      timer = setTimeout(skip, 250)
      let legacyEvents: AgentEvent[] | undefined
      connect(target.runtime, target.id, target.cwd, {
        onCard: card => resolve(card?.sessionId === target.sessionId ? { ...target, ...card } : null),
        // Supervisors predating card snapshots ignore the flag and send one history page followed by meta.
        history: { turns: 1, deferWork: true },
        onHistory(page, failure) {
          if (failure || page.sessionId !== target.sessionId) return skip()
          // Some older hosts also ignore the turn limit.
          const index = new HistoryIndex<AgentEvent>(page.generation)
          for (const event of page.events) index.push(event)
          legacyEvents = page.events.slice(index.boundaries.at(-1) ?? 0)
        },
        onEvent(event) {
          if (event.type !== 'meta') return
          if (!legacyEvents || event.meta.sessionId !== target.sessionId) return skip()
          const card = agentCard(legacyEvents, target.sessionId, event.meta.busy, event.meta.backgroundTasks?.length ?? 0)
          resolve({ ...target, ...card, legacy: true })
        },
        onFatal: skip,
        onClose: skip,
      }).then(value => { if (done) value.close(); else client = value }, skip)
    })
  } finally {
    done = true
    clearTimeout(timer)
    client?.close()
  }
}

export async function readAgentTabCards(
  currentAuth: () => RequestAuth, workspace: unknown, ids: unknown, connect = connectExistingAgentHost,
): Promise<AgentTabCard[]> {
  const { email, targets } = savedAgentCardTargets(currentAuth(), workspace, ids)
  const cards = await Promise.all(targets.map(target => readCard(target, connect)))
  const after = savedAgentCardTargets(currentAuth(), workspace, ids)
  if (after.email !== email) throw new AgentTabPreviewError(403, 'Agent account changed')
  return cards.filter((card): card is AgentTabCard => !!card && after.targets.some(target =>
    target.id === card.id && target.runtime === card.runtime && target.cwd === card.cwd && target.sessionId === card.sessionId))
}
