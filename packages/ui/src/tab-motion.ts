import { animateLayoutShift, REORDER_DURATION, REORDER_EASING } from './reorder-animation'
import { copyTabPreview } from './tab-drag-preview'

function measure(viewport: HTMLElement) {
  const tabs = viewport.querySelectorAll<HTMLElement>(':scope > [role="tab"], :scope > [data-tab-scroll-active]')
  return new Map([...tabs].map(tab => [tab, {
    x: tab.offsetLeft, y: tab.offsetTop, width: tab.offsetWidth, height: tab.offsetHeight,
  }]))
}

/** Keep removed tabs outside the live strip so they cannot affect scrolling or keyboard order. */
export function createTabMotion(viewport: HTMLElement, updateEdges: () => void) {
  const win = viewport.ownerDocument.defaultView!
  const reduced = win.matchMedia('(prefers-reduced-motion: reduce)')
  const running = new Set<Animation>()
  const shifts = new WeakMap<HTMLElement, { animation: Animation; distance: number }>()
  let previous = measure(viewport)
  let scroll = viewport.scrollLeft
  const rememberScroll = () => { scroll = viewport.scrollLeft }
  const cancel = () => {
    for (const animation of running) animation.cancel()
  }
  // A second close can arrive before a neighbor has reached its new slot.
  function remainingShift(tab: HTMLElement) {
    const shift = shifts.get(tab)
    if (!shift || !running.has(shift.animation)) return 0
    return shift.distance * (1 - (shift.animation.effect?.getComputedTiming().progress ?? 1))
  }
  function track(animation: Animation, overlay?: HTMLElement) {
    running.add(animation)
    animation.onfinish = animation.oncancel = () => {
      running.delete(animation)
      overlay?.remove()
      if (!running.size && viewport.isConnected) updateEdges()
    }
  }

  function refresh() {
    const before = previous
    const oldScroll = scroll
    const after = measure(viewport)
    previous = after
    rememberScroll()
    if (reduced.matches || !viewport.clientWidth || viewport.querySelector('[data-tab-drag-placeholder]')) return
    const removed = [...before.keys()].filter(tab => !after.has(tab))
    if (!removed.length && before.size === after.size) return // Reordering has its own animation.
    const rtl = win.getComputedStyle(viewport).direction === 'rtl'
    const timing = { duration: REORDER_DURATION, easing: REORDER_EASING }
    for (const tab of removed) {
      const box = before.get(tab)!
      const left = box.x - oldScroll + remainingShift(tab)
      if (left + box.width <= 0 || left >= viewport.clientWidth || !tab.matches('[role="tab"]')) continue
      const layer = viewport.ownerDocument.createElement('div')
      layer.dataset.tabExit = ''
      layer.style.cssText = 'position:absolute;inset:0;overflow:clip;pointer-events:none'
      const copy = copyTabPreview(tab)
      for (const key of Object.keys(copy.dataset)) delete copy.dataset[key]
      Object.assign(copy.style, {
        position: 'absolute', left: `${left}px`, top: `${box.y}px`,
        width: `${box.width}px`, height: `${box.height}px`, boxSizing: 'border-box',
        transformOrigin: rtl ? 'right' : 'left', pointerEvents: 'none',
      })
      layer.append(copy)
      viewport.parentElement!.append(layer)
      track(copy.animate([
        { opacity: 1, transform: 'scaleX(1)' },
        { opacity: 0, transform: 'scaleX(0)' },
      ], { ...timing, fill: 'forwards' }), layer)
    }

    for (const [tab, box] of after) {
      const old = before.get(tab)
      if (!old) {
        if (tab.matches('[role="tab"]')) track(tab.animate([
          { opacity: 0, clipPath: rtl ? 'inset(0 0 0 100%)' : 'inset(0 100% 0 0)' },
          { opacity: 1, clipPath: 'inset(0)' },
        ], timing))
        continue
      }
      const dx = old.x - oldScroll - (box.x - scroll)
      if (Math.abs(dx) < 0.5) continue
      const distance = dx + remainingShift(tab)
      const animation = animateLayoutShift(tab, distance, 0)
      shifts.set(tab, { animation, distance })
      track(animation)
    }
  }

  reduced.addEventListener('change', cancel)
  viewport.addEventListener('scroll', rememberScroll, { passive: true })
  return {
    refresh,
    dispose() {
      reduced.removeEventListener('change', cancel)
      viewport.removeEventListener('scroll', rememberScroll)
      cancel()
    },
  }
}
