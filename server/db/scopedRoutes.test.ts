import '../test-isolated-data.ts'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import { once } from 'node:events'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import express from 'express'
import { setFeature, setFileRule } from '../access-policy.ts'
import { pathsForWorkspace, workspaceContext } from '../paths.ts'
import type { RequestAuth } from '../reqAuth.ts'
import { createDbRouter } from './routes.ts'
import type { getScopedDatabaseView } from './databaseService.ts'

test('scoped DB GET checks the saved block and file permissions before reading a snapshot', async t => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-scoped-db-route-'))
  const root = path.join(base, 'active'), other = path.join(base, 'other')
  t.after(() => fs.rm(base, { recursive: true, force: true }))
  await Promise.all([fs.mkdir(path.join(root, 'docs'), { recursive: true }), fs.mkdir(other)])
  const id = randomUUID(), block = `<div data-mew-db="${id}"></div>`
  await fs.writeFile(path.join(root, 'docs', 'Projects.md'), block)
  await fs.writeFile(path.join(root, 'root.md'), block)
  await fs.writeFile(path.join(other, 'foreign.md'), block)
  await fs.writeFile(path.join(root, 'docs', 'sample.md'), ['\x60\x60\x60html', block, '\x60\x60\x60'].join('\n'))
  await fs.symlink(path.join(other, 'foreign.md'), path.join(root, 'docs', 'link.md'))

  const auth: RequestAuth = { email: 'reader@example.test', role: 'member', mustChangePassword: false }
  const calls: Parameters<typeof getScopedDatabaseView>[] = []
  const app = express()
  app.use((req, _res, next) => {
    req.auth = auth
    workspaceContext.run({ ...pathsForWorkspace(root, auth.email), explicit: true }, next)
  })
  app.use('/db', createDbRouter(async (...args) => {
    calls.push(args)
    return { id, title: 'Projects', kind: 'managed', editable: false, columns: [], rows: [] }
  }))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())))
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}/db`
  const read = (project: string, documentPath?: string, dbId = id) => {
    const query = new URLSearchParams({ project, allRows: 'true' })
    if (documentPath !== undefined) query.set('documentPath', documentPath)
    return fetch(`${origin}/${dbId}?${query}`)
  }

  for (const proof of [undefined, 'absent.md', 'sample.md', 'link.md', '../root.md', path.join(root, 'docs', 'Projects.md')]) {
    assert.equal((await read('docs', proof)).status, 404)
  }
  assert.equal((await read('docs', 'Projects.md', randomUUID())).status, 404)
  assert.equal((await fetch(origin)).status, 503)
  assert.equal((await fetch(origin + '/' + id + '/rows', { method: 'POST' })).status, 503)
  assert.equal(calls.length, 0)

  const options = { allowUnboundLegacy: false, allRows: true }
  const filesRoot = await fs.realpath(root), docsRoot = path.join(filesRoot, 'docs')
  assert.equal((await read('docs', 'Projects.md')).status, 200)
  assert.deepEqual(calls.pop(), ['docs', id, { project: 'docs', fileRoot: docsRoot, alternateFileRoot: filesRoot }, options])
  assert.equal((await read('.workspace', 'docs/Projects.md')).status, 200)
  assert.deepEqual(calls.pop(), ['docs', id, { project: '.workspace', fileRoot: filesRoot, alternateFileRoot: docsRoot }, options])
  assert.equal((await read('.workspace', 'root.md')).status, 200)
  assert.deepEqual(calls.pop(), ['docs', id, { project: '.workspace', fileRoot: filesRoot }, options])

  auth.role = 'owner'
  assert.equal((await read('docs', 'Projects.md')).status, 200)
  assert.equal(calls.pop()?.[3].allowUnboundLegacy, true)
  workspaceContext.run(pathsForWorkspace(other, auth.email), () => setFileRule(auth.email!, '.workspace', 'private.md', 'deny'))
  assert.equal((await read('docs', 'Projects.md')).status, 200)
  assert.equal(calls.pop()?.[3].allowUnboundLegacy, false, 'a read denial in another workspace rules out unbound legacy data')

  workspaceContext.run(pathsForWorkspace(root, auth.email), () => setFileRule(auth.email!, '.workspace', 'root.md', 'deny'))
  assert.equal((await read('.workspace', 'docs/Projects.md')).status, 403)
  assert.equal((await read('docs', 'Projects.md')).status, 200)
  assert.deepEqual(calls.pop(), ['docs', id, { project: 'docs', fileRoot: docsRoot }, options])
  setFeature(auth.email!, 'database', false)
  assert.equal((await read('docs', 'Projects.md')).status, 403)
  assert.equal(calls.length, 0)
})
