import assert from 'node:assert/strict'
import test from 'node:test'
import { Editor, getSchema } from '@tiptap/core'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { history, undo } from '@tiptap/pm/history'
import { EditorState, NodeSelection } from '@tiptap/pm/state'
import type { Node as PMNode } from '@tiptap/pm/model'
import StarterKit from '@tiptap/starter-kit'
import { dispatchGutterBlockMove, gutterBlockMove } from './gutterBlockMove.ts'

const schema = getSchema([StarterKit, TaskList, TaskItem.configure({ nested: true })])
const p = (text: string) => schema.node('paragraph', null, schema.text(text))
const item = (...blocks: PMNode[]) => schema.node('listItem', null, blocks)
const list = (...items: PMNode[]) => schema.node('bulletList', null, items)
const doc = (...blocks: PMNode[]) => schema.node('doc', null, blocks)

function position(doc: PMNode, node: PMNode) {
  let found = -1
  doc.descendants((child, pos) => { if (child === node) found = pos })
  assert.notEqual(found, -1)
  return found
}

function expectMove(before: PMNode, source: PMNode, target: PMNode, side: 'before' | 'after', expected: PMNode) {
  const state = EditorState.create({ doc: before, plugins: [history()] })
  const tr = gutterBlockMove(state, position(before, source), position(before, target), side)
  assert.ok(tr)
  const moved = state.apply(tr)
  moved.doc.check()
  assert.deepEqual(moved.doc.toJSON(), expected.toJSON())
  assert.ok(moved.selection instanceof NodeSelection)
  assert.equal(moved.selection.node, source)
  assert.equal(undo(moved, undoTr => assert.ok(moved.apply(undoTr).doc.eq(before))), true)
}

test('move whole formatted blocks to either document edge and undo in one step', () => {
  const heading = schema.node('heading', { level: 2 }, schema.text('Title', [schema.mark('bold')]))
  const quote = schema.node('blockquote', null, [p('first'), p('second')])
  const rule = schema.node('horizontalRule')
  expectMove(doc(heading, quote, rule), heading, rule, 'after', doc(quote, rule, heading))
  expectMove(doc(heading, quote, rule), quote, heading, 'before', doc(quote, heading, rule))
})

test('move nested items with their descendants and lift the final child beside its parent', () => {
  const first = item(p('first'))
  const child = item(p('child'))
  const parent = item(p('parent'), list(child))
  const original = doc(list(first, parent))
  expectMove(original, parent, first, 'before', doc(list(parent, first)))
  expectMove(original, child, parent, 'after', doc(list(first, item(parent.firstChild!), child)))
})

test('retain checklist state when moving between lists or next to ordinary blocks', () => {
  const task = schema.node('taskItem', { checked: true }, p('done'))
  const tasks = schema.node('taskList', null, task)
  const a = item(p('one'))
  const b = item(p('two'))
  const tail = p('tail')
  const original = doc(tasks, list(a, b), tail)
  expectMove(original, task, b, 'before', doc(list(a), tasks, list(b), tail))
  expectMove(original, task, tail, 'after', doc(list(a, b), tail, tasks))
})

test('insert a heading between ordered items while continuing their numbering', () => {
  const heading = schema.node('heading', { level: 3 }, schema.text('Section'))
  const a = item(p('one'))
  const b = item(p('two'))
  const ordered = (start: number, ...items: PMNode[]) => schema.node('orderedList', { start }, items)
  expectMove(doc(heading, ordered(5, a, b)), heading, b, 'before', doc(ordered(5, a), heading, ordered(6, b)))
})

test('ignore invalid positions, own descendants and drops that keep the same order', () => {
  const child = item(p('child'))
  const parent = item(p('parent'), list(child))
  const second = item(p('second'))
  const original = doc(list(parent, second))
  const state = EditorState.create({ doc: original })
  const pos = position(original, parent)
  assert.equal(gutterBlockMove(state, pos, pos, 'before'), null)
  assert.equal(gutterBlockMove(state, pos, position(original, child), 'after'), null)
  assert.equal(gutterBlockMove(state, pos, position(original, second), 'before'), null)
  assert.equal(gutterBlockMove(state, -1, pos, 'after'), null)
  assert.equal(gutterBlockMove(state, pos, original.content.size + 1, 'after'), null)
  assert.equal(gutterBlockMove(state, pos, position(original, parent.firstChild!), 'after'), null)
})

test('separate a move from immediate typing on either side in standalone and collaborative editors', async () => {
  const { Window } = await import('happy-dom')
  const { Collaboration } = await import('@tiptap/extension-collaboration')
  const { yUndoPluginKey } = await import('@tiptap/y-tiptap')
  const Y = await import('yjs')
  const win = new Window()
  const globals = win as unknown as Record<string, unknown>
  for (const key of ['window', 'document', 'Node', 'Element', 'HTMLElement', 'Text', 'DocumentFragment', 'getComputedStyle', 'MutationObserver']) {
    if (!(key in globalThis)) Object.defineProperty(globalThis, key, { value: globals[key], configurable: true })
  }
  const original = doc(p('one'), p('two'))
  for (const collaborative of [false, true]) {
    const ydoc = new Y.Doc()
    const extensions = collaborative
      ? [StarterKit.configure({ undoRedo: false }), Collaboration.configure({ document: ydoc })]
      : [StarterKit]
    const editor = new Editor({ element: document.createElement('div'), extensions, content: original.toJSON() })
    try {
      if (collaborative) {
        editor.commands.setContent(original.toJSON())
        yUndoPluginKey.getState(editor.state).undoManager.clear()
      }
      const seeded = editor.state.doc
      editor.view.dispatch(editor.state.tr.insertText('A', 1))
      const beforeMove = editor.state.doc
      const tr = gutterBlockMove(editor.state, 0, beforeMove.child(0).nodeSize, 'after')
      assert.ok(tr)
      let observedMove = false
      editor.on('transaction', ({ transaction }) => { if (transaction === tr) observedMove = true })
      dispatchGutterBlockMove(editor.view, tr)
      assert.equal(observedMove, true)
      const afterMove = editor.state.doc
      editor.view.dispatch(editor.state.tr.insertText('B', afterMove.content.size - 1))
      const afterTyping = editor.state.doc
      for (const expected of [afterMove, beforeMove, seeded]) {
        assert.ok(editor.commands.undo())
        assert.ok(editor.state.doc.eq(expected))
      }
      for (const expected of [beforeMove, afterMove, afterTyping]) {
        assert.ok(editor.commands.redo())
        assert.ok(editor.state.doc.eq(expected))
      }
    } finally {
      editor.destroy()
      ydoc.destroy()
    }
  }
})
