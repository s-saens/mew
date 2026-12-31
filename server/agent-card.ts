import { attachmentPrompt, type AgentAttachmentRef } from '../shared/agent-attachment.ts'
import type { AgentCardSnapshot } from '../shared/agent-tabs.ts'
import { isHarnessNotice, restoreUserPrompt } from '../shared/agent-user-message.ts'
import type { AgentEvent } from './agentAcp.ts'
import { stripMewContext } from './project-context-text.ts'

/** Only the latest exchange crosses the card boundary. Leave tool bodies, media, and queue contents behind. */
export function agentCard(events: readonly AgentEvent[], sessionId: string, busy: boolean, backgroundTasks: number): AgentCardSnapshot {
  let question: string | null = null, answer = ''
  let outcome: AgentCardSnapshot['outcome'] = null
  let continuing = false, messageId: string | undefined
  const permissions = new Set<string>()
  const files: AgentAttachmentRef[] = []
  for (const event of events) {
    if (event.type === 'update') {
      const update = event.update
      if (update.sessionUpdate === 'user_message_chunk') {
        const text = update.content.type === 'text' ? update.content.text : ''
        if (isHarnessNotice(text)) continue
        const part = restoreUserPrompt(text, stripMewContext)?.text ?? ''
        question = [question, part].filter(Boolean).join('\n').slice(0, 1000)
      } else if (update.sessionUpdate === 'agent_message_chunk') {
        const id = 'messageId' in update && typeof update.messageId === 'string' ? update.messageId : undefined
        if (!continuing || id && id !== messageId) { answer = ''; messageId = id }
        if (update.content.type === 'text') answer = (answer + update.content.text).slice(0, 1000)
        continuing = true
        outcome ??= 'done'
        continue
      } else if (update.sessionUpdate !== 'agent_thought_chunk' && update.sessionUpdate !== 'tool_call') continue
    } else if (event.type === 'user_attachments') {
      files.push(...event.attachments)
    } else if (event.type === 'user_images') {
      for (const image of event.images) files.push({ ...image, project: '.workspace' })
    } else if (event.type === 'permission') permissions.add(event.id)
    else if (event.type === 'permission_done') permissions.delete(event.id)
    else if (event.type === 'error') outcome = 'failed'
    else if (event.type === 'turn_end') {
      if (event.stopReason === 'error') outcome = 'failed'
      else if (outcome !== 'failed') outcome = event.stopReason === 'cancelled' ? 'cancelled' : 'done'
    } else if (event.type !== 'work_pending' && event.type !== 'turn_start') continue
    continuing = false
  }
  if (question !== null) question = attachmentPrompt(question, files).slice(0, 1000)
  return { sessionId, busy, backgroundTasks, awaitingApproval: permissions.size > 0, question, answer, outcome: busy ? null : outcome }
}
