import type { InnerItem } from './agentFold.ts'

type AgentText = InnerItem & { kind: 'agent' }

const isWork = (child: InnerItem) => child.kind === 'thought' || child.kind === 'tool_group' || child.kind === 'deferred_work'
const isVisibleAgent = (child: InnerItem): child is AgentText =>
  child.kind === 'agent' && (Boolean(child.imageSrc) || /\S/.test(child.text))

/**
 * Keep thoughts, tool calls, and deferred work inside task details, while preserving every
 * user-facing assistant message (including interim progress updates before later work) in the
 * conversation body and collapsed turn summary.
 */
export function splitTurnChildren(children: InnerItem[]): { details: InnerItem[]; answers: AgentText[] } {
  const details = children.filter(isWork)
  const answers = children.filter(isVisibleAgent)
  return { details, answers }
}
