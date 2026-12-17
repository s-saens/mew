import test from 'node:test'
import assert from 'node:assert/strict'
import { configurePortPreviewBaseUrl } from './port-preview-url.ts'
import { publicShareUrl } from './public-share-url.ts'

const token = 'a'.repeat(43)

test('public shares preserve localhost/custom origins and validated public device paths', t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'location')
  t.after(() => { configurePortPreviewBaseUrl(); if (previous) Object.defineProperty(globalThis, 'location', previous); else Reflect.deleteProperty(globalThis, 'location') })
  for (const origin of ['http://localhost:5000', 'https://workspace.example.test']) {
    Object.defineProperty(globalThis, 'location', { configurable: true, value: new URL(origin + '/?project=private') })
    configurePortPreviewBaseUrl()
    assert.equal(publicShareUrl(`/share/f/${token}`), `${origin}/share/f/${token}`)
    assert.equal(publicShareUrl('/saens-1/.mew/wiki/Tasks.md'), `${origin}/saens-1/.mew/wiki/Tasks.md`)
  }
  configurePortPreviewBaseUrl('https://mew.run/someone/laptop')
  assert.equal(publicShareUrl(`/share/d/${token}`), `https://mew.run/someone/laptop/share/d/${token}`)
  assert.equal(publicShareUrl('/saens/a%20b.md'), 'https://mew.run/someone/laptop/saens/a%20b.md')
})

test('invalid remote bases and share identifiers fail without exposing the internal app origin', t => {
  t.after(() => configurePortPreviewBaseUrl())
  for (const base of [null, 'https://app.mew.run/launch/token/extra', 'https://mew.run/someone/laptop?session=private']) {
    configurePortPreviewBaseUrl(base)
    assert.throws(() => publicShareUrl(`/share/f/${token}`), /기기 주소/)
  }
  configurePortPreviewBaseUrl('https://mew.run/someone/laptop')
  for (const address of ['', '//evil.test/x', '/share/f/' + 'a'.repeat(42), '/saens', '/api/raw', '/saens/x.md?token=1', 'https://evil.test/saens/x.md']) assert.throws(() => publicShareUrl(address), /공개 링크/, address)
})
