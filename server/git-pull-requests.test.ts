import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { simpleGit } from 'simple-git'
import { GitConnectionError, GitConnections } from './git-connections.ts'
import { gitRequestContext } from './git-execution.ts'
import { GitPullRequests } from './git-pull-requests.ts'
import { setWorkspaceRoot, WORKSPACE_ROOT } from './paths.ts'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-git-pulls-'))
const original = WORKSPACE_ROOT
const project = '.workspace', owner = 'a@example.test', sha = 'a'.repeat(40)
setWorkspaceRoot(root)
after(() => { setWorkspaceRoot(original); fs.rmSync(root, { recursive: true, force: true }) })
await simpleGit(root).init()
await simpleGit(root).addRemote('origin', 'git@github.com:org/repo.git')

const connections = new GitConnections(path.join(root, 'credentials'))
connections.set(owner, { provider: 'github', host: 'github.com', login: 'a', identity: { name: 'A', email: 'a@example.test' }, accessToken: 'fixture-token' })
const pull = { number: 7, title: 'Add', body: null, state: 'open', draft: false, merged_at: null, user: { login: 'a' }, updated_at: '2026-12-25T00:00:00Z', head: { ref: 'topic', sha }, base: { ref: 'main' }, mergeable: null, mergeable_state: 'unknown', changed_files: 120 }

function service(reply: (method: string, url: string, body: unknown) => [number, unknown], store = connections) {
  const calls: { method: string; url: string; body: unknown }[] = []
  const api = new GitPullRequests(store, (async (input: string, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer fixture-token')
    assert.equal(init.redirect, 'error', 'the token never follows a redirect')
    const call = { method: init.method!, url: input, body: init.body ? JSON.parse(String(init.body)) : null }
    calls.push(call)
    const [status, body] = reply(call.method, call.url, call.body)
    return new Response(JSON.stringify(body), { status })
  }) as typeof fetch)
  return { api, calls }
}
const as = <T>(run: () => Promise<T>, account: string | null = owner) => gitRequestContext.run({ owner: account }, run)
const rejects = (run: () => Promise<unknown>, status: number, pattern: RegExp) => assert.rejects(as(run), error => error instanceof GitConnectionError && error.status === status && pattern.test(error.message))

test('lists origin pull requests with state, paging, and the merge methods the account may use', async () => {
  let push = true
  const { api, calls } = service((_method, url) => [200, url.includes('/pulls') ? [pull, { ...pull, number: 8, draft: true }, { ...pull, number: 9, state: 'closed', merged_at: 'x' }, { ...pull, number: 10, state: 'closed', user: null }]
    : { default_branch: 'main', permissions: { push }, allow_merge_commit: false, allow_squash_merge: true, allow_rebase_merge: true }])
  const list = await as(() => api.list(project, '', 'closed', '2'))
  assert.equal(list.repository, 'org/repo')
  assert.deepEqual(list.mergeMethods, ['squash', 'rebase'])
  assert.deepEqual(list.pulls.map(item => item.state), ['open', 'draft', 'merged', 'closed'])
  assert.equal(list.pulls[0].url, 'https://github.com/org/repo/pull/7')
  assert.equal(list.pulls[3].author, 'ghost')
  assert.equal(list.more, false)
  assert.ok(calls.some(call => call.url === 'https://api.github.com/repos/org/repo/pulls?state=closed&sort=updated&direction=desc&per_page=50&page=2'))
  push = false
  assert.deepEqual((await as(() => api.list(project, '', 'anything', 'x'))).mergeMethods, [])
  assert.ok(calls.at(-1)!.url.includes('state=open') && calls.at(-1)!.url.endsWith('page=1'))
})

test('detail keeps unknown mergeability distinct and reports files beyond the first page', async () => {
  const { api } = service((_method, url) => [200, url.includes('/files') ? [{ filename: 'a.ts', status: 'added', additions: 3, deletions: 0 }] : pull])
  const detail = await as(() => api.detail(project, '', '7'))
  assert.equal(detail.mergeable, null)
  assert.equal(detail.body, '')
  assert.equal(detail.headSha, sha)
  assert.equal(detail.changedFiles, 120)
  assert.deepEqual(detail.files, [{ path: 'a.ts', status: 'added', additions: 3, deletions: 0 }])
})

test('create, merge, close, and reopen send exactly one validated request', async () => {
  const { api, calls } = service(() => [200, pull])
  assert.deepEqual(await as(() => api.create(project, '', { title: ' Add ', body: '', head: 'topic', base: 'main', draft: true })), { number: 7 })
  await as(() => api.act(project, '', { number: 7, action: 'merge', method: 'squash', sha }))
  await as(() => api.act(project, '', { number: 7, action: 'close' }))
  await as(() => api.act(project, '', { number: 7, action: 'reopen' }))
  const base = 'https://api.github.com/repos/org/repo/pulls'
  assert.deepEqual(calls, [
    { method: 'POST', url: base, body: { title: 'Add', head: 'topic', base: 'main', body: '', draft: true } },
    { method: 'PUT', url: `${base}/7/merge`, body: { merge_method: 'squash', sha } },
    { method: 'PATCH', url: `${base}/7`, body: { state: 'closed' } },
    { method: 'PATCH', url: `${base}/7`, body: { state: 'open' } },
  ])
  for (const input of [{ number: '7/merge', action: 'close' }, { number: 0, action: 'close' }, { number: 7, action: 'delete' }, { number: 7, action: 'merge', method: 'squash' }, { number: 7, action: 'merge', method: 'force', sha }]) await assert.rejects(as(() => api.act(project, '', input)))
  for (const input of [{ title: ' ', head: 'topic', base: 'main' }, { title: 'x', head: 'main', base: 'main' }, { title: 'x', base: 'main' }]) await assert.rejects(as(() => api.create(project, '', input)))
  assert.equal(calls.length, 4, 'invalid input never reaches GitHub')
})

test('GitHub failures map to login, push, access, and readable rejection errors', async () => {
  const failing = (status: number, body: unknown) => () => service(() => [status, body]).api.create(project, '', { title: 'x', head: 'topic', base: 'main' })
  await rejects(failing(401, {}), 428, /다시 로그인/)
  await rejects(failing(404, {}), 404, /권한/)
  await rejects(failing(422, { message: 'Validation Failed', errors: [{ field: 'head', code: 'invalid' }] }), 409, /먼저 Push/)
  await rejects(failing(422, { message: 'Validation Failed', errors: [{ message: 'No commits between main and topic' }] }), 409, /No commits between/)
  await rejects(failing(405, { message: 'Squash merges are not allowed' }), 409, /not allowed/)
  await rejects(failing(500, { message: 'internal' }), 503, /잠시 후/)
  const offline = new GitPullRequests(connections, (async () => { throw new Error('fixture-token leaked') }) as typeof fetch)
  await rejects(() => offline.act(project, '', { number: 7, action: 'close' }), 503, /새로고침해 확인/)
})

test('requires the requesting account connection and a GitHub remote before any request', async () => {
  const { api, calls } = service(() => [200, []])
  await assert.rejects(as(() => api.list(project, '', 'open', 1), 'b@example.test'), error => (error as GitConnectionError).code === 'git-auth-required')
  await assert.rejects(as(() => api.list(project, '', 'open', 1), null), error => (error as GitConnectionError).status === 403)
  await simpleGit(root).remote(['set-url', 'origin', 'https://gitlab.com/org/repo.git'])
  await assert.rejects(as(() => api.list(project, '', 'open', 1)), error => (error as GitConnectionError).code === 'git-provider-unsupported')
  assert.equal(calls.length, 0)
})
