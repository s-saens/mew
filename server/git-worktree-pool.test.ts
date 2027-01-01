import './test-isolated-data.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { once } from 'node:events'
import express from 'express'
import { WebSocket } from 'ws'
import { AgentSession } from './agentAcp.ts'
import { runtimeNodePath } from './agentRuntimes.ts'
import { createApiApp } from './api.ts'
import { policyFile } from './worktree-landing-store.ts'
import { createSession, upsertUser } from './auth.ts'
import { attachAuthContext, resolveAuth } from './reqAuth.ts'
import { attachPresenceWebSocket } from './presence.ts'
import { WORKSPACE_ROOT, setWorkspaceRoot } from './paths.ts'
import { writeActiveWorkspace } from './userUiState.ts'
import { stopWorktreePoolWatchers } from './worktree-pool-watcher.ts'
import {
  acquireWorktreeSlot,
  buildSharedExplorationBrief,
  classifyRiskySlotFile,
  classifySlotFailure,
  formatDiffReviewPrompt,
  inspectWorktreePool,
  integrateWorktreeSlot,
  isManagedWorktreeSlotPath,
  pruneIdleWorktreeSlots,
  pruneUnusedSlots,
  publishWorktreeSlotBranch,
  readPoolState,
  readWorktreeSlotDiff,
  recycleCleanSlotForTab,
  releaseWorktreeSlot,
  slotRuntimeEnvForCwd,
  warmWorktreePool,
  WorktreePoolError,
  writePoolState,
} from './git-worktree-pool.ts'

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_EDITOR: 'true' },
  }).trim()
}

function createFixtureRepo(t: test.TestContext, options: { withGitignore?: boolean; withDeps?: boolean } = {}): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-wt-pool-')))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  git(dir, 'init', '-b', 'main')
  git(dir, 'config', 'user.name', 'Mew Test')
  git(dir, 'config', 'user.email', 'mew@example.test')
  const ignoreLines = ['node_modules/', '.env', '.env.local']
  if (options.withGitignore !== false) ignoreLines.push('/.worktrees/')
  fs.writeFileSync(path.join(dir, '.gitignore'), `${ignoreLines.join('\n')}\n`)
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'fixture', version: '1.0.0' }, null, 2) + '\n')
  fs.writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({ name: 'fixture', lockfileVersion: 3 }, null, 2) + '\n')
  fs.writeFileSync(path.join(dir, 'src', 'alpha.ts'), 'export function alpha() { return 1 }\n')
  fs.writeFileSync(path.join(dir, 'src', 'beta.ts'), 'export function beta() { return 2 }\n')
  fs.writeFileSync(path.join(dir, 'src', 'shared.ts'), 'export const VERSION = 1\nexport const NAME = "mew"\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-m', 'Initial commit')

  fs.writeFileSync(path.join(dir, '.env'), 'API_MODE=local\n')
  if (options.withDeps !== false) {
    fs.mkdirSync(path.join(dir, 'node_modules', 'demo-pkg'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'node_modules', 'demo-pkg', 'index.js'), 'module.exports = { ok: true }\n')
  }
  return dir
}

test('lazy isolation skips worktree when main is idle, isolates when busy, and reuses warm slots cleanly', async t => {
  const repo = createFixtureRepo(t)

  // Lazy mode on idle main: 0 worktrees created.
  const lazy = await acquireWorktreeSlot(repo, { mode: 'lazy', mainBusy: false })
  assert.equal(lazy.isolated, false)
  assert.equal(lazy.reason, 'main_available')
  assert.equal(lazy.cwd, repo)

  // Lazy mode when main is busy: acquires isolated detached-HEAD slot.
  const first = await acquireWorktreeSlot(repo, { mode: 'lazy', mainBusy: true, tabId: 'tab-1' }, { account: 'owner@test' })
  assert.equal(first.isolated, true)
  assert.equal(first.reason, 'main_busy')
  assert.ok(first.slot)
  assert.equal(first.slot.slotId, 'slot-1')
  assert.equal(first.slot.portOffset, 1)
  assert.equal(first.slot.dirty, false)
  assert.ok(first.slot.bootstrapLinked.includes('.env'))
  assert.ok(first.slot.bootstrapLinked.includes('node_modules'))
  assert.ok(['reflink', 'symlink'].includes(first.slot.bootstrapStrategy))

  // Slot is detached HEAD (zero extra local branches created).
  assert.deepEqual(git(repo, 'branch', '--format=%(refname:short)').split('\n'), ['main'])
  assert.equal(fs.readFileSync(path.join(first.cwd, '.env'), 'utf8'), 'API_MODE=local\n')
  assert.equal(fs.existsSync(path.join(first.cwd, 'node_modules', 'demo-pkg', 'index.js')), true)

  // Runtime env isolation for slot cwd.
  const env = slotRuntimeEnvForCwd(first.cwd)
  assert.equal(env.MEW_WORKTREE_SLOT, 'slot-1')
  assert.equal(env.MEW_WORKTREE_SLOT_INDEX, '1')
  assert.equal(env.MEW_PORT_OFFSET, '1')
  assert.equal(env.MEW_TEST_DB_SCHEMA, 'mew_slot_1')
  assert.equal(env.MEW_WORKTREE_PRIMARY, repo)
  assert.equal(isManagedWorktreeSlotPath(first.cwd, repo)?.slotId, 'slot-1')
  assert.equal(isManagedWorktreeSlotPath(repo, repo), null)

  // Calling from inside a linked slot still resolves the primary checkout (no nested .worktrees).
  const second = await acquireWorktreeSlot(first.cwd, { mode: 'isolated', tabId: 'tab-2' })
  assert.equal(second.slot?.slotId, 'slot-2')
  assert.ok(second.cwd.startsWith(path.join(repo, '.worktrees', '_pool')))

  // Clean release returns slot-1 to idle warm pool without harming primary node_modules.
  await releaseWorktreeSlot(repo, 'slot-1')
  assert.equal(fs.existsSync(path.join(repo, 'node_modules', 'demo-pkg', 'index.js')), true)

  // Re-acquiring slot-1 hits warm-reuse with preserved deps.
  const reused = await acquireWorktreeSlot(repo, { mode: 'isolated', tabId: 'tab-3' })
  assert.equal(reused.slot?.slotId, 'slot-1')
  assert.equal(reused.slot?.bootstrapStrategy, 'warm-reuse')

  // Clean tab auto-recycle returns untouched slot, while dirty slot is preserved.
  fs.writeFileSync(path.join(second.cwd, 'src', 'beta.ts'), 'export function beta() { return 22 }\n')
  assert.equal(await recycleCleanSlotForTab(repo, 'tab-3'), true)
  assert.equal(await recycleCleanSlotForTab(repo, 'tab-2'), false)
  assert.equal(fs.readFileSync(path.join(second.cwd, 'src', 'beta.ts'), 'utf8'), 'export function beta() { return 22 }\n')
})

test('gitignore gate blocks creation unless protected or explicitly enabled', async t => {
  const repo = createFixtureRepo(t, { withGitignore: false })
  await assert.rejects(
    () => acquireWorktreeSlot(repo, { mode: 'isolated' }),
    (err: unknown) => err instanceof WorktreePoolError && err.status === 409,
  )
  const acquired = await acquireWorktreeSlot(repo, { mode: 'isolated', ensureGitignore: true })
  assert.equal(acquired.isolated, true)
  assert.match(fs.readFileSync(path.join(repo, '.gitignore'), 'utf8'), /\/\.worktrees\//)
})

test('touch-zone overlap detection, local merge train, verification gate, conflict repair, and on-demand branch publish', async t => {
  const repo = createFixtureRepo(t)
  await warmWorktreePool(repo, { count: 2 })

  const s1 = await acquireWorktreeSlot(repo, { mode: 'isolated', tabId: 'a' })
  const s2 = await acquireWorktreeSlot(repo, { mode: 'isolated', tabId: 'b' })
  assert.equal(s1.slot?.slotId, 'slot-1')
  assert.equal(s2.slot?.slotId, 'slot-2')

  // Edit non-overlapping files + one shared file in both slots.
  fs.writeFileSync(path.join(s1.cwd, 'src', 'alpha.ts'), 'export function alpha() { return 10 }\n')
  fs.writeFileSync(path.join(s1.cwd, 'src', 'shared.ts'), 'export const VERSION = 2\nexport const NAME = "mew"\n')
  fs.writeFileSync(path.join(s2.cwd, 'src', 'beta.ts'), 'export function beta() { return 20 }\n')
  fs.writeFileSync(path.join(s2.cwd, 'src', 'shared.ts'), 'export const VERSION = 99\nexport const NAME = "mew"\n')

  // Touch-Zone overlap is detected BEFORE any merge attempt (0 tokens).
  const summary = await inspectWorktreePool(repo)
  assert.deepEqual(summary.overlaps, [{ file: 'src/shared.ts', slots: ['slot-1', 'slot-2'] }])
  assert.deepEqual(summary.slots.find(s => s.slotId === 'slot-1')?.overlappingSlots, [{ slotId: 'slot-2', files: ['src/shared.ts'] }])

  // Shared exploration brief carries target symbols and touch-zone lock warnings.
  const brief = await buildSharedExplorationBrief(repo, {
    goal: 'Update alpha safely',
    files: ['src/alpha.ts', 'src/shared.ts'],
    slotId: 'slot-1',
  })
  assert.ok(brief.brief.includes('alpha'))
  assert.ok(brief.lockedFiles.some(item => item.file === 'src/shared.ts' && item.slotId === 'slot-2'))
  assert.ok(brief.estimatedTokens > 0)

  // Diff inspection includes tracked modifications cleanly.
  const diff1 = await readWorktreeSlotDiff(repo, 'slot-1')
  assert.equal(diff1.files.length, 2)
  assert.match(diff1.diff, /return 10/)

  // Verification gate failure leaves main completely untouched and yields targeted repairPrompt.
  const failedVerify = await integrateWorktreeSlot(repo, {
    slotId: 'slot-1',
    verifyCommand: 'node -e "console.error(\'UNIT_TEST_BROKEN\'); process.exit(1)"',
  })
  assert.equal(failedVerify.ok, false)
  assert.equal(failedVerify.verified?.ok, false)
  assert.match(failedVerify.conflict?.repairPrompt ?? '', /UNIT_TEST_BROKEN/)
  assert.equal(fs.readFileSync(path.join(repo, 'src', 'alpha.ts'), 'utf8'), 'export function alpha() { return 1 }\n')

  // Passing verification gate lands slot-1 onto main and recycles slot-1 to idle.
  const landed1 = await integrateWorktreeSlot(repo, {
    slotId: 'slot-1',
    message: 'feat: update alpha and version',
    verifyCommand: 'node -e "process.exit(process.env.MEW_WORKTREE_SLOT === \'slot-1\' && process.env.MEW_PORT_OFFSET === \'1\' ? 0 : 1)"',
  })
  assert.equal(landed1.ok, true)
  assert.equal(landed1.verified?.ok, true)
  assert.equal(landed1.released, true)
  assert.equal(fs.readFileSync(path.join(repo, 'src', 'alpha.ts'), 'utf8'), 'export function alpha() { return 10 }\n')

  // Slot-2 has a real conflict on src/shared.ts: trial rebase aborts cleanly and builds targeted repair prompt.
  const conflicted = await integrateWorktreeSlot(repo, { slotId: 'slot-2', message: 'feat: update beta' })
  assert.equal(conflicted.ok, false)
  assert.deepEqual(conflicted.conflict?.files, ['src/shared.ts'])
  assert.match(conflicted.conflict?.repairPrompt ?? '', /src\/shared\.ts/)
  assert.equal(fs.readFileSync(path.join(repo, 'src', 'shared.ts'), 'utf8'), 'export const VERSION = 2\nexport const NAME = "mew"\n')

  // On-demand branch publish materializes a branch only when requested.
  const branch = await publishWorktreeSlotBranch(repo, 'slot-2', 'feat/beta-work')
  assert.equal(branch.branch, 'feat/beta-work')
  assert.ok(git(repo, 'branch', '--format=%(refname:short)').split('\n').includes('feat/beta-work'))

  // Resolve slot-2's conflict by dropping the conflicting edit and squash-land onto main.
  fs.writeFileSync(path.join(s2.cwd, 'src', 'shared.ts'), 'export const VERSION = 2\nexport const NAME = "mew"\n')
  git(s2.cwd, 'add', 'src/shared.ts')
  git(s2.cwd, 'commit', '--amend', '--no-edit')
  const landed2 = await integrateWorktreeSlot(repo, { slotId: 'slot-2', squash: true, message: 'feat: update beta cleanly' })
  assert.equal(landed2.ok, true)
  assert.equal(landed2.strategy, 'squash')
  assert.equal(landed2.released, true)
  assert.equal(fs.readFileSync(path.join(repo, 'src', 'beta.ts'), 'utf8'), 'export function beta() { return 20 }\n')

  // Diff review prompt formatter stays compact and exact.
  const reviewPrompt = formatDiffReviewPrompt('slot-1', [
    { filePath: 'src/alpha.ts', hunkHeader: '@@ -1 +1 @@', lineNumber: 1, lineText: 'export function alpha() { return 10 }', note: 'Return 12 instead' },
  ])
  assert.match(reviewPrompt, /src\/alpha\.ts/)
  assert.match(reviewPrompt, /Return 12 instead/)
})

test('worktree pool HTTP API enforces auth and executes end-to-end acquire, diff, integrate, and brief routes', async t => {
  const originalRoot = WORKSPACE_ROOT
  const repo = createFixtureRepo(t)
  setWorkspaceRoot(repo)

  const email = 'wt-api-owner@example.test'
  upsertUser(email, { hash: '', role: 'owner', mustChangePassword: false, createdAt: Date.now(), passwordChangedAt: 0 })
  writeActiveWorkspace(email, repo)
  const ownerCookie = `mew_session=${createSession(email)}`

  const app = express()
  app.use('/api', attachAuthContext, createApiApp())
  const server = http.createServer(app)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
    setWorkspaceRoot(originalRoot)
  })

  const call = (route: string, body?: object, cookie: string | null = ownerCookie) => fetch(`http://127.0.0.1:${port}/api${route}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })

  // Unauthenticated request is rejected.
  assert.equal((await call('/git/worktree-pool', undefined, null)).status, 403)

  const initial = await (await call('/git/worktree-pool')).json() as { supported: boolean; autoIsolate: boolean; slots: unknown[] }
  assert.equal(initial.supported, true)
  assert.equal(initial.autoIsolate, true)
  assert.equal(initial.slots.length, 0)

  const warmed = await (await call('/git/worktree-pool/warm', { count: 1 })).json() as { created: number }
  assert.equal(warmed.created, 1)

  const acquired = await (await call('/git/worktree-pool/acquire', { mode: 'isolated', tabId: 'api-tab' })).json() as { isolated: boolean; cwd: string; slot: { slotId: string; bootstrapStrategy: string } }
  assert.equal(acquired.isolated, true)
  assert.equal(acquired.slot.slotId, 'slot-1')
  assert.equal(acquired.slot.bootstrapStrategy, 'warm-reuse')

  fs.writeFileSync(path.join(acquired.cwd, 'src', 'new-file.ts'), 'export const added = true\n')

  const diff = await (await call('/git/worktree-pool/diff?slotId=slot-1')).json() as { files: Array<{ path: string }> }
  assert.deepEqual(diff.files.map(file => file.path), ['src/new-file.ts'])

  const brief = await (await call('/git/worktree-pool/brief', { goal: 'Inspect alpha', files: ['src/alpha.ts'] })).json() as { brief: string }
  assert.match(brief.brief, /src\/alpha\.ts/)

  const integrated = await (await call('/git/worktree-pool/integrate', { slotId: 'slot-1', workspace: repo, message: 'feat: add new-file' })).json() as { ok: boolean; released: boolean }
  assert.equal(integrated.ok, true)
  assert.equal(integrated.released, true)
  assert.equal(fs.readFileSync(path.join(repo, 'src', 'new-file.ts'), 'utf8'), 'export const added = true\n')
  // A slot left by a retired account must remain private to that owner.
  const foreign = await acquireWorktreeSlot(repo, { mode: 'isolated', tabId: 'former' }, { account: 'former@example.test' })
  fs.writeFileSync(policyFile, JSON.stringify({ [repo]: { checks: [[process.execPath, '-e', 'process.exit(0)']] } }))
  t.after(() => fs.rmSync(policyFile, { force: true }))
  const enrolled = await (await call('/git/worktree-pool/acquire', { mode: 'lazy', tabId: 'owner' })).json() as { isolated: boolean; cwd: string; slot: { slotId: string; lease: string } }
  assert.ok(enrolled.isolated && enrolled.slot.lease)
  const summary = await (await call('/git/worktree-pool')).json() as { slots: Array<{ slotId: string }> }
  assert.ok(!summary.slots.some(slot => slot.slotId === foreign.slot!.slotId))
  assert.equal((await call('/git/worktree-pool/diff?slotId=' + foreign.slot!.slotId)).status, 403)
  assert.equal((await call('/git/worktree-pool/release', { slotId: foreign.slot!.slotId, force: true })).status, 403)
  const request = { slotId: enrolled.slot.slotId, lease: enrolled.slot.lease }
  assert.equal((await call('/git/worktree-pool/release', { ...request, lease: 'expired', force: true })).status, 409)
  fs.writeFileSync(path.join(enrolled.cwd, 'ready.ts'), 'export const ready = true')
  const verified = await (await call('/git/worktree-pool/integrate', request)).json() as { ok: boolean; released: boolean }
  assert.deepEqual([verified.ok, verified.released], [true, true])
  assert.equal(fs.readFileSync(path.join(repo, 'ready.ts'), 'utf8'), 'export const ready = true')
  stopWorktreePoolWatchers(repo)
})

test('POSIX install guard keeps shared packages for test commands and drops them before npm install writes', { skip: process.platform === 'win32' }, async t => {
  const repo = createFixtureRepo(t)
  fs.mkdirSync(path.join(repo, 'packages', 'app'), { recursive: true })
  fs.writeFileSync(path.join(repo, 'packages', 'app', 'package.json'), '{ "name": "app" }\n')
  git(repo, 'add', 'packages')
  git(repo, 'commit', '-m', 'Add package')
  fs.mkdirSync(path.join(repo, 'packages', 'app', 'node_modules', 'nested-dep'), { recursive: true })
  const acquired = await acquireWorktreeSlot(repo, { mode: 'isolated', tabId: 'guard-tab' })
  assert.equal(acquired.isolated, true)
  assert.ok(acquired.slot)

  // Only exercise the guard when the host filesystem fell back to links (e.g. ext4/WSL2).
  if (acquired.slot.bootstrapStrategy !== 'symlink') return
  assert.equal(acquired.slot.installGuardActive, true)

  const fakeBin = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-fake-npm-')))
  t.after(() => fs.rmSync(fakeBin, { recursive: true, force: true }))
  const fakeNpm = path.join(fakeBin, 'npm')
  fs.writeFileSync(fakeNpm, `#!/bin/sh
if [ "$1" = "install" ]; then
  mkdir -p "$PWD/node_modules"
  printf 'installed' > "$PWD/node_modules/mutated-by-install.txt"
  echo "INSTALL_OK"
else
  echo "READ_OK"
fi
`, { mode: 0o755 })

  const env = slotRuntimeEnvForCwd(acquired.cwd, `${fakeBin}:${process.env.PATH ?? ''}`)
  assert.equal(env.MEW_WORKTREE_INSTALL_GUARD, '1')

  const npm = (cwd: string, ...args: string[]) => execFileSync('npm', args, { cwd, env: { ...process.env, ...env }, encoding: 'utf8', stdio: 'pipe' }).trim()
  const shared = (...parts: string[]) => fs.existsSync(path.join(acquired.cwd, ...parts, 'node_modules', '.mew-shared'))

  // Read-only command keeps the shared packages.
  assert.equal(npm(acquired.cwd, 'test'), 'READ_OK')
  assert.equal(fs.lstatSync(path.join(acquired.cwd, 'node_modules', 'demo-pkg')).isSymbolicLink(), true)

  // An install drops exactly the links it could write through: one package on its own, or every package of a workspace.
  const app = path.join(acquired.cwd, 'packages', 'app')
  fs.mkdirSync(path.join(app, 'src'))
  assert.equal(npm(path.join(app, 'src'), 'install', 'demo'), 'INSTALL_OK')
  assert.deepEqual([shared(), shared('packages', 'app')], [true, false])
  await releaseWorktreeSlot(repo, acquired.slot.slotId, { force: true })
  await acquireWorktreeSlot(repo, { mode: 'isolated', tabId: 'guard-tab' })
  assert.deepEqual([shared(), shared('packages', 'app')], [true, true], 'the next task shares packages again')

  fs.writeFileSync(path.join(acquired.cwd, 'package.json'), '{ "name": "fixture", "workspaces": ["packages/*"] }\n')
  assert.equal(npm(app, 'install', 'demo'), 'INSTALL_OK')
  assert.deepEqual([shared(), shared('packages', 'app')], [false, false])
  assert.equal(npm(acquired.cwd, 'install', 'demo'), 'INSTALL_OK')
  assert.equal(fs.existsSync(path.join(acquired.cwd, 'node_modules', 'mutated-by-install.txt')), true)
  assert.equal(fs.existsSync(path.join(repo, 'node_modules', 'mutated-by-install.txt')), false, 'primary node_modules must stay completely untouched')
  assert.equal(fs.existsSync(path.join(repo, 'node_modules', 'demo-pkg', 'index.js')), true)

  assert.equal(fs.existsSync(path.join(repo, 'packages', 'app', 'node_modules', 'nested-dep')), true)

  // Resetting the slot replaces the local install with shared packages.
  await releaseWorktreeSlot(repo, acquired.slot.slotId, { force: true })
  assert.deepEqual([shared(), shared('packages', 'app')], [true, true])
})

test('an agent in a slot finds the install guard before the Node folder that runtimes put first in PATH', { skip: process.platform === 'win32' }, async t => {
  const repo = createFixtureRepo(t)
  const { cwd, slot } = await acquireWorktreeSlot(repo, { mode: 'isolated', tabId: 'agent-path' })
  if (slot?.bootstrapStrategy !== 'symlink') return
  const report = path.join(repo, 'npm-path.txt')
  const stub = path.join(repo, 'agent.mjs')
  fs.writeFileSync(stub, `
import { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION } from ${JSON.stringify(import.meta.resolve('@agentclientprotocol/sdk'))};
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { Readable, Writable } from 'node:stream';
writeFileSync(${JSON.stringify(report)}, execFileSync('/bin/sh', ['-c', 'command -v npm'], { encoding: 'utf8' }).trim());
new AgentSideConnection(() => ({
  initialize: async () => ({ protocolVersion: PROTOCOL_VERSION, agentCapabilities: {} }),
  newSession: async () => ({ sessionId: 'path-session' }),
  cancel: async () => {}, prompt: async () => ({ stopReason: 'end_turn' }),
}), ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
`)
  const session = await AgentSession.start('path-fixture', { cmd: process.execPath, args: [stub], env: { PATH: runtimeNodePath() } }, cwd)
  try {
    assert.equal(fs.readFileSync(report, 'utf8'), path.join(repo, '.worktrees', '_pool', '.bin', 'npm'))
  } finally { session.dispose() }
})

test('active slot file edits push real-time worktree-pool notifications over presence WebSocket', { timeout: 15_000 }, async t => {
  const originalRoot = WORKSPACE_ROOT
  const repo = createFixtureRepo(t)
  setWorkspaceRoot(repo)

  const email = 'wt-api-owner@example.test'
  upsertUser(email, { hash: '', role: 'owner', mustChangePassword: false, createdAt: Date.now(), passwordChangedAt: 0 })
  writeActiveWorkspace(email, repo)
  const ownerCookie = `mew_session=${createSession(email)}`

  const app = express()
  app.use('/api', attachAuthContext, createApiApp())
  const server = http.createServer(app)
  attachPresenceWebSocket(server, { getAuth: resolveAuth })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port

  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/presence`, { headers: { Cookie: ownerCookie } })
  const events: Array<{ type: string; workspacePath?: string }> = []
  ws.on('message', raw => {
    try { events.push(JSON.parse(raw.toString())) } catch { /* ignore */ }
  })
  t.after(async () => {
    stopWorktreePoolWatchers(repo)
    ws.terminate()
    await new Promise<void>(resolve => server.close(() => resolve()))
    setWorkspaceRoot(originalRoot)
  })
  await once(ws, 'open')

  const waitForPoolEvent = (afterCount: number) => new Promise<void>((resolve, reject) => {
    const started = Date.now()
    const check = () => {
      const matched = events.filter(item => item.type === 'worktree-pool' && item.workspacePath === repo)
      if (matched.length > afterCount) { resolve(); return }
      if (Date.now() - started > 5_000) { reject(new Error(`Timed out waiting for worktree-pool WS event; saw ${JSON.stringify(events)}`)); return }
      setTimeout(check, 40)
    }
    check()
  })

  const acquiredRes = await fetch(`http://127.0.0.1:${port}/api/git/worktree-pool/acquire`, {
    method: 'POST',
    headers: { Cookie: ownerCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'isolated', tabId: 'ws-tab' }),
  })
  assert.equal(acquiredRes.status, 200)
  const acquired = await acquiredRes.json() as { cwd: string; slot: { slotId: string } }
  await waitForPoolEvent(0)

  const countBeforeEdit = events.filter(item => item.type === 'worktree-pool' && item.workspacePath === repo).length
  fs.writeFileSync(path.join(acquired.cwd, 'src', 'live-push.ts'), 'export const live = true\n')
  await waitForPoolEvent(countBeforeEdit)

  await fetch(`http://127.0.0.1:${port}/api/git/worktree-pool/release`, {
    method: 'POST',
    headers: { Cookie: ownerCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ slotId: acquired.slot.slotId, force: true }),
  })
})

test('risky file filtering, selective staging, excess idle slot pruning, auto-named PR branch, and es-module-lexer 1-hop brief', async t => {
  const repo = createFixtureRepo(t)
  // Add a real TS consumer importing local modules for 1-hop dependency graph extraction.
  fs.writeFileSync(
    path.join(repo, 'src', 'consumer.ts'),
    'import { alpha } from "./alpha"\nimport { VERSION } from "./shared"\nexport function runConsumer() { return alpha() + VERSION }\n',
  )
  git(repo, 'add', 'src/consumer.ts')
  git(repo, 'commit', '-m', 'Add consumer')

  // 1-hop dependency graph via es-module-lexer.
  const brief = await buildSharedExplorationBrief(repo, {
    goal: 'Refactor consumer',
    files: ['src/consumer.ts'],
  })
  assert.ok(brief.files[0].symbols.includes('runConsumer'))
  assert.deepEqual(brief.files[0].imports?.sort(), ['src/alpha.ts', 'src/shared.ts'])
  assert.equal(brief.dependencies.length, 2)
  assert.match(brief.brief, /## 1-Hop Local Dependencies/)

  // Risky file classifier + selective staging excludes temp/log files from main.
  assert.ok(classifyRiskySlotFile('debug.log'))
  assert.ok(classifyRiskySlotFile('tmp/scratch.tmp'))
  assert.equal(classifyRiskySlotFile('src/feature.ts'), null)

  const acquired = await acquireWorktreeSlot(repo, { mode: 'isolated', tabId: 'risky-tab' })
  fs.writeFileSync(path.join(acquired.cwd, 'src', 'feature.ts'), 'export const feature = 42\n')
  fs.writeFileSync(path.join(acquired.cwd, 'debug.log'), 'noisy debug output\n')
  fs.mkdirSync(path.join(acquired.cwd, 'tmp'), { recursive: true })
  fs.writeFileSync(path.join(acquired.cwd, 'tmp', 'scratch.tmp'), 'temp\n')

  const diff = await readWorktreeSlotDiff(repo, 'slot-1')
  assert.equal(diff.files.find(f => f.path === 'src/feature.ts')?.risky, undefined)
  assert.equal(diff.files.find(f => f.path === 'debug.log')?.risky, true)
  assert.equal(diff.files.find(f => f.path === 'tmp/scratch.tmp')?.risky, true)

  // Auto-named PR branch (empty name generates work/slot-1-...).
  const autoBranch = await publishWorktreeSlotBranch(repo, 'slot-1', '', { files: ['src/feature.ts'] })
  assert.match(autoBranch.branch, /^work\/slot-1-\d{8}-[0-9a-f]{4}$/)

  // Selective integration lands only src/feature.ts, never debug.log or tmp/scratch.tmp.
  const landed = await integrateWorktreeSlot(repo, {
    slotId: 'slot-1',
    files: ['src/feature.ts'],
    message: 'feat: land feature only',
  })
  assert.equal(landed.ok, true)
  assert.equal(fs.existsSync(path.join(repo, 'src', 'feature.ts')), true)
  assert.equal(fs.existsSync(path.join(repo, 'debug.log')), false)
  assert.equal(fs.existsSync(path.join(repo, 'tmp', 'scratch.tmp')), false)
  // Landing never deletes what the user left unchecked, even a file that looks temporary. Only an explicit reset does.
  assert.equal(landed.released, false)
  assert.deepEqual(landed.remainingFiles, ['debug.log', 'tmp/scratch.tmp'])
  assert.equal(fs.readFileSync(path.join(acquired.cwd, 'debug.log'), 'utf8'), 'noisy debug output\n')
  await releaseWorktreeSlot(repo, 'slot-1', { force: true })
  assert.equal(fs.existsSync(path.join(acquired.cwd, 'debug.log')), false)

  // Idle excess slot pruning keeps `keepWarm` slots and removes older excess slots.
  await warmWorktreePool(repo, { count: 4 })
  const beforePrune = await inspectWorktreePool(repo)
  assert.equal(beforePrune.slots.length, 4)
  const pruned = await pruneIdleWorktreeSlots(repo, { keepWarm: 2, maxIdleMs: 0 })
  assert.deepEqual(pruned.pruned, ['slot-3', 'slot-4'])
  assert.equal(pruned.keptWarm, 2)
  const afterPrune = await inspectWorktreePool(repo)
  assert.deepEqual(afterPrune.slots.map(s => s.slotId), ['slot-1', 'slot-2'])
})

test('a slot in a monorepo runs its own workspace packages, not the ones checked out on main', async t => {
  const repo = createFixtureRepo(t)
  fs.mkdirSync(path.join(repo, 'packages', 'lib'), { recursive: true })
  fs.writeFileSync(path.join(repo, 'packages', 'lib', 'package.json'), '{ "name": "@acme/lib", "main": "index.js" }\n')
  fs.writeFileSync(path.join(repo, 'packages', 'lib', 'index.js'), "module.exports = { version: 1, nested: require('nested-dep') }\n")
  git(repo, 'add', 'packages')
  git(repo, 'commit', '-m', 'Add workspace package')
  // What `npm install` leaves behind: a workspace link, a bin link, a nested dependency, and a tool cache.
  fs.mkdirSync(path.join(repo, 'node_modules', '@acme'), { recursive: true })
  fs.symlinkSync('../../packages/lib', path.join(repo, 'node_modules', '@acme', 'lib'), 'dir')
  fs.mkdirSync(path.join(repo, 'node_modules', '.bin'))
  fs.symlinkSync('../demo-pkg/index.js', path.join(repo, 'node_modules', '.bin', 'demo'))
  fs.mkdirSync(path.join(repo, 'node_modules', '.cache'))
  fs.mkdirSync(path.join(repo, 'packages', 'lib', 'node_modules', 'nested-dep'), { recursive: true })
  fs.writeFileSync(path.join(repo, 'packages', 'lib', 'node_modules', 'nested-dep', 'index.js'), 'module.exports = "nested"\n')

  const slot = await acquireWorktreeSlot(repo, { mode: 'isolated', tabId: 'mono' })
  assert.deepEqual(await inspectWorktreePool(repo).then(pool => pool.slots[0].changedFiles), [], 'a new slot has no changes')
  assert.equal(fs.existsSync(path.join(slot.cwd, 'node_modules', '.cache')), slot.slot?.bootstrapStrategy === 'reflink', 'tool caches are not shared')
  fs.writeFileSync(path.join(slot.cwd, 'packages', 'lib', 'index.js'), "module.exports = { version: 2, nested: require('nested-dep') }\n")

  // This check passes only against main's copy. It must fail, or a broken package edit would land as verified.
  const stale = await integrateWorktreeSlot(repo, {
    slotId: 'slot-1', verifyCommand: `node -e "process.exit(require('@acme/lib').version === 1 ? 0 : 1)"`,
  })
  assert.equal(stale.ok, false)
  const fresh = await integrateWorktreeSlot(repo, {
    slotId: 'slot-1', message: 'feat: bump lib',
    verifyCommand: `node -e "const lib = require('@acme/lib'); process.exit(lib.version === 2 && lib.nested === 'nested' && require('demo-pkg').ok ? 0 : 1)" && node node_modules/.bin/demo`,
  })
  assert.equal(fresh.ok, true, fresh.verified?.outputTail)
  assert.match(git(repo, 'show', 'HEAD:packages/lib/index.js'), /version: 2/)
})

test('landing selected files checks only what lands and keeps every unselected change in the slot', async t => {
  const repo = createFixtureRepo(t)
  const slot = await acquireWorktreeSlot(repo, { mode: 'isolated', tabId: 'partial' })
  const at = (...parts: string[]) => path.join(slot.cwd, ...parts)
  fs.writeFileSync(at('src', 'alpha.ts'), 'export function alpha() { return 10 }\n')
  fs.writeFileSync(at('src', 'beta.ts'), 'export function beta() { return "unselected edit" }\n')
  fs.rmSync(at('src', 'shared.ts'))
  fs.writeFileSync(at('src', '[id].ts'), 'export const route = 1\n')
  fs.writeFileSync(at('src', 'i.ts'), 'export const notSelected = 1\n')
  git(slot.cwd, 'add', 'src/beta.ts')
  const keepsUnselected = () => {
    assert.match(fs.readFileSync(at('src', 'beta.ts'), 'utf8'), /unselected edit/)
    assert.equal(fs.existsSync(at('src', 'shared.ts')), false)
    assert.equal(fs.readFileSync(at('src', 'i.ts'), 'utf8'), 'export const notSelected = 1\n')
  }
  const files = ['src/alpha.ts', 'src/[id].ts']

  // Main moved in the meantime, and touches the file this landing would change.
  fs.writeFileSync(path.join(repo, 'src', 'alpha.ts'), 'export function alpha() { return 99 }\n')
  git(repo, 'commit', '-am', 'Conflicting change on main')
  const conflicted = await integrateWorktreeSlot(repo, { slotId: 'slot-1', files })
  assert.equal(conflicted.ok, false)
  assert.deepEqual(conflicted.conflict?.files, ['src/alpha.ts'])
  assert.match(fs.readFileSync(at('src', 'alpha.ts'), 'utf8'), /return 10/)
  keepsUnselected()

  git(repo, 'revert', '--no-edit', 'HEAD')
  const missing = '["src/i.ts"].some(file => require("fs").existsSync(file)) || !require("fs").existsSync("src/shared.ts")'
  const failed = await integrateWorktreeSlot(repo, { slotId: 'slot-1', files, verifyCommand: 'echo changed > src/shared.ts; echo report > report.txt; exit 3' })
  assert.equal(failed.ok, false)
  assert.match(fs.readFileSync(at('src', 'alpha.ts'), 'utf8'), /return 10/)
  keepsUnselected()
  fs.rmSync(at('report.txt'))

  const landed = await integrateWorktreeSlot(repo, { slotId: 'slot-1', files, message: 'feat: land alpha', verifyCommand: `node -e '${`process.exit(${missing} ? 1 : 0)`}'` })
  assert.equal(landed.ok, true, landed.verified?.outputTail)
  assert.equal(landed.released, false)
  assert.deepEqual(landed.remainingFiles, ['src/beta.ts', 'src/i.ts', 'src/shared.ts'])
  assert.match(git(repo, 'show', 'HEAD:src/alpha.ts'), /return 10/)
  assert.match(git(repo, 'show', 'HEAD:src/beta.ts'), /return 2/)
  assert.throws(() => git(repo, 'show', 'HEAD:src/i.ts'))
  keepsUnselected()
  const pool = await inspectWorktreePool(repo)
  assert.equal(pool.slots[0].state, 'in_use')
  assert.equal(pool.slots[0].aheadCommits, 0)
  assert.deepEqual(pool.slots[0].changedFiles, ['src/beta.ts', 'src/i.ts', 'src/shared.ts'])

  // The rest can land later, and then the slot is finished.
  const rest = await integrateWorktreeSlot(repo, { slotId: 'slot-1', message: 'feat: land the rest' })
  assert.equal(rest.ok, true)
  assert.equal(rest.released, true)
  assert.equal(fs.existsSync(path.join(repo, 'src', 'shared.ts')), false)
})

test('an unselected change that conflicts with main stops the landing before anything moves', async t => {
  const repo = createFixtureRepo(t)
  const slot = await acquireWorktreeSlot(repo, { mode: 'isolated', tabId: 'leftover-conflict' })
  fs.writeFileSync(path.join(slot.cwd, 'src', 'alpha.ts'), 'export function alpha() { return 10 }\n')
  fs.writeFileSync(path.join(slot.cwd, 'src', 'beta.ts'), 'export function beta() { return 20 }\n')
  fs.writeFileSync(path.join(repo, 'src', 'beta.ts'), 'export function beta() { return 99 }\n')
  git(repo, 'commit', '-am', 'Main edits beta')
  const head = git(repo, 'rev-parse', 'HEAD')
  const result = await integrateWorktreeSlot(repo, { slotId: 'slot-1', files: ['src/alpha.ts'] })
  assert.equal(result.ok, false)
  assert.deepEqual(result.conflict?.files, ['src/beta.ts'])
  assert.equal(git(repo, 'rev-parse', 'HEAD'), head)
  assert.match(fs.readFileSync(path.join(slot.cwd, 'src', 'alpha.ts'), 'utf8'), /return 10/)
  assert.match(fs.readFileSync(path.join(slot.cwd, 'src', 'beta.ts'), 'utf8'), /return 20/)
})

test('landing leaves the user\'s staged work on main alone and never lands the slot\'s bootstrap copies', async t => {
  const repo = createFixtureRepo(t)
  fs.writeFileSync(path.join(repo, 'mine.txt'), 'staged by the user\n')
  git(repo, 'add', 'mine.txt')
  const slot = await acquireWorktreeSlot(repo, { mode: 'isolated', tabId: 'squash' })
  fs.writeFileSync(path.join(slot.cwd, 'src', 'alpha.ts'), 'export function alpha() { return 10 }\n')
  // Agents often commit with `add -A`. `.gitignore` says `node_modules/`, which does not match a symlink of that name.
  git(slot.cwd, 'add', '-A')
  git(slot.cwd, 'commit', '-m', 'Agent commit')
  assert.deepEqual(git(slot.cwd, 'show', '--name-only', '--format=', 'HEAD').split('\n'), ['src/alpha.ts'])

  const landed = await integrateWorktreeSlot(repo, { slotId: 'slot-1', squash: true, message: 'feat: squash alpha' })
  assert.equal(landed.ok, true)
  assert.deepEqual(git(repo, 'show', '--name-only', '--format=%s', 'HEAD').split('\n').filter(Boolean), ['feat: squash alpha', 'src/alpha.ts'])
  assert.equal(git(repo, 'diff', '--cached', '--name-only'), 'mine.txt', 'the user\'s staged file stays staged')
  assert.equal(fs.lstatSync(path.join(repo, 'node_modules')).isSymbolicLink(), false)
  assert.equal(fs.existsSync(path.join(repo, 'node_modules', 'demo-pkg', 'index.js')), true)

  const again = await acquireWorktreeSlot(repo, { mode: 'isolated', tabId: 'env' })
  git(again.cwd, 'add', '-f', '.env')
  git(again.cwd, 'commit', '-m', 'Commit local secrets by mistake')
  await assert.rejects(() => integrateWorktreeSlot(repo, { slotId: again.slot!.slotId }), /\.env/)
  assert.throws(() => git(repo, 'show', 'HEAD:.env'))
})

test('busy main with uncommitted changes isolates concurrent tabs and retries reuse their slot', async t => {
  const repo = createFixtureRepo(t)
  const file = path.join('src', 'alpha.ts')
  const base = fs.readFileSync(path.join(repo, file), 'utf8')
  fs.writeFileSync(path.join(repo, file), 'uncommitted\n')
  const reserve = (tabId: string) => acquireWorktreeSlot(repo, { mode: 'lazy', mainBusy: true, tabId }, { account: 'owner@test' })
  const [one, two, retry] = await Promise.all(['one', 'two', 'one'].map(reserve))
  assert.equal(one.cwd, retry.cwd)
  assert.notEqual(one.cwd, two.cwd)
  for (const result of [one, two, retry]) {
    assert.equal(result.isolated, true)
    assert.equal(fs.readFileSync(path.join(result.cwd, file), 'utf8'), base)
  }
  assert.equal(fs.readFileSync(path.join(repo, file), 'utf8'), 'uncommitted\n')
  assert.equal((await inspectWorktreePool(repo)).slots.length, 2)
})

test('a landing killed during its check gives the unselected files back', { skip: process.platform === 'win32' }, async t => {
  const repo = createFixtureRepo(t)
  const slot = await acquireWorktreeSlot(repo, { mode: 'isolated', tabId: 'crash' })
  fs.writeFileSync(path.join(slot.cwd, 'src', 'alpha.ts'), 'export function alpha() { return 10 }\n')
  fs.writeFileSync(path.join(slot.cwd, 'notes.md'), 'unselected\n')
  const started = path.join(repo, '.worktrees', 'check-started')
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    const { integrateWorktreeSlot } = await import(${JSON.stringify(new URL('./git-worktree-pool.ts', import.meta.url).href)})
    await integrateWorktreeSlot(${JSON.stringify(repo)}, { slotId: 'slot-1', files: ['src/alpha.ts'], verifyCommand: ${JSON.stringify(`touch '${started}'; exec sleep 3`)} })
  `], { stdio: 'ignore' })
  t.after(() => child.kill('SIGKILL'))
  while (!fs.existsSync(started)) await new Promise(resolve => setTimeout(resolve, 25))
  assert.equal(fs.existsSync(path.join(slot.cwd, 'notes.md')), false, 'the check must not see unselected files')
  child.kill('SIGKILL')
  await once(child, 'exit')

  const pool = await inspectWorktreePool(repo)
  assert.deepEqual(pool.slots[0].changedFiles, ['notes.md', 'src/alpha.ts'])
  assert.equal(fs.readFileSync(path.join(slot.cwd, 'notes.md'), 'utf8'), 'unselected\n')
})

test('a conflict the agent resolves in the slot lands once, whether it merged or rebased main', async t => {
  const repo = createFixtureRepo(t)
  for (const [index, repair] of (['merge', 'rebase'] as const).entries()) {
    const slot = await acquireWorktreeSlot(repo, { mode: 'isolated', tabId: repair })
    const shared = path.join(slot.cwd, 'src', 'shared.ts')
    const resolution = `export const VERSION = "${repair}"\n`
    fs.writeFileSync(shared, `export const VERSION = "slot ${index}"\n`)
    fs.writeFileSync(path.join(repo, 'src', 'shared.ts'), `export const VERSION = "main ${index}"\n`)
    fs.writeFileSync(path.join(repo, 'src', `main-${index}.ts`), 'export {}\n')
    git(repo, 'add', '-A', 'src')
    git(repo, 'commit', '-m', `Main ${index}`)
    assert.equal((await integrateWorktreeSlot(repo, { slotId: 'slot-1' })).ok, false)

    git(slot.cwd, 'commit', '-am', `Slot ${index}`)
    assert.throws(() => git(slot.cwd, repair, 'main'))
    await assert.rejects(() => integrateWorktreeSlot(repo, { slotId: 'slot-1' }), new RegExp(repair), 'a half-done repair cannot land')
    fs.writeFileSync(shared, resolution)
    git(slot.cwd, 'add', 'src/shared.ts')
    git(slot.cwd, '-c', 'core.editor=true', repair, '--continue')
    // Main's own commits are not shown as slot work.
    const diff = await readWorktreeSlotDiff(repo, 'slot-1')
    assert.deepEqual(diff.files.map(file => [file.path, file.committed]), [['src/shared.ts', true]])
    const landed = await integrateWorktreeSlot(repo, { slotId: 'slot-1', files: [] })
    assert.equal(landed.ok, true, landed.conflict?.summary)
    assert.equal(landed.released, true)
    assert.equal(fs.readFileSync(path.join(repo, 'src', 'shared.ts'), 'utf8'), resolution)
  }

  // Amending main does not turn its old commit into slot work, and does not replay it.
  const slot = await acquireWorktreeSlot(repo, { mode: 'isolated', tabId: 'amend' })
  fs.writeFileSync(path.join(repo, 'src', 'shared.ts'), 'export const VERSION = "amended"\n')
  git(repo, 'commit', '--amend', '-am', 'Amended')
  assert.equal((await inspectWorktreePool(repo)).slots[0].aheadCommits, 0)
  fs.writeFileSync(path.join(slot.cwd, 'src', 'alpha.ts'), 'export function alpha() { return 10 }\n')
  git(slot.cwd, 'mv', 'src/beta.ts', 'src/renamed.ts')
  fs.writeFileSync(path.join(slot.cwd, 'keep.txt'), 'unselected\n')
  assert.deepEqual((await readWorktreeSlotDiff(repo, 'slot-1')).files.map(file => file.path), ['keep.txt', 'src/alpha.ts', 'src/beta.ts', 'src/renamed.ts'])
  git(slot.cwd, 'commit', '-m', 'Rename')
  const landed = await integrateWorktreeSlot(repo, { slotId: 'slot-1', files: [] })
  assert.equal(landed.ok, true, landed.conflict?.summary)
  assert.deepEqual(landed.remainingFiles, ['keep.txt', 'src/alpha.ts'], 'an empty selection lands commits only')
  assert.match(git(repo, 'show', 'HEAD:src/shared.ts'), /amended/)
  assert.deepEqual(git(repo, 'show', '--name-status', '--no-renames', '--format=', 'HEAD').split('\n'), ['D\tsrc/beta.ts', 'A\tsrc/renamed.ts'])
})

test('legacy pools grow beyond four active slots while idle prewarming stays bounded', async t => {
  const repo = createFixtureRepo(t)
  await warmWorktreePool(repo, { count: 4, maxSlots: 4 })
  const paths = new Set<string>()
  for (let i = 1; i <= 6; i++) {
    const slot = await acquireWorktreeSlot(repo, { mode: 'isolated', tabId: `tab-${i}` })
    paths.add(slot.cwd)
  }
  assert.equal(paths.size, 6)
  await warmWorktreePool(repo, { count: 8 })
  const pool = await inspectWorktreePool(repo)
  assert.equal(pool.slots.filter(slot => slot.state === 'in_use').length, 6)
  assert.equal(pool.slots.filter(slot => slot.state === 'idle').length, 4)
})

test('a new slot is refused before it fills the disk, while an idle one is still reused', async t => {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-pool-space-')))
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }))
  const run = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=T', '-c', 'user.email=t@example.test', ...args], { encoding: 'utf8', stdio: 'pipe' })
  run('init', '-b', 'main')
  fs.writeFileSync(path.join(repo, '.gitignore'), '/.worktrees/\n')
  run('add', '.'); run('commit', '-m', 'Initial')
  const full = { minFreeBytes: Number.MAX_SAFE_INTEGER }
  await assert.rejects(acquireWorktreeSlot(repo, { mode: 'isolated', tabId: 'a' }, full), { status: 507, code: 'no_space' })
  assert.equal(fs.existsSync(path.join(repo, '.worktrees/_pool/slot-1')), false)
  const { slot } = await acquireWorktreeSlot(repo, { mode: 'isolated', tabId: 'a' })
  await releaseWorktreeSlot(repo, slot!.slotId)
  assert.equal((await acquireWorktreeSlot(repo, { mode: 'isolated', tabId: 'b' }, full)).slot!.slotId, slot!.slotId)

  // Cleanup spares slots in use and recently used ones, and shortens the wait only when space is short.
  const other = (await acquireWorktreeSlot(repo, { mode: 'isolated', tabId: 'c' })).slot!
  await releaseWorktreeSlot(repo, other.slotId)
  assert.deepEqual(await pruneUnusedSlots(repo, 0), [])
  const state = readPoolState(repo)
  state.slots[other.slotId].idleSince = Date.now() - 11 * 60_000
  writePoolState(repo, state)
  assert.deepEqual(await pruneUnusedSlots(repo, Number.MAX_SAFE_INTEGER), [])
  assert.deepEqual(await pruneUnusedSlots(repo, 0), [other.slotId])
  assert.equal(fs.existsSync(slot!.path), true)

  assert.equal((classifySlotFailure(new Error('fatal: write error: No space left on device')) as WorktreePoolError).code, 'no_space')
  assert.equal((classifySlotFailure(Object.assign(new Error('mkdir'), { code: 'EACCES' })) as WorktreePoolError).code, 'no_permission')
  const unknown = new Error('index.lock exists')
  assert.equal(classifySlotFailure(unknown), unknown)
})
