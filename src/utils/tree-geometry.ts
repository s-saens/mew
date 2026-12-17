// Single-line rows and sticky headers share the same layout units, even at fractional zoom.
export function treeRowOffset(index: number) {
  return `${index * 1.75}rem`
}

/** DOMRects include workspace zoom, while scrollTop uses unzoomed CSS pixels. */
export function scrollTreeBy(list: HTMLElement, delta: number) {
  const doc = list.ownerDocument
  const zoom = list.currentCSSZoom || parseFloat(doc.defaultView!.getComputedStyle(doc.documentElement).zoom) || 1
  list.scrollTop += delta / zoom
}

/** Divide the full spacer once so fractional row heights never accumulate rounding errors. */
export function treeWindow(list: HTMLElement, group: HTMLElement, count: number) {
  const bounds = group.getBoundingClientRect()
  const viewport = list.getBoundingClientRect()
  return { top: bounds.top - viewport.top, height: viewport.height, pitch: bounds.height / count }
}
