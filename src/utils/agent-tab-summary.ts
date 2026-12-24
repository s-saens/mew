import { withoutAttachmentTokens } from '../../shared/agent-attachment.ts'
import type { Item } from './agentFold.ts'

type TurnItem = Extract<Item, { kind: 'turn' }>

/** Latest question and the answer bubble that followed it, for a session card. */
export function lastExchange(items: readonly Item[]): { question: string; answer: string; turn: TurnItem | null } {
  let turn: TurnItem | null = null
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]!
    if (item.kind === 'turn') turn ??= item
    if (item.kind !== 'user') continue
    const answer = turn?.children.findLast(child => child.kind === 'agent')
    return { question: withoutAttachmentTokens(item.text), answer: answer?.kind === 'agent' ? answer.text : '', turn }
  }
  return { question: '', answer: '', turn }
}
