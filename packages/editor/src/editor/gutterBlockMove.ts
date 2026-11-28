import { closeHistory } from '@tiptap/pm/history'
import { Fragment, type Node as PMNode, type ResolvedPos } from '@tiptap/pm/model'
import { NodeSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { canSplit } from '@tiptap/pm/transform'
import type { EditorView } from '@tiptap/pm/view'
import { yUndoPluginKey } from '@tiptap/y-tiptap'

function isList(node: PMNode) {
  return ['bulletList', 'orderedList', 'taskList'].includes(node.type.name)
}

function numberedBlock(doc: PMNode, pos: number) {
  if (!Number.isInteger(pos) || pos < 0 || pos >= doc.content.size) return null
  const $pos = doc.resolve(pos)
  const node = $pos.nodeAfter
  if (!node?.isBlock || !NodeSelection.isSelectable(node)) return null
  if ($pos.depth === 0 ? isList(node) : !isList($pos.parent)) return null
  return { $pos, node }
}

// Keep an unlisted block or a different kind of list beside the indicated item.
// When the boundary is inside a list, split its wrapper and continue ordered numbering.
function outsideList(tr: Transaction, $boundary: ResolvedPos): number | null {
  const list = $boundary.parent
  const index = $boundary.index()
  if (index === 0) return $boundary.before()
  if (index === list.childCount) return $boundary.after()
  const attrs = list.type.name === 'orderedList'
    ? { ...list.attrs, start: list.attrs.start + index }
    : list.attrs
  const right = [{ type: list.type, attrs }]
  if (!canSplit(tr.doc, $boundary.pos, 1, right)) return null
  tr.split($boundary.pos, 1, right)
  return $boundary.pos + 1
}

export function gutterBlockMove(
  state: EditorState,
  sourcePos: number,
  targetPos: number,
  side: 'before' | 'after',
): Transaction | null {
  const source = numberedBlock(state.doc, sourcePos)
  if (!source || !numberedBlock(state.doc, targetPos)) return null
  if (targetPos >= sourcePos && targetPos < sourcePos + source.node.nodeSize) return null

  const sourceList = isList(source.$pos.parent) ? source.$pos.parent : null
  // Taking the last item also takes its now-empty wrapper.
  const removeList = sourceList?.childCount === 1
  const from = removeList ? source.$pos.before() : sourcePos
  const to = removeList ? source.$pos.after() : sourcePos + source.node.nodeSize
  const $from = state.doc.resolve(from)
  if (!$from.parent.canReplace($from.index(), $from.index() + 1)) return null
  const tr = state.tr.delete(from, to)

  // A nested item can move beside its own ancestor. Resolve the ancestor's new size after removal.
  const target = numberedBlock(tr.doc, tr.mapping.map(targetPos))
  if (!target) return null
  let insertAt = target.$pos.pos + (side === 'after' ? target.node.nodeSize : 0)
  const targetList = isList(target.$pos.parent) ? target.$pos.parent : null
  const sameListType = sourceList && sourceList.type === targetList?.type
  const inserted = sourceList && !sameListType ? sourceList.copy(Fragment.from(source.node)) : source.node

  if (targetList && !sameListType) {
    const outside = outsideList(tr, tr.doc.resolve(insertAt))
    if (outside === null) return null
    insertAt = outside
  }

  const $insert = tr.doc.resolve(insertAt)
  if (!$insert.parent.canReplaceWith($insert.index(), $insert.index(), inserted.type, inserted.marks)) return null
  tr.insert(insertAt, inserted)
  if (tr.doc.eq(state.doc)) return null
  const selected = insertAt + (inserted === source.node ? 0 : 1)
  return closeHistory(tr.setSelection(NodeSelection.create(tr.doc, selected)))
}

export function dispatchGutterBlockMove(view: EditorView, move: Transaction): void {
  const undoManager = yUndoPluginKey.getState(view.state)?.undoManager
  undoManager?.stopCapturing()
  view.dispatch(move)
  view.dispatch(closeHistory(view.state.tr))
  undoManager?.stopCapturing()
}
