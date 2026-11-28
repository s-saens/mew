import type { ResolvedPos } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'
import { blockMargins } from './virtualBlocks'

type Offset = { x: number; y: number }
type Slide = { animation: Animation; offset: Offset }
const origin: Offset = { x: 0, y: 0 }
export const numberedRows = ':scope > [data-mew-line-numbers]:not(.mew-virtual-block), li[data-mew-line-numbers]'

function listDepth(pos: ResolvedPos) {
  let depth = 0
  for (let i = 1; i <= pos.depth; i++) {
    if (['bulletList', 'orderedList', 'taskList'].includes(pos.node(i).type.name)) depth++
  }
  return depth
}

function afterSubtree(rows: HTMLElement[], start: number) {
  let end = start + 1
  while (end < rows.length && rows[start].contains(rows[end])) end++
  return end
}

/** Project a single reorder onto the mounted rows without editing ProseMirror's DOM or document. */
export class BlockDragPreview {
  private readonly root: HTMLElement
  private readonly source: HTMLElement
  private readonly sourcePos: number
  private readonly slides = new Map<HTMLElement, Slide>()
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')

  constructor(root: HTMLElement, source: HTMLElement, sourcePos: number) {
    this.root = root
    this.source = source
    this.sourcePos = sourcePos
  }

  private translation(element: HTMLElement): Offset {
    if (!this.slides.has(element)) return origin
    const [x, y] = getComputedStyle(element).translate.split(' ').map(parseFloat)
    return { x: x || 0, y: y || 0 }
  }

  // Hit-test the underlying layout throughout a slide, including motion inherited from list ancestors.
  layoutRect(element: HTMLElement) {
    const rect = element.getBoundingClientRect()
    if (!this.slides.size) return rect
    for (let el: HTMLElement | null = element; el && el !== this.root; el = el.parentElement) {
      if (!this.slides.has(el)) continue
      const offset = this.translation(el)
      const zoom = el.currentCSSZoom || 1
      rect.x -= offset.x * zoom
      rect.y -= offset.y * zoom
    }
    return rect
  }

  private animate(shifts: Map<HTMLElement, Offset>) {
    for (const [element, slide] of this.slides) {
      if (!element.isConnected) {
        slide.animation.cancel()
        this.slides.delete(element)
      } else if (!shifts.has(element)) shifts.set(element, origin)
    }
    // Read all current positions before retargeting any in-flight animation.
    const changes: { element: HTMLElement; from: Offset; to: Offset }[] = []
    for (const [element, to] of shifts) {
      const last = this.slides.get(element)?.offset ?? origin
      if (Math.abs(last.x - to.x) < 0.05 && Math.abs(last.y - to.y) < 0.05) continue
      changes.push({ element, from: this.translation(element), to })
    }
    for (const { element, from, to } of changes) {
      this.slides.get(element)?.animation.cancel()
      const animation = element.animate([
        { translate: `${from.x}px ${from.y}px` },
        { translate: `${to.x}px ${to.y}px` },
      ], { duration: this.reducedMotion.matches ? 0 : 140, easing: 'ease-out', fill: 'both' })
      this.slides.set(element, { animation, offset: to })
    }
  }

  // In a single container, removal and insertion can collapse different pairs of margins.
  private siblingPlacement(target: HTMLElement, side: 'before' | 'after', downward: boolean, zoom: number) {
    const source = this.source
    const margins = new Map<Element, ReturnType<typeof blockMargins>>()
    const margin = (el: Element | null, edge: 'before' | 'after') => {
      if (!el) return 0
      let pair = margins.get(el)
      if (!pair) {
        pair = blockMargins(el as HTMLElement)
        margins.set(el, pair)
      }
      return pair[edge]
    }
    const gap = (a: Element | null, b: Element | null) => Math.max(margin(a, 'after'), margin(b, 'before'))
    const rect = this.layoutRect(source)
    const footprint = (prev: Element | null, next: Element | null) =>
      rect.height / zoom + gap(prev, source) + gap(source, next) - gap(prev, next)
    const removed = footprint(source.previousElementSibling, source.nextElementSibling)
    const prev = side === 'before' ? target.previousElementSibling : target
    const next = side === 'before' ? target : target.nextElementSibling
    const hit = this.layoutRect(target)
    const boundary = side === 'before' ? hit.top / zoom - gap(prev, next) : hit.bottom / zoom
    const sourceY = boundary + gap(prev, source) - rect.top / zoom - (downward ? removed : 0)
    return { removed, inserted: footprint(prev, next), sourceY }
  }

  private subtreePlacement(rows: HTMLElement[], end: number, insertion: number, target: HTMLElement, zoom: number) {
    const rect = this.layoutRect(this.source)
    const span = (rows[end] ? this.layoutRect(rows[end]).top - rect.top : rect.height) / zoom
    const boundary = rows[insertion] ? this.layoutRect(rows[insertion]).top : this.layoutRect(target).bottom
    const sourceY = insertion === end ? 0 : (boundary - rect.top) / zoom - (insertion > end ? span : 0)
    return { removed: span, inserted: span, sourceY }
  }

  show(target: HTMLElement, side: 'before' | 'after', move: Transaction) {
    const { root, source, sourcePos } = this
    // Virtual placeholders participate in layout even though they have no visible content to move.
    const rows = Array.from(root.querySelectorAll<HTMLElement>(numberedRows + ', :scope > .mew-virtual-block'))
    const start = rows.indexOf(source), hit = rows.indexOf(target)
    if (start < 0 || hit < 0) return this.clear()
    const end = afterSubtree(rows, start)
    const insertion = side === 'before' ? hit : afterSubtree(rows, hit)
    const zoom = root.currentCSSZoom || 1
    const { removed, inserted, sourceY } = source.parentElement === target.parentElement
      ? this.siblingPlacement(target, side, insertion > start, zoom)
      : this.subtreePlacement(rows, end, insertion, target, zoom)
    const sourceX = (listDepth(move.selection.$from) - listDepth(move.before.resolve(sourcePos))) * 24
    const effective = new Map<Element, Offset>()
    const shifts = new Map<HTMLElement, Offset>()
    for (const [i, row] of rows.entries()) {
      if (row.classList.contains('mew-virtual-block')) continue
      let offset = origin
      if (i >= start && i < end) offset = { x: sourceX, y: sourceY }
      else if (i >= insertion && i < start) offset = { x: 0, y: inserted }
      else if (i >= end && i < insertion) offset = { x: 0, y: -removed }
      else if (i >= end && i >= insertion) offset = { x: 0, y: inserted - removed }

      const parent = row.parentElement?.closest('[data-mew-line-numbers]')
      const inherited = (parent && effective.get(parent)) || origin
      effective.set(row, offset)
      if (offset.x !== inherited.x || offset.y !== inherited.y) {
        shifts.set(row, { x: offset.x - inherited.x, y: offset.y - inherited.y })
      }
    }
    this.animate(shifts)
  }

  restore() {
    this.animate(new Map())
  }

  clear() {
    for (const { animation } of this.slides.values()) animation.cancel()
    this.slides.clear()
  }
}
