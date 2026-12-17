import assert from 'node:assert/strict'
import test from 'node:test'
import { appRoute, parsePublicPagePath, parsePublicSharePath, publicPageAddress } from '../../shared/app-route.ts'

test('application routes distinguish workspace, public shares and missing pages', () => {
  for (const path of ['/', '/index.html']) assert.equal(appRoute(path), 'workspace')
  for (const type of ['f', 'd']) for (const suffix of ['', '/']) {
    const path = `/share/${type}/${'a'.repeat(43)}${suffix}`
    assert.equal(appRoute(path), 'share')
    assert.deepEqual(parsePublicSharePath(path), { type, id: 'a'.repeat(43) })
  }
  for (const path of ['/404', '/missing', '/share', '/share/f/short', `/share/x/${'a'.repeat(43)}`, `/share/f/${'a'.repeat(44)}`, '/assets/missing.js']) {
    assert.equal(appRoute(path), 'not-found', path)
  }
  assert.equal(appRoute('/demo/', '/demo/'), 'workspace')
  assert.equal(appRoute('/demo/missing', '/demo/'), 'not-found')
})

test('public page routes address a project ID and project-relative path', () => {
  assert.equal(appRoute('/saens/.mew/wiki/Tasks.md'), 'page')
  assert.deepEqual(parsePublicPagePath('/saens/.mew/wiki/Tasks.md'), { project: 'saens', path: '.mew/wiki/Tasks.md' })
  assert.deepEqual(parsePublicPagePath('/my-1/%ED%95%9C%EA%B8%80/a%20b.md'), { project: 'my-1', path: '한글/a b.md' })
  assert.equal(publicPageAddress('my-1', '한글/a b.md'), '/my-1/%ED%95%9C%EA%B8%80/a%20b.md')
  for (const path of ['/saens', '/api/raw', '/assets/x.js', '/3000/x', '/.hidden/x', '/saens/%2e%2e/x', '/saens/a%2Fb', '/saens/%E0%A4%A']) {
    assert.equal(parsePublicPagePath(path), null, path)
  }
  assert.equal(appRoute('/demo/saens/x.md', '/demo/'), 'not-found')
})
