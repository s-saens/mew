import test from 'node:test'
import assert from 'node:assert/strict'
import type { InnerItem } from './agentFold.ts'
import { splitTurnChildren } from './agent-turn-parts.ts'

const agent = (key: string): InnerItem => ({ key, kind: 'agent', text: key })
const tools = (key: string): InnerItem => ({ key, kind: 'tool_group', tools: [] })
const keys = (items: InnerItem[]) => items.map(item => item.key)

test('progress notes between work records join task details in order; only text after the last work answers', () => {
  const children = [agent('plan'), tools('t1'), agent('server first'), { key: 'th', kind: 'thought', text: 'why' } as InnerItem, tools('t2'), agent('done'), agent('more')]
  const { details, answers } = splitTurnChildren(children)
  assert.deepEqual(keys(details), ['plan', 't1', 'server first', 'th', 't2'])
  assert.deepEqual(keys(answers), ['done', 'more'])
})

test('deferred history work splits restored turns the same way, and plain replies stay answers', () => {
  const restored = splitTurnChildren([agent('note'), { key: 'w', kind: 'deferred_work', start: 1, end: 9 }, agent('answer')])
  assert.deepEqual(keys(restored.details), ['note', 'w'])
  assert.deepEqual(keys(restored.answers), ['answer'])
  const plain = splitTurnChildren([agent('only')])
  assert.deepEqual(plain.details, [])
  assert.deepEqual(keys(plain.answers), ['only'])
})

test('a turn that stops after work has no answer; permissions and errors stay outside details', () => {
  const permission: InnerItem = { key: 'p', kind: 'permission', id: 'p', prompt: { action: 'other', title: 'Allow?' }, options: [], answered: false }
  const error: InnerItem = { key: 'e', kind: 'error', text: 'failed' }
  const { details, answers } = splitTurnChildren([agent('trying'), permission, tools('t'), error])
  assert.deepEqual(keys(details), ['trying', 't'])
  assert.deepEqual(answers, [])
})
