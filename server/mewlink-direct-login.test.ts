import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import { remoteKeyPair, signRemoteToken } from '../shared/remote-access-crypto.ts'
import type { MewlinkIdentity } from '../shared/mewlink-identity.ts'

test('the registering central account signs in directly and over P2P as the local owner', { timeout: 30_000 }, async t => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-direct-mewlink-'))
  process.env.MEW_DATA_DIR = path.join(temporary, 'data')
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }))
  const auth = await import('./auth.ts')
  const links = await import('./mewlink-identities.ts')
  const { saveRemoteRegistration } = await import('./remote-access-state.ts')
  const { createRemoteAuthentication } = await import('./remote-authentication.ts')
  const { createAuthRouter, checkOrigin } = await import('./authRoutes.ts')

  const central = 'https://link.mew.run', centralKeys = await remoteKeyPair(), hostKeys = await remoteKeyPair()
  const owner: MewlinkIdentity = { issuer: central, subject: 'central_owner_account_0001', displayName: 'Owner', provider: 'github', username: 'owner' }
  const stranger: MewlinkIdentity = { ...owner, subject: 'central_other_account_0002', username: 'other' }
  const registration = { origin: central, instance: 'instance_abcdefghijklmnopq', owner: owner.subject, name: 'home', ...hostKeys, centralKey: centralKeys.publicKey, accounts: { [owner.subject]: 'owner@example.test' } }
  auth.upsertUser('owner@example.test', { hash: auth.hashPassword('local-owner-password-2026'), role: 'owner', mustChangePassword: false, createdAt: 1, passwordChangedAt: 0 })
  saveRemoteRegistration(registration)

  await t.test('only the registration account is adopted, and only as the first binding', () => {
    links.adoptRegisteredMewlinkIdentity(stranger, registration)
    links.adoptRegisteredMewlinkIdentity({ ...owner, issuer: 'https://evil.test' }, registration)
    assert.equal(links.listMewlinkAccess().links.length, 0)
    assert.equal(createRemoteAuthentication(owner).current(), null, 'adoption is explicit, not a side effect of resolution')
    links.adoptRegisteredMewlinkIdentity(owner, registration)
    links.adoptRegisteredMewlinkIdentity(owner, registration)
    assert.equal(links.listMewlinkAccess().links.length, 1)
    assert.equal(createRemoteAuthentication(owner).current()?.email, 'owner@example.test')
    assert.equal(createRemoteAuthentication(stranger).current(), null)
  })

  const app = express()
  app.use(checkOrigin)
  app.use('/api/auth', createAuthRouter())
  const server = http.createServer(app)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const post = (url: string, body: unknown, cookie = '', from = origin) => fetch(origin + url, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: from, ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) })
  const start = async () => {
    const response = await post('/api/auth/mewlink/direct', {})
    assert.equal(response.status, 200)
    const cookie = response.headers.get('set-cookie')!.split(';')[0], url = new URL(((await response.json()) as { url: string }).url)
    assert.equal(url.origin + url.pathname, `${central}/login/${registration.instance}`)
    assert.equal(url.searchParams.get('return'), origin)
    assert.equal(url.searchParams.get('issuer'), central)
    assert.equal(cookie, `mew_mewlink_login=${url.searchParams.get('state')}`)
    return { cookie, state: url.searchParams.get('state')! }
  }
  const assertion = (state: string, claims: Record<string, unknown> = {}, identity = owner) => signRemoteToken(centralKeys.privateKey, central, 'mew-direct-login', identity.subject, { instance: registration.instance, state, returnOrigin: origin, identity, ...claims }, 60_000)

  await t.test('direct login needs the same browser state, origin and a single-use central assertion', async () => {
    assert.deepEqual(await (await fetch(`${origin}/api/auth/mewlink/direct`)).json(), { available: true })
    const forged = await start()
    assert.equal((await post('/api/auth/mewlink/direct/complete', { token: await signRemoteToken(hostKeys.privateKey, central, 'mew-direct-login', owner.subject, { instance: registration.instance, state: forged.state, returnOrigin: origin, identity: owner }, 60_000) }, forged.cookie)).status, 401)
    assert.equal((await post('/api/auth/mewlink/direct/complete', { token: await assertion(forged.state) }, forged.cookie)).status, 400, 'a failed attempt consumes the state')
    const elsewhere = await start()
    assert.equal((await post('/api/auth/mewlink/direct/complete', { token: await assertion(elsewhere.state, { returnOrigin: 'https://evil.test' }) }, elsewhere.cookie)).status, 401)
    const withoutCookie = await start()
    assert.equal((await post('/api/auth/mewlink/direct/complete', { token: await assertion(withoutCookie.state) })).status, 400)
    const unlinked = await start()
    assert.equal((await post('/api/auth/mewlink/direct/complete', { token: await assertion(unlinked.state, {}, stranger) }, unlinked.cookie)).status, 403)

    const { cookie, state } = await start()
    const token = await assertion(state)
    const response = await post('/api/auth/mewlink/direct/complete', { token }, cookie)
    assert.equal(response.status, 200)
    const session = response.headers.getSetCookie().find(value => value.startsWith('mew_session='))!.split(';')[0]
    const me = await (await fetch(`${origin}/api/auth/me`, { headers: { Cookie: session } })).json() as { email: string; authenticationMethod: string }
    assert.equal(me.email, 'owner@example.test')
    assert.equal(me.authenticationMethod, 'mewlink')
    assert.equal((await post('/api/auth/mewlink/direct/complete', { token }, cookie)).status, 400, 'replay is rejected')

    links.unlinkMewlinkIdentity(links.listMewlinkAccess().links[0].id)
    assert.equal(((await (await fetch(`${origin}/api/auth/me`, { headers: { Cookie: session } })).json()) as { authenticated: boolean }).authenticated, false, 'unlinking revokes the direct session')
  })
})
