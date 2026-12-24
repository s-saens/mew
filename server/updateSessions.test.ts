import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import test from 'node:test'
import { createTerminalManager } from '@mew/tmux-term/server'
import { isolateHerdr } from './terminal-herdr-fixture.ts'
import { MEW_APP_ROOT, mewUpdateRunning } from './mewUpdate.ts'
import { addPreparingRuntimeUpdates, assertRuntimeCanStart, mergeUpdateQueues, readAllUpdateQueues, readUpdateQueue, removePreparingRuntimeUpdates, replaceUpdateSession, setPreparingRuntimeUpdate, updateSessionName, updateWorkerCommand, writeUpdateQueue, type StoredUpdateQueue } from './updateSessions.ts'

const exec = promisify(execFile)
const pause = () => new Promise(resolve => setTimeout(resolve, 30))

test('completed retained Mew sessions do not block a later update and dead workers are interrupted', () => {
  const job = { state: 'succeeded' as const, startedAt: Date.now(), finishedAt: Date.now(), message: null, workerPid: process.pid }
  assert.equal(mewUpdateRunning(job, true), false)
  assert.equal(mewUpdateRunning({ ...job, state: 'running' }, true), true)
  assert.equal(mewUpdateRunning({ ...job, state: 'running' }, false), false)
  assert.equal(mewUpdateRunning({ ...job, state: 'running', workerPid: 2_147_483_647 }, true), false)
  assert.equal(mewUpdateRunning({ ...job, state: 'queued', startedAt: Date.now() - 31_000 }, true), false)
})

test('agent reconnects wait for their own update during shutdown and worker execution', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-update-reconnect-'))
  const stateHome = process.platform === 'win32' ? 'LOCALAPPDATA' : 'XDG_STATE_HOME'
  const previous = process.env[stateHome]
  process.env[stateHome] = directory
  t.after(async () => {
    setPreparingRuntimeUpdate(null)
    if (previous === undefined) delete process.env[stateHome]
    else process.env[stateHome] = previous
    await fs.rm(directory, { recursive: true, force: true })
  })
  setPreparingRuntimeUpdate('codex')
  assert.throws(() => assertRuntimeCanStart('codex'), /업데이트/)
  assert.doesNotThrow(() => assertRuntimeCanStart('claude'))
  addPreparingRuntimeUpdates(['kimi', 'opencode'])
  assert.throws(() => assertRuntimeCanStart('kimi'), /업데이트/)
  assert.throws(() => assertRuntimeCanStart('opencode'), /업데이트/)
  removePreparingRuntimeUpdates(['kimi'])
  assert.doesNotThrow(() => assertRuntimeCanStart('kimi'))
  assert.throws(() => assertRuntimeCanStart('opencode'), /업데이트/)
  const queue: StoredUpdateQueue = {
    startedAt: Date.now(), workerPid: process.pid, sessions: {}, job: { running: true, items: [] },
    selected: [{ id: 'cli:codex', category: 'agent', label: 'Codex CLI', command: { cmd: 'fixture', args: [] } }],
  }
  writeUpdateQueue(queue)
  setPreparingRuntimeUpdate(null)
  assert.throws(() => assertRuntimeCanStart('codex'), /업데이트/)
  assert.doesNotThrow(() => assertRuntimeCanStart('claude'))
  writeUpdateQueue({ ...queue, job: { running: false, items: [] } })
  assert.doesNotThrow(() => assertRuntimeCanStart('codex'))
})

test('per-lane update queues isolate parallel runtime writes, merge status, and avoid system session collisions', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-update-lanes-'))
  const stateHome = process.platform === 'win32' ? 'LOCALAPPDATA' : 'XDG_STATE_HOME'
  const previous = process.env[stateHome]
  process.env[stateHome] = directory
  t.after(async () => {
    if (previous === undefined) delete process.env[stateHome]
    else process.env[stateHome] = previous
    await fs.rm(directory, { recursive: true, force: true })
  })
  const claudeSession = updateSessionName(['agent:claude', 'cli:claude'], 'runtime:claude')
  const codexSession = updateSessionName(['agent:codex'], 'runtime:codex')
  assert.notEqual(claudeSession, 'mewcmd-updates-system')
  assert.notEqual(claudeSession, codexSession)
  const claudeQueue: StoredUpdateQueue = {
    lane: 'runtime:claude', startedAt: 10, workerPid: process.pid,
    sessions: { 'agent:claude': claudeSession, 'cli:claude': claudeSession },
    selected: [
      { id: 'agent:claude', category: 'agent', label: 'Claude ACP', command: { cmd: 'fixture', args: [] } },
      { id: 'cli:claude', category: 'agent', label: 'Claude CLI', command: { cmd: 'fixture', args: [] } },
    ],
    job: { running: true, items: [
      { id: 'agent:claude', state: 'running', error: null, session: claudeSession },
      { id: 'cli:claude', state: 'queued', error: null, session: claudeSession },
    ] },
  }
  const codexQueue: StoredUpdateQueue = {
    lane: 'runtime:codex', startedAt: 20, workerPid: process.pid,
    sessions: { 'agent:codex': codexSession },
    selected: [{ id: 'agent:codex', category: 'agent', label: 'Codex ACP', command: { cmd: 'fixture', args: [] } }],
    job: { running: false, items: [{ id: 'agent:codex', state: 'succeeded', error: null, session: codexSession }] },
  }
  writeUpdateQueue(claudeQueue, 'runtime:claude')
  writeUpdateQueue(codexQueue, 'runtime:codex')
  const merged = mergeUpdateQueues(readAllUpdateQueues())
  assert.equal(merged.job.running, true)
  assert.deepEqual(merged.job.items.map(item => [item.id, item.state]), [
    ['agent:claude', 'running'], ['cli:claude', 'queued'], ['agent:codex', 'succeeded'],
  ])
  assert.throws(() => assertRuntimeCanStart('claude'), /업데이트/)
  assert.doesNotThrow(() => assertRuntimeCanStart('codex'))
  assert.match(updateWorkerCommand('/tmp/runUpdates.ts', 'runtime:claude'), /runtime:claude/)
})

test('reusing a retained session replaces the finished shell before launching the next worker', async () => {
  const calls: string[] = []
  await replaceUpdateSession({
    list: async () => [{ name: 'mewcmd-old', createdAt: 1, attached: false, windows: 1 }],
    kill: async name => { calls.push(`kill ${name}`) },
    startCommand: async name => { calls.push(`start ${name}`) },
  }, 'mewcmd-old', 'fixture', '/tmp')
  assert.deepEqual(calls, ['kill mewcmd-old', 'start mewcmd-old'])
  assert.notEqual(updateSessionName(['agent:a']), updateSessionName(['agent:b']))
  assert.equal(updateSessionName(['system:a', 'system:b']), 'mewcmd-updates-system')
})

test('an hc update streams a serial batch, removes its terminal, and preserves failures', async t => {
  const fixture = isolateHerdr(t)
  if (!fixture) return
  const manager = createTerminalManager({ cwd: MEW_APP_ROOT })
  const session = updateSessionName(['system:first', 'system:second'])
  const queue: StoredUpdateQueue = {
    job: { running: true, items: ['first', 'second'].map(id => ({ id: `system:${id}`, state: 'queued', error: null, session })) },
    startedAt: Date.now(), workerPid: null,
    selected: [
      { id: 'system:first', label: 'first fixture', category: 'system', command: { cmd: process.execPath, args: ['-e', 'console.log("fixture first live"); setTimeout(() => process.exit(7), 400)'] } },
      { id: 'system:second', label: 'second fixture', category: 'system', command: { cmd: process.execPath, args: ['-e', 'console.log("fixture second complete")'] } },
    ],
    sessions: { 'system:first': session, 'system:second': session },
  }
  writeUpdateQueue(queue)
  // The launcher exits as soon as hc starts the worker.
  const launchScript = `import { createTerminalManager } from '@mew/tmux-term/server'; await createTerminalManager({cwd:${JSON.stringify(MEW_APP_ROOT)}}).startCommand(${JSON.stringify(session)},${JSON.stringify(updateWorkerCommand(path.join(MEW_APP_ROOT, 'server/runUpdates.ts')))},${JSON.stringify(MEW_APP_ROOT)})`
  await exec(process.execPath, ['--input-type=module', '-e', launchScript], { cwd: MEW_APP_ROOT, env: process.env })
  const deadline = Date.now() + 10_000
  while (!(await manager.capture(session, 100)).includes('fixture first live') && Date.now() < deadline) await pause()
  assert.equal(readUpdateQueue()?.job.running, true)
  assert.equal(readUpdateQueue()?.job.items[1].state, 'queued')
  while (readUpdateQueue()?.job.running && Date.now() < deadline) await pause()
  const completed = readUpdateQueue()!
  assert.equal(completed.job.running, false)
  assert.deepEqual(completed.job.items.map(row => row.state), ['failed', 'succeeded'])
  assert.match(completed.job.items[0].error!, /fixture first live/)
  while ((await manager.list()).some(row => row.name === session) && Date.now() < deadline) await pause()
  assert.equal((await manager.list()).some(row => row.name === session), false)
  const restored = await exec(process.execPath, ['--input-type=module', '-e', "import { readUpdateQueue } from './server/updateSessions.ts'; process.stdout.write(JSON.stringify(readUpdateQueue()?.job))"], { cwd: MEW_APP_ROOT, env: process.env })
  assert.deepEqual(JSON.parse(restored.stdout), completed.job)
  const mode = (await fs.stat(path.join(fixture.env.XDG_STATE_HOME!, 'mew', 'dependency-update-job.json'))).mode & 0o777
  assert.equal(mode, 0o600)
  writeUpdateQueue({ ...completed, job: { running: true, items: [{ id: 'system:first', state: 'running', error: null, session }] }, workerPid: 2_147_483_647 })
  assert.equal(readUpdateQueue()!.job.items[0].state, 'failed')
})
