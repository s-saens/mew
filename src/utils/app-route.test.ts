import assert from 'node:assert/strict'
import test from 'node:test'
import { appRoute, parsePublicPagePath, parsePublicSharePath, publicPageAddress } from '../../shared/app-route.ts'

test('application routes distinguish workspace, public shares and missing pages', () => {
  for (const path of ['/', '/index.html', '/p:4321', '/p:4321/docs', '/__mew_app']) assert.equal(appRoute(path), 'workspace')
  assert.equal(appRoute('/p:4321', '/demo/'), 'not-found')
  for (const type of ['f', 'd']) for (const suffix of ['', '/']) {
    const path = `/share/${type}/${'a'.repeat(43)}${suffix}`
    assert.equal(appRoute(path), 'share')
    assert.deepEqual(parsePublicSharePath(path), { type, id: 'a'.repeat(43) })
  }
  for (const path of ['/404', '/share', '/share/f/short', `/share/x/${'a'.repeat(43)}`, `/share/f/${'a'.repeat(44)}`, '/assets/missing.js']) {
    assert.equal(appRoute(path), 'not-found', path)
  }
  assert.equal(appRoute('/demo/', '/demo/'), 'workspace')
  assert.equal(appRoute('/demo/missing', '/demo/'), 'not-found')
})

test('public page routes address a name or code and a path inside it', () => {
  assert.equal(appRoute('/aZ3kP9qx'), 'page')
  assert.deepEqual(parsePublicPagePath('/aZ3kP9qx'), { key: 'aZ3kP9qx', path: '' })
  assert.deepEqual(parsePublicPagePath('/%EC%9E%91%EC%97%85/%ED%95%9C%EA%B8%80/a%20b.md'), { key: '작업', path: '한글/a b.md' })
  assert.equal(publicPageAddress('작업', '한글/a b.md'), '/%EC%9E%91%EC%97%85/%ED%95%9C%EA%B8%80/a%20b.md')
  assert.equal(publicPageAddress('aZ3kP9qx'), '/aZ3kP9qx')
  for (const path of ['/', '/api/raw', '/assets/x.js', '/3000', '/.hidden/x', '/saens/%2e%2e/x', '/saens/a%2Fb', '/saens/%E0%A4%A']) {
    assert.equal(parsePublicPagePath(path), null, path)
  }
  assert.equal(appRoute('/demo/saens/x.md', '/demo/'), 'not-found')
})
