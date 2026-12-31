import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { setFeature } from './access-policy.ts'
import { agentCard } from './agent-card.ts'
import { readAgentTabCards } from './agent-tab-cards.ts'
import type { AgentEvent, SessionMeta } from './agentAcp.ts'
import type { AgentHostCallbacks, AgentHostClient, connectExistingAgentHost } from './agentHost.ts'
import { upsertUser } from './auth.ts'
import type { RequestAuth } from './reqAuth.ts'
import { writeAgentTabs } from './userUiState.ts'

const text = (role: 'user' | 'agent', value: string): AgentEvent => ({
  type: 'update', update: { sessionUpdate: role === 'user' ? 'user_message_chunk' : 'agent_message_chunk', content: { type: 'text', text: value } },
})

test('card excerpts keep the latest answer, attachment tags and outcome without work or prompt context', () => {
  const events: AgentEvent[] = [
    text('user', 'Question <mew-context version="1">hidden</mew-context>'),
    { type: 'user_images', images: [{ path: '.mew/temp/assets/image.jpg', mimeType: 'image/jpeg' }] },
    text('agent', 'Earlier'),
    { type: 'update', update: { sessionUpdate: 'tool_call', title: 'Private tool', toolCallId: 't', rawInput: 'secret' } },
    text('agent', 'Final '), text('agent', 'answer'),
    { type: 'permission', id: 'permission', toolCall: { toolCallId: 't' }, options: [] },
  ]
  assert.deepEqual(agentCard(events, 's', true, 2), {
    sessionId: 's', busy: true, backgroundTasks: 2, awaitingApproval: true, outcome: null,
    question: 'Question\n[[.workspace:.mew/temp/assets/image.jpg]]', answer: 'Final answer',
  })
  events.push({ type: 'permission_done', id: 'permission' }, { type: 'turn_end', durationMs: 10, stopReason: 'error' })
  const card = agentCard(events, 's', false, 0)
  assert.equal(card.awaitingApproval, false)
  assert.equal(card.outcome, 'failed')
  assert.equal(agentCard([text('agent', 'a'.repeat(10000))], 's', false, 0).answer.length, 1000)
})

test('one batch queries only saved account targets, skips absent or stale hosts and closes every connection', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-agent-cards-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const email = 'cards@example.test'
  upsertUser(email, { hash: '', role: 'member', mustChangePassword: false, createdAt: Date.now(), passwordChangedAt: 0 })
  setFeature(email, 'agent', true)
  const auth: RequestAuth = { email, role: 'member', mustChangePassword: false }
  const ids = ['live', 'legacy', 'missing', 'wrong', 'removed', 'slow']
  const saved = (names: string[]) => writeAgentTabs(email, root, { activeId: 'live', tabs: [
    ...names.map(id => ({ id, runtime: 'codex', label: id, cwd: root, sessionIds: { [JSON.stringify(['codex', root])]: id } })),
    { id: 'shell', label: 'Terminal', runtime: 'tmux', cwd: root },
    { id: 'fresh', label: 'Fresh', runtime: 'codex', cwd: root },
  ] })
  saved(ids)
  const asked: string[] = [], closed: string[] = []
  const connect: typeof connectExistingAgentHost = async (runtime, id, cwd, callbacks: AgentHostCallbacks = {}) => {
    assert.deepEqual([runtime, cwd], ['codex', root])
    asked.push(id)
    if (id === 'missing') throw Object.assign(new Error('gone'), { code: 'ENOENT' })
    if (id === 'slow') await new Promise(resolve => setTimeout(resolve, 350))
    if (id === 'legacy') {
      assert.deepEqual(callbacks.history, { turns: 1, deferWork: true })
      callbacks.onHistory?.({ generation: 'g', sessionId: id, mode: 'replace', start: 0, end: 4, total: 4, usersBefore: 0,
        controls: [], events: [text('user', 'prior'), text('agent', 'private'), text('user', 'old question'), text('agent', 'old answer')] }, null)
      callbacks.onEvent?.({ type: 'meta', meta: { sessionId: id, busy: false, queued: ['private'] } as SessionMeta })
    } else {
      if (id === 'removed') saved(ids.filter(name => name !== id))
      callbacks.onCard?.(agentCard([text('user', id)], id === 'wrong' ? 'another' : id, true, 1))
    }
    return { close: () => closed.push(id) } as unknown as AgentHostClient
  }
  const cards = await readAgentTabCards(() => auth, root, [...ids, 'live', 'other', 'shell', 'fresh'].join(','), connect)
  assert.deepEqual(asked, ids)
  assert.deepEqual(cards.map(card => card.id), ['live', 'legacy'])
  assert.equal(cards[0].busy, true)
  assert.equal(cards[1].question, 'old question')
  assert.equal(cards[1].answer, 'old answer')
  assert.equal(cards[1].legacy, true)
  assert.equal(JSON.stringify(cards).includes('private'), false)
  await new Promise(resolve => setTimeout(resolve, 150))
  assert.deepEqual(closed.sort(), ids.filter(id => id !== 'missing').sort())
  assert.deepEqual(await readAgentTabCards(() => auth, root, 'live'), [], 'an absent host stays absent')
  await assert.rejects(readAgentTabCards(() => auth, root, 'live,../other', connect), { status: 400 })
  await assert.rejects(readAgentTabCards(() => ({ ...auth, email: null }), root, 'live', connect), { status: 403 })
  await assert.rejects(readAgentTabCards(() => auth, root, 'live', async (...args) => {
    setFeature(email, 'agent', false)
    return connect(...args)
  }), { status: 403 })
})
