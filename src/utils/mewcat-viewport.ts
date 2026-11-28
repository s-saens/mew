import { virtualKeyboardViewportBottom } from '@mew/ui/virtual-keyboard'

/** Express browser geometry in the CSS coordinates used to position the pet and its bubble. */
export function mewcatViewport(element: HTMLElement) {
  const viewport = window.visualViewport
  const zoom = element.currentCSSZoom || parseFloat(getComputedStyle(document.documentElement).zoom) || 1
  const top = viewport?.offsetTop ?? 0
  const bottom = Math.min(top + (viewport?.height ?? window.innerHeight), virtualKeyboardViewportBottom())
  return {
    zoom,
    left: (viewport?.offsetLeft ?? 0) / zoom,
    top: top / zoom,
    width: (viewport?.width ?? window.innerWidth) / zoom,
    height: Math.max(0, bottom - top) / zoom,
  }
}
