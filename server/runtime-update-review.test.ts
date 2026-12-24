import assert from 'node:assert/strict'
import test from 'node:test'
import { prepareRuntimeUpdate, prepareRuntimeUpdates, RuntimeUpdateReviewRequired } from './runtime-update-review.ts'
import type { RuntimeUpdateProcess } from './runtime-update-processes.ts'

const target = { id: 'cli:codex', category: 'agent' as const, label: 'Codex CLI', current: '1', latest: '2' }
const original = { pid: 47, identity: 'first-start', label: 'Codex CLI' }
const other = { pid: 56, identity: 'another-start', label: 'Codex agent' }

test('only confirmation for the same account, update and process instances authorizes stopping them', async () => {
  let live = [original, other]
  const discover = async () => live
  const stops: RuntimeUpdateProcess[][] = []
  const stop = async (_runtime: string, approved: RuntimeUpdateProcess[]) => { stops.push(approved); live = [] }
  const review = async (account: string, token?: string, row = target) => {
    try { await prepareRuntimeUpdate(row, account, token, discover, stop) }
    catch (err) { assert.ok(err instanceof RuntimeUpdateReviewRequired); return err.details }
    throw new Error('Expected a process review')
  }
  const preview = await review('owner')
  assert.deepEqual(preview.processes, [{ pid: 47, label: 'Codex CLI' }, { pid: 56, label: 'Codex agent' }])
  assert.equal(preview.code, 'runtime_processes_running')
  assert.notEqual((await review('manager', preview.confirmation)).confirmation, preview.confirmation)
  assert.notEqual((await review('owner', preview.confirmation, { ...target, latest: '3' })).confirmation, preview.confirmation)
  live = [{ ...original, identity: 'reused-pid' }, other]
  const revised = await review('owner', preview.confirmation)
  assert.notEqual(revised.confirmation, preview.confirmation)
  assert.deepEqual(stops, [])
  live.reverse()
  await prepareRuntimeUpdate(target, 'owner', revised.confirmation, discover, stop)
  assert.deepEqual(stops, [[other, { ...original, identity: 'reused-pid' }]])
})

test('an agent that starts during shutdown requires a new review and an idle update proceeds directly', async () => {
  let live = [original]
  const discover = async () => live
  const stop = async () => { live = [other] }
  let token = ''
  await assert.rejects(prepareRuntimeUpdate(target, 'owner', null, discover, stop), err => {
    assert.ok(err instanceof RuntimeUpdateReviewRequired)
    token = err.details.confirmation
    return true
  })
  await assert.rejects(prepareRuntimeUpdate(target, 'owner', token, discover, stop), err => {
    assert.ok(err instanceof RuntimeUpdateReviewRequired)
    assert.deepEqual(err.details.processes, [{ pid: other.pid, label: other.label }])
    assert.notEqual(err.details.confirmation, token)
    return true
  })
  live = []
  const unexpected = async (): Promise<never> => { throw new Error('Unexpected process operation') }
  await prepareRuntimeUpdate(target, 'owner', token, discover, unexpected)
  await prepareRuntimeUpdate({ ...target, category: 'system' }, 'owner', token, unexpected, unexpected)
})

test('multi-runtime review aggregates blocking processes across runtimes and stops them together', async () => {
  const claudeTarget = { id: 'agent:claude', category: 'agent' as const, label: 'Claude ACP', current: '1', latest: '2' }
  const codexTarget = { id: 'agent:codex', category: 'agent' as const, label: 'Codex ACP', current: '1', latest: '2' }
  const liveByRuntime: Record<string, RuntimeUpdateProcess[]> = {
    claude: [{ pid: 101, identity: 'c1', label: 'Claude ACP' }],
    codex: [{ pid: 202, identity: 'x1', label: 'Codex ACP' }],
  }
  const stopped: string[] = []
  const discover = async (runtime: string) => liveByRuntime[runtime] ?? []
  const stop = async (runtime: string, procs: RuntimeUpdateProcess[]) => {
    stopped.push(`${runtime}:${procs.map(p => p.pid).join(',')}`)
    liveByRuntime[runtime] = []
  }
  let token = ''
  await assert.rejects(prepareRuntimeUpdates([claudeTarget, codexTarget], 'owner', undefined, discover, stop), err => {
    assert.ok(err instanceof RuntimeUpdateReviewRequired)
    assert.deepEqual(err.details.processes.map(p => p.pid).toSorted((a, b) => a - b), [101, 202])
    token = err.details.confirmation
    return true
  })
  await prepareRuntimeUpdates([claudeTarget, codexTarget], 'owner', token, discover, stop)
  assert.deepEqual(stopped.toSorted(), ['claude:101', 'codex:202'])
})

test('shutdown errors abort the update', async () => {
  const discover = async () => [original]
  const stop = async () => { throw new Error('process did not exit') }
  const review = new RuntimeUpdateReviewRequired(target, 'owner', [original])
  await assert.rejects(prepareRuntimeUpdate(target, 'owner', review.details.confirmation, discover, stop), /process did not exit/)
})
