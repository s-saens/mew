import { withoutAttachmentTokens } from '../../shared/agent-attachment.ts'
import type { Item } from './agentFold.ts'

type TurnItem = Extract<Item, { kind: 'turn' }>

/** Latest question and the answer bubble that followed it, for the tab overview. */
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

const words = (text: string) => text.replace(/[`*#>|]+/g, ' ').split(/\s+/).filter(Boolean)

/** First words with a trailing ellipsis when text continues. */
export function leadingWords(text: string, count = 6): string {
  const all = words(text)
  return all.length > count ? `${all.slice(0, count).join(' ')}…` : all.join(' ')
}

/** Last words with a leading ellipsis when earlier text exists. */
export function trailingWords(text: string, count = 6): string {
  const all = words(text)
  return all.length > count ? `…${all.slice(-count).join(' ')}` : all.join(' ')
}
