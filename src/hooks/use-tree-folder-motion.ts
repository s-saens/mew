import { useLayoutEffect, useRef, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import type { DirectoryChildren } from '../utils/treePersistence'

function folderParts(list: HTMLElement, path: string) {
  const header = list.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)?.closest<HTMLElement>('[data-tree-sticky-depth]')
  const children = header?.nextElementSibling
  if (header && children instanceof HTMLElement) return { header, children }
}

type Motion = { path: string; closing: boolean; stop: (commit: boolean) => void }

/** Animate explicit toggles only. Restoration and tab reveals need final geometry immediately. */
export function useTreeFolderMotion(root: RefObject<HTMLElement | null>, loading: Set<string>, cached: DirectoryChildren) {
  const running = useRef<Motion | null>(null)
  const opening = useRef<string | null>(null)

  function animate(list: HTMLElement, path: string, close?: () => void) {
    const parts = folderParts(list, path)
    if (!parts) return close?.()
    const { header, children } = parts
    const zoom = list.currentCSSZoom || 1
    const start = list.scrollTop
    // The wrapper stays in normal flow while its sticky header follows the viewport.
    const rect = header.getBoundingClientRect()
    const distance = close ? Math.max(0, (rect.top - header.parentElement!.getBoundingClientRect().top) / zoom) : 0
    const height = Math.min(children.getBoundingClientRect().height / zoom, distance + list.clientHeight)
    if (!height || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      if (distance) list.scrollTop = start - distance
      return close?.()
    }

    // Replace the loading line in place. Never collapse a ready first row back to zero.
    const firstRow = Math.min(height, rect.height / zoom)
    if (!close && firstRow === height) return
    const anchor = list.style.overflowAnchor
    list.style.overflowAnchor = 'none'
    let frame = 0
    const interrupt = () => stop(true)
    const events = ['wheel', 'touchstart', 'mew:scrollbar-drag-start', 'mew:tree-reveal']
    function stop(commit: boolean) {
      cancelAnimationFrame(frame)
      for (const event of events) list.removeEventListener(event, interrupt)
      list.style.overflowAnchor = anchor
      children.style.removeProperty('overflow')
      children.style.removeProperty('height')
      children.style.removeProperty('opacity')
      children.inert = false
      running.current = null
      // Unmount before paint so clearing the clip cannot flash the full subtree.
      if (commit && close) flushSync(close)
    }
    running.current = { path, closing: !!close, stop }
    for (const event of events) list.addEventListener(event, interrupt, { passive: true })
    children.inert = !!close
    children.style.overflow = 'clip'
    const begin = performance.now()
    function tick(now: number) {
      if (!children.isConnected) return stop(false)
      const progress = Math.min(1, Math.max(0, now - begin) / (distance ? 260 : 140))
      const remaining = (1 - progress) ** 3
      const currentHeight = close ? height * remaining : height - (height - firstRow) * remaining
      children.style.height = `${currentHeight}px`
      if (close) children.style.opacity = String(Math.sqrt(remaining))
      if (distance) list.scrollTop = start - distance * (1 - remaining)
      if (progress < 1) frame = requestAnimationFrame(tick)
      else stop(true)
    }
    tick(begin)
  }

  useLayoutEffect(() => {
    const path = opening.current
    if (path === null || !root.current || (loading.has(path) && !cached[path])) return
    opening.current = null
    animate(root.current, path)
  })
  useLayoutEffect(() => () => running.current?.stop(false), [])

  return (path: string, expanded: boolean, toggle: () => void) => {
    const previous = running.current
    const reverse = previous?.closing && previous.path === path
    previous?.stop(!reverse)
    opening.current = null
    if (reverse) return
    if (expanded && root.current) return animate(root.current, path, toggle)
    opening.current = path
    toggle()
  }
}
