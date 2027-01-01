// 같은 탭에서 런타임을 바꾸면 이전 대화를 새 세션의 과거로 옮긴다. 화면에는 그대로 보이고,
// 새 에이전트에게는 첫 질문의 맥락으로 한 번 건네준다.
import fs from 'node:fs'
import path from 'node:path'
import type { AgentEvent } from './agentAcp.ts'
import { DATA_DIR } from './dataDir.ts'

/** ponytail: tail only, by characters. Summarize instead if long conversations lose what matters. */
const MAX_CONTEXT_CHARS = 40_000

const CARRIED_UPDATES = ['user_message_chunk', 'agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update', 'plan']
const CARRIED_EVENTS = ['user_images', 'user_attachments', 'turn_start', 'turn_end']

/** The conversation part of another runtime's transcript, marked so replay reconciliation keeps it. */
export function carryTranscript(events: AgentEvent[], runtime: string): AgentEvent[] {
  return events.flatMap((event): AgentEvent[] => {
    if (event.type === 'update' ? !CARRIED_UPDATES.includes(event.update.sessionUpdate) : !CARRIED_EVENTS.includes(event.type)) return []
    const settings = event.type === 'update' && event.settings ? { ...event.settings, runtime: event.settings.runtime ?? runtime } : undefined
    return [{ ...event, ...(settings ? { settings } : {}), carried: true }]
  })
}

/** Prompt context for the first question after a switch; empty once this session has asked something. `note` says what else changed. */
export function carriedContext(events: AgentEvent[], note = ''): string {
  const isQuestion = (event: AgentEvent) => event.type === 'update' && event.update.sessionUpdate === 'user_message_chunk'
  if (!events.some(event => event.carried) || events.some(event => !event.carried && isQuestion(event))) return ''
  let transcript = '', speaker = ''
  for (const event of events) {
    if (!event.carried || event.type !== 'update') continue
    const { update } = event
    if (update.sessionUpdate !== 'user_message_chunk' && update.sessionUpdate !== 'agent_message_chunk' || update.content.type !== 'text') continue
    const next = update.sessionUpdate === 'user_message_chunk' ? 'User' : 'Assistant'
    if (next !== speaker) transcript += `\n\n${speaker = next}: `
    transcript += update.content.text
  }
  if (!transcript) return ''
  // The closing tag would end the wrapper early and leak the transcript into replayed questions.
  const tail = transcript.trim().slice(-MAX_CONTEXT_CHARS).replaceAll('</mew-context>', '</mew context>')
  return `This conversation started in a different agent session. Continue it. ${note && `${note} `}Earlier conversation, as reference:\n\n${tail}`
}

/**
 * Record how often a conversation is sent again and how large it was, so the cost can be read instead of guessed.
 * Sizes only, never text. ponytail: one short line per moved conversation, never trimmed; rotate if it ever grows large.
 */
export function recordCarry(runtime: string, reason: 'worktree' | 'session', chars: number): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true })
    fs.appendFileSync(path.join(DATA_DIR, 'agent-carry.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), runtime, reason, chars })}\n`, { mode: 0o600 })
  } catch { /* A missing measurement must not stop the prompt. */ }
}
