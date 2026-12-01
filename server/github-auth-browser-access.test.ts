import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import test from 'node:test'
import express from 'express'
import type { GitHubAuth } from './github-auth.ts'
import type { RequestAuth } from './reqAuth.ts'

test('GitHub device sign-in checks workflow grants and has no host browser endpoint', async t => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-github-browser-access-'))
  process.env.MEW_DATA_DIR = path.join(temporary, 'data')
  const { setFeature } = await import('./access-policy.ts')
  const { createGitHubAuthRouter } = await import('./github-auth-routes.ts')
  const calls: Array<{ method: string; owner: string; id?: string }> = []
  const store = {
    async status(owner: string) { calls.push({ method: 'status', owner }); return { job: null } },
    start(owner: string) { calls.push({ method: 'start', owner }); return { id: 'fixture-job' } },
    stop(owner: string, id: string) { calls.push({ method: 'stop', owner, id }) },
    disconnect(owner: string) { calls.push({ method: 'disconnect', owner }) },
  } as unknown as GitHubAuth
  const account = 'github-browser@test'
  let auth: RequestAuth = { email: account, role: 'member', mustChangePassword: false }
  const app = express()
  app.use((req, _res, next) => { req.auth = auth; next() })
  app.use('/github', createGitHubAuthRouter(store))
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening')
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await fs.rm(temporary, { recursive: true, force: true }) })
  const address = server.address(); assert.ok(address && typeof address !== 'string')
  const request = (pathname: string, method = 'POST') => fetch(`http://127.0.0.1:${address.port}/github${pathname}`, { method })

  setFeature(account, 'filesWrite', false)
  setFeature(account, 'git', true)
  assert.equal((await request('/fixture-job/browser')).status, 404)
  assert.deepEqual(calls, [], 'removed endpoints must not read or mutate the OAuth job')
  assert.equal((await request('')).status, 202, 'a Git workflow can begin without the embedded browser')
  assert.deepEqual(calls.pop(), { method: 'start', owner: account })
  for (const workflow of ['git', 'filesWrite'] as const) {
    setFeature(account, 'git', workflow === 'git'); setFeature(account, 'filesWrite', workflow === 'filesWrite')
    const response = await request('/fixture-job/browser')
    assert.equal(response.status, 404, `${workflow} provides no embedded browser`)
    assert.deepEqual(calls, [])
    assert.equal((await request('/fixture-job/stop')).status, 200, 'the workflow can cancel its OAuth job')
    assert.deepEqual(calls.pop(), { method: 'stop', owner: account, id: 'fixture-job' })
    assert.equal((await request('', 'DELETE')).status, 200, 'disconnect remains controlled by the workflow permission')
    assert.deepEqual(calls.pop(), { method: 'disconnect', owner: account })
  }
  setFeature(account, 'git', false); setFeature(account, 'filesWrite', false)
  for (const [pathname, method] of [['/fixture-job/browser', 'POST'], ['/fixture-job/stop', 'POST'], ['', 'DELETE'], ['', 'GET'], ['', 'POST']] as const) {
    assert.equal((await request(pathname, method)).status, 403, 'a workflow permission is required')
  }
  assert.deepEqual(calls, [])
  auth = { role: 'guest', email: null, mustChangePassword: false }
  assert.equal((await request('')).status, 403)
  assert.deepEqual(calls, [], 'unauthenticated requests stop before job lookup')
})
