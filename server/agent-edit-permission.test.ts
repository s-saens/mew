import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import type { AgentEvent } from './agentAcp.ts'
import { relayLine } from './mcp-line-relay.mjs'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-approval-'))
process.env.MEW_DATA_DIR = path.join(dir, 'data')
process.env.MEW_WORKSPACE = dir
const { AgentSession, MEW_FULL_ACCESS_MODE, withMewFullAccess } = await import('./agentAcp.ts')
const { bindAgentEdit } = await import('./agent-edit-mcp.ts')
const adapter = path.join(dir, 'agent.mjs')
fs.writeFileSync(adapter, `
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION } from ${JSON.stringify(import.meta.resolve('@agentclientprotocol/sdk'))}
import { Readable, Writable } from 'node:stream'
let finish
new AgentSideConnection(conn => ({
  initialize: async () => ({ protocolVersion: PROTOCOL_VERSION }),
  newSession: async () => ({ sessionId: 'edit', modes: {
    currentModeId: 'default',
    availableModes: ['default', 'accept-edits', 'auto', 'plan'].map(id => ({ id, name: id }))
  } }),
  setSessionMode: async () => ({}),
  prompt: async ({ sessionId, prompt }) => {
    if (prompt.some(block => block.text?.includes('ask-permission'))) {
      const title = prompt.some(block => block.text?.includes('ask-permission-title')) ? 'mcp__mew-edit__set_session_title' : 'run'
      const { outcome } = await conn.requestPermission({ sessionId, toolCall: { toolCallId: 'run', title }, options: [
        { optionId: 'yes', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Deny', kind: 'reject_once' },
      ], _meta: { codex: { params: { reason: 'Needs network access' } } } })
      await conn.sessionUpdate({ sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'answer:' + (outcome.optionId ?? outcome.outcome) } } })
      return { stopReason: 'end_turn' }
    }
    const done = new Promise(resolve => { finish = resolve })
    await conn.sessionUpdate({ sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ready' } } })
    await done
    return { stopReason: 'cancelled' }
  },
  cancel: async () => { finish() }
}), ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)))
`)
test.after(() => fs.rmSync(dir, { recursive: true, force: true }))

test('Antigravity checks each approval against the current prompt and latest file', { timeout: 15_000 }, async t => {
  const file = path.join(dir, 'notes.md')
  fs.writeFileSync(file, 'original')
  const session = await AgentSession.start('antigravity', { cmd: process.execPath, args: [adapter] }, dir)
  const auth = { role: 'owner' as const, email: 'owner@test.local', mustChangePassword: false }
  let connected = true
  const binding = await bindAgentEdit(auth.email, 'antigravity', 'tab', async rel => {
    if (rel) await session.authorizeWorkspaceEdit(rel)
    return connected ? auth : null
  })
  t.after(async () => { binding.close(); await session.disposeAndWait() })
  await session.setMode('default')
  const [endpoint, directory] = binding.config.args.slice(-2)
  const edit = async (expected: string, replacement: string) => {
    const line = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'replace_text', arguments: { path: 'notes.md', expected, replacement } } })
    return JSON.parse(await relayLine(endpoint, line, directory)).result.content[0].text as string
  }
  const events = new EventEmitter()
  const approvals: Extract<AgentEvent, { type: 'permission' }>[] = []
  session.attach(event => {
    if (event.type === 'update' && event.update.sessionUpdate === 'agent_message_chunk') events.emit('ready')
    if (event.type === 'permission') {
      approvals.push(event)
      events.emit('approval', event.id)
    }
  })
  const waitForApproval = async (): Promise<string> => (await once(events, 'approval'))[0]
  assert.match(await edit('original', 'idle'), /active prompt/)
  const ready = once(events, 'ready')
  session.prompt('edit')
  await ready
  const first = edit('original', 'agent')
  const id = await waitForApproval()
  assert.match(approvals[0].toolCall.title ?? '', /notes\.md/)
  assert.equal(fs.readFileSync(file, 'utf8'), 'original')
  fs.appendFileSync(file, '\nuser typing')
  session.answerPermission(id, 'allow')
  assert.equal(await first, 'Applied')
  assert.equal(fs.readFileSync(file, 'utf8'), 'agent\nuser typing')

  const second = edit('agent', 'denied')
  session.answerPermission(await waitForApproval(), 'deny')
  assert.match(await second, /declined/)
  const third = edit('agent', 'stale')
  const thirdId = await waitForApproval()
  fs.writeFileSync(file, 'user revision')
  session.answerPermission(thirdId, 'allow')
  assert.match(await third, /CONFLICT/)
  assert.equal(fs.readFileSync(file, 'utf8'), 'user revision')

  const fourth = edit('user', 'blocked')
  const fourthId = await waitForApproval()
  await session.setMode('plan')
  session.answerPermission(fourthId, 'allow')
  assert.match(await fourth, /mode changed/)
  assert.match(await edit('user', 'blocked'), /requires Default/)
  await session.setMode('accept-edits')
  assert.equal(await edit('user', 'accepted'), 'Applied')
  await session.setMode('auto')
  assert.equal(await edit('accepted', 'auto'), 'Applied')
  assert.equal(approvals.length, 4)
  await session.setMode('default')
  const disconnected = edit('auto', 'disconnected')
  const disconnectedId = await waitForApproval()
  connected = false
  session.answerPermission(disconnectedId, 'allow')
  assert.match(await disconnected, /authenticated/)
  connected = true

  const cancelled = edit('auto', 'cancelled')
  await waitForApproval()
  session.cancel()
  assert.match(await cancelled, /cancelled/)
  assert.equal(fs.readFileSync(file, 'utf8'), 'auto revision')
})

test('an identically named auto mode on another runtime grants no new access', { timeout: 10_000 }, async t => {
  const session = await AgentSession.start('codex', { cmd: process.execPath, args: [adapter] }, dir)
  t.after(() => session.disposeAndWait())
  await session.setMode('auto')
  const ready = new Promise<void>(resolve => session.attach(event => {
    if (event.type === 'update' && event.update.sessionUpdate === 'agent_message_chunk') resolve()
  }))
  session.prompt('edit')
  await ready
  await assert.rejects(session.authorizeWorkspaceEdit('notes.md'), /permission mode/)
  session.cancel()
})

test('Mew full access answers approvals for a runtime without its own', { timeout: 15_000 }, async t => {
  const session = await AgentSession.start('antigravity', { cmd: process.execPath, args: [adapter] }, dir)
  t.after(() => session.disposeAndWait())
  assert.equal(session.modes?.currentModeId, MEW_FULL_ACCESS_MODE)
  const events = new EventEmitter()
  let approvals = 0
  session.attach(event => {
    if (event.type === 'permission') { approvals++; events.emit('approval', event.id, event.reason) }
    if (event.type === 'update' && event.update.sessionUpdate === 'agent_message_chunk' && event.update.content.type === 'text') events.emit('text', event.update.content.text)
  })
  const reply = () => once(events, 'text').then(([text]) => text as string)

  let answer = reply()
  session.prompt('ask-permission')
  assert.equal(await answer, 'answer:yes')
  answer = reply()
  session.prompt('edit')
  assert.equal(await answer, 'ready')
  assert.equal(await session.authorizeWorkspaceEdit('notes.md'), true)
  session.cancel()
  assert.equal(approvals, 0)

  await session.setMode('default')
  answer = reply()
  session.prompt('ask-permission')
  const [approvalId, reason] = await once(events, 'approval')
  assert.equal(reason, 'Needs network access', 'the approval keeps the explanation sent beside the tool call')
  session.answerPermission(approvalId, 'no')
  assert.equal(await answer, 'answer:no')
  answer = reply()
  session.prompt('ask-permission-title')
  assert.equal(await answer, 'answer:yes', 'naming the session never asks')
  assert.equal(approvals, 1)
})

test('runtimes with a native full-access mode get no Mew mode', () => {
  const native = [{ id: 'default', name: 'Default' }, { id: 'yolo', name: 'YOLO' }]
  assert.equal(withMewFullAccess(native), native)
  assert.deepEqual(withMewFullAccess([{ id: 'default', name: 'Default' }, { id: 'dontAsk', name: 'Deny' }]).map(mode => mode.id), ['default', 'dontAsk', MEW_FULL_ACCESS_MODE])
})
