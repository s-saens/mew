import test from 'node:test'
import assert from 'node:assert/strict'
import { Window } from 'happy-dom'
import * as Yrs from 'ywasm'
import { YrsDocument } from '@mew/editor/yrs'

test('CodeMirror merges offline ranges and only undoes local Yrs edits', async () => {
  const win = new Window({ url: 'http://localhost' })
  for (const name of ['window', 'document', 'Node', 'HTMLElement', 'MutationObserver', 'ResizeObserver']) {
    if (!(name in globalThis)) Object.defineProperty(globalThis, name, { configurable: true, value: (win as unknown as Record<string, unknown>)[name] })
  }
  const { EditorView, runScopeHandlers } = await import('@codemirror/view')
  const { yrsCode } = await import('./yrs-code.ts')
  const one = new YrsDocument(Yrs), two = new YrsDocument(Yrs)
  const create = (doc: YrsDocument) => new EditorView({ parent: win.document.body as never, extensions: yrsCode(doc) })
  const a = create(one), b = create(two)
  const sync = (expected: string) => {
    const left = one.diff(two.vector()), right = two.diff(one.vector())
    one.apply(right)
    two.apply(left)
    for (const view of [a, b]) assert.equal(view.state.doc.toString(), expected)
  }
  try {
    const text = one.getText('content')
    one.edit(null, txn => text.insert(0, '가🌏나\nabc', undefined, txn), false)
    sync('가🌏나\nabc')
    a.dispatch({ changes: [{ from: 1, to: 3, insert: '😀' }, { from: 5, insert: 'A' }] })
    b.dispatch({ changes: { from: 7, to: 8 } })
    sync('가😀나\nAab')
    const undo = new win.KeyboardEvent('keydown', { key: 'z', ctrlKey: true, code: 'KeyZ' })
    assert.ok(runScopeHandlers(a, undo as never, 'editor'))
    sync('가🌏나\nab')
  } finally {
    a.destroy()
    b.destroy()
    one.destroy()
    two.destroy()
    await win.happyDOM.close()
  }
})
