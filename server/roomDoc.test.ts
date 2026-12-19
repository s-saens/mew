import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test from 'node:test'
import * as Y from 'yjs'
import { createRoomDoc, roomBackend } from './roomDoc.ts'

test('room discovery prefers installed Yrs and respects explicit selection', () => {
  const previous = process.env.MEW_COLLAB_RUST
  try {
    delete process.env.MEW_COLLAB_RUST
    const installed = existsSync(new URL('../native/collab/mew-collab.node', import.meta.url))
    assert.equal(roomBackend(), installed ? 'rust' : 'wasm')
    const room = createRoomDoc()
    const client = new Y.Doc()
    const peer = new Y.Doc()
    try {
      const text = client.getText('source')
      text.insert(0, '한글📝')
      Y.applyUpdate(peer, room.applyUpdate(Y.encodeStateAsUpdate(client))!)
      assert.equal(peer.getText('source').toString(), '한글📝')
      text.delete(0, 2)
      Y.applyUpdate(peer, room.applyUpdate(Y.encodeStateAsUpdate(client, room.stateVector()))!)
      assert.equal(peer.getText('source').toString(), '📝')
    } finally {
      client.destroy()
      peer.destroy()
      room.destroy()
    }
    process.env.MEW_COLLAB_RUST = '0'
    assert.equal(roomBackend(), 'wasm')
    process.env.MEW_COLLAB_RUST = '1'
    assert.equal(roomBackend(), 'rust')
  } finally {
    if (previous === undefined) delete process.env.MEW_COLLAB_RUST
    else process.env.MEW_COLLAB_RUST = previous
  }
})
