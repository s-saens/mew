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
import {
  ToolBackgroundTracker,
  applyBackgroundTaskProgress,
  backgroundTaskNotification,
  backgroundTaskProgressNotification,
  nextBackgroundTasks,
  sessionStateNotification,
  withBackgroundTaskPreload,
} from './agent-background-tasks.ts'

const here = path.dirname(fileURLToPath(import.meta.url))

test('SDK background task, progress, and session state messages map to Mew extension notifications', () => {
  assert.deepEqual(notificationFromMessage({
    type: 'system', subtype: 'background_tasks_changed',
    tasks: [{ task_id: 'b1', task_type: 'local_bash', description: 'npm test' }, { task_id: '' }, null],
  }), { method: '_mew/background_tasks', params: { tasks: [{ id: 'b1', kind: 'local_bash', description: 'npm test' }] } })
  assert.deepEqual(notificationFromMessage({
    type: 'system', subtype: 'task_progress', task_id: 'a1',
    description: 'Scanning files', last_tool_name: 'Read', summary: 'Checked 4 files', usage: { tool_uses: 4 },
  }), {
    method: '_mew/background_task_progress',
    params: { id: 'a1', description: 'Scanning files', progress: 'Checked 4 files', lastTool: 'Read', toolUses: 4 },
  })
  assert.deepEqual(notificationFromMessage({
    type: 'system', subtype: 'task_updated', task_id: 'a1',
    patch: { description: 'Review diff', status: 'running' },
  }), {
    method: '_mew/background_task_progress',
    params: { id: 'a1', description: 'Review diff', status: 'running' },
  })
  assert.deepEqual(notificationFromMessage({
    type: 'system', subtype: 'task_notification', task_id: 'a1',
    status: 'completed', summary: 'Finished',
  }), {
    method: '_mew/background_task_progress',
    params: { id: 'a1', status: 'completed', progress: 'Finished' },
  })
  assert.deepEqual(notificationFromMessage({
    type: 'tool_progress', task_id: 'a1', tool_name: 'Bash',
  }), {
    method: '_mew/background_task_progress',
    params: { id: 'a1', lastTool: 'Bash' },
  })
  assert.equal(notificationFromMessage({ type: 'tool_progress', tool_name: 'Bash' }), null)
  assert.deepEqual(notificationFromMessage({ type: 'system', subtype: 'session_state_changed', state: 'running' }),
    { method: '_mew/session_state', params: { state: 'running' } })
  assert.equal(notificationFromMessage({ type: 'system', subtype: 'task_started', task_id: 'b1' }), null)
  assert.equal(notificationFromMessage({ type: 'assistant' }), null)
})

test('the tap reports from the adapter consumer start without altering the message stream', async () => {
  const messages = [
    { type: 'system', subtype: 'session_state_changed', state: 'idle' },
    { type: 'system', subtype: 'task_progress', task_id: 'a1', last_tool_name: 'Grep', summary: 'Searching handlers', usage: { tool_uses: 2 } },
    { type: 'assistant' },
  ]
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
  assert.deepEqual(sent, [
    { method: '_mew/session_state', params: { sessionId: 's1', state: 'idle' } },
    { method: '_mew/background_task_progress', params: { sessionId: 's1', id: 'a1', lastTool: 'Grep', progress: 'Searching handlers', toolUses: 2 } },
  ])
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

test('notifications are validated, keep start times, and apply live progress patches', () => {
  assert.equal(backgroundTaskNotification({ tasks: [] }), null)
  assert.deepEqual(backgroundTaskNotification({ sessionId: 's', tasks: [{ id: 'a', kind: 7 }, { id: 3 }, 'x'] }),
    { sessionId: 's', tasks: [{ id: 'a', kind: 'task', description: '' }] })
  const previous = [{ id: 'a', kind: 'local_bash', description: 'old', startedAt: 10, progress: 'Running tests', lastTool: 'Bash', toolUses: 2 }]
  const refreshed = nextBackgroundTasks(previous, [{ id: 'a', kind: 'local_bash', description: 'old' }, { id: 'b', kind: 'monitor', description: 'new' }], 99)
  assert.deepEqual(refreshed.map(task => [task.id, task.startedAt, task.progress, task.lastTool, task.toolUses]), [
    ['a', 10, 'Running tests', 'Bash', 2],
    ['b', 99, undefined, undefined, undefined],
  ])
  assert.equal(backgroundTaskProgressNotification({ sessionId: 's', id: '' }), null)
  const parsedPatch = backgroundTaskProgressNotification({ sessionId: 's', id: 'a', progress: 'Step 2', lastTool: 'Read', toolUses: 3 })
  assert.deepEqual(parsedPatch, { sessionId: 's', patch: { id: 'a', progress: 'Step 2', lastTool: 'Read', toolUses: 3 } })
  const updated = applyBackgroundTaskProgress(refreshed, parsedPatch!.patch)
  assert.equal(updated?.[0]?.progress, 'Step 2')
  assert.equal(updated?.[0]?.lastTool, 'Read')
  assert.equal(updated?.[0]?.toolUses, 3)
  assert.equal(updated?.[0]?.startedAt, 10)
  const completed = applyBackgroundTaskProgress(updated!, { id: 'a', status: 'completed' })
  assert.deepEqual(completed?.map(task => task.id), ['b'])
  assert.equal(sessionStateNotification({ sessionId: 's', state: 'requires_action' }), null)
  assert.deepEqual(sessionStateNotification({ sessionId: 's', state: 'running' }), { sessionId: 's', state: 'running' })
})

test('ToolBackgroundTracker tracks subagents immediately and promotes persisted or concurrent execute tools', () => {
  const agy = new ToolBackgroundTracker('antigravity')
  // A foreground execute tool does not immediately appear until concurrent work or clean end_turn persistence.
  assert.equal(agy.onUpdate({ sessionUpdate: 'tool_call', toolCallId: 'exec-1', kind: 'execute', title: 'npm run test:ui', status: 'in_progress' }, 100), false)
  assert.deepEqual(agy.tasks(), [])
  // Clean end_turn persists open execute tool calls on Antigravity.
  assert.equal(agy.onTurnEnd('end_turn'), true)
  assert.deepEqual(agy.tasks().map(({ id, kind, description, startedAt }) => ({ id, kind, description, startedAt })), [
    { id: 'exec-1', kind: 'execute', description: 'npm run test:ui', startedAt: 100 },
  ])
  assert.deepEqual(agy.activeIds(), ['exec-1'])
  // Later completion clears the persisted tool task.
  assert.equal(agy.onUpdate({ sessionUpdate: 'tool_call_update', toolCallId: 'exec-1', status: 'completed' }, 200), true)
  assert.deepEqual(agy.tasks(), [])

  // Concurrent execute + assistant message promotes execute to background even mid-turn.
  assert.equal(agy.onUpdate({ sessionUpdate: 'tool_call', toolCallId: 'exec-2', kind: 'execute', title: 'vite build', status: 'in_progress' }, 300), false)
  assert.equal(agy.onUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Started in background.' } }, 310), true)
  assert.deepEqual(agy.activeIds(), ['exec-2'])
  assert.equal(agy.onTurnEnd('cancelled'), true)
  assert.deepEqual(agy.tasks(), [])

  // Subagent tool calls (Codex / Antigravity) appear immediately and update progress on title changes.
  const codex = new ToolBackgroundTracker('codex')
  assert.equal(codex.onUpdate({
    sessionUpdate: 'tool_call',
    toolCallId: 'sub-1',
    title: 'Codebase Researcher',
    status: 'in_progress',
    _meta: { codex: { subagent: true } },
  }, 400), true)
  assert.equal(codex.tasks()[0]?.kind, 'subagent')
  assert.equal(codex.onUpdate({
    sessionUpdate: 'tool_call_update',
    toolCallId: 'sub-1',
    title: 'Reading server/agentAcp.ts',
    status: 'in_progress',
  }, 420), true)
  assert.equal(codex.tasks()[0]?.progress, 'Reading server/agentAcp.ts')
  assert.equal(codex.onUpdate({ sessionUpdate: 'tool_call_update', toolCallId: 'sub-1', status: 'completed' }, 450), true)
  assert.deepEqual(codex.tasks(), [])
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
