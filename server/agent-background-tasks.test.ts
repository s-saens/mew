import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable, Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { ClientSideConnection, ndJsonStream } from '@agentclientprotocol/sdk'
import { ClaudeAcpAgent } from '@agentclientprotocol/claude-agent-acp'
import { installBackgroundTaskTap, notificationFromMessage, tapQuery } from './claude-acp-background-tasks.mjs'
import { backgroundTaskNotification, nextBackgroundTasks, sessionStateNotification, withBackgroundTaskPreload } from './agent-background-tasks.ts'

const here = path.dirname(fileURLToPath(import.meta.url))

test('SDK background task and session state messages map to Mew extension notifications', () => {
  assert.deepEqual(notificationFromMessage({
    type: 'system', subtype: 'background_tasks_changed',
    tasks: [{ task_id: 'b1', task_type: 'local_bash', description: 'npm test' }, { task_id: '' }, null],
  }), { method: '_mew/background_tasks', params: { tasks: [{ id: 'b1', kind: 'local_bash', description: 'npm test' }] } })
  assert.deepEqual(notificationFromMessage({ type: 'system', subtype: 'session_state_changed', state: 'running' }),
    { method: '_mew/session_state', params: { state: 'running' } })
  assert.equal(notificationFromMessage({ type: 'system', subtype: 'task_started', task_id: 'b1' }), null)
  assert.equal(notificationFromMessage({ type: 'assistant' }), null)
})

test('the tap reports from the adapter consumer start without altering the message stream', async () => {
  const messages = [{ type: 'system', subtype: 'session_state_changed', state: 'idle' }, { type: 'assistant' }]
  const sent: unknown[] = []
  class Agent {
    client = { extNotification: async (method: string, params: unknown) => { sent.push({ method, params }) } }
    ensureConsumer(session: { consumer?: Promise<void>; query: { next: () => Promise<IteratorResult<unknown>> } }, _sessionId: string) {
      session.consumer ??= (async () => { for (let next = await session.query.next(); !next.done; next = await session.query.next()); })()
    }
  }
  assert.equal(installBackgroundTaskTap(Agent), true)
  const session: { consumer?: Promise<void>; query: { next: () => Promise<IteratorResult<unknown>> } } = {
    query: { next: async () => messages.length ? { done: false, value: messages.shift() } : { done: true, value: undefined } },
  }
  new Agent().ensureConsumer(session, 's1')
  new Agent().ensureConsumer(session, 's1')
  await session.consumer
  assert.deepEqual(sent, [{ method: '_mew/session_state', params: { sessionId: 's1', state: 'idle' } }])
  assert.equal(installBackgroundTaskTap(class {}), false, 'unknown adapter shapes leave the adapter untouched')

  const throwing = { next: async () => ({ done: false, value: { type: 'system', subtype: 'session_state_changed', state: 'idle' } }) }
  tapQuery(throwing, () => { throw new Error('report failed') })
  assert.equal((await throwing.next()).done, false, 'a failed report never breaks the consumer')
})

test('the pinned Claude adapter still exposes the consumer start the tap wraps', () => {
  assert.equal(installBackgroundTaskTap(class extends ClaudeAcpAgent {}), true)
})

test('preload option is added once and keeps existing NODE_OPTIONS', () => {
  const once = withBackgroundTaskPreload('--max-old-space-size=512')
  assert.match(once, /^--max-old-space-size=512 --import=file:.*claude-acp-background-tasks\.mjs$/)
  assert.equal(withBackgroundTaskPreload(once), once)
})

test('notifications are validated and keep start times for tasks that were already running', () => {
  assert.equal(backgroundTaskNotification({ tasks: [] }), null)
  assert.deepEqual(backgroundTaskNotification({ sessionId: 's', tasks: [{ id: 'a', kind: 7 }, { id: 3 }, 'x'] }),
    { sessionId: 's', tasks: [{ id: 'a', kind: 'task', description: '' }] })
  const previous = [{ id: 'a', kind: 'local_bash', description: 'old', startedAt: 10 }]
  assert.deepEqual(nextBackgroundTasks(previous, [{ id: 'a', kind: 'local_bash', description: 'old' }, { id: 'b', kind: 'monitor', description: 'new' }], 99)
    .map(task => [task.id, task.startedAt]), [['a', 10], ['b', 99]])
  assert.equal(sessionStateNotification({ sessionId: 's', state: 'requires_action' }), null)
  assert.deepEqual(sessionStateNotification({ sessionId: 's', state: 'running' }), { sessionId: 's', state: 'running' })
})

test('the real Claude adapter starts with the preload installed', { timeout: 30_000 }, async t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-bg-preload-'))
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_OPTIONS: withBackgroundTaskPreload(process.env.NODE_OPTIONS) }
  delete env.CLAUDECODE
  const adapter = path.join(here, '../node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js')
  const child = spawn(process.execPath, [adapter], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] })
  let stderr = ''
  child.stderr.on('data', chunk => { stderr += chunk })
  t.after(() => { child.kill(); fs.rmSync(cwd, { recursive: true, force: true }) })
  const conn = new ClientSideConnection(() => ({
    sessionUpdate: async () => {},
    requestPermission: async () => ({ outcome: { outcome: 'cancelled' } }),
  }), ndJsonStream(Writable.toWeb(child.stdin) as WritableStream<Uint8Array>, Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>))
  const initialized = await conn.initialize({ protocolVersion: 1, clientCapabilities: {} })
  assert.equal(typeof initialized.protocolVersion, 'number')
  assert.doesNotMatch(stderr, /mew:background-tasks/)
})
