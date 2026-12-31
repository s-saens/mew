import test from 'node:test'
import assert from 'node:assert/strict'
import type { InnerItem } from './agentFold.ts'
import { splitTurnChildren } from './agent-turn-parts.ts'

const agent = (key: string): InnerItem => ({ key, kind: 'agent', text: key })
const tools = (key: string): InnerItem => ({ key, kind: 'tool_group', tools: [] })
const keys = (items: InnerItem[]) => items.map(item => item.key)

test('interim assistant messages stay in answers in order while thoughts and tools go to task details', () => {
  const children = [agent('plan'), tools('t1'), agent('server first'), { key: 'th', kind: 'thought', text: 'why' } as InnerItem, tools('t2'), agent('done'), agent('more')]
  const { details, answers } = splitTurnChildren(children)
  assert.deepEqual(keys(details), ['t1', 'th', 't2'])
  assert.deepEqual(keys(answers), ['plan', 'server first', 'done', 'more'])
})

test('deferred history work stays in details while all user-facing messages stay in answers', () => {
  const restored = splitTurnChildren([agent('note'), { key: 'w', kind: 'deferred_work', start: 1, end: 9 }, agent('answer')])
  assert.deepEqual(keys(restored.details), ['w'])
  assert.deepEqual(keys(restored.answers), ['note', 'answer'])
  const plain = splitTurnChildren([agent('only')])
  assert.deepEqual(plain.details, [])
  assert.deepEqual(keys(plain.answers), ['only'])
})

test('whitespace-only agent chunks are omitted while image messages, permissions, and errors behave consistently', () => {
  const permission: InnerItem = { key: 'p', kind: 'permission', id: 'p', prompt: { action: 'other', title: 'Allow?' }, options: [], answered: false }
  const error: InnerItem = { key: 'e', kind: 'error', text: 'failed' }
  const blank: InnerItem = { key: 'blank', kind: 'agent', text: ' \n\n ' }
  const image: InnerItem = { key: 'img', kind: 'agent', text: '', imageSrc: 'data:image/png;base64,AAAA' }
  const { details, answers } = splitTurnChildren([agent('trying'), blank, permission, tools('t'), image, error])
  assert.deepEqual(keys(details), ['t'])
  assert.deepEqual(keys(answers), ['trying', 'img'])

  const workOnly = splitTurnChildren([{ key: 'th', kind: 'thought', text: 'thinking' }, tools('t')])
  assert.deepEqual(keys(workOnly.details), ['th', 't'])
  assert.deepEqual(workOnly.answers, [])
})
