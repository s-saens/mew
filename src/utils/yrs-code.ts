import { Annotation, Transaction, type ChangeSpec, type Range } from '@codemirror/state'
import { Decoration, EditorView, keymap, ViewPlugin, WidgetType } from '@codemirror/view'
import type { YrsDocument } from '@mew/editor/yrs'
import type { YTextEvent } from 'ywasm'

const remote = Annotation.define<boolean>()

class PeerCaret extends WidgetType {
  private name: string
  private color: string
  constructor(name: string, color: string) {
    super()
    this.name = name
    this.color = color
  }
  toDOM(view: EditorView) {
    const caret = view.dom.ownerDocument.createElement('span')
    caret.className = 'cm-ySelectionCaret'
    caret.style.cssText = 'position:relative;border-left:2px solid ' + this.color
    const label = view.dom.ownerDocument.createElement('span')
    label.className = 'cm-ySelectionInfo'
    label.style.cssText = 'position:absolute;white-space:nowrap;color:white;background:' + this.color
    label.textContent = this.name
    caret.append(label)
    return caret
  }
}

export function yrsCode(doc: YrsDocument) {
  const presence = doc.awareness
  const text = doc.getText('content')
  const history = doc.history(text)
  function peers(view: EditorView) {
    const ranges: Range<Decoration>[] = []
    for (const [id, { user, selection }] of presence.getStates()) {
      if (id === presence.clientID || !selection?.head || !selection.anchor || !user) continue
      const head = doc.resolve(selection.head), from = doc.resolve(selection.anchor)
      if (head == null || from == null || Math.max(head, from) > view.state.doc.length) continue
      const color = /^#[a-f0-9]{6}$/i.test(user.color) ? user.color : '#94a3b8'
      if (from !== head) ranges.push(Decoration.mark({ attributes: { style: 'background-color:' + color + '33' } })
        .range(Math.min(from, head), Math.max(from, head)))
      ranges.push(Decoration.widget({ widget: new PeerCaret(user.name, color), side: 1 }).range(head))
    }
    return Decoration.set(ranges, true)
  }

  const plugin = ViewPlugin.define(view => {
    let closed = false
    let delta: { insert?: string; delete?: number; retain?: number }[] = []
    const observe = (event: YTextEvent) => { delta = event.delta }
    text.observe(observe)
    const stop = doc.subscribe(origin => {
      const edits = delta
      delta = []
      if (origin === view || !edits.length) return
      const changes: ChangeSpec[] = []
      let pos = 0
      for (const { insert, delete: count, retain } of edits) {
        pos += retain ?? 0
        if (insert || count) changes.push({ from: pos, to: pos + (count ?? 0), insert })
        pos += count ?? 0
      }
      view.dispatch({ changes, annotations: [remote.of(true), Transaction.addToHistory.of(false)] })
    })
    const refresh = () => queueMicrotask(() => {
      if (!closed && !doc.closed) view.dispatch({})
    })
    presence.on('change', refresh)
    return {
      decorations: peers(view),
      update(update) {
        if (doc.closed) return
        if (update.docChanged && !update.transactions.some(tr => tr.annotation(remote))) {
          doc.edit(view, txn => update.changes.iterChanges((from, to, at, _end, insert) => {
            if (to > from) text.delete(at, to - from, txn)
            if (insert.length) text.insert(at, insert.toString(), undefined, txn)
          }))
        }
        if ((update.focusChanged || update.selectionSet || update.docChanged) && presence.getLocalState()) {
          const { anchor, head } = view.state.selection.main
          const relative = (index: number) => doc.api.createRelativePositionFromTypeIndex(text, index, 0, undefined)
          const selection = view.hasFocus ? { anchor: relative(anchor), head: relative(head) } : null
          if (JSON.stringify(selection) !== JSON.stringify(presence.getLocalState().selection ?? null)) {
            presence.setLocalStateField('selection', selection)
          }
        }
        this.decorations = peers(view)
      },
      destroy() {
        closed = true
        stop()
        presence.off('change', refresh)
        text.unobserve(observe)
        history.free()
        text.free()
      },
    }
  }, { decorations: value => value.decorations })
  const undo = () => doc.replay(history, 'undo')
  const redo = () => doc.replay(history, 'redo')
  return [plugin, keymap.of([{ key: 'Mod-z', run: undo, shift: redo }, { key: 'Mod-y', run: redo }])]
}
