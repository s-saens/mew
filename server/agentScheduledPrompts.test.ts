import assert from 'node:assert/strict'
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { registerHooks } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import type { AgentHostCommand } from './agentHost.ts'

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-agent-schedule-'))
process.env.MEW_DATA_DIR = path.join(directory, 'data')
process.env.MEW_WORKSPACE = path.join(directory, 'workspace')
fs.mkdirSync(process.env.MEW_DATA_DIR)
fs.mkdirSync(process.env.MEW_WORKSPACE)
const file = path.join(process.env.MEW_DATA_DIR, 'agent-scheduled-prompts.json')
const schedulerUrl = new URL('./agentScheduledPrompts.ts', import.meta.url).href
const accountUrl = new URL('./agent-account-settings.ts', import.meta.url).href
const transportUrl = `data:text/javascript,${encodeURIComponent(`
  import { agentSettingsAccount } from ${JSON.stringify(accountUrl)};
  export const connections = [];
  export async function connectAgentHost(runtime, tab, cwd, handlers, sessionId) {
    const connection = { runtime, tab, cwd, sessionId, account: agentSettingsAccount(), messages: [], closed: false };
    connections.push(connection);
    return { send(message) { connection.messages.push(message) }, close() { connection.closed = true } };
  }
`)}`
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL === schedulerUrl && specifier === './agentHost.ts') return { url: transportUrl, shortCircuit: true }
    return nextResolve(specifier, context)
  },
})
const transport = await import(transportUrl) as { connections: Array<{
  runtime: string; tab: string; cwd: string; sessionId: string; account: string | null; messages: AgentHostCommand[]; closed: boolean
}> }
const { scheduleAgentPrompt, updateAgentScheduledPrompt, listAgentScheduledPrompts, startAgentScheduledPrompts, countAgentTabScheduledPrompts, cancelAgentTabScheduledPrompts } = await import('./agentScheduledPrompts.ts')
const { upsertUser } = await import('./auth.ts')
upsertUser('schedule@example.test', { role: 'owner', hash: '', mustChangePassword: false, createdAt: 1, passwordChangedAt: 0 })
const { runWithAgentAccount } = await import('./agent-account-settings.ts')
const scope = { runtime: 'codex', tab: 'scheduled-tab', cwd: process.env.MEW_WORKSPACE }
const input = () => ({ ...scope, sessionId: 'saved-session', text: 'Verify the scheduled change', skills: [], at: new Date(Date.now() + 60_000).toISOString() })
const reply = { targetId: '1633eecd-9caa-49bf-a894-b4a62c53e1d0', kind: 'turn', excerpt: 'Earlier answer', sessionId: 'saved-session' }
const saved = () => JSON.parse(fs.readFileSync(file, 'utf8')) as import('./agentScheduledPrompts.ts').AgentScheduledPrompt[]
function reset() {
  fs.writeFileSync(file, '[]')
  startAgentScheduledPrompts()
  transport.connections.length = 0
}
test.after(() => {
  reset()
  hooks.deregister()
  fs.rmSync(directory, { recursive: true, force: true })
})
test.beforeEach(reset)

test('one-time schedules persist without execution options', () => {
  const job = scheduleAgentPrompt({ ...input(), reply })
  assert.equal(Object.hasOwn(job, 'execution'), false)
  assert.equal(Object.hasOwn(saved()[0], 'execution'), false)
  assert.equal(listAgentScheduledPrompts(scope).length, 1)
})

test('closing a tab cancels its schedules across runtimes and keeps other tabs', () => {
  scheduleAgentPrompt(input())
  scheduleAgentPrompt({ ...input(), runtime: 'claude' })
  scheduleAgentPrompt({ ...input(), tab: 'other-tab' })
  assert.equal(countAgentTabScheduledPrompts(scope.tab), 2)
  assert.equal(cancelAgentTabScheduledPrompts(scope.tab), 2)
  assert.equal(countAgentTabScheduledPrompts(scope.tab), 0)
  assert.deepEqual(saved().map(job => job.tab), ['other-tab'])
  assert.equal(cancelAgentTabScheduledPrompts(scope.tab), 0)
  assert.throws(() => countAgentTabScheduledPrompts('../bad'), /범위/)
})

test('editing or rescheduling retains the reply and strips legacy execution fields', () => {
  const job = scheduleAgentPrompt({ ...input(), reply })
  fs.writeFileSync(file, JSON.stringify([{ ...saved()[0], execution: { build: false, deploy: true } }]))
  const edited = updateAgentScheduledPrompt({ ...input(), id: job.id, text: 'Edited scheduled request', at: new Date(Date.now() + 90_000).toISOString() })
  assert.equal(Object.hasOwn(edited, 'execution'), false)
  assert.equal(Object.hasOwn(saved()[0], 'execution'), false)
  assert.equal(saved()[0].text, 'Edited scheduled request')
  assert.deepEqual(edited.reply, reply)
  assert.deepEqual(saved()[0].reply, reply)
})

test('restored schedules (including legacy entries with execution) deliver their reply and account through the actual timer dispatch', { timeout: 5_000 }, async () => {
  runWithAgentAccount('schedule@example.test', () => scheduleAgentPrompt({ ...input(), reply }))
  scheduleAgentPrompt(input())
  fs.writeFileSync(file, JSON.stringify(saved().map((job, index) => ({
    ...job,
    ...(index === 0 ? { execution: { build: true, deploy: false } } : {}),
    at: new Date(Date.now() - 1_000).toISOString(),
  }))))
  startAgentScheduledPrompts()
  const deadline = Date.now() + 3_000
  while (transport.connections.length < 2 || saved().length) {
    assert.ok(Date.now() < deadline, 'restored schedules should dispatch and leave the pending file')
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.equal(transport.connections.length, 2)
  for (const [index, connection] of transport.connections.entries()) {
    assert.equal(connection.closed, true)
    assert.equal(connection.runtime, scope.runtime)
    assert.equal(connection.tab, scope.tab)
    assert.equal(connection.cwd, scope.cwd)
    assert.equal(connection.sessionId, 'saved-session')
    assert.equal(connection.account, index === 0 ? 'schedule@example.test' : null)
    assert.equal(connection.messages.length, 1)
    const message = connection.messages[0]
    assert.equal(message.type, 'prompt')
    if (message.type !== 'prompt') continue
    assert.equal(message.automatic, true)
    assert.equal(message.text, input().text)
    assert.equal(message.promptText, message.text)
    assert.equal(Object.hasOwn(message, 'settings'), false, 'scheduled prompts do not carry legacy execution settings')
    if (index === 0) assert.deepEqual(message.reply, reply)
  }
})

test('inactive accounts keep their pending prompts on disk without dispatch', async () => {
  runWithAgentAccount('former@example.test', () => scheduleAgentPrompt(input()))
  fs.writeFileSync(file, JSON.stringify(saved().map(job => ({ ...job, at: new Date(0).toISOString() }))))
  startAgentScheduledPrompts()
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(transport.connections.length, 0)
  assert.equal(saved()[0].account, 'former@example.test')
})

test('existing cron entries with a retired account stop before opening their prompt', () => {
  const runner = fileURLToPath(new URL('./runAgentJob.ts', import.meta.url))
  const attempt = (account: string) => spawnSync(process.execPath, [runner, '--account', account, '--runtime', 'invalid-runtime'], { encoding: 'utf8' })
  const former = attempt('former@example.test')
  assert.equal(former.status, 1)
  assert.match(former.stderr, /예약 작업 소유자 로그인이 필요합니다/)
  const owner = attempt('schedule@example.test')
  assert.equal(owner.status, 1)
  assert.match(owner.stderr, /예약 실행을 지원하지 않는 에이전트 런타임/)
})

test('a scheduled Antigravity prompt retains its instruction choice through editing and dispatch', async () => {
  const draft = { ...input(), runtime: 'antigravity', disableMewInstructions: true, skills: ['commit'] }
  const job = scheduleAgentPrompt(draft)
  assert.equal(saved()[0].disableMewInstructions, true)
  const edited = updateAgentScheduledPrompt({ ...input(), runtime: draft.runtime, id: job.id, text: '/commit Run later', skills: ['commit'] })
  assert.equal(edited.disableMewInstructions, true)
  fs.writeFileSync(file, JSON.stringify([{ ...edited, at: new Date(Date.now() - 1_000).toISOString() }]))
  startAgentScheduledPrompts()
  const deadline = Date.now() + 3_000
  while (!transport.connections.length) {
    assert.ok(Date.now() < deadline)
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  const message = transport.connections[0].messages[0]
  assert.ok(message.type === 'prompt')
  assert.equal(message.settings?.disableMewInstructions, true)
  assert.equal(message.text, edited.text)
  assert.equal(message.promptText, edited.text)
  assert.equal(scheduleAgentPrompt({ ...input(), disableMewInstructions: true }).disableMewInstructions, undefined)
})
