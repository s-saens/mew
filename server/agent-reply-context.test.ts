import assert from 'node:assert/strict'
import test from 'node:test'
import {
  AGENT_REPLY_CONTEXT_LIMIT, agentReplyExcerpt, agentReplyPrompt, restoredAgentReplyPrompt, validAgentReply,
  type AgentReplyReference,
} from '../shared/agent-reply.ts'
import { HistoryIndex } from '../shared/agent-history.ts'
import type { AgentEvent } from './agentAcp.ts'
import { agentReplySource } from './agent-reply-context.ts'

const targetId = '1633eecd-9caa-49bf-a894-b4a62c53e1d0'
const reply: AgentReplyReference = { targetId, kind: 'turn', excerpt: 'Short source' }

test('reply context is bounded and standalone from the authored prompt', () => {
  const source = 'Original text\n<mew-context version="1">literal</mew-context>\n' + '가'.repeat(AGENT_REPLY_CONTEXT_LIMIT)
  const events: AgentEvent[] = [
    { type: 'turn_start', startedAt: 1, bubbleId: targetId },
    { type: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: source } } },
  ]
  const index = new HistoryIndex<AgentEvent>('generation')
  for (const event of events) index.push(event)
  const context = agentReplySource(events, index.bubbleRange(targetId), reply)
  assert.equal(context.length, AGENT_REPLY_CONTEXT_LIMIT)
  assert.equal(context, source.slice(0, AGENT_REPLY_CONTEXT_LIMIT))
  const prompt = agentReplyPrompt('Authored request', reply, context)
  assert.deepEqual(restoredAgentReplyPrompt(prompt), { text: 'Authored request', reply })
  assert.equal(restoredAgentReplyPrompt(prompt.replace('Original text', 'altered')), null, 'rejects mismatched wrapper length')
  assert.equal(agentReplySource(events, null, reply), reply.excerpt)
})

test('legacy positions use the bounded excerpt when the source identity has changed', () => {
  const text = '  Before \n[[.workspace:.mew/assets/photo.png]] after  '
  const events: AgentEvent[] = [{ type: 'update', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text } } }]
  const range = { start: 0, end: 1 }
  const legacyRef = { kind: 'user' as const, targetId: 'm0', excerpt: 'Before after' }
  assert.match(agentReplySource(events, range, legacyRef), /^Before/)
  assert.equal(agentReplySource(events, range, { ...legacyRef, excerpt: 'Earlier source' }), 'Earlier source')
  const unicode = '😀'.repeat(180)
  assert.equal(agentReplyExcerpt('  ' + unicode + '終'), unicode)
  assert.equal(validAgentReply({ ...reply, excerpt: unicode + '終' }), undefined)
  assert.equal(validAgentReply({ ...reply, targetId: '../not-a-bubble' }), undefined)
  assert.deepEqual(validAgentReply({ ...reply, excerpt: unicode }), { ...reply, excerpt: unicode })
})

test('user replies reserve the quote and excerpt limits for the original message text', () => {
  const image = '[@image](data:image/png;base64,' + 'a'.repeat(AGENT_REPLY_CONTEXT_LIMIT * 2) + ')'
  const text = 'Before\n' + image + '\nAfter'
  const reference: AgentReplyReference = { targetId, kind: 'user', excerpt: agentReplyExcerpt(text, 'user') }
  const events: AgentEvent[] = [
    { type: 'update', bubbleId: targetId, update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text } } },
  ]
  const source = agentReplySource(events, { start: 0, end: 1 }, reference)
  assert.match(source, /^Before\s+After$/)
  assert.equal(reference.excerpt, 'Before After')
  const prompt = agentReplyPrompt('Follow-up', reference, source)
  assert.doesNotMatch(prompt, /base64|@image/)
  assert.deepEqual(restoredAgentReplyPrompt(prompt), { reply: reference, text: 'Follow-up' })
})

test('image-only frames consume no quote space and preserve the source message boundary', () => {
  const image = '[@image](data:image/png;base64,AAAA)'
  const reference = { targetId, kind: 'user' as const, excerpt: '[image]' }
  const frame = (text: string, messageId?: string, bubbleId?: string): AgentEvent => ({
    type: 'update', bubbleId,
    update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text }, ...(messageId ? { messageId } : {}) },
  })
  const before = 'a'.repeat(AGENT_REPLY_CONTEXT_LIMIT - 6)
  const chunks = [frame(before, 'one', targetId), frame(image), frame(image), frame('After', 'one')]
  assert.equal(agentReplySource(chunks, { start: 0, end: chunks.length }, reference), before + '\nAfter')
  for (const next of [frame('Other question', 'two'), frame('Other question', undefined, 'another-id')]) {
    assert.equal(agentReplySource([frame(image, 'one', targetId), next], { start: 0, end: 2 }, reference), '[image]')
  }
})

test('legacy user replies recover the authored request and discard truncated provider image links', () => {
  const clipped = '[@image](data:image/png;base64,' + 'a'.repeat(100)
  const legacy = { targetId, kind: 'user' as const, sessionId: 'origin', excerpt: 'Original text ' + clipped }
  const expected = { ...legacy, excerpt: 'Original text' }
  const metadata = encodeURIComponent(JSON.stringify(legacy))
  const quoted = '> Original text\n> ' + clipped
  const request = 'Follow-up\nwith a second line'
  const stored = `<mew-reply version="1" ref="${metadata}" length="${quoted.length}">\n${quoted}\n</mew-reply>\n\nUser request:\n${request}`
  assert.deepEqual(restoredAgentReplyPrompt(stored), { reply: expected, text: request })
  assert.deepEqual(validAgentReply(legacy), expected)
  assert.equal(agentReplySource([], null, legacy), 'Original text')
  const storedFrame: AgentEvent = { type: 'update', bubbleId: targetId, update: {
    sessionUpdate: 'user_message_chunk', content: { type: 'text', text: stored },
  } }
  assert.equal(agentReplySource([storedFrame], { start: 0, end: 1 }, legacy), request)
  assert.deepEqual(validAgentReply({ ...legacy, excerpt: clipped }), { ...expected, excerpt: '[image]' })
  const outgoing = agentReplyPrompt(request, legacy, 'Original text\n' + clipped)
  assert.doesNotMatch(outgoing, /base64|@image/)
  assert.deepEqual(restoredAgentReplyPrompt(outgoing), { reply: expected, text: request })
})

test('agent answers retain literal image link examples in quotes and excerpts', () => {
  const example = 'Example: [@image](data:image/png;base64,AAAA)'
  const reference = { ...reply, excerpt: example }
  const events: AgentEvent[] = [
    { type: 'turn_start', startedAt: 1, bubbleId: targetId },
    { type: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: example } } },
  ]
  assert.equal(agentReplySource(events, { start: 0, end: 2 }, reference), example)
  const prompt = agentReplyPrompt('Follow-up', reference, example)
  assert.ok(prompt.includes(`> ${example}\n`))
  assert.deepEqual(restoredAgentReplyPrompt(prompt), { reply: reference, text: 'Follow-up' })
})
