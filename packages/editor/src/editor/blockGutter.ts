import type { Editor } from '@tiptap/core'
import { NodeSelection, type Transaction } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { BlockDragPreview, numberedRows } from './blockDragPreview'
import { retainDraggedBlock } from './virtualBlocks'
import { dispatchGutterBlockMove, gutterBlockMove } from './gutterBlockMove'

function rowAt(view: EditorView, y: number, numberOnly: boolean, rect = (el: HTMLElement) => el.getBoundingClientRect()) {
  const rows = view.dom.querySelectorAll<HTMLElement>(numberedRows)
  if (!rows.length) return null
  // DOM order follows the gutter, including the rows of nested lists.
  const top = (row: HTMLElement) => {
    const y = rect(row).top
    return row.classList.contains('mew-horizontal-rule') ? y + parseFloat(getComputedStyle(row, '::before').top) : y
  }
  let lo = 0, hi = rows.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (top(rows[mid]) <= y) lo = mid + 1
    else hi = mid
  }
  const row = rows[Math.max(0, lo - 1)]
  if (numberOnly) {
    const offset = y - top(row)
    if (offset < 0 || offset > parseFloat(getComputedStyle(row, '::before').lineHeight)) return null
  } else if (lo < rows.length && y > rect(row).bottom) {
    if (top(rows[lo]) - y < y - rect(row).bottom) return rows[lo]
  }
  return row
}

function rowPosition(view: EditorView, row: HTMLElement) {
  const parent = row.parentNode!
  return view.posAtDOM(parent, Array.prototype.indexOf.call(parent.childNodes, row))
}

export function attachBlockGutter(editor: Editor, scroller: HTMLElement) {
  const view = editor.view
  const host = view.dom.parentElement!
  const gutter = document.createElement('div')
  gutter.className = 'mew-block-gutter'
  host.append(gutter)

  let gesture: {
    start: PointerEvent
    pointer: PointerEvent
    row: HTMLElement
    pos: number
    doc: typeof view.state.doc
    projection?: BlockDragPreview
    virtualSource?: ReturnType<typeof retainDraggedBlock>
    tint?: Animation
  } | null = null
  let hover: HTMLElement | null = null
  let hoverTint: Animation | undefined
  let destination: { pos: number; side: 'before' | 'after'; move: Transaction | null } | null = null
  let scrollFrame = 0
  const listeners = new AbortController()
  const options = { signal: listeners.signal }

  function setHover(row: HTMLElement | null) {
    if (hover === row) return
    hoverTint?.cancel()
    hover = row
    // Leave ProseMirror's observed node attributes intact during selection changes.
    hoverTint = row?.animate({ opacity: row.classList.contains('mew-line--focus') ? 1 : 0.82 },
      { pseudoElement: '::before', duration: 0, fill: 'forwards' })
    gutter.toggleAttribute('data-hover', !!row)
  }

  function reset() {
    const previous = gesture
    const id = previous?.start.pointerId
    gesture = null
    destination = null
    previous?.projection?.clear()
    previous?.tint?.cancel()
    previous?.virtualSource?.release()
    gutter.removeAttribute('data-dragging')
    cancelAnimationFrame(scrollFrame)
    scrollFrame = 0
    setHover(null)
    if (id !== undefined && gutter.hasPointerCapture(id)) gutter.releasePointerCapture(id)
  }

  function preview(refresh = false) {
    if (!gesture?.projection) return
    const projection = gesture.projection
    const { clientX, clientY } = gesture.pointer
    const bounds = scroller.getBoundingClientRect()
    const body = host.getBoundingClientRect()
    const inside = clientX >= bounds.left && clientX <= bounds.right && clientY >= Math.max(bounds.top, body.top)
      && clientY <= Math.min(bounds.bottom, body.bottom)
    const target = inside ? rowAt(view, clientY, false, el => projection.layoutRect(el)) : null
    if (!target) {
      destination = null
      projection.restore()
      return
    }
    const rect = projection.layoutRect(target)
    // A parent's own text accepts a drop on either side of its entire subtree.
    const itemText = target.tagName === 'LI' ? target.querySelector<HTMLElement>(':scope > p, :scope > div > p') : null
    const hit = itemText ? projection.layoutRect(itemText) : rect
    const side = clientY < (hit.top + hit.bottom) / 2 ? 'before' : 'after'
    const pos = rowPosition(view, target)
    if (destination?.pos !== pos || destination.side !== side) {
      destination = { pos, side, move: gutterBlockMove(view.state, gesture.pos, pos, side) }
    } else if (!refresh) return
    if (destination.move) projection.show(target, side, destination.move)
    else projection.restore()
  }

  function scrollAtEdge() {
    scrollFrame = 0
    if (!gesture?.projection) return
    const { clientX, clientY } = gesture.pointer
    const rect = scroller.getBoundingClientRect()
    const top = Math.max(0, rect.top), bottom = Math.min(window.innerHeight, rect.bottom)
    if (clientX < rect.left || clientX > rect.right || clientY < top || clientY > bottom) return
    const distance = Math.max(0, 32 - (bottom - clientY)) - Math.max(0, 32 - (clientY - top))
    const previous = scroller.scrollTop
    scroller.scrollTop += Math.sign(distance) * Math.ceil(Math.abs(distance) / 2)
    if (scroller.scrollTop !== previous) scrollFrame = requestAnimationFrame(scrollAtEdge)
  }

  gutter.addEventListener('pointerdown', event => {
    if (!view.editable || !event.isPrimary || event.button !== 0 || gesture) return
    const row = rowAt(view, event.clientY, true)
    if (!row) return
    event.preventDefault()
    gesture = { start: event, pointer: event, row, pos: rowPosition(view, row), doc: view.state.doc }
    gutter.setPointerCapture(event.pointerId)
  }, options)

  gutter.addEventListener('pointermove', event => {
    if (!gesture) {
      if (event.pointerType !== 'touch') setHover(rowAt(view, event.clientY, true))
      return
    }
    if (event.pointerId !== gesture.start.pointerId) return
    gesture.pointer = event
    if (!gesture.projection) {
      if (Math.hypot(event.clientX - gesture.start.clientX, event.clientY - gesture.start.clientY) < 4) return
      gesture.projection = new BlockDragPreview(view.dom, gesture.row, gesture.pos)
      gesture.virtualSource = retainDraggedBlock(view, gesture.pos, scroller)
      gesture.tint = gesture.row.animate({ opacity: 0.8 }, { duration: 0, fill: 'forwards' })
      gutter.setAttribute('data-dragging', '')
    }
    preview()
    if (!scrollFrame) scrollFrame = requestAnimationFrame(scrollAtEdge)
  }, options)

  gutter.addEventListener('pointerup', event => {
    if (!gesture || event.pointerId !== gesture.start.pointerId) return
    const { pos, projection, doc } = gesture
    gesture.pointer = event
    preview()
    const drop = destination
    reset()
    if (!view.editable || (projection && !drop?.move)) return
    view.focus()
    if (view.state.doc !== doc) return
    if (!projection) {
      view.dispatch(view.state.tr.setSelection(NodeSelection.create(doc, pos)))
      return
    }
    if (!drop) return
    const move = gutterBlockMove(view.state, pos, drop.pos, drop.side)
    if (!move) return
    dispatchGutterBlockMove(view, move)
  }, options)
  gutter.addEventListener('pointerleave', () => setHover(null), options)
  gutter.addEventListener('lostpointercapture', reset, options)
  gutter.addEventListener('pointercancel', reset, options)
  window.addEventListener('blur', reset, options)
  window.addEventListener('keydown', event => {
    if (gesture && event.key === 'Escape') {
      event.preventDefault()
      reset()
    }
  }, { ...options, capture: true })
  scroller.addEventListener('scroll', () => {
    // Refreshing a virtual window also updates the preview through the transaction listener.
    if (gesture?.virtualSource) gesture.virtualSource.updateWindow()
    else preview(true)
  }, options)
  const checkDocument = () => {
    if (gesture && (view.state.doc !== gesture.doc || !view.editable)) reset()
    else preview(true)
  }
  editor.on('transaction', checkDocument)
  return () => {
    listeners.abort()
    editor.off('transaction', checkDocument)
    reset()
    gutter.remove()
  }
}
