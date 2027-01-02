import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { acquireWorktreeSlot, inspectWorktreePool, withRepoLock } from './git-worktree-pool.ts'
import { landingRepairBranch } from '../shared/landing-repair.ts'
import { slotSessionState } from './worktree-auto-land.ts'
import { markLikelyConflicts } from './worktree-overlap.ts'
import { autoLandWorktreeSlot, incomingNotice, markWorktreeSlotUnfinished, syncSlotForPrompt } from './worktree-slot-landing.ts'

// Identity or editor exported by the shell would win over the fixture's own configuration.
for (const name of Object.keys(process.env)) if (/^GIT_(AUTHOR|COMMITTER)_/.test(name)) delete process.env[name]
delete process.env.GIT_EDITOR

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}
const write = (root: string, file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  fs.writeFileSync(path.join(root, file), text)
}
const read = (root: string, file: string) => fs.readFileSync(path.join(root, file), 'utf8')
const status = (root: string) => execFileSync('git', ['-C', root, 'status', '--porcelain'], { encoding: 'utf8' }).split('\n').filter(Boolean)
const numbered = (changes: Record<number, string> = {}) => Array.from({ length: 20 }, (_, i) => changes[i + 1] ?? `line ${i + 1}`).join('\n') + '\n'

async function fixture(t: test.TestContext) {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-land-test-')))
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }))
  git(repo, 'init', '-b', 'main')
  git(repo, 'config', 'user.name', 'Mew Test')
  git(repo, 'config', 'user.email', 'mew@example.test')
  write(repo, '.gitignore', '/.worktrees/\n.env\n')
  write(repo, 'shared.txt', numbered())
  write(repo, 'other.txt', 'other\n')
  write(repo, 'gone.txt', 'gone\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-m', 'Initial')
  const slot = async (tabId: string) => (await acquireWorktreeSlot(repo, { mode: 'isolated', tabId })).slot!
  const blockedOf = async (slotId: string) => (await inspectWorktreePool(repo)).slots.find(item => item.slotId === slotId)?.blocked
  return { repo, slot, blockedOf }
}

test('finished work lands beside uncommitted main edits, and the slot continues on the new main', async t => {
  const { repo, slot } = await fixture(t)
  const { path: dir, slotId } = await slot('a')
  // Main moves on and holds uncommitted work, including in the file the agent also changes.
  write(repo, 'main.txt', 'main\n')
  git(repo, 'add', 'main.txt'); git(repo, 'commit', '-m', 'Main moved')
  write(repo, 'shared.txt', numbered({ 2: 'mine, uncommitted' }))
  write(repo, 'other.txt', 'staged\n'); git(repo, 'add', 'other.txt')
  write(repo, 'draft.txt', 'draft\n')

  write(dir, 'shared.txt', numbered({ 18: 'agent' }))
  git(dir, 'commit', '-am', 'Agent commit', '--author', 'Agent <agent@example.test>')
  write(dir, '한글 파일.txt', 'new\n')
  fs.rmSync(path.join(dir, 'gone.txt'))
  write(dir, 'debug.log', 'noise\n')

  const result = await autoLandWorktreeSlot(repo, slotId, { finished: true, message: 'Session title' })
  assert.equal(result.status, 'landed')
  assert.equal(git(repo, 'log', '--format=%s|%an', '-3'), 'Session title|Mew Test\nAgent commit|Agent\nMain moved|Mew Test')
  assert.equal(git(repo, 'symbolic-ref', '--short', 'HEAD'), 'main')
  assert.equal(git(repo, 'show', 'HEAD:shared.txt') + '\n', numbered({ 18: 'agent' }), 'the uncommitted edit is not committed')
  assert.equal(read(repo, 'shared.txt'), numbered({ 2: 'mine, uncommitted', 18: 'agent' }))
  assert.equal(fs.existsSync(path.join(repo, 'gone.txt')), false)
  assert.equal(read(repo, '한글 파일.txt'), 'new\n')
  assert.deepEqual(status(repo), ['M  other.txt', ' M shared.txt', '?? draft.txt'])

  // The slot follows main and keeps only its temporary file.
  assert.equal(git(dir, 'rev-parse', 'HEAD'), git(repo, 'rev-parse', 'HEAD'))
  assert.deepEqual(status(dir), ['?? debug.log'])
  assert.equal((await autoLandWorktreeSlot(repo, slotId, { finished: true })).status, 'clean')
  write(dir, 'main.txt', 'second turn\n')
  assert.equal((await autoLandWorktreeSlot(repo, slotId, { finished: true })).status, 'landed')
  assert.equal(read(repo, 'main.txt'), 'second turn\n')
})

test('two sessions changing different parts of one file both land', async t => {
  const { repo, slot } = await fixture(t)
  const [a, b] = [await slot('a'), await slot('b')]
  write(a.path, 'shared.txt', numbered({ 1: 'from a' }))
  write(b.path, 'shared.txt', numbered({ 20: 'from b' }))
  assert.equal((await autoLandWorktreeSlot(repo, a.slotId, { finished: true })).status, 'landed')
  assert.equal((await autoLandWorktreeSlot(repo, b.slotId, { finished: true })).status, 'landed')
  assert.equal(read(repo, 'shared.txt'), numbered({ 1: 'from a', 20: 'from b' }))
  assert.deepEqual(status(repo), [])
})

test('work that clashes with uncommitted main edits waits untouched, then lands by itself', async t => {
  const { repo, slot, blockedOf } = await fixture(t)
  const { path: dir, slotId } = await slot('a')
  write(dir, 'shared.txt', numbered({ 5: 'agent' }))
  write(dir, 'added.txt', 'added\n')
  write(repo, 'shared.txt', numbered({ 5: 'mine' }))
  const head = git(repo, 'rev-parse', 'HEAD')

  const blocked = await autoLandWorktreeSlot(repo, slotId, { finished: true, canRepair: true })
  assert.deepEqual(blocked, { status: 'blocked', block: { reason: 'main_changes', files: ['shared.txt'] } }, 'an agent cannot repair edits it does not see')
  assert.equal(git(repo, 'rev-parse', 'HEAD'), head)
  assert.deepEqual(status(repo), [' M shared.txt'])
  assert.deepEqual(status(dir), [' M shared.txt', '?? added.txt'])
  assert.deepEqual(await blockedOf(slotId), { reason: 'main_changes', files: ['shared.txt'] })

  // Staged edits may be a commit in progress, even where they would merge.
  write(repo, 'shared.txt', numbered({ 15: 'mine' }))
  git(repo, 'add', 'shared.txt')
  assert.equal((await autoLandWorktreeSlot(repo, slotId, { finished: false })).status, 'blocked')
  assert.deepEqual(status(repo), ['M  shared.txt'])

  git(repo, 'commit', '-m', 'Mine')
  assert.equal((await autoLandWorktreeSlot(repo, slotId, { finished: false })).status, 'landed', 'blocked work counts as finished after its agent is gone')
  assert.equal(read(repo, 'shared.txt'), numbered({ 5: 'agent', 15: 'mine' }))
  assert.equal(await blockedOf(slotId), undefined)
})

test('a conflict with committed work asks the agent, and its rebase lands', async t => {
  const { repo, slot } = await fixture(t)
  const { path: dir, slotId } = await slot('a')
  write(dir, 'shared.txt', numbered({ 5: 'agent' }))
  write(repo, 'shared.txt', numbered({ 5: 'main' }))
  git(repo, 'commit', '-am', 'Main change')

  const land = () => autoLandWorktreeSlot(repo, slotId, { finished: true, canRepair: true })
  const first = await land()
  assert.ok(first.status === 'blocked' && first.block.reason === 'conflict')
  assert.match(first.repairPrompt!, /- shared\.txt[\s\S]*git rebase main/)
  assert.equal(landingRepairBranch(first.repairPrompt!), 'main')
  assert.equal(landingRepairBranch('Your finished work conflicts with newer commits on purpose?'), null)
  assert.deepEqual(status(dir), [' M shared.txt'], 'the slot keeps the work as it was')
  assert.ok((await land() as { repairPrompt?: string }).repairPrompt)
  assert.equal((await land() as { repairPrompt?: string }).repairPrompt, undefined, 'repair turns are limited')

  git(dir, 'commit', '-am', 'Agent work')
  assert.throws(() => git(dir, 'rebase', 'main'))
  assert.equal((await land()).status, 'blocked', 'a half-finished rebase does not land')
  write(dir, 'shared.txt', numbered({ 5: 'main and agent' }))
  git(dir, 'add', '.')
  git(dir, '-c', 'core.editor=true', 'rebase', '--continue')
  assert.equal((await land()).status, 'landed')
  assert.equal(read(repo, 'shared.txt'), numbered({ 5: 'main and agent' }))
  assert.equal(git(repo, 'log', '--format=%s', '-2'), 'Agent work\nMain change')
})

test('unfinished work, other branches, and commits already on main are left alone', async t => {
  const { repo, slot } = await fixture(t)
  const { path: dir, slotId } = await slot('a')
  write(dir, 'other.txt', 'half\n')
  assert.equal((await autoLandWorktreeSlot(repo, slotId, { finished: false })).status, 'unfinished')

  git(repo, 'switch', '-c', 'feature')
  assert.equal((await autoLandWorktreeSlot(repo, slotId, { finished: true })).status, 'blocked')
  assert.equal(git(repo, 'log', '--format=%s'), 'Initial')
  await markWorktreeSlotUnfinished(repo, slotId)
  git(repo, 'switch', 'main')
  assert.equal((await autoLandWorktreeSlot(repo, slotId, { finished: false })).status, 'unfinished', 'a stopped turn takes the approval back')

  // Someone already applied the same change: nothing is committed twice.
  git(dir, 'commit', '-am', 'Same')
  write(repo, 'main.txt', 'main\n'); git(repo, 'add', '.'); git(repo, 'commit', '-m', 'Main')
  write(repo, 'other.txt', 'half\n'); git(repo, 'commit', '-am', 'Same by hand')
  assert.equal((await autoLandWorktreeSlot(repo, slotId, { finished: false })).status, 'clean')
  assert.equal(git(repo, 'log', '--format=%s', '-1'), 'Same by hand')
  assert.equal((await inspectWorktreePool(repo)).slots[0].aheadCommits, 0)
})

test('only a completed turn counts as finished', () => {
  const card = { sessionId: 's', busy: false, awaitingApproval: false, backgroundTasks: 0, question: 'q', answer: 'a', outcome: 'done' as const }
  assert.equal(slotSessionState(card), 'finished')
  assert.equal(slotSessionState({ ...card, busy: true, outcome: null }), 'active')
  assert.equal(slotSessionState({ ...card, awaitingApproval: true }), 'active')
  assert.equal(slotSessionState({ ...card, backgroundTasks: 1 }), 'active')
  assert.equal(slotSessionState({ ...card, outcome: 'cancelled' }), 'stopped')
  assert.equal(slotSessionState({ ...card, outcome: 'failed' }), 'stopped')
  assert.equal(slotSessionState(null), 'active')
})

test('a waiting session is current before its next prompt and hears once what others changed', async t => {
  const { repo, slot } = await fixture(t)
  const idle = await slot('idle'), working = await slot('working')
  write(working.path, 'shared.txt', numbered({ 3: 'unfinished' }))
  const base = git(repo, 'rev-parse', 'HEAD')
  write(repo, 'other.txt', 'landed by someone else\n')
  git(repo, 'commit', '-am', 'Other work')

  assert.deepEqual(await syncSlotForPrompt(idle.path, { takeNotice: false }), [], 'a slash command leaves the notice for later')
  assert.equal(read(idle.path, 'other.txt'), 'landed by someone else\n')
  assert.deepEqual(await syncSlotForPrompt(idle.path), ['other.txt'])
  assert.deepEqual(await syncSlotForPrompt(idle.path), [])

  assert.deepEqual(await syncSlotForPrompt(working.path), [])
  assert.equal(git(working.path, 'rev-parse', 'HEAD'), base, 'unfinished work keeps its base')
  assert.equal(read(working.path, 'shared.txt'), numbered({ 3: 'unfinished' }))

  // Its own landing reports the other work it was combined with, never its own files.
  await autoLandWorktreeSlot(repo, working.slotId, { finished: true })
  assert.deepEqual(await syncSlotForPrompt(working.path), ['other.txt'])
  assert.deepEqual(await syncSlotForPrompt(repo), [], 'the primary checkout is not a slot')
  assert.match(incomingNotice(Array.from({ length: 23 }, (_, i) => `f${i}`)), /f19 and 3 more$/)
})

test('a prompt does not wait for a long landing, and its slot is not changed afterwards', async t => {
  const { repo, slot } = await fixture(t)
  const { path: dir } = await slot('a')
  const base = git(dir, 'rev-parse', 'HEAD')
  write(repo, 'other.txt', 'new\n')
  git(repo, 'commit', '-am', 'Other work')
  let finish!: () => void
  const landing = withRepoLock(repo, () => new Promise<void>(resolve => { finish = resolve }))
  assert.deepEqual(await syncSlotForPrompt(dir, { waitMs: 50 }), [])
  finish()
  await landing
  await withRepoLock(repo, async () => {})
  assert.equal(git(dir, 'rev-parse', 'HEAD'), base)
})

test('only edits that would not merge are marked as conflicts, without touching a checkout', async t => {
  const { repo, slot } = await fixture(t)
  const a = await slot('a'), b = await slot('b'), c = await slot('c')
  write(a.path, 'shared.txt', numbered({ 2: 'a' }))
  write(b.path, 'shared.txt', numbered({ 2: 'b' }))
  git(b.path, 'commit', '-am', 'Committed in the slot')
  write(c.path, 'shared.txt', numbered({ 18: 'c' }))
  const conflictsOf = async (slotId: string) => {
    const found = (await markLikelyConflicts(await inspectWorktreePool(repo))).slots.find(item => item.slotId === slotId)!
    return found.overlappingSlots.filter(item => item.conflicts).map(item => [item.slotId, ...item.conflicts!])
  }
  assert.deepEqual(await conflictsOf(a.slotId), [[b.slotId, 'shared.txt']])
  assert.deepEqual(await conflictsOf(b.slotId), [[a.slotId, 'shared.txt']])
  assert.deepEqual(await conflictsOf(c.slotId), [], 'independent edits of the same file are fine')
  assert.deepEqual(status(a.path), [' M shared.txt'])

  write(a.path, 'shared.txt', numbered({ 10: 'a moved elsewhere' }))
  assert.deepEqual(await conflictsOf(a.slotId), [], 'a later edit is checked again')
  write(repo, 'shared.txt', numbered({ 18: 'user' }))
  assert.deepEqual(await conflictsOf(c.slotId), [['main', 'shared.txt']])
})
