import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import express from 'express'
import { createSession, upsertUser } from './auth.ts'
import { setFileRule } from './access-policy.ts'
import { attachAuthContext } from './reqAuth.ts'

test('only owner devices can reach workspace handlers, including with historic guest grants', async t => {
  const owner = 'owner@example.test', former = 'former@example.test'
  const record = { hash: 'fixture', mustChangePassword: false, createdAt: 1, passwordChangedAt: 0 }
  upsertUser(owner, { ...record, role: 'owner' })
  upsertUser(former, { ...record, role: 'manager' })
  setFileRule('guest', '.workspace', '', 'edit')

  const app = express()
  app.use('/api', attachAuthContext)
  app.all('/api/file', (_req, res) => res.sendStatus(204))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const url = `http://127.0.0.1:${address.port}/api/file`
  for (const method of ['GET', 'PUT']) {
    for (const token of ['', createSession(former)]) {
      const response = await fetch(url, { method, headers: { cookie: 'mew_session=' + token } })
      assert.equal(response.status, 403)
      assert.equal(response.headers.get('cache-control'), 'no-store')
    }
    for (const token of [createSession(owner), createSession(owner)]) {
      assert.equal((await fetch(url, { method, headers: { cookie: 'mew_session=' + token } })).status, 204)
    }
  }
})
