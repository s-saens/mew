import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import express from 'express'
import test from 'node:test'

test('removed user and permission routes cannot mutate legacy accounts', { timeout: 30_000 }, async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-owner-routes-'))
  process.env.MEW_DATA_DIR = directory
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  const auth = await import('./auth.ts')
  const { createApiApp } = await import('./api.ts')
  const owner = 'owner@example.test', archived = 'other@example.test'
  const record = { hash: 'fixture', mustChangePassword: false, passwordChangedAt: 0, createdAt: 1 }
  auth.upsertUser(owner, { ...record, role: 'owner' })
  auth.upsertUser(archived, { ...record, role: 'manager' })
  const before = fs.readFileSync(path.join(directory, 'users.json'), 'utf8')
  const app = express()
  app.use((req, _res, next) => { req.auth = { email: owner, role: 'owner', mustChangePassword: false }; next() })
  app.use('/api', createApiApp())
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  })
  const address = server.address(); assert.ok(address && typeof address !== 'string')
  const base = `http://127.0.0.1:${address.port}/api`
  for (const [method, resource] of [
    ['GET', '/admin/users'], ['POST', '/admin/users'], ['DELETE', '/admin/users/' + archived],
    ['POST', '/admin/users/' + archived + '/reset-password'], ['PUT', '/admin/users/' + archived + '/role'],
    ['GET', '/admin/access'], ['PUT', '/admin/access/feature'], ['POST', '/admin/access/features/reset'], ['PUT', '/admin/access/path'],
  ]) {
    const result = await fetch(base + resource, { method })
    assert.equal(result.status, 404, method + ' ' + resource)
  }
  assert.deepEqual(await (await fetch(base + '/members')).json(), { members: [owner] })
  assert.equal(fs.readFileSync(path.join(directory, 'users.json'), 'utf8'), before)
})
