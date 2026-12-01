import test from 'node:test'
import assert from 'node:assert/strict'
import { configurePortPreviewBaseUrl, localAppPreviewTarget, localAppPreviewUrl } from './port-preview-url.ts'
import { appPreviewRequestPath } from './port-preview-remote.ts'

test('app tabs use the connected Mew address or device launcher and preserve the loopback URL', t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'location')
  Object.defineProperty(globalThis, 'location', { configurable: true, value: new URL('http://100.64.0.1:5000/') })
  t.after(() => { configurePortPreviewBaseUrl(); if (previous) Object.defineProperty(globalThis, 'location', previous); else Reflect.deleteProperty(globalThis, 'location') })
  configurePortPreviewBaseUrl()
  const link = 'https://[::1]:5173/caf%C3%A9/?q=x%26b#part'
  const direct = new URL(localAppPreviewUrl(link))
  assert.equal(direct.origin + direct.pathname, 'http://100.64.0.1:5000/__mew_app')
  assert.equal(direct.searchParams.get('url'), link)
  configurePortPreviewBaseUrl('https://link.example.test/owner/laptop')
  const remote = new URL(localAppPreviewUrl(link))
  assert.equal(remote.origin + remote.pathname, 'https://link.example.test/owner/laptop/__mew_app')
  assert.equal(remote.search, '')
  assert.equal(new URLSearchParams(remote.hash.slice(1)).get('url'), link)
  configurePortPreviewBaseUrl(null)
  assert.throws(() => localAppPreviewUrl('localhost:3000/a'), /기기 주소/)
})

test('local app targets support wildcard listener addresses and reject foreign or credential-bearing URLs', () => {
  assert.equal(localAppPreviewTarget('http://0.0.0.0:9000/sub'), 'http://127.0.0.1:9000/sub')
  assert.equal(localAppPreviewTarget('[::]:9000/sub'), 'http://[::1]:9000/sub')
  assert.equal(localAppPreviewTarget('localhost:5173'), 'http://localhost:5173/')
  for (const raw of ['https://example.test', 'http://@localhost:3000/', 'ftp://localhost', 'http://127.0.0.1:0', 'http://localhost\\bad']) assert.equal(localAppPreviewTarget(raw), null, raw)
})

test('the isolated preview frame can address only its app session', () => {
  assert.equal(appPreviewRequestPath('v1.fixture', '/assets/site.js?v=1'), '/api/port-preview/v1.fixture/raw/assets/site.js?v=1')
  assert.equal(appPreviewRequestPath('v1.fixture', '/__mew_preview_cookies'), '/api/port-preview/v1.fixture/cookies')
  for (const path of ['/../../../auth/me', '/a/%2e%2E/../cookie', '//invalid', '/a#fragment', '/file%2f..', '/a\tb']) assert.equal(appPreviewRequestPath('v1.fixture', path), null, path)
})
