import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import { Socket } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { disableTestPty } from './test-disabled-pty.ts'
import { countRoles } from './workload-processes.ts'

test('process inventory only counts this installation and reports fixed roles', () => {
  const cwd = path.resolve('private-install')
  const row = (pid: number, parent: number, ...args: string[]) => ({
    pid, parent, start: '1', cwd, executable: '/bin/node', args: ['node', ...args],
  })
  const roles = countRoles([
    row(1, 0, '--max-semi-space-size=4', 'server/start.mjs'),
    row(2, 1, 'server/agentHost.bundle.mjs', '--host', 'codex', 'secret-tab'),
    row(3, 2, '/bin/codex-acp'),
    { ...row(4, 3), executable: '/bin/codex' },
    row(5, 4, 'server/shared-mcp-stdio.bundle.mjs', 'secret-folder'),
    row(6, 5, 'local.mjs'),
    row(7, 4, 'server/shared-mcp-stdio.ts'),
    row(8, 4, 'server/mcp-line-relay.mjs'),
    { ...row(9, 4), executable: path.join(cwd, 'native/mcp-relay/mew-mcp-relay') },
    row(10, 1, '../other/server/agentHost.ts', '--host'),
    row(11, 1, 'decoy.mjs', 'server/shared-mcp-stdio.ts'),
    row(12, 10, '/bin/codex-acp'),
    { ...row(13, 4), executable: path.join(cwd, 'native/shared-mcp-relay/mew-shared-mcp-relay') },
    row(14, 13, 'server/shared-mcp-stdio.ts', '', 'mew-shared-mcp-v1'),
  ], path.join(cwd, 'server'))
  assert.deepEqual(roles, { server: 1, supervisor: 1, adapter: 1, provider: 1, builtinNode: 1, builtinRust: 1, sharedRust: 1, sharedWithChild: 1, sharedWithoutChild: 1 })
})

test('workload profiling is opt-in and reports numeric aggregates on exit', () => {
  const script = "import { scanProfile } from './server/workload-profile.ts'; const group = scanProfile(true, 1); if (group) group.scans++"
  const run = (flag: string) => execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8', env: { ...process.env, MEW_WORKLOAD_PROFILE: flag },
  })
  assert.equal(run('0'), '')
  const { type, ...metrics } = JSON.parse(run('1'))
  assert.equal(type, 'mew.workload')
  assert.equal(metrics.indexed.scans, 1)
  for (const value of Object.values(metrics)) {
    assert.ok(typeof value === 'number' || Object.values(value as object).every(Number.isFinite))
  }
})

test('search and History count work and cancellation without retaining private fields', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-private-profile-'))
  t.mock.method(process, 'loadEnvFile', () => {})
  disableTestPty()
  process.env.MEW_DATA_DIR = path.join(root, 'data')
  process.env.MEW_WORKSPACE = path.join(root, 'workspace')
  process.env.CODEX_HOME = path.join(root, 'codex')
  process.env.MEW_WORKLOAD_PROFILE = '1'
  process.env.MEW_SEARCH_INDEX_ENABLED = '1'
  delete process.env.MEW_AGENT_ACCOUNT
  const project = 'private-project'
  const cwd = path.join(process.env.MEW_WORKSPACE, project)
  fs.mkdirSync(path.join(cwd, '.mew'), { recursive: true })
  const file = path.join(cwd, 'private-path.md')
  fs.writeFileSync(file, 'private-content')
  const { createApiApp } = await import('./api.ts')
  const { workload } = await import('./workload-profile.ts')
  const { readyFileCatalog, noteFileContentChanged, refreshFileCatalogParent, resetFileCatalogs } = await import('./fileCatalog.ts')
  const { waitForSearchIndex, resetSearchIndex } = await import('./searchCatalog.ts')
  const { searchSessionHistory, closeSessionSearchWorker } = await import('./agent-session-search-service.ts')
  t.after(async () => {
    await closeSessionSearchWorker()
    resetFileCatalogs()
    resetSearchIndex()
    fs.rmSync(root, { recursive: true, force: true })
  })
  assert.ok(workload)
  await readyFileCatalog(project)
  assert.equal(await waitForSearchIndex(project), 'ready')
  const app = createApiApp()
  const request = async (route: string, cancel = false) => {
    const req = Object.assign(new http.IncomingMessage(new Socket()), {
      method: 'GET', url: route + '&project=' + project, auth: { role: 'owner', email: 'private@example.org' },
    })
    const res = new http.ServerResponse(req)
    app(req, res)
    if (cancel) req.emit('close')
    for (let i = 0; i < 100 && !(cancel ? workload.cancellations : res.writableEnded); i++) await delay(10)
    assert.equal(res.statusCode, 200)
    assert.equal(res.writableEnded, !cancel)
  }
  await request('/search?q=private-content')
  await request('/search/stream?q=private.*&regex=1')
  await request('/search/stream?q=private-content', true)
  assert.equal(workload.requests, 3)
  assert.equal(workload.cancellations, 1)
  for (const group of [workload.indexed, workload.fallback]) {
    assert.equal(group.scans, 1)
    assert.equal(group.reads, 1)
    assert.ok(group.readMs > 0 && group.matchMs > 0)
  }
  fs.appendFileSync(file, ' changed')
  noteFileContentChanged(project, 'private-path.md')
  await waitForSearchIndex(project)
  noteFileContentChanged(project, 'private-path.md')
  await waitForSearchIndex(project)
  fs.unlinkSync(file)
  await refreshFileCatalogParent(project)
  await waitForSearchIndex(project)
  const index = workload.index
  assert.deepEqual([index.added, index.changed, index.removed], [1, 1, 1])
  assert.ok(index.queryMs > 0 && index.writeMs > 0 && index.queueMs > 0)

  const directory = path.join(process.env.CODEX_HOME, 'sessions')
  fs.mkdirSync(directory, { recursive: true })
  const source = path.join(directory, 'private-session.jsonl')
  fs.writeFileSync(source, JSON.stringify({ type: 'session_meta', payload: { cwd, id: 'private-session' } }) + '\n')
  const search = () => searchSessionHistory('codex', cwd, 'private-prompt', async () => [])
  await Promise.all([search(), search()])
  fs.appendFileSync(source, '{}\n')
  await search()
  fs.unlinkSync(source)
  await search()
  const history = workload.history
  assert.deepEqual([history.requests, history.added, history.changed, history.removed], [4, 1, 1, 1])
  assert.ok(history.startupWaitMs >= 0 && history.dispatchMs > 0 && history.queueMs > 0 && history.workMs > 0 && history.replyMs > 0)
  assert.doesNotMatch(JSON.stringify(workload), /private|example.org/)
})
