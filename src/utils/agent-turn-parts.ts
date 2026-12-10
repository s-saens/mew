import type { InnerItem } from './agentFold.ts'

type AgentText = InnerItem & { kind: 'agent' }

const isWork = (child: InnerItem) => child.kind === 'thought' || child.kind === 'tool_group' || child.kind === 'deferred_work'

/**
 * Text written before later work in the same turn is a progress note and belongs to task details.
 * Only text after the last work record answers the turn. Deferred work keeps its position, so restored
 * turns split the same way before their work loads.
 */
export function splitTurnChildren(children: InnerItem[]): { details: InnerItem[]; answers: AgentText[] } {
  const lastWork = children.findLastIndex(isWork)
  const details = children.filter((child, index) => isWork(child) || child.kind === 'agent' && index < lastWork)
  const answers = children.filter((child, index): child is AgentText => child.kind === 'agent' && index > lastWork)
  return { details, answers }
}
