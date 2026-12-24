import assert from 'node:assert/strict'
import test from 'node:test'
import { lastExchange } from './agent-tab-summary.ts'
import type { Item } from './agentFold.ts'

const user = (key: string, text: string): Item => ({ key, kind: 'user', text, images: [], attachments: [] })
const turn = (key: string, ...answers: string[]): Item => ({ key, kind: 'turn', done: true, stopReason: 'end_turn', startedAt: null, endedAt: null, durationMs: null,
  children: answers.map((text, index) => ({ key: `${key}:${index}`, kind: 'agent', text })) })

test('a session card pairs the latest question with the answer bubble after it', () => {
  const exchange = lastExchange([user('q1', 'first'), turn('t1', 'old answer'), user('q2', 'second question'), turn('t2', 'draft', 'final answer')])
  assert.equal(exchange.question, 'second question')
  assert.equal(exchange.answer, 'final answer')
  assert.equal(exchange.turn?.key, 't2')
})

test('a pending question does not borrow the previous answer', () => {
  const exchange = lastExchange([user('q1', 'first'), turn('t1', 'old answer'), user('q2', 'waiting')])
  assert.equal(exchange.question, 'waiting')
  assert.equal(exchange.answer, '')
  assert.equal(exchange.turn, null)
  assert.deepEqual(lastExchange([]), { question: '', answer: '', turn: null })
})
