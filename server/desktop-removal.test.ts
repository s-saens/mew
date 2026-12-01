import test from 'node:test'
import assert from 'node:assert/strict'
import { remotePath } from '../shared/remote-access.ts'

test('Mewlink rejects the retired desktop, video browser and DOM browser sockets', () => {
  for (const path of ['/api/remote-desktop/ws', '/api/browser-desktop/ws', '/api/dom-browser/ws']) {
    assert.equal(remotePath(path, true), false, path)
  }
})
