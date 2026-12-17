import { memo, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import type { TreeNode } from '../api/client'
import { TREE_MATERIALIZE_EVENT, type TreeMaterializeDetail } from '../utils/treePersistence'
import { scrollTreeBy, treeRowOffset, treeWindow } from '../utils/tree-geometry'

type RenderRow = (node: TreeNode) => ReactNode

const VirtualRow = memo(function VirtualRow({ index, node, render }: {
  index: number
  node: TreeNode
  render: RenderRow
}) {
  return <div data-tree-index={index} style={{ position: 'absolute', top: treeRowOffset(index), width: '100%' }}>
    {render(node)}
  </div>
})

/** Expanded directory wrappers stay mounted for sticky ancestors. Long runs of files and closed folders are windowed. */
export function VirtualTreeRows({ nodes, pinned, render }: {
  nodes: TreeNode[]
  pinned: (string | undefined)[]
  render: RenderRow
}) {
  const container = useRef<HTMLDivElement>(null)
  const [range, setRange] = useState({ start: 0, end: 0 })
  const [focusPath, setFocusPath] = useState<string>()
  const indices = useMemo(() => new Map(nodes.map((node, index) => [node.path, index])), [nodes])

  const update = useEffectEvent((list: HTMLElement, scrolling = false) => {
    const { top, height, pitch } = treeWindow(list, container.current!, nodes.length)
    if (!pitch || !height) return
    const first = Math.floor(-top / pitch)
    const last = Math.ceil((height - top) / pitch)
    const buffer = Math.max(12, last - first)
    const start = Math.min(nodes.length, Math.max(0, first - buffer))
    const end = Math.min(nodes.length, Math.max(0, last + buffer))
    if (start === range.start && end === range.end) return
    // Refill in batches while half a viewport is still mounted on either side.
    if (scrolling && start < end && range.start <= Math.max(0, first - buffer / 2)
        && range.end >= Math.min(nodes.length, last + buffer / 2)) return
    // A scrollbar jump can cross the entire buffer before the next paint.
    if (scrolling) flushSync(() => setRange({ start, end }))
    else setRange({ start, end })
  })

  useLayoutEffect(() => {
    const group = container.current!
    let scroller = group.parentElement
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement
    if (!scroller) return
    const list = scroller
    const onScroll = () => update(list, true)
    const refresh = () => update(list)
    const materialize = (event: Event) => {
      const detail = (event as CustomEvent<TreeMaterializeDetail>).detail
      if (detail.tree !== group.closest<HTMLElement>('[data-tree-key]')?.dataset.treeKey) return
      const index = indices.get(detail.path)
      if (index === undefined) return
      event.preventDefault()
      const { top, height, pitch } = treeWindow(list, group, nodes.length)
      const rowTop = top + index * pitch
      if (detail.fraction !== undefined) scrollTreeBy(list, rowTop + pitch * detail.fraction - height / 2)
      else if (rowTop < 0) scrollTreeBy(list, rowTop)
      else if (rowTop + pitch > height) scrollTreeBy(list, rowTop + pitch - height)
      refresh()
    }
    list.addEventListener('scroll', onScroll, { passive: true })
    list.addEventListener(TREE_MATERIALIZE_EVENT, materialize)
    const resize = new ResizeObserver(refresh)
    resize.observe(list)
    resize.observe(group)
    refresh()
    return () => {
      resize.disconnect()
      list.removeEventListener('scroll', onScroll)
      list.removeEventListener(TREE_MATERIALIZE_EVENT, materialize)
    }
  }, [nodes.length, indices])

  const visible = new Set<number>()
  for (let index = range.start; index < range.end; index++) visible.add(index)
  for (const path of [...pinned, focusPath]) {
    const index = path === undefined ? undefined : indices.get(path)
    if (index !== undefined) visible.add(index)
  }
  return <div ref={container} data-tree-virtual style={{ height: treeRowOffset(nodes.length), position: 'relative' }}
    onFocus={event => {
      const row = (event.target as HTMLElement).closest<HTMLElement>('[data-tree-index]')
      if (row) setFocusPath(nodes[Number(row.dataset.treeIndex)]?.path)
    }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocusPath(undefined) }}
    onKeyDown={event => {
      if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return
      const row = (event.target as HTMLElement).closest<HTMLElement>('[data-tree-index]')
      if (!row) return
      const buttons = [...row.querySelectorAll<HTMLElement>('button:not([disabled]),a[href],input:not([disabled]),[tabindex="0"]')]
      if (event.target !== buttons[event.shiftKey ? 0 : buttons.length - 1]) return
      const index = Number(row.dataset.treeIndex) + (event.shiftKey ? -1 : 1)
      if (!nodes[index] || visible.has(index)) return
      event.preventDefault()
      setFocusPath(nodes[index].path)
      requestAnimationFrame(() => {
        const next = container.current?.querySelector(`[data-tree-index="${index}"]`)
        const targets = next?.querySelectorAll<HTMLElement>('button:not([disabled]),a[href],input:not([disabled]),[tabindex="0"]')
        targets?.[event.shiftKey ? targets.length - 1 : 0]?.focus()
      })
    }}>
    {[...visible].sort((a, b) => a - b).map(index => nodes[index] &&
      <VirtualRow key={nodes[index].path} index={index} node={nodes[index]} render={render} />)}
  </div>
}
