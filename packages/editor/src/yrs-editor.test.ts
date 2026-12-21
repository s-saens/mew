import test from 'node:test'
import assert from 'node:assert/strict'
import { Window } from 'happy-dom'
import * as Yrs from 'ywasm'
import { YrsDocument } from './yrs.ts'

const win = new Window({ url: 'http://localhost' })
for (const name of ['window', 'document', 'DOMParser', 'Node', 'Element', 'HTMLElement', 'Text', 'DocumentFragment', 'getComputedStyle', 'MutationObserver']) {
  if (!(name in globalThis)) Object.defineProperty(globalThis, name, { configurable: true, value: (win as unknown as Record<string, unknown>)[name] })
}
const { Editor } = await import('@tiptap/core')
const { yrsEditor } = await import('./yrs-editor.ts')
const { serverEditorExtensions } = await import('./serverExtensions.ts')

function open(doc: YrsDocument) {
  return new Editor({
    element: win.document.createElement('div') as never,
    extensions: [...serverEditorExtensions(), yrsEditor(doc)],
    content: '',
  })
}

test('direct XML bindings merge concurrent Unicode and mark edits, and undo only local changes', () => {
  const first = new YrsDocument(Yrs), second = new YrsDocument(Yrs)
  const a = open(first), b = open(second)
  const sync = () => {
    const one = first.diff(second.vector()), two = second.diff(first.vector())
    first.apply(two)
    second.apply(one)
    assert.deepEqual(a.getJSON(), b.getJSON())
  }
  try {
    first.seed(() => a.commands.setContent('가🌏나다\n\n| left | right |\n| --- | --- |\n| **bold** | two |'))
    sync()
    assert.equal(b.state.doc.child(1).type.name, 'table')
    const table = b.state.doc.child(1)
    assert.equal(a.commands.undo(), false)
    a.commands.setTextSelection({ from: 1, to: 2 })
    a.commands.toggleBold()
    b.view.dispatch(b.state.tr.insertText('!', 6))
    sync()
    assert.equal(b.state.doc.child(1), table)
    assert.equal(b.state.doc.firstChild!.firstChild!.marks[0].type.name, 'bold')
    assert.equal(a.state.doc.firstChild!.textContent, '가🌏나다!')
    assert.ok(a.commands.undo())
    sync()
    assert.equal(b.state.doc.firstChild!.firstChild!.marks.length, 0)
    assert.equal(a.state.doc.firstChild!.textContent, '가🌏나다!')
    assert.ok(b.commands.undo())
    sync()
    assert.equal(a.state.doc.firstChild!.textContent, '가🌏나다')
    a.view.dispatch(a.state.tr.insertText('😄', 2, 4))
    b.view.dispatch(b.state.tr.insertText('끝', 6))
    sync()
    assert.equal(b.state.doc.firstChild!.textContent, '가😄나다끝')
  } finally {
    a.destroy()
    b.destroy()
    first.destroy()
    second.destroy()
  }
})

test('presence reports the sending connection outside the WASM lock and removes a disconnected peer', () => {
  const first = new YrsDocument(Yrs), second = new YrsDocument(Yrs)
  try {
    const id = first.raw.id
    const sender = {}
    const changes: unknown[] = []
    second.awareness.on('update', (event, origin) => {
      changes.push([event, origin, second.awareness.getStates().get(id)])
    })
    first.awareness.setLocalState({ user: { name: '테스트' } })
    second.awareness.receive(first.awareness.encode([id]), sender)
    second.awareness.remove([id])
    assert.deepEqual(changes, [
      [{ added: [id], updated: [], removed: [] }, sender, { user: { name: '테스트' } }],
      [{ added: [], updated: [], removed: [id] }, undefined, undefined],
    ])
  } finally {
    first.destroy()
    second.destroy()
  }
})

test('agent editor announces no cursor until it changes the selection', () => {
  const doc = new YrsDocument(Yrs), peer = new YrsDocument(Yrs)
  const user = open(peer)
  peer.seed(() => user.commands.setContent('one'))
  doc.apply(peer.diff())
  doc.awareness.setLocalState({ user: { name: 'agent', color: '#8b5cf6' } })
  const editor = new Editor({
    element: win.document.createElement('div') as never,
    extensions: [...serverEditorExtensions(), yrsEditor(doc, true)],
    content: '',
  })
  try {
    assert.equal(editor.state.doc.textContent, 'one')
    peer.seed(() => user.commands.setContent('two'))
    doc.apply(peer.diff(doc.vector()))
    assert.equal(doc.awareness.getLocalState()?.cursor ?? null, null)
    editor.commands.setTextSelection(1)
    assert.ok(doc.awareness.getLocalState()?.cursor)
  } finally {
    editor.destroy()
    user.destroy()
    doc.destroy()
    peer.destroy()
  }
})
