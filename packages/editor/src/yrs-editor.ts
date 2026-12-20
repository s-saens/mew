import { Extension } from '@tiptap/core'
import { Plugin, PluginKey, type Command } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import type { YUndoManager } from 'ywasm'
import type { YrsDocument } from './yrs.ts'
import { XmlBinding } from './yrs-xml.ts'

export const yrsHistoryKey = new PluginKey<{ undoManager: YUndoManager }>('yrs-history')

export function yrsEditor(doc: YrsDocument, agent = false) {
  const presence = doc.awareness
  let binding: XmlBinding
  let undoManager: YUndoManager
  let applying = false

  function pull(view: EditorView) {
    const current = view.state.doc
    const next = binding.read(view.state.schema)
    if (!next || current.eq(next)) return
    const start = current.content.findDiffStart(next.content)!
    const end = current.content.findDiffEnd(next.content)!
    const overlap = Math.max(0, start - Math.min(end.a, end.b))
    const tr = view.state.tr.replace(start, end.a + overlap, next.slice(start, end.b + overlap))
    if (!tr.doc.eq(next)) tr.replaceWith(0, tr.doc.content.size, next.content)
    applying = true
    try { view.dispatch(tr.setMeta('addToHistory', false)) } finally { applying = false }
  }

  function announce(view: EditorView) {
    if (!presence.getLocalState()) return
    const { anchor, head } = view.state.selection
    const cursor = view.hasFocus() || agent ? { anchor: binding.position(anchor), head: binding.position(head) } : null
    if (JSON.stringify(cursor) !== JSON.stringify(presence.getLocalState()?.cursor ?? null)) {
      presence.setLocalStateField('cursor', cursor)
    }
  }

  function decorations(viewDoc: EditorView['state']['doc']) {
    const list: Decoration[] = []
    for (const [id, { user, cursor }] of presence.getStates()) {
      if (id === presence.clientID || !cursor?.head || !user) continue
      const head = binding.resolve(cursor.head)
      const anchor = cursor.anchor && binding.resolve(cursor.anchor)
      if (head == null || !Number.isInteger(head) || head < 0 || head > viewDoc.content.size) continue
      const color = /^#[a-f0-9]{6}$/i.test(user.color) ? user.color : '#94a3b8'
      if (Number.isInteger(anchor) && anchor !== head && anchor >= 0 && anchor <= viewDoc.content.size) {
        list.push(Decoration.inline(Math.min(anchor, head), Math.max(anchor, head), { style: 'background-color:' + color + '33' }))
      }
      list.push(Decoration.widget(head, (view: EditorView) => {
        const caret = view.dom.ownerDocument.createElement('span')
        caret.className = 'collaboration-carets__caret'
        caret.style.borderColor = color
        const label = view.dom.ownerDocument.createElement('span')
        label.className = 'collaboration-carets__label'
        label.style.backgroundColor = color
        label.textContent = String(user.name ?? '')
        caret.append(label)
        return caret
      }, { key: id + ':' + user.name + color, side: -1 }))
    }
    return DecorationSet.create(viewDoc, list)
  }

  function replay(action: 'undo' | 'redo'): Command {
    return (_state, dispatch) => dispatch ? doc.replay(undoManager, action) : action === 'undo' ? undoManager.canUndo : undoManager.canRedo
  }
  return Extension.create({
    name: 'collaboration',
    addOptions: () => ({ document: doc }),
    addCommands() {
      return {
        undo: () => ({ state, tr, dispatch }) => { tr.setMeta('preventDispatch', true); return replay('undo')(state, dispatch) },
        redo: () => ({ state, tr, dispatch }) => { tr.setMeta('preventDispatch', true); return replay('redo')(state, dispatch) },
      }
    },
    addKeyboardShortcuts() {
      return {
        'Mod-z': () => this.editor.commands.undo(),
        'Mod-y': () => this.editor.commands.redo(),
        'Mod-Shift-z': () => this.editor.commands.redo(),
      }
    },
    addProseMirrorPlugins() {
      binding = new XmlBinding(doc)
      undoManager = doc.history(binding.root)
      return [new Plugin({
        key: yrsHistoryKey,
        state: { init: () => ({ undoManager }), apply: (_, value) => value },
        props: {
          decorations: state => decorations(state.doc),
          handleDOMEvents: {
            focus: view => { announce(view); return false },
            blur: () => {
              if (!agent && presence.getLocalState()?.cursor) presence.setLocalStateField('cursor', null)
              return false
            },
          },
        },
        view(view) {
          let disposed = false
          let scheduled = false
          const refresh = () => {
            if (scheduled || disposed || agent) return
            scheduled = true
            queueMicrotask(() => {
              scheduled = false
              if (!disposed && !doc.closed) view.dispatch(view.state.tr.setMeta('addToHistory', false))
            })
          }
          const stop = doc.subscribe(origin => {
            if (origin !== binding) pull(view)
          })
          presence.on('change', refresh)
          if (binding.root.length(undefined)) pull(view)
          else if (!view.state.doc.eq(view.state.schema.topNodeType.createAndFill()!)) {
            doc.seed(() => binding.write(view.state.doc))
          }
          if (agent) announce(view)
          return {
            update(view, previous) {
              if (applying || doc.closed) return
              if (view.state.doc !== previous.doc) binding.write(view.state.doc)
              if (!view.state.selection.eq(previous.selection) || view.state.doc !== previous.doc) announce(view)
            },
            destroy() {
              disposed = true
              stop()
              presence.off('change', refresh)
            },
          }
        },
      })]
    },
    onDestroy() {
      undoManager?.free()
      binding?.destroy()
    },
  })
}
