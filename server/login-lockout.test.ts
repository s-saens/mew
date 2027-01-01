import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import test from 'node:test'
import express from 'express'
import { hashPassword, upsertUser } from './auth.ts'
import { createAuthRouter } from './authRoutes.ts'
import { createMfaLoginChallenge } from './mfa.ts'

test('a stranger cannot block the owner from the second sign-in step, and guesses stay limited', async t => {
  const email = 'owner@example.test'
  upsertUser(email, { hash: hashPassword('local-secure-password-2026'), role: 'owner', mustChangePassword: false, createdAt: 1, passwordChangedAt: 0 })
  const app = express()
  app.use('/api/auth', createAuthRouter())
  const server = app.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const verify = async (mfaToken: string, ip: string) => (await fetch(origin + '/api/auth/login/mfa', {
    method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify({ mfaToken, code: '000000' }),
  })).status

  for (let index = 0; index < 30; index++) assert.equal(await verify('junk', `203.0.113.${index}`), 401)
  const challenge = createMfaLoginChallenge(email)
  assert.equal(await verify(challenge, '192.0.2.1'), 401, 'the owner can still try')
  // Someone with the password gets ten guesses, whatever address each one comes from.
  for (let index = 0; index < 9; index++) assert.equal(await verify(createMfaLoginChallenge(email), `198.51.100.${index}`), 401)
  assert.equal(await verify(createMfaLoginChallenge(email), '198.51.100.99'), 429)
  for (let index = 0; index < 10; index++) await verify('junk', '203.0.113.200')
  assert.equal(await verify('junk', '203.0.113.200'), 429, 'a stranger still blocks their own address')

  const broken = await fetch(origin + '/api/auth/me', { headers: { cookie: 'broken=%; mew_session=unknown' } })
  assert.equal(broken.status, 200)
  assert.equal((await broken.json() as { authenticated: boolean }).authenticated, false)
})
