import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import express from 'express'
import { WebSocketServer } from 'ws'
import type { RemoteFrame } from '../shared/remote-access.ts'
import type { MewlinkIdentity } from '../shared/mewlink-identity.ts'

test('owner-approved external identity uses local permissions without creating a password session', { timeout: 30_000 }, async t => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-remote-identity-'))
  process.env.MEW_DATA_DIR = path.join(temporary, 'data')
  const auth = await import('./auth.ts')
  const identities = await import('./mewlink-identities.ts')
  const { createRemoteAuthentication, REMOTE_LOGIN_TIMEOUT } = await import('./remote-authentication.ts')
  const { createAuthRouter, checkOrigin } = await import('./authRoutes.ts')
  const { createMewlinkAdminRouter } = await import('./mewlink-auth-routes.ts')
  const { attachAuthContext, resolveAuth } = await import('./reqAuth.ts')
  const { remoteDispatcher } = await import('./remote-access-dispatch.ts')
  const { accessRevision } = await import('./access-policy.ts')
  const password = 'local-owner-password-2026'
  auth.upsertUser('owner@example.test', { hash: auth.hashPassword(password), role: 'owner', mustChangePassword: false, createdAt: 1, passwordChangedAt: 0 })
  auth.upsertUser('temporary@example.test', { hash: auth.hashPassword(password), role: 'member', mustChangePassword: true, createdAt: 1, passwordChangedAt: 0 })
  const identity: MewlinkIdentity = { issuer: 'https://mew.saens.kr', subject: 'external_account_abcdefghijklmnop', displayName: '외부 사용자', provider: 'google', username: 'external-user' }
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }))

  function harness(identity: MewlinkIdentity | null = null, initial: string | null = null) {
    const authentication = createRemoteAuthentication(identity)
    authentication.resume(initial)
    let closed = false, sequence = 0
    const app = express(), server = http.createServer(app), frames: RemoteFrame[] = []
    app.use(checkOrigin)
    app.use('/api/auth', createAuthRouter())
    app.use('/api', attachAuthContext)
    app.use('/api/admin/mewlink', createMewlinkAdminRouter())
    app.get('/api/work', (req, res) => res.json(resolveAuth(req)))
    app.get('/api/pending', (_req, res) => res.write('private'))
    app.use((error: Error & { type?: string }, _req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (error.type === 'request.aborted') { res.end(); return }
      next(error)
    })
    const wss = new WebSocketServer({ noServer: true })
    server.on('upgrade', (req, socket, head) => wss.handleUpgrade(req, socket, head, ws => ws.send(resolveAuth(req).email ?? 'guest')))
    let dispatcher: ReturnType<typeof remoteDispatcher>
    dispatcher = remoteDispatcher(server, {
      send: async raw => {
        const frame = JSON.parse(raw) as RemoteFrame
        frames.push(frame)
        if (frame.type === 'response' || frame.type === 'chunk') setImmediate(() => { void dispatcher.receive(JSON.stringify({ type: 'credit', id: frame.id })) })
      }, close: () => { closed = true },
    }, authentication.current, identity?.issuer ?? 'https://mew.saens.kr', {
      alive: () => !closed && authentication.ready(), ...authentication, clientIp: '198.51.100.9', accessRevision,
    })
    const until = async (predicate: () => boolean) => {
      const deadline = performance.now() + 4000
      while (!predicate()) { if (performance.now() > deadline) throw new Error('External login request timed out'); await new Promise(resolve => setTimeout(resolve, 5)) }
    }
    const request = async (url: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) => {
      const id = String(++sequence)
      await dispatcher.receive(JSON.stringify({ type: 'request', id, method, path: url, headers: { 'content-type': 'application/json', ...headers } }))
      if (body !== undefined) await dispatcher.receive(JSON.stringify({ type: 'chunk', id, data: Buffer.from(JSON.stringify(body)).toString('base64') }))
      if (method !== 'GET' && method !== 'HEAD') await dispatcher.receive(JSON.stringify({ type: 'end', id }))
      await until(() => frames.some(frame => frame.id === id && frame.type === 'end'))
      const response = frames.find((frame): frame is Extract<RemoteFrame, { type: 'response' }> => frame.id === id && frame.type === 'response')!
      const bytes = frames.filter((frame): frame is Extract<RemoteFrame, { type: 'chunk' }> => frame.id === id && frame.type === 'chunk').map(frame => Buffer.from(frame.data, 'base64'))
      return { ...response, json: () => JSON.parse(Buffer.concat(bytes).toString()) }
    }
    t.after(() => { dispatcher.close(); wss.close(); server.closeAllConnections() })
    return { authentication, dispatcher, server, frames, until, request, closed: () => closed }
  }

  const owner = harness(null, auth.createSession('owner@example.test'))
  const visitor = harness(identity)


  await t.test('central identities and browser-supplied emails cannot grant local rights', async () => {
    assert.equal((await visitor.request('/api/auth/me')).json().authenticated, false)
    assert.equal((await visitor.request('/api/work')).status, 401)
    assert.equal((await visitor.request('/api/admin/mewlink')).status, 401)
    assert.equal((await visitor.request('/api/auth/mewlink/login', 'POST')).status, 403)
    const anonymous = harness()
    assert.equal((await anonymous.request('/api/auth/mewlink')).json().state, 'unavailable')
    assert.equal((await anonymous.request('/api/auth/mewlink/request', 'POST', { identity })).status, 401)
    assert.equal((await visitor.request('/api/auth/mewlink/request', 'POST')).status, 401)
    assert.equal((await owner.request('/api/admin/mewlink/requests/legacy/approve', 'POST', { role: 'owner' })).status, 404)
    assert.equal((await owner.request('/api/admin/mewlink/requests/legacy/deny', 'POST')).status, 404)
    assert.deepEqual((await owner.request('/api/admin/mewlink')).json(), { links: [], requests: [] })
    assert.equal(auth.listUsers().length, 1)
  })

  await t.test('only an authenticated password owner can link the verified identity; revocation invalidates its remote session', async () => {
    const local = harness(identity, auth.createSession('owner@example.test'))
    const linked = await local.request('/api/auth/mewlink/link', 'POST', { previousAccountId: null })
    assert.equal(linked.status, 200)
    const link = linked.json().link
    assert.equal((await visitor.request('/api/auth/mewlink/login', 'POST')).json().email, 'owner@example.test')
    assert.equal((await visitor.request('/api/work')).json().role, 'owner')
    assert.equal((await visitor.request('/api/auth/mewlink/link', 'POST', { previousAccountId: null })).status, 403)
    const remote = harness(identity)
    assert.equal((await remote.request('/api/auth/me')).json().authenticationMethod, 'mewlink')
    assert.equal((await owner.request('/api/admin/mewlink/links/' + link.id, 'DELETE')).status, 200)
    assert.equal((await remote.request('/api/work')).status, 401)
    assert.equal(remote.authentication.current(), null)
  })

  await t.test('a delayed self-link cannot run after a password session transition', async () => {
    const selfIdentity = { ...identity, subject: 'self_link_delayed_abcdefghijklmnop' }
    const h = harness(selfIdentity, auth.createSession('owner@example.test'))
    await h.dispatcher.receive(JSON.stringify({ type: 'request', id: 'delayed-self-link', method: 'POST', path: '/api/auth/mewlink/link', headers: { 'content-type': 'application/json' } }))
    await h.dispatcher.receive(JSON.stringify({ type: 'chunk', id: 'delayed-self-link', data: Buffer.from('{"previousAccountId":null}').toString('base64') }))
    await new Promise(resolve => setImmediate(resolve))
    assert.equal((await h.request('/api/auth/login', 'POST', { email: 'owner@example.test', password })).status, 200)
    await h.dispatcher.receive(JSON.stringify({ type: 'end', id: 'delayed-self-link' }))
    assert.ok(h.frames.some(frame => frame.id === 'delayed-self-link' && frame.type === 'error' && frame.code === 'permission-revoked'))
    assert.equal(identities.resolveMewlinkSession(selfIdentity), null)
  })

  await t.test('anonymous login windows remain bounded when no local or approved identity authenticates', async subt => {
    const authentication = createRemoteAuthentication(null)
    const now = Date.now()
    assert.equal(authentication.ready(), true)
    subt.mock.timers.enable({ apis: ['Date'], now: now + REMOTE_LOGIN_TIMEOUT + 1 })
    assert.equal(authentication.ready(), false)
  })
})
