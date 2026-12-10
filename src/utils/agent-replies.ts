import { agentReplyExcerpt, type AgentReplyReference } from '../../shared/agent-reply.ts'
import { withoutAttachmentTokens } from './agent-attachments.ts'
import type { Item } from './agentFold.ts'
import { splitTurnChildren } from './agent-turn-parts.ts'

export function agentBubbleId(item: Item): string | undefined {
  if (item.kind === 'error') return undefined
  return item.bubbleId ?? (/^(?:m|turn)\d+$/.test(item.key) ? item.key : undefined)
}

export function agentReplyReference(item: Item, sessionId?: string): AgentReplyReference | undefined {
  const targetId = agentBubbleId(item)
  if (!targetId || item.kind === 'error') return undefined
  let excerpt = ''
  if (item.kind === 'user') {
    excerpt = agentReplyExcerpt(withoutAttachmentTokens(item.text))
  } else {
    for (const child of splitTurnChildren(item.children).answers) {
      if (!/\S/.test(child.text)) continue
      const next = agentReplyExcerpt(`${excerpt} ${child.text}`)
      if (next === excerpt && excerpt) break
      excerpt = next
    }
  }
  return excerpt ? { targetId, kind: item.kind, excerpt, ...(sessionId ? { sessionId } : {}) } : undefined
}

/** Short display label for a reply tag: the first few words of the stored excerpt. */
export function agentReplyTagText(excerpt: string, words = 5): string {
  const parts = excerpt.trim().split(/\s+/u)
  return parts.length > words ? `${parts.slice(0, words).join(' ')}…` : parts.join(' ')
}
