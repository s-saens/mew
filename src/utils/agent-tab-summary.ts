import { conversationAttachments, questionCopyText } from './agent-attachments.ts'
import type { Item } from './agentFold.ts'

type TurnItem = Extract<Item, { kind: 'turn' }>

/** Question text that also references the files sent without an inline reference. */
export function questionText({ text, attachments, images }: Extract<Item, { kind: 'user' }>): string {
  return questionCopyText(text, conversationAttachments(text, attachments, images, '.workspace'))
}

/** Latest question and the answer bubble that followed it, for a session card. */
export function lastExchange(items: readonly Item[]): { question: string; answer: string; turn: TurnItem | null } {
  let turn: TurnItem | null = null
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]!
    if (item.kind === 'turn') turn ??= item
    if (item.kind !== 'user') continue
    const answer = turn?.children.findLast(child => child.kind === 'agent')
    return { question: questionText(item), answer: answer?.kind === 'agent' ? answer.text : '', turn }
  }
  return { question: '', answer: '', turn }
}
