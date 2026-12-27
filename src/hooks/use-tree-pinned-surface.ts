import { useLayoutEffect, type RefObject } from 'react'
import { treeZoom } from '../utils/tree-geometry'

/** Rows cannot paint into the scrollbar gutter, so the list repeats their opaque bands on its own background. */
function paint(list: HTMLElement) {
  const zoom = treeZoom(list)
  const viewport = list.getBoundingClientRect()
  const headers = [...list.querySelectorAll<HTMLElement>('[data-tree-sticky-depth]')].map(element => {
    const rect = element.getBoundingClientRect()
    return {
      element,
      pinned: rect.top - element.parentElement!.getBoundingClientRect().top > 0.5,
      top: Math.max(0, (rect.top - viewport.top) / zoom),
      bottom: Math.min(viewport.height, rect.bottom - viewport.top) / zoom,
    }
  })
  const bands: { top: number; bottom: number }[] = []
  for (const { top, bottom } of headers.filter(header => header.bottom > header.top).sort((a, b) => a.top - b.top)) {
    const last = bands.at(-1)
    // Join adjacent rows across subpixel rounding.
    if (last && top <= last.bottom + 1) last.bottom = Math.max(last.bottom, bottom)
    else bands.push({ top, bottom })
  }
  const stops = bands.map(({ top, bottom }) =>
    `transparent ${top}px, var(--color-surface-deep) ${top}px ${bottom}px, transparent ${bottom}px`)
  for (const { element, pinned } of headers) {
    if (element.hasAttribute('data-tree-pinned') !== pinned) element.toggleAttribute('data-tree-pinned', pinned)
  }
  list.style.backgroundImage = stops.length ? `linear-gradient(${stops.join(', ')})` : ''
}

/** Keep the opaque surface behind sticky folders continuous at any display scale. The list's first child holds its rows. */
export function useTreePinnedSurface(listRef: RefObject<HTMLElement | null>, visibleNodes: unknown, enabled: boolean) {
  useLayoutEffect(() => {
    if (!enabled) return
    const list = listRef.current!
    const refresh = () => paint(list)
    const resize = new ResizeObserver(refresh)
    resize.observe(list)
    resize.observe(list.firstElementChild!)
    list.addEventListener('scroll', refresh, { passive: true })
    return () => {
      resize.disconnect()
      list.removeEventListener('scroll', refresh)
    }
  }, [listRef, enabled])
  useLayoutEffect(() => { if (enabled) paint(listRef.current!) }, [listRef, visibleNodes, enabled])
}
