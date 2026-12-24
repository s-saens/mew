import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { readAgentTabQueue } from './agent-tab-queue.ts'
import type { AgentHostCallbacks, AgentHostClient, connectExistingAgentHost } from './agentHost.ts'
import type { SessionMeta } from './agentAcp.ts'
import { setFeature } from './access-policy.ts'
import { upsertUser } from './auth.ts'
import type { RequestAuth } from './reqAuth.ts'
import { writeAgentTabs } from './userUiState.ts'

test('a saved tab queue comes from its running supervisor and never starts one', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-agent-tab-queue-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const [alice, bob] = ['queue-alice@example.test', 'queue-bob@example.test'].map((email): RequestAuth => {
    upsertUser(email, { hash: '', role: 'member', mustChangePassword: false, createdAt: Date.now(), passwordChangedAt: 0 })
    setFeature(email, 'agent', true)
    return { role: 'member', email, mustChangePassword: false }
  })
  writeAgentTabs(alice.email!, root, { activeId: 'tab', tabs: [
    { id: 'tab', label: 'Saved', runtime: 'codex', cwd: root, sessionIds: { [JSON.stringify(['codex', root])]: 'session' } },
  ] })
  const calls: string[][] = []
  let closed = 0
  const host = (respond: (callbacks: AgentHostCallbacks) => void): typeof connectExistingAgentHost => async (runtime, tab, cwd, callbacks = {}) => {
    calls.push([runtime, tab, cwd])
    setImmediate(() => respond(callbacks))
    return { close: () => { closed++ } } as AgentHostClient
  }
  const running = host(callbacks => callbacks.onEvent?.({ type: 'meta', meta: { sessionId: 'session', queued: ['next'], queuedKinds: ['prompt'] } as SessionMeta }))

  assert.deepEqual(await readAgentTabQueue(() => alice, root, 'tab', running), { queued: ['next'], queuedKinds: ['prompt'], queuedScheduled: undefined })
  assert.deepEqual(calls, [['codex', 'tab', root]])
  assert.equal(closed, 1, 'the read leaves no connection behind')

  assert.equal(await readAgentTabQueue(() => bob, root, 'tab', running), null, "another account cannot read the tab's queue")
  await assert.rejects(readAgentTabQueue(() => ({ ...alice, email: null }), root, 'tab', running), { status: 403 })
  await assert.rejects(readAgentTabQueue(() => alice, root, '../tab', running), { status: 400 })
  assert.equal(calls.length, 1)

  assert.equal(await readAgentTabQueue(() => alice, root, 'tab', async () => { throw Object.assign(new Error('gone'), { code: 'ENOENT' }) }), null, 'no supervisor means nothing waits')
  assert.equal(await readAgentTabQueue(() => alice, root, 'tab'), null, 'the real connector starts nothing either')
  await assert.rejects(readAgentTabQueue(() => alice, root, 'tab', host(callbacks => callbacks.onClose?.())), { status: 503 })
  assert.equal(closed, 2)
})
