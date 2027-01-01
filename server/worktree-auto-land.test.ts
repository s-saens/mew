import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const { upsertUser } = await import('./auth.ts')
const { DATA_DIR } = await import('./dataDir.ts')
const { createPrivateIpcServer, ipcEndpoint, listenPrivateIpc } = await import('./platform/ipc.ts')
const { acquireWorktreeSlot, inspectWorktreePool, readPoolState, writePoolState, withRepoLock } = await import('./git-worktree-pool.ts')
const { AgentTeamEngine } = await import('./agent-team-runner.ts')
const { AgentTeamStore } = await import('./agent-teams.ts')
const { saveAgentTabs } = await import('./agent-tab-state.ts')
const { stopWorktreePoolWatchers } = await import('./worktree-pool-watcher.ts')
const { landFinishedSlots, startWorktreeAutoLand } = await import('./worktree-auto-land.ts')

for (const name of Object.keys(process.env)) if (/^GIT_(AUTHOR|COMMITTER)_/.test(name)) delete process.env[name]
const EMAIL = 'owner@example.test'
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const write = (root: string, file: string, text: string) => fs.writeFileSync(path.join(root, file), text)

/** Stands in for the detached process that runs one tab's agent. */
async function fakeHost(t: test.TestContext, tab: string, cwd: string, card: { busy?: boolean; outcome?: string | null }) {
  const dir = path.join(DATA_DIR, 'agent')
  const digest = crypto.createHash('sha256').update(`${cwd}\0codex\0${tab}`).digest('hex').slice(0, 24)
  const commands: Array<{ type: string; text?: string }> = []
  const server = createPrivateIpcServer(ipcEndpoint(path.join(dir, `codex-${digest}.sock`)), dir, socket => {
    socket.on('error', () => {})
    socket.write(`${JSON.stringify({ type: 'hello', runtime: 'codex', tab, cwd, history: true, workDetails: true })}\n`)
    socket.setEncoding('utf8').on('data', chunk => {
      for (const line of String(chunk).split('\n').filter(Boolean)) {
        const message = JSON.parse(line)
        if (message.type === 'subscribe' && message.card) {
          socket.write(`${JSON.stringify({ type: 'card', card: { sessionId: 's', busy: false, awaitingApproval: false, backgroundTasks: 0, question: 'q', answer: 'a', outcome: 'done', ...card } })}\n`)
        }
        if (message.type === 'command') commands.push(message.command)
      }
    })
  })
  await listenPrivateIpc(server, ipcEndpoint(path.join(dir, `codex-${digest}.sock`)))
  t.after(() => server.close())
  return { commands, card }
}

async function fixture(t: test.TestContext) {
  upsertUser(EMAIL, { hash: '', role: 'owner', mustChangePassword: false, createdAt: Date.now(), passwordChangedAt: 0 })
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-auto-land-')))
  t.after(() => { stopWorktreePoolWatchers(repo); fs.rmSync(repo, { recursive: true, force: true }) })
  git(repo, 'init', '-b', 'main')
  git(repo, 'config', 'user.name', 'Mew Test')
  git(repo, 'config', 'user.email', 'mew@example.test')
  write(repo, '.gitignore', '/.worktrees/\n')
  write(repo, 'a.txt', 'a\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-m', 'Initial')
  const open = async (id: string, extra: object = {}) => {
    const slot = (await acquireWorktreeSlot(repo, { mode: 'isolated', tabId: id }, { account: EMAIL })).slot!
    return { slot, tab: { id, label: id, runtime: 'codex', cwd: slot.path, worktreeSlot: slot.slotId, ...extra } }
  }
  const stateOf = async (slotId: string) => (await inspectWorktreePool(repo)).slots.find(slot => slot.slotId === slotId)!
  return { repo, open, stateOf }
}

test('simultaneous writers land once each alongside a dirty primary checkout', async t => {
  const { repo, open } = await fixture(t)
  write(repo, 'a.txt', 'local edit\n')
  const sessions = await Promise.all(['first', 'second', 'third'].map(id => open(id, { title: id })))
  assert.equal(new Set(sessions.map(item => item.slot.path)).size, 3)
  await saveAgentTabs(EMAIL, repo, { tabs: sessions.map(item => item.tab), activeId: 'first' })
  for (const { tab, slot } of sessions) {
    assert.equal(fs.readFileSync(path.join(slot.path, 'a.txt'), 'utf8'), 'a\n')
    await fakeHost(t, tab.id, slot.path, {})
    write(slot.path, tab.id + '.txt', tab.id)
  }
  await Promise.all(sessions.map(item => landFinishedSlots(item.slot.path)))
  assert.equal(git(repo, 'rev-list', '--count', 'HEAD'), '4')
  assert.equal(git(repo, 'status', '--porcelain'), 'M a.txt')
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'local edit\n')
  for (const { tab } of sessions) assert.equal(git(repo, 'show', 'HEAD:' + tab.id + '.txt'), tab.id)
})

test('a finished turn lands under the session title, while a running one is left alone', async t => {
  const { repo, open, stateOf } = await fixture(t)
  const { slot, tab } = await open('one', { title: 'Tidy the parser' })
  await saveAgentTabs(EMAIL, repo, { tabs: [tab], activeId: 'one' })
  const host = await fakeHost(t, 'one', slot.path, { busy: true, outcome: null })
  write(slot.path, 'a.txt', 'agent\n')

  await landFinishedSlots(repo)
  assert.equal(git(repo, 'log', '--format=%s'), 'Initial')
  Object.assign(host.card, { busy: false, outcome: 'cancelled' })
  await landFinishedSlots(repo)
  assert.equal(git(repo, 'log', '--format=%s'), 'Initial', 'a cancelled turn is not finished work')

  // The agent's notice is what starts a landing, with no browser involved.
  host.card.outcome = 'done'
  const landing = startWorktreeAutoLand()
  t.after(landing.close)
  landing.onAgentNotice(repo)
  landing.onAgentNotice(slot.path)
  for (let i = 0; i < 100 && git(repo, 'log', '-1', '--format=%s') === 'Initial'; i++) await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(git(repo, 'log', '-1', '--format=%s'), 'Tidy the parser')
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'agent\n')
  await landFinishedSlots(repo)
  assert.equal((await stateOf(slot.slotId)).state, 'in_use', 'the open session keeps its slot')
  assert.deepEqual(host.commands, [])
})

test('a conflict is handed to the agent once per repair turn', async t => {
  const { repo, open } = await fixture(t)
  const { slot, tab } = await open('two')
  await saveAgentTabs(EMAIL, repo, { tabs: [tab], activeId: 'two' })
  const host = await fakeHost(t, 'two', slot.path, {})
  write(slot.path, 'a.txt', 'agent\n')
  write(repo, 'a.txt', 'main\n')
  git(repo, 'commit', '-am', 'Main')
  await landFinishedSlots(repo)
  for (let i = 0; i < 40 && host.commands.length === 0; i++) await new Promise(resolve => setTimeout(resolve, 25))
  assert.equal(host.commands.length, 1)
  assert.equal(host.commands[0].type, 'prompt')
  assert.match(host.commands[0].text!, /git rebase main/)
})

test('an old team slot with a committed stage stays reserved until approval', async t => {
  const { repo, stateOf } = await fixture(t)
  const engine = new AgentTeamEngine({
    store: new AgentTeamStore(path.join(DATA_DIR, 'approval-test')),
    broadcast: () => {},
    executeTurn: async ({ cwd, member }) => {
      if (member.id === 'edit') {
        assert.notEqual(cwd, repo)
        write(cwd, 'a.txt', 'draft\n')
        git(cwd, 'commit', '-am', 'Intermediate')
      } else assert.equal(git(cwd, 'log', '-1', '--format=%s'), 'Intermediate')
      return { summary: 'ok', outputTail: '' }
    },
  })
  const team = engine.createTeam(EMAIL, {
    name: 'Approval', mode: 'pipeline', isolateWorktree: true, members: [
      { id: 'edit', name: 'Edit', runtime: 'codex', modelId: '', role: 'Edit', permission: 'full', pauseAfter: true },
      { id: 'review', name: 'Review', runtime: 'codex', modelId: '', role: 'Review', permission: 'read-only' },
    ],
  })
  const { runId, slotId } = await engine.startRun(EMAIL, team.id, { workspacePath: repo, task: 'Edit' })
  await engine.waitForIdle(runId)
  assert.equal(engine.getRun(EMAIL, runId)?.state, 'waiting_approval')
  const state = readPoolState(repo)
  state.slots[slotId!].acquiredAt = Date.now() - 11 * 60_000
  writePoolState(repo, state)
  await landFinishedSlots(repo)
  assert.equal(git(repo, 'log', '-1', '--format=%s'), 'Initial')
  assert.equal((await stateOf(slotId!)).state, 'in_use')
  await engine.resumeRun(EMAIL, runId)
  await engine.waitForIdle(runId)
  assert.equal(engine.getRun(EMAIL, runId)?.state, 'succeeded')
})

test('a slot reserved after a queued publication starts from its new tip', async t => {
  const { repo, open } = await fixture(t)
  let reservation!: ReturnType<typeof open>
  await withRepoLock(repo, async () => {
    reservation = open('next')
    await new Promise(resolve => setTimeout(resolve, 100))
    write(repo, 'a.txt', 'new\n')
    git(repo, 'commit', '-am', 'New base')
  })
  assert.equal((await reservation).slot.baseCommit, git(repo, 'rev-parse', 'HEAD'))
})

test('closing a tab lands finished work and frees the slot, but keeps interrupted work', async t => {
  const { repo, open, stateOf } = await fixture(t)
  const done = await open('done'), half = await open('half')
  await saveAgentTabs(EMAIL, repo, { tabs: [done.tab, half.tab], activeId: 'done' })
  await fakeHost(t, 'done', done.slot.path, {})
  await fakeHost(t, 'half', half.slot.path, { busy: true, outcome: null })
  write(done.slot.path, 'a.txt', 'done\n')
  write(half.slot.path, 'half.txt', 'half\n')
  await saveAgentTabs(EMAIL, repo, { tabs: [], activeId: null })
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'done\n')
  assert.equal((await stateOf(done.slot.slotId)).state, 'idle')
  assert.equal(fs.existsSync(path.join(repo, 'half.txt')), false)
  assert.deepEqual((await stateOf(half.slot.slotId)).changedFiles, ['half.txt'])
})

test('a reopened session gets its slot back, but not one that another session uses', async t => {
  const { repo, open, stateOf } = await fixture(t)
  const { slot, tab } = await open('old')
  await saveAgentTabs(EMAIL, repo, { tabs: [tab], activeId: 'old' })
  await saveAgentTabs(EMAIL, repo, { tabs: [], activeId: null })
  assert.equal((await stateOf(slot.slotId)).state, 'idle')
  const reopened = { ...tab, id: 'new' }
  await saveAgentTabs(EMAIL, repo, { tabs: [reopened], activeId: 'new' })
  assert.deepEqual([(await stateOf(slot.slotId)).state, (await stateOf(slot.slotId)).ownerTabId], ['in_use', 'new'])
  await saveAgentTabs(EMAIL, repo, { tabs: [reopened, { ...tab, id: 'third' }], activeId: 'new' })
  assert.equal((await stateOf(slot.slotId)).ownerTabId, 'new')

  // Its finished work lands like before.
  await fakeHost(t, 'new', slot.path, {})
  write(slot.path, 'a.txt', 'reopened\n')
  await landFinishedSlots(repo)
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), 'reopened\n')
})
