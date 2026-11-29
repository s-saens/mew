import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import express from 'express'
import { WebSocket } from 'ws'
import { defaultCapabilities, normalizeFeatureOverrides } from '../shared/access-policy.ts'
import type { RequestAuth } from './reqAuth.ts'

test('native browser defaults and overrides ignore removed desktop, localhost and legacy browser grants', () => {
  for (const role of ['owner', 'manager'] as const) assert.equal(defaultCapabilities(role).nativeBrowser, true)
  for (const role of ['member', 'guest'] as const) assert.equal(defaultCapabilities(role).nativeBrowser, false)
  assert.deepEqual(normalizeFeatureOverrides({ browser: true, desktop: true }), {})
  assert.deepEqual(normalizeFeatureOverrides({ browser: true, nativeBrowser: false }), { nativeBrowser: false })
  assert.deepEqual(normalizeFeatureOverrides({ browser: false, nativeBrowser: true, portPreview: true }), { nativeBrowser: true })
})

test('the native browser socket rechecks persisted owner permissions', async t => {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-native-browser-access-'))
  process.env.MEW_DATA_DIR = temporary
  const { setFeature } = await import('./access-policy.ts')
  const account = 'owner@example.test'
  const auth: RequestAuth = { email: account, role: 'owner', mustChangePassword: false }
  const server = express().listen(0, '127.0.0.1'); await once(server, 'listening')
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await fs.rm(temporary, { recursive: true, force: true }) })
  const address = server.address(); assert.ok(address && typeof address !== 'string')
  const origin = `http://127.0.0.1:${address.port}`
  const { attachDomBrowserWebSocket } = await import('./dom-browser.ts')
  attachDomBrowserWebSocket(server, () => auth)
  const endpoint = origin.replace('http:', 'ws:') + '/api/dom-browser/ws'
  setFeature(account, 'nativeBrowser', false)
  const denied = new WebSocket(endpoint, { origin }); denied.on('error', () => {})
  const rejection = await once(denied, 'unexpected-response')
  assert.equal(rejection[1].statusCode, 403)
  rejection[1].resume(); denied.terminate()
  setFeature(account, 'nativeBrowser', true)
  const allowed = new WebSocket(endpoint, { origin }); allowed.on('error', () => {})
  await once(allowed, 'open')
  const revoked = once(allowed, 'close')
  setFeature(account, 'nativeBrowser', false); await revoked
})
