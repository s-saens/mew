import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { DATA_DIR } from './dataDir.ts'
import { upsertUser } from './auth.ts'
import { acquireWorktreeSlot, inspectWorktreePool, integrateWorktreeSlot, publishWorktreeSlotBranch, releaseWorktreeSlot, readPoolState } from './git-worktree-pool.ts'
import { writeAgentTabs } from './userUiState.ts'
import { jobFor, policyFile, saveJob } from './worktree-landing-store.ts'
import { SlotWriter } from './worktree-writer.ts'

const account = 'owner@example.test'
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim()
const put = (cwd: string, file: string, body: string) => fs.writeFileSync(path.join(cwd, file), body)
const read = (cwd: string, file: string) => fs.readFileSync(path.join(cwd, file), 'utf8')
const command = (code: string) => [process.execPath, '-e', code]

async function fixture(t: test.TestContext, check = 'process.exit(0)', repair?: string) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'verified-landing-')))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  upsertUser(account, { hash: '', role: 'owner', mustChangePassword: false, createdAt: Date.now(), passwordChangedAt: 0 })
  git(root, 'init', '-b', 'main')
  git(root, 'config', 'user.email', account)
  git(root, 'config', 'user.name', 'Fixture')
  put(root, '.gitignore', '/.worktrees/\n.env\n')
  put(root, 'code.ts', 'base\n')
  git(root, 'add', 'code.ts', '.gitignore')
  git(root, 'commit', '-m', 'Base')
  fs.mkdirSync(DATA_DIR, { recursive: true })
  fs.writeFileSync(policyFile, JSON.stringify({ [root]: { checks: [command(check)], ...(repair && { head: command(repair) }) } }))
  const reserve = (tabId: string) => acquireWorktreeSlot(root, { mode: 'isolated', tabId }, { account })
  const slot = (await reserve('tab')).slot!
  const record = () => readPoolState(root).slots[slot.slotId]
  const job = () => jobFor(root, record())
  const writer = new SlotWriter(slot.path, account, 'tab', 'codex')
  const finish = async (build = false) => {
    assert.ok(writer.start({ build, deploy: false }))
    await writer.finish(true)
  }
  return { root, slot, reserve, record, job, writer, finish }
}

test('enrollment reserves one lease per owner, requires completion and fences stale hosts', async t => {
  const { root, slot, reserve, writer, job } = await fixture(t)
  assert.ok((await inspectWorktreePool(root)).verifiedLanding)
  assert.equal((await reserve('tab')).slot?.slotId, slot.slotId)
  assert.throws(() => new SlotWriter(slot.path, account, 'other', 'codex').start())
  assert.equal(writer.start(), true)
  await assert.rejects(releaseWorktreeSlot(root, slot.slotId, { force: true, expectedLease: slot.lease, account }))
  await writer.finish(false)
  assert.equal(job()?.phase, 'interrupted')
  await releaseWorktreeSlot(root, slot.slotId, { account, expectedLease: slot.lease })
  await reserve('tab')
  await assert.rejects(releaseWorktreeSlot(root, slot.slotId, { account, expectedLease: slot.lease, force: true }))
  assert.throws(() => writer.start())
})

const { processLandings } = await import('./verified-landing.ts')

test('the exact candidate is checked without uncommitted or ignored primary files', async t => {
  const { root, slot, finish, job } = await fixture(t, `
    const fs = require('node:fs')
    if (fs.existsSync('.env') || fs.existsSync('missing.ts')) process.exit(3)
    if (fs.readFileSync('code.ts','utf8').includes('missing')) process.exit(1)
  `)
  put(root, '.env', 'private')
  put(root, 'missing.ts', 'local')
  put(slot.path, 'code.ts', 'import missing')
  await finish()
  await processLandings(root)
  assert.equal(job()?.phase, 'attention')
  assert.equal(read(root, 'code.ts'), 'base\n')
  assert.equal(read(slot.path, 'code.ts'), 'import missing')
})

test('a verifier releases the pool lock and cannot publish on a different base', async t => {
  const marker = path.join(DATA_DIR, 'barrier')
  const { root, slot, reserve, finish, job } = await fixture(t, `
    const fs = require('node:fs'), mark = ${JSON.stringify(marker)}
    fs.writeFileSync(mark,'ready')
    let n=0
    while(!fs.existsSync(mark+'.go') && n++<500) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10)
    if(n>=500) process.exit(1)
  `)
  put(slot.path, 'code.ts', 'agent\n')
  await finish()
  const checking = processLandings(root)
  for (let n = 0; n < 300 && !fs.existsSync(marker); n++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.ok(fs.existsSync(marker))
  const other = await reserve('other')
  assert.notEqual(other.slot?.slotId, slot.slotId)
  put(root, 'other.ts', 'external')
  git(root, 'add', 'other.ts')
  git(root, 'commit', '-m', 'External')
  fs.writeFileSync(marker + '.go', 'ok')
  await checking
  assert.equal(read(root, 'code.ts'), 'base\n')
  await processLandings(root)
  assert.equal(read(root, 'code.ts'), 'agent\n')
  assert.equal(job()?.phase, 'integrated')
  assert.equal(git(root, 'rev-parse', 'HEAD'), job()?.commit)
  assert.equal(git(root, 'log', '-1', '--format=%s', 'HEAD^'), 'External')
})

test('a closed worker conflict gets a bounded Head Agent patch and fresh checks', async t => {
  const { root, slot, finish, job } = await fixture(t,
    "if(require('fs').readFileSync('code.ts','utf8').trim() !== 'both') process.exit(2)",
    `const data=JSON.parse(require('fs').readFileSync(0,'utf8'))
     if(data.role!=='head') process.exit(1)
     console.log(JSON.stringify({edits:[{path:'code.ts',before:data.files[0].content,after:'both\\n'}]}))`)
  put(slot.path, 'code.ts', 'worker\n')
  put(root, 'code.ts', 'primary\n')
  git(root, 'commit', '-am', 'New base')
  await finish()
  await processLandings(root)
  assert.equal(job()?.phase, 'integrated', job()?.reason)
  assert.equal(job()?.repairs, 1)
  assert.equal(job()?.checks, 1)
  assert.equal(read(root, 'code.ts'), 'both\n')
  const final = git(root, 'rev-parse', 'HEAD')
  await processLandings(root)
  assert.equal(git(root, 'rev-parse', 'HEAD'), final)
})


test('manual selections retain unselected edits and cannot replace the required verification command', async t => {
  const { root, slot, job } = await fixture(t, "if(require('fs').existsSync('later.ts')) process.exit(1)")
  put(slot.path, 'code.ts', 'first')
  put(slot.path, 'later.ts', 'second')
  const request = { slotId: slot.slotId, lease: slot.lease, files: ['code.ts'], squash: true, message: 'First selection' }
  await assert.rejects(integrateWorktreeSlot(root, request, { account: 'someone@example.test' }))
  await assert.rejects(integrateWorktreeSlot(root, { ...request, verifyCommand: 'true' }, { account }))
  const result = await integrateWorktreeSlot(root, request, { account })
  assert.equal(result.ok, true, result.conflict?.summary)
  assert.equal(result.released, false)
  assert.equal(result.strategy, 'squash')
  assert.deepEqual(result.remainingFiles, ['later.ts'])
  assert.equal(git(root, 'log', '-1', '--format=%s'), 'First selection')
  assert.equal(read(root, 'code.ts'), 'first')
  assert.equal(read(slot.path, 'later.ts'), 'second')
  assert.equal(job()?.checks, 1)
})

test('staged primary changes are protected and source drift invalidates a pass', async t => {
  const { root, slot, finish, job } = await fixture(t)
  put(root, 'code.ts', 'staged')
  git(root, 'add', 'code.ts')
  put(slot.path, 'code.ts', 'worker')
  await finish()
  await processLandings(root)
  assert.equal(job()?.reason, 'main_changes')
  assert.equal(git(root, 'show', ':code.ts'), 'staged')
  put(slot.path, 'code.ts', 'follow-up')
  saveJob(root, { ...job()!, retryAt: 0 })
  await processLandings(root)
  assert.equal(job()?.reason, 'source')
  assert.equal(read(slot.path, 'code.ts'), 'follow-up')
  assert.equal(git(root, 'show', ':code.ts'), 'staged')
})

test('a failed worker escalates once and cannot change tests or consume more attempts on repeated wakes', async t => {
  const { root, slot, finish, job } = await fixture(t)
  const adapter = command(`const data=JSON.parse(require('fs').readFileSync(0,'utf8'))
    process.stdout.write(JSON.stringify({edits:[{path:'code.test.ts',before:'deny',after:'allow'}]}))`)
  fs.writeFileSync(policyFile, JSON.stringify({ [root]: { checks: [command('process.exit(1)')], worker: adapter, head: adapter } }))
  writeAgentTabs(account, root, { activeId: 'tab', tabs: [{ id: 'tab', label: 'Tab', runtime: 'codex', cwd: slot.path, worktreeSlot: slot.slotId }] })
  put(slot.path, 'code.ts', 'worker')
  put(slot.path, 'code.test.ts', 'deny')
  put(root, 'code.ts', 'new')
  git(root, 'commit', '-am', 'New base')
  await finish()
  await Promise.all([processLandings(root), processLandings(root)])
  await processLandings(root)
  assert.equal(job()?.phase, 'attention')
  assert.equal(job()?.repairs, 2)
  assert.equal(read(root, 'code.ts'), 'new')
  assert.equal(read(slot.path, 'code.test.ts'), 'deny')
})

test('a closed submitted tab is recovered and recycled only after publication', async t => {
  const { prepareClosedSlot } = await import('./worktree-auto-land.ts')
  const { root, slot, finish, record } = await fixture(t)
  put(slot.path, 'code.ts', 'completed')
  await finish()
  const close = await prepareClosedSlot(root, account, { id: 'tab', runtime: 'codex', label: 'tab', cwd: slot.path, worktreeSlot: slot.slotId })
  await close()
  await processLandings(root)
  assert.equal(read(root, 'code.ts'), 'completed')
  assert.equal(record().state, 'idle')
  assert.equal(git(root, 'rev-list', '--count', 'HEAD'), '2')
})

test('paused teams cannot be released or published until their last approved step succeeds', async t => {
  const { AgentTeamStore } = await import('./agent-teams.ts')
  const { AgentTeamEngine } = await import('./agent-team-runner.ts')
  const { root } = await fixture(t, "if(!require('fs').existsSync('review.ts')) process.exit(1)")
  const engine = new AgentTeamEngine({
    store: new AgentTeamStore(path.join(DATA_DIR, 'approved-team')),
    broadcast: () => {},
    executeTurn: async ({ member, cwd }) => {
      assert.notEqual(cwd, root)
      put(cwd, member.id + '.ts', 'done')
      return { summary: 'done', outputTail: '' }
    },
  })
  const team = engine.createTeam(account, {
    mode: 'pipeline', name: 'Approved', isolateWorktree: false,
    members: ['edit', 'review'].map(id => ({ id, name: id, runtime: 'codex', permission: 'full', pauseAfter: id === 'edit' })),
  })
  const { runId, slotId } = await engine.startRun(account, team.id, { task: 'Example', workspacePath: root })
  await engine.waitForIdle(runId)
  assert.equal(engine.getRun(account, runId)?.state, 'waiting_approval')
  await processLandings(root)
  const lease = readPoolState(root).slots[slotId!].lease
  await assert.rejects(integrateWorktreeSlot(root, { slotId: slotId!, lease }, { account }))
  await assert.rejects(releaseWorktreeSlot(root, slotId!, { force: true, account, expectedLease: lease }))
  assert.equal(fs.existsSync(path.join(root, 'edit.ts')), false)
  await engine.resumeRun(account, runId)
  await engine.waitForIdle(runId)
  await processLandings(root)
  const run = engine.getRun(account, runId)
  assert.equal(run?.state, 'succeeded', run?.error)
  assert.equal(run?.landing?.phase, 'integrated')
  assert.equal(read(root, 'edit.ts'), 'done')
  assert.equal(read(root, 'review.ts'), 'done')
  assert.equal(readPoolState(root).slots[slotId!].state, 'idle')
})


test('other work can land during a local model repair and the patch is checked again on the new base', { timeout: 15_000 }, async t => {
  const { createServer } = await import('node:http')
  const { root, slot, finish, job, reserve } = await fixture(t)
  let signal!: () => void, release!: () => void
  const started = new Promise<void>(resolve => { signal = resolve })
  const go = new Promise<void>(resolve => { release = resolve })
  const requests: string[] = []
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    requests.push(raw)
    const messages = JSON.parse(raw).messages
    const data = JSON.parse(messages[1].content)
    signal()
    await go
    const content = JSON.stringify({ edits: [{ path: 'code.ts', before: data.files[0].content, after: 'both' }] })
    res.end(JSON.stringify({ choices: [{ message: { content } }] }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { release(); server.closeAllConnections(); server.close() })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const head = { url: `http://127.0.0.1:${address.port}/v1/chat/completions`, model: 'fixture' }
  const check = command(`const fs=require('fs')
    if (!fs.existsSync('view.ts') || !['both','primary'].includes(fs.readFileSync('code.ts','utf8'))) process.exit(1)`)
  fs.writeFileSync(policyFile, JSON.stringify({ [root]: { checks: [check], head } }))
  put(root, '.env', 'never-include')
  put(slot.path, 'code.ts', 'worker')
  put(root, 'code.ts', 'primary')
  git(root, 'commit', '-am', 'Main')
  await finish()
  const first = processLandings(root)
  await started
  const view = (await reserve('view')).slot!
  const writer = new SlotWriter(view.path, account, 'view', 'codex')
  assert.ok(writer.start({ build: false, deploy: false }))
  put(view.path, 'view.ts', 'independent')
  await writer.finish(true)
  const other = processLandings(root)
  try {
    for (let n = 0; n < 250 && jobFor(root, readPoolState(root).slots[view.slotId])?.phase !== 'integrated'; n++) {
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    assert.equal(read(root, 'view.ts'), 'independent')
    assert.equal(read(root, 'code.ts'), 'primary')
  } finally {
    release()
    await Promise.all([first, other])
  }
  await processLandings(root)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].includes('never-include'), false)
  assert.equal(job()?.phase, 'integrated', job()?.reason)
  assert.equal(job()?.checks, 1)
  assert.equal(read(root, 'code.ts'), 'both')
  assert.equal(read(root, 'view.ts'), 'independent')
})

test('failed verification on the base waits for a fix and a mutating check never passes', async t => {
  const { root, slot, finish, job } = await fixture(t, 'process.exit(1)', 'throw new Error("must not repair")')
  put(slot.path, 'code.ts', 'candidate')
  await finish()
  await processLandings(root)
  assert.equal(job()?.reason, 'baseline')
  assert.equal(job()?.repairs, 0)
  fs.writeFileSync(policyFile, JSON.stringify({ [root]: { checks: [command("require('fs').writeFileSync('code.ts','edited')")] } }))
  put(root, 'other.ts', 'fixed')
  git(root, 'add', 'other.ts')
  git(root, 'commit', '-m', 'Base fix')
  saveJob(root, { ...job()!, retryAt: 0 })
  await processLandings(root)
  assert.equal(job()?.reason, 'mutated')
  assert.equal(read(root, 'code.ts'), 'base\n')
})

test('an interrupted publication reconciles a proven ref once and preserves an ambiguous checkout', async t => {
  const { root, slot, finish, job } = await fixture(t)
  put(slot.path, 'code.ts', 'checked')
  await finish()
  await processLandings(root)
  const applied = job()!
  const original = git(root, 'rev-parse', 'HEAD')
  saveJob(root, { ...applied, phase: 'publishing', publication: { phase: 'ref' } })
  await processLandings(root)
  assert.equal(job()?.phase, 'integrated')
  assert.equal(git(root, 'rev-parse', 'HEAD'), original)
  saveJob(root, { ...applied, phase: 'publishing', publication: { phase: 'checkout', edited: 'unknown' } })
  put(root, 'code.ts', 'private edit')
  await processLandings(root)
  assert.equal(job()?.reason, 'recovery')
  assert.equal(read(root, 'code.ts'), 'private edit')
  assert.equal(git(root, 'rev-parse', 'HEAD'), original)
})


test('the ACP host queues the second turn until the first receipt lands and carries each execution choice', { timeout: 15_000 }, async t => {
  const { AgentSession } = await import('./agentAcp.ts')
  const { runWithAgentAccount } = await import('./agent-account-settings.ts')
  const { root, slot, job } = await fixture(t)
  const adapter = path.join(DATA_DIR, 'writer.mjs')
  fs.writeFileSync(adapter, `
    import {AgentSideConnection, ndJsonStream, PROTOCOL_VERSION} from ${JSON.stringify(import.meta.resolve('@agentclientprotocol/sdk'))}
    import {Readable, Writable} from 'node:stream'
    import fs from 'node:fs'
    new AgentSideConnection(() => ({
      initialize: async () => ({protocolVersion: PROTOCOL_VERSION, agentCapabilities: {}}),
      newSession: async () => ({sessionId: 'test-writer'}),
      prompt: async () => {
        fs.appendFileSync('code.ts', 'step\\n')
        return {stopReason:'end_turn'}
      },
    }), ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)))
  `)
  const session = await runWithAgentAccount(account, () => AgentSession.start('codex', { cmd: process.execPath, args: [adapter] }, slot.path))
  t.after(() => session.disposeAndWait())
  session.bindSchedules('tab')
  const settings = { model: '', permission: '', thinking: '', execution: { build: false, deploy: false } }
  session.prompt('first', 'first', [], [], settings)
  session.prompt('second', 'second', [], [], settings)
  const waitForSubmission = async () => {
    for (let i = 0; i < 200 && job()?.phase !== 'queued'; i++) await new Promise(resolve => setTimeout(resolve, 25))
    assert.equal(job()?.phase, 'queued')
    assert.equal(job()?.build, false)
  }
  await waitForSubmission()
  const id = job()?.id
  assert.equal(read(slot.path, 'code.ts'), 'base\nstep\n')
  assert.equal(read(root, 'code.ts'), 'base\n')
  await processLandings(root)
  await waitForSubmission()
  assert.notEqual(job()?.id, id)
  await processLandings(root)
  assert.equal(read(root, 'code.ts'), 'base\nstep\nstep\n')
})

test('a cross-file type break after clean Git replay must fail the combined TypeScript check', async t => {
  const { root, slot, finish, job } = await fixture(t)
  const compiler = path.resolve(import.meta.dirname, '../node_modules/typescript/bin/tsc')
  fs.writeFileSync(policyFile, JSON.stringify({ [root]: { checks: [[process.execPath, compiler, '--noEmit', '--skipLibCheck', '--strict', 'search.ts']] } }))
  put(root, 'code.ts', 'export interface Agent { sessionId: string }')
  git(root, 'commit', '-am', 'Rename field')
  put(slot.path, 'search.ts', "import type {Agent} from './code'\nexport const id = (a: Agent) => a.id")
  await finish()
  await processLandings(root)
  assert.equal(job()?.reason, 'checks')
  assert.equal(fs.existsSync(path.join(root, 'search.ts')), false)
  assert.ok(fs.existsSync(path.join(slot.path, 'search.ts')))
})

test('an unselected change shared with an upstream commit stops before ref movement', async t => {
  const { root, slot } = await fixture(t)
  put(slot.path, 'code.ts', 'left in slot')
  put(slot.path, 'selected.ts', 'selected')
  put(root, 'code.ts', 'upstream')
  git(root, 'commit', '-am', 'Upstream')
  const result = await integrateWorktreeSlot(root, { slotId: slot.slotId, files: ['selected.ts'], lease: slot.lease }, { account })
  assert.equal(result.conflict?.summary, 'unselected')
  assert.equal(fs.existsSync(path.join(root, 'selected.ts')), false)
  assert.equal(read(slot.path, 'code.ts'), 'left in slot')
})

test('joint team outputs pass one check as a group and never publish a failed prefix', async t => {
  const { submitTeam } = await import('./worktree-writer.ts')
  const { root } = await fixture(t, "if(!require('fs').existsSync('b.ts')) process.exit(1)")
  const run = 'run-group'
  const reserve = async (name: string) => {
    const result = await acquireWorktreeSlot(root, { mode: 'isolated', tabId: 'team-' + run + '-' + name }, { account, ownerKind: 'team', teamRun: run })
    put(result.cwd, name + '.ts', name)
    return result.slot!
  }
  const a = await reserve('a')
  const b = await reserve('b')
  assert.notEqual(a.path, b.path)
  await submitTeam(root, account, run, [a.slotId, b.slotId], 'codex')
  const owner = readPoolState(root).slots[a.slotId]
  await processLandings(root)
  assert.equal(jobFor(root, owner)?.checks, 1)
  assert.equal(read(root, 'a.ts'), 'a')
  assert.equal(read(root, 'b.ts'), 'b')
})

test('profile selection honors message build options and never dispatches deployment', async () => {
  const { checkPlan } = await import('./worktree-verification.ts')
  const profile = { profile: 'mew' as const, checks: [command('process.exit(0)')], build: command('build') }
  assert.equal(checkPlan(profile, ['.mew/docs/work/test.md'], false).checks.length, 2)
  const code = checkPlan(profile, ['server/code.ts'], false)
  assert.equal(code.checks.filter(args => args.includes('--noEmit')).length, 2)
  assert.equal(code.checks.some(args => args.includes('build')), false)
  assert.equal(code.checks.some(args => args.includes('deploy')), false)
  assert.deepEqual(checkPlan(profile, ['server/code.ts'], true).checks.at(-1), profile.build)
})

test('a repair that conflicts with a newer base escalates cleanly instead of waiting forever', async t => {
  const marker = path.join(DATA_DIR, 'repair-race')
  const { root, slot, finish, job } = await fixture(
    t,
    "if(require('fs').readFileSync('code.ts','utf8').trim() !== 'all-three') process.exit(2)",
    `const fs=require('fs'), mark=${JSON.stringify(marker)}
     const data=JSON.parse(fs.readFileSync(0,'utf8'))
     if (!fs.existsSync(mark)) {
       fs.writeFileSync(mark, '1')
       let n=0
       while(!fs.existsSync(mark+'.go') && n++<500) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10)
       console.log(JSON.stringify({edits:[{path:'code.ts',before:data.files[0].content,after:'first-merge\\n'}]}))
     } else {
       console.log(JSON.stringify({edits:[{path:'code.ts',before:data.files[0].content,after:'all-three\\n'}]}))
     }`,
  )
  put(slot.path, 'code.ts', 'worker\n')
  put(root, 'code.ts', 'main-1\n')
  git(root, 'commit', '-am', 'Main 1')
  await finish()
  const first = processLandings(root)
  for (let n = 0; n < 300 && !fs.existsSync(marker); n++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.ok(fs.existsSync(marker))
  put(root, 'code.ts', 'main-2\n')
  git(root, 'commit', '-am', 'Main 2')
  fs.writeFileSync(marker + '.go', 'ok')
  await first
  assert.equal(job()?.phase, 'queued')
  assert.equal(job()?.reason, 'stale')
  await processLandings(root)
  assert.equal(job()?.phase, 'integrated', job()?.reason)
  assert.equal(job()?.repairs, 2)
  assert.equal(read(root, 'code.ts'), 'all-three\n')
})

test('landFinishedSlots replans a stale verified job immediately without waiting for the sweep', async t => {
  const { landFinishedSlots } = await import('./worktree-auto-land.ts')
  const marker = path.join(DATA_DIR, 'replan-barrier')
  const { root, slot, finish, job } = await fixture(t, `
    const fs = require('node:fs'), mark = ${JSON.stringify(marker)}
    if (!fs.existsSync(mark)) {
      fs.writeFileSync(mark, 'ready')
      let n=0
      while(!fs.existsSync(mark+'.go') && n++<500) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10)
      if(n>=500) process.exit(1)
    }
  `)
  put(slot.path, 'code.ts', 'agent\n')
  await finish()
  const landing = landFinishedSlots(root)
  for (let n = 0; n < 300 && !fs.existsSync(marker); n++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.ok(fs.existsSync(marker))
  put(root, 'external.ts', 'external\n')
  git(root, 'add', 'external.ts')
  git(root, 'commit', '-m', 'External')
  fs.writeFileSync(marker + '.go', 'ok')
  await landing
  assert.equal(job()?.phase, 'integrated')
  assert.equal(read(root, 'code.ts'), 'agent\n')
  assert.equal(read(root, 'external.ts'), 'external\n')
})

test('cancelled verified teams become reclaimable while approval-paused teams stay protected', async t => {
  const { AgentTeamStore } = await import('./agent-teams.ts')
  const { AgentTeamEngine } = await import('./agent-team-runner.ts')
  const { root } = await fixture(t)
  const engine = new AgentTeamEngine({
    store: new AgentTeamStore(path.join(DATA_DIR, 'cancel-team')),
    broadcast: () => {},
    executeTurn: async ({ member, cwd }) => {
      put(cwd, member.id + '.ts', 'draft')
      return { summary: 'ok', outputTail: '' }
    },
  })
  const team = engine.createTeam(account, {
    mode: 'pipeline', name: 'Cancellable', isolateWorktree: true,
    members: ['edit', 'review'].map(id => ({ id, name: id, runtime: 'codex', permission: 'full', pauseAfter: id === 'edit' })),
  })
  const { runId, slotId } = await engine.startRun(account, team.id, { task: 'Draft', workspacePath: root })
  await engine.waitForIdle(runId)
  const pausedRecord = readPoolState(root).slots[slotId!]
  assert.equal(jobFor(root, pausedRecord)?.phase, 'writing')
  assert.equal(jobFor(root, pausedRecord)?.writerPid, 0)
  await processLandings(root)
  assert.equal(jobFor(root, pausedRecord)?.phase, 'writing')
  await assert.rejects(releaseWorktreeSlot(root, slotId!, { force: true, account, expectedLease: pausedRecord.lease }))
  engine.cancelRun(account, runId)
  assert.equal(jobFor(root, pausedRecord)?.phase, 'interrupted')
  const released = await releaseWorktreeSlot(root, slotId!, { force: true, account, expectedLease: pausedRecord.lease })
  assert.equal(released.released, true)
  assert.equal(readPoolState(root).slots[slotId!].state, 'idle')
})

test('non-recovery attention jobs can be exported or discarded with a lease while recovery jobs stay locked', async t => {
  const { root, slot, finish, job, record } = await fixture(t, 'process.exit(1)')
  put(slot.path, 'code.ts', 'broken\n')
  await finish()
  fs.writeFileSync(policyFile, JSON.stringify({ [root]: { checks: [command("if(require('fs').readFileSync('code.ts','utf8').includes('broken')) process.exit(1)")] } }))
  await processLandings(root)
  assert.equal(job()?.phase, 'attention')
  const jobId = job()!.id
  const exported = await publishWorktreeSlotBranch(root, slot.slotId, 'work/keep-attention', { account, lease: slot.lease })
  assert.equal(exported.branch, 'work/keep-attention')
  assert.equal(git(root, 'show', 'work/keep-attention:code.ts'), 'broken')

  // Ambiguous partial publication remains locked even for force release and branch export.
  const current = job()!
  saveJob(root, { ...current, publication: { phase: 'checkout', edited: 'unknown' }, reason: 'recovery' })
  await assert.rejects(publishWorktreeSlotBranch(root, slot.slotId, 'work/blocked', { account, lease: slot.lease }))
  await assert.rejects(releaseWorktreeSlot(root, slot.slotId, { force: true, account, expectedLease: slot.lease }))

  // Restoring non-recovery attention allows explicit force release and cleans up landing refs.
  saveJob(root, { ...current, publication: undefined })
  await assert.rejects(releaseWorktreeSlot(root, slot.slotId, { force: false, account, expectedLease: slot.lease }))
  const released = await releaseWorktreeSlot(root, slot.slotId, { force: true, account, expectedLease: slot.lease })
  assert.equal(released.released, true)
  assert.equal(record().state, 'idle')
  assert.equal(git(root, 'for-each-ref', `refs/mew/landing/${jobId}`), '')
})

