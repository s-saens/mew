import assert from 'node:assert/strict'
import test from 'node:test'
import * as Yrs from 'ywasm'
import * as Y from 'yjs'
import { applySourceEdit, indexHotview } from './hotview-pages.ts'
import { sourceEdit, YrsReplica } from './yrs-replica.ts'

test('offline page edits converge through state vectors, including emoji and deletion-only updates', () => {
  const initial = 'first 😊\n\nsecond 😀\n\nthird'
  const clients = [0, 1].map(() => {
    const sent: Uint8Array[] = []
    const replica = new YrsReplica(Yrs, true, update => sent.push(update))
    const text = replica.source!
    let buffer = { source: '', pages: indexHotview('') }
    function edit(before: string, after: string) {
      const offset = buffer.source.indexOf(before)
      assert.ok(offset >= 0)
      const patch = sourceEdit(before, after, offset)
      text.edit(patch)
      buffer = applySourceEdit(buffer, patch)
    }
    function attach() {
      buffer = { source: text.read(), pages: indexHotview(text.read(), 5) }
      text.subscribe(edits => { buffer = edits.reduce(applySourceEdit, buffer) })
    }
    return { replica, text, sent, edit, attach, read: () => buffer.source }
  })
  const [a, b] = clients
  try {
    a.text.initialize(initial, true)
    b.replica.receive(a.sent[0])
    assert.equal(b.text.initialize('stale', false), initial)
    // The initial snapshot normally arrives before an editor subscribes.
    assert.equal(b.text.read(), initial)
    assert.equal(b.sent.length, 0)
    for (const client of clients) client.attach()
    a.edit('😊', '😄')
    b.edit('second', '두 번째')
    const fromA = a.replica.diff(b.replica.vector())
    a.replica.receive(b.replica.diff(a.replica.vector()))
    b.replica.receive(fromA)
    for (const client of clients) {
      assert.equal(client.text.read(), 'first 😄\n\n두 번째 😀\n\nthird')
      assert.equal(client.read(), client.text.read())
    }
    b.edit('😀', '')
    a.replica.receive(b.sent.at(-1)!)
    assert.equal(a.read(), b.read())
    assert.equal(a.read(), a.text.read())
    assert.equal(a.sent.length, 2)
    assert.equal(b.sent.length, 2)
  } finally {
    for (const { replica } of clients) replica.destroy()
  }
})

test('the Yrs file replica retains binding XML and concurrent local updates across reconnect', () => {
  const peer = new Y.Doc()
  const packets: Uint8Array[] = []
  const replica = new YrsReplica(Yrs, false, update => packets.push(update))
  try {
    const root = replica.getXmlFragment('default')
    const node = new Yrs.YXmlElement('paragraph', {}, [])
    replica.edit(null, txn => {
      root.insert(0, node, txn)
      node.push(new Yrs.YXmlText('한글', {}), txn)
    })
    Y.applyUpdate(peer, packets[0])
    const peerRoot = peer.getXmlFragment('default')
    assert.equal(peerRoot.toString(), root.toString(undefined))
    replica.edit(null, txn => node.setAttribute('align', 'right', txn))
    peerRoot.insert(1, [new Y.XmlElement('horizontalRule')])
    const incoming = Y.encodeStateAsUpdate(peer, replica.vector())
    replica.receive(incoming)
    Y.applyUpdate(peer, replica.diff(Y.encodeStateVector(peer)))
    // XML stringifiers differ in tag case. Compare the actual node name and attributes.
    assert.equal(root.length(undefined), peerRoot.length)
    assert.equal(root.firstChild(undefined).nextSibling(undefined).name(undefined), (peerRoot.get(1) as Y.XmlElement).nodeName)
    assert.equal((peerRoot.get(0) as Y.XmlElement).getAttribute('align'), node.getAttribute('align', undefined))
    assert.equal(packets.length, 2)
  } finally {
    replica.destroy()
    peer.destroy()
  }
})
