import { useCallback, useMemo, useRef, useState } from 'react'
import type { AgentAttachmentRef } from '../../shared/agent-attachment'
import type { AgentReplyReference } from '../../shared/agent-reply'
import { isHistoryWorkEvent } from '../../shared/agent-display.ts'
import type { AgentEvent, AgentMessageSettings, Item, SessionMeta } from '../utils/agentFold'
import { uuid } from '../utils/uuid'

type Prompt = { text: string; attachments: AgentAttachmentRef[]; settings: AgentMessageSettings; reply?: AgentReplyReference }
type Feedback = {
  user: Extract<Item, { kind: 'user' }>
  afterKey: string | null
  startupId?: number
  sent: boolean
  echoed: boolean
  waiting: boolean
  queuedCount: number
}

function sameReply(a: AgentReplyReference | null | undefined, b: AgentReplyReference | null | undefined) {
  return a?.targetId === b?.targetId && a?.kind === b?.kind
}

function matchingQueued(texts: string[], replies: SessionMeta['queuedReplies'], user: Pick<Feedback['user'], 'text' | 'reply'>) {
  return texts.filter((text, index) => text === user.text && (!replies || sameReply(replies[index], user.reply))).length
}

function isPromptEcho(event: AgentEvent, user: Feedback['user']): boolean {
  return event.type === 'update' && event.update.sessionUpdate === 'user_message_chunk'
    && event.update.content.type === 'text' && event.update.content.text === user.text
    && (!event.bubbleId && !event.reply || sameReply(event.reply, user.reply))
}

function opensReply(event: AgentEvent): boolean {
  if (event.type === 'update') return event.update.sessionUpdate === 'agent_message_chunk' || isHistoryWorkEvent(event)
  return event.type === 'turn_start' || event.type === 'permission' || event.type === 'work_pending'
}

/** Local display feedback never enters the sequenced transcript or its cache. */
export function useAgentPromptFeedback(items: Item[]) {
  const current = useRef<Feedback | null>(null)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const update = useCallback((next: Feedback | null) => {
    current.current = next
    setFeedback(next)
  }, [])
  const clear = useCallback(() => update(null), [update])
  const begin = useCallback((prompt: Prompt, afterKey: string | null, meta: Pick<SessionMeta, 'queued' | 'queuedReplies'> | null, startupId?: number) => {
    if (current.current?.waiting) return
    update({ user: { key: `local-${uuid()}`, kind: 'user', text: prompt.text, images: [],
      attachments: prompt.attachments, settings: prompt.settings, reply: prompt.reply }, afterKey, startupId,
      sent: startupId === undefined, echoed: false, waiting: true,
      queuedCount: meta ? matchingQueued(meta.queued, meta.queuedReplies, { text: prompt.text, reply: prompt.reply }) : 0 })
  }, [update])
  const markSent = useCallback((text: string) => {
    const value = current.current
    if (value?.user.text === text && !value.sent) update({ ...value, sent: true })
  }, [update])
  const cancelStartup = useCallback((id: number) => {
    if (current.current?.startupId === id) clear()
  }, [clear])
  const observe = useCallback((events: AgentEvent[]) => {
    let next = current.current
    if (!next?.sent) return
    for (const event of events) {
      if (event.type === 'reset') { next = null; break }
      if (isPromptEcho(event, next.user)) {
        next = { ...next, echoed: true }
      }
      if (next.echoed && opensReply(event)) {
        next = null
        break
      }
      if (event.type === 'error' || event.type === 'fatal' || event.type === 'turn_end') {
        next = next.echoed ? null : { ...next, waiting: false }
        break
      }
    }
    if (next !== current.current) update(next)
  }, [update])
  const acknowledgeQueue = useCallback((meta: SessionMeta, buffered: AgentEvent[]) => {
    const value = current.current
    // A later identical queued prompt can be acknowledged before this frame's echo is painted.
    if (value && buffered.some(event => isPromptEcho(event, value.user))) return
    if (value?.sent && !value.echoed
      && matchingQueued(meta.queued, meta.queuedReplies, value.user) > value.queuedCount) clear()
  }, [clear])
  const replace = useCallback(() => {
    if (current.current?.sent) clear()
  }, [clear])
  const disconnect = useCallback(() => {
    const value = current.current
    if (value?.sent) update({ ...value, waiting: false })
  }, [update])
  const displayItems = useMemo(() => {
    if (!feedback) return items
    const result = items.slice()
    // Keep a rejected local question ahead of the server's error message.
    const anchor = feedback.afterKey === null ? -1 : result.findIndex(item => item.key === feedback.afterKey)
    const index = feedback.afterKey !== null && anchor === -1 ? result.length : anchor + 1
    if (!feedback.echoed) result.splice(index, 0, feedback.user)
    if (feedback.waiting) result.push({ key: `${feedback.user.key}:reply`, kind: 'turn', children: [],
      done: false, stopReason: null, startedAt: null, endedAt: null, durationMs: null })
    return result
  }, [feedback, items])
  return { displayItems, waiting: feedback?.waiting ?? false, replyKey: feedback ? `${feedback.user.key}:reply` : null,
    begin, markSent, cancelStartup, observe, acknowledgeQueue, replace, disconnect, clear }
}
