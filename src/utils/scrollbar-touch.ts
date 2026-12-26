const HIT_WIDTH = 24
const MIN_HIT_LENGTH = 44
const MIN_THUMB_LENGTH = 28
const VERTICAL_HIT_LENGTH_MULTIPLIER = 3

type ScrollbarHit = {
  element: HTMLElement
  axis: 'x' | 'y'
  origin: number
  offset: number
  ratio: number
  min: number
  max: number
  distance: number
}

type MouseScrollbarHit = ScrollbarHit & {
  reserved: boolean
  onThumb: boolean
  targetOffset: number
}

function axisAligned(element: HTMLElement) {
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const style = getComputedStyle(node)
    if (style.rotate !== 'none' && style.rotate !== '0deg' || style.scale.includes('-')) return false
    if (style.transform === 'none') continue
    const matrix = new DOMMatrixReadOnly(style.transform)
    if (!matrix.is2D || matrix.a <= 0 || matrix.d <= 0 || Math.abs(matrix.b) > 0.00001 || Math.abs(matrix.c) > 0.00001) return false
  }
  return true
}

function blockedByControl(path: EventTarget[]) {
  for (const node of path) {
    if (!(node instanceof HTMLElement)) continue
    if (node.closest('[inert]') || node.matches('input, select')) return true
    if (node.matches('button, a[href], [role="button"]')) {
      const rect = node.getBoundingClientRect()
      if (rect.width <= MIN_HIT_LENGTH && rect.height <= MIN_HIT_LENGTH) return true
    }
  }
  return false
}

function findScrollbar(event: Event, x: number, y: number): ScrollbarHit | null {
  const path = event.composedPath()
  if (blockedByControl(path)) return null

  for (const node of path) {
    if (!(node instanceof HTMLElement) || !node.clientWidth || !node.clientHeight) continue
    const element = node
    const style = getComputedStyle(element)
    if (style.scrollbarWidth === 'none') continue
    const scrollbarStyle = getComputedStyle(element, '::-webkit-scrollbar')
    if (scrollbarStyle.display === 'none') continue
    const rect = element.getBoundingClientRect()
    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) continue
    const scaleX = rect.width / element.offsetWidth
    const scaleY = rect.height / element.offsetHeight
    const rtl = style.direction === 'rtl'
    const hits: ScrollbarHit[] = []

    function check(axis: 'x' | 'y', distance: number, start: number, length: number, viewport: number, content: number, offset: number, scale: number) {
      const overflow = axis === 'y' ? style.overflowY : style.overflowX
      const thickness = axis === 'y' ? scrollbarStyle.width : scrollbarStyle.height
      const range = content - viewport
      if (!/^(auto|scroll|overlay)$/.test(overflow) || thickness === '0px' || range <= 0 || distance < 0 || distance > HIT_WIDTH) return
      const thumbLength = Math.min(length, Math.max(MIN_THUMB_LENGTH * scale, length * viewport / content))
      const travel = length - thumbLength
      if (travel <= 0) return
      const min = axis === 'x' && rtl ? -range : 0
      const progress = Math.max(0, Math.min(1, (offset - min) / range))
      const center = start + progress * travel + thumbLength / 2
      const hitLength = Math.min(length, Math.max(thumbLength, MIN_HIT_LENGTH) * (axis === 'y' ? VERTICAL_HIT_LENGTH_MULTIPLIER : 1))
      const hitStart = Math.max(start, Math.min(start + length - hitLength, center - hitLength / 2))
      const coordinate = axis === 'y' ? y : x
      if (coordinate < hitStart || coordinate > hitStart + hitLength) return
      hits.push({ element, axis, origin: coordinate, offset, ratio: range / travel, min, max: min + range, distance })
    }

    const verticalEdge = rtl ? rect.left + parseFloat(style.borderLeftWidth) * scaleX : rect.right - parseFloat(style.borderRightWidth) * scaleX
    check('y', rtl ? x - verticalEdge : verticalEdge - x, rect.top + element.clientTop * scaleY,
      element.clientHeight * scaleY, element.clientHeight, element.scrollHeight, element.scrollTop, scaleY)
    check('x', rect.bottom - parseFloat(style.borderBottomWidth) * scaleY - y, rect.left + element.clientLeft * scaleX,
      element.clientWidth * scaleX, element.clientWidth, element.scrollWidth, element.scrollLeft, scaleX)
    if (hits.length) return axisAligned(element) ? hits.sort((a, b) => a.distance - b.distance)[0] : null
  }
  return null
}

function mouseHitForElement(element: HTMLElement, x: number, y: number): MouseScrollbarHit | null {
  if (!element.clientWidth || !element.clientHeight || !element.offsetWidth || !element.offsetHeight) return null
  const style = getComputedStyle(element)
  if (style.scrollbarWidth === 'none') return null
  const scrollbarStyle = getComputedStyle(element, '::-webkit-scrollbar')
  if (scrollbarStyle.display === 'none') return null
  const rect = element.getBoundingClientRect()
  if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return null
  const scaleX = rect.width / element.offsetWidth
  const scaleY = rect.height / element.offsetHeight
  const rtl = style.direction === 'rtl'
  const borderLeft = parseFloat(style.borderLeftWidth) || 0
  const borderRight = parseFloat(style.borderRightWidth) || 0
  const borderBottom = parseFloat(style.borderBottomWidth) || 0

  function check(axis: 'x' | 'y', cross: number, gutterStart: number, gutterEnd: number, reserved: boolean, start: number, length: number, viewport: number, content: number, offset: number, scale: number): MouseScrollbarHit | null {
    const overflow = axis === 'y' ? style.overflowY : style.overflowX
    const range = content - viewport
    if (!/^(auto|scroll|overlay)$/.test(overflow) || range <= 0 || cross < gutterStart || cross > gutterEnd) return null
    const coordinate = axis === 'y' ? y : x
    if (coordinate < start || coordinate > start + length) return null
    const thumbLength = Math.min(length, Math.max(MIN_THUMB_LENGTH * scale, length * viewport / content))
    const travel = length - thumbLength
    if (travel <= 0) return null
    const min = axis === 'x' && rtl ? -range : 0
    const progress = Math.max(0, Math.min(1, (offset - min) / range))
    const thumbStart = start + progress * travel
    const onThumb = coordinate >= thumbStart && coordinate <= thumbStart + thumbLength
    const targetProgress = Math.max(0, Math.min(1, (coordinate - start - thumbLength / 2) / travel))
    const targetOffset = min + targetProgress * range
    return {
      element, axis, origin: coordinate, offset, ratio: range / travel, min, max: min + range,
      distance: 0, reserved, onThumb, targetOffset,
    }
  }

  const verticalCssWidth = (parseFloat(scrollbarStyle.width) || 0) * scaleX
  const verticalBorderEdge = rtl ? rect.left + borderLeft * scaleX : rect.right - borderRight * scaleX
  const verticalInnerEdge = rtl ? rect.left + element.clientLeft * scaleX : rect.left + (element.clientLeft + element.clientWidth) * scaleX
  const verticalReserved = rtl ? verticalInnerEdge - verticalBorderEdge > 0.5 : verticalBorderEdge - verticalInnerEdge > 0.5
  const verticalStart = rtl
    ? verticalBorderEdge
    : verticalReserved ? verticalInnerEdge : verticalInnerEdge - verticalCssWidth
  const verticalEnd = rtl
    ? verticalReserved ? verticalInnerEdge : verticalInnerEdge + verticalCssWidth
    : verticalBorderEdge
  if (verticalReserved || verticalCssWidth > 0) {
    const hit = check('y', x, verticalStart, verticalEnd, verticalReserved,
      rect.top + element.clientTop * scaleY, element.clientHeight * scaleY,
      element.clientHeight, element.scrollHeight, element.scrollTop, scaleY)
    if (hit) return axisAligned(element) ? hit : null
  }

  const horizontalCssHeight = (parseFloat(scrollbarStyle.height) || 0) * scaleY
  const horizontalBorderEdge = rect.bottom - borderBottom * scaleY
  const horizontalInnerEdge = rect.top + (element.clientTop + element.clientHeight) * scaleY
  const horizontalReserved = horizontalBorderEdge - horizontalInnerEdge > 0.5
  const horizontalStart = horizontalReserved ? horizontalInnerEdge : horizontalInnerEdge - horizontalCssHeight
  if (horizontalReserved || horizontalCssHeight > 0) {
    const hit = check('x', y, horizontalStart, horizontalBorderEdge, horizontalReserved,
      rect.left + element.clientLeft * scaleX, element.clientWidth * scaleX,
      element.clientWidth, element.scrollWidth, element.scrollLeft, scaleX)
    if (hit) return axisAligned(element) ? hit : null
  }
  return null
}

/** True when the pointer lies on the element's scrollbar gutter, thumb, track, or corner. */
export function isPointInScrollbar(element: HTMLElement, x: number, y: number): boolean {
  if (mouseHitForElement(element, x, y)) return true
  if (!element.clientWidth || !element.clientHeight || !element.offsetWidth || !element.offsetHeight) return false
  const style = getComputedStyle(element)
  if (style.scrollbarWidth === 'none') return false
  const scrollbarStyle = getComputedStyle(element, '::-webkit-scrollbar')
  if (scrollbarStyle.display === 'none') return false
  const rect = element.getBoundingClientRect()
  if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return false
  const scaleX = rect.width / element.offsetWidth
  const scaleY = rect.height / element.offsetHeight
  const borderLeft = parseFloat(style.borderLeftWidth) || 0
  const borderRight = parseFloat(style.borderRightWidth) || 0
  const borderBottom = parseFloat(style.borderBottomWidth) || 0
  const rtl = style.direction === 'rtl'
  const verticalRange = element.scrollHeight - element.clientHeight
  const horizontalRange = element.scrollWidth - element.clientWidth
  const verticalBorderEdge = rtl ? rect.left + borderLeft * scaleX : rect.right - borderRight * scaleX
  const verticalInnerEdge = rtl ? rect.left + element.clientLeft * scaleX : rect.left + (element.clientLeft + element.clientWidth) * scaleX
  const horizontalBorderEdge = rect.bottom - borderBottom * scaleY
  const horizontalInnerEdge = rect.top + (element.clientTop + element.clientHeight) * scaleY
  const inVerticalCorner = verticalRange > 0 && (rtl ? x >= verticalBorderEdge && x <= verticalInnerEdge : x >= verticalInnerEdge && x <= verticalBorderEdge)
  const inHorizontalCorner = horizontalRange > 0 && y >= horizontalInnerEdge && y <= horizontalBorderEdge
  return inVerticalCorner && inHorizontalCorner
}

function findMouseScrollbar(event: Event, x: number, y: number): MouseScrollbarHit | null {
  const path = event.composedPath()
  const controlBlocked = blockedByControl(path)
  for (const node of path) {
    if (!(node instanceof HTMLElement)) continue
    if (node.closest('[inert]')) return null
    const hit = mouseHitForElement(node, x, y)
    if (!hit) continue
    if (!hit.reserved && controlBlocked) return null
    return hit
  }
  return null
}

/** Expand touch grabbing around native thumbs and jump-scroll empty track clicks with a mouse. */
export function startScrollbarTouchDragging() {
  let drag: (ScrollbarHit & { identifier: number }) | null = null
  let mouseDrag: (MouseScrollbarHit & { pointerId: number }) | null = null
  let suppressClick = false
  let clearClickTimer: number | null = null

  function clearSuppressClickSoon() {
    if (clearClickTimer !== null) window.clearTimeout(clearClickTimer)
    clearClickTimer = window.setTimeout(() => {
      clearClickTimer = null
      suppressClick = false
    }, 0)
  }

  function stopDrag() {
    drag = null
    document.removeEventListener('touchmove', move, true)
    document.removeEventListener('touchend', end, true)
    document.removeEventListener('touchcancel', stopDrag, true)
    document.removeEventListener('visibilitychange', stopAll)
    window.removeEventListener('blur', stopAll)
  }

  function stopMouseDrag() {
    if (!mouseDrag) return
    mouseDrag = null
    document.removeEventListener('pointermove', mouseMove, true)
    document.removeEventListener('pointerup', mouseEnd, true)
    document.removeEventListener('pointercancel', stopMouseDrag, true)
    document.removeEventListener('mousedown', blockMouseDown, true)
    clearSuppressClickSoon()
  }

  function stopAll() {
    stopDrag()
    stopMouseDrag()
  }

  function blockMouseDown(event: MouseEvent) {
    if (!mouseDrag) return
    event.preventDefault()
    event.stopPropagation()
  }

  function blockClick(event: MouseEvent) {
    if (!suppressClick) return
    suppressClick = false
    if (clearClickTimer !== null) {
      window.clearTimeout(clearClickTimer)
      clearClickTimer = null
    }
    event.preventDefault()
    event.stopPropagation()
  }

  function mouseMove(event: PointerEvent) {
    if (!mouseDrag || event.pointerId !== mouseDrag.pointerId) return
    if (!mouseDrag.element.isConnected || (event.buttons & 1) === 0) { stopMouseDrag(); return }
    event.preventDefault()
    event.stopPropagation()
    const coordinate = mouseDrag.axis === 'y' ? event.clientY : event.clientX
    const offset = Math.max(mouseDrag.min, Math.min(mouseDrag.max, mouseDrag.offset + (coordinate - mouseDrag.origin) * mouseDrag.ratio))
    mouseDrag.element.scrollTo({ [mouseDrag.axis === 'y' ? 'top' : 'left']: offset, behavior: 'instant' })
  }

  function mouseEnd(event: PointerEvent) {
    if (!mouseDrag || event.pointerId !== mouseDrag.pointerId) return
    event.stopPropagation()
    stopMouseDrag()
  }

  function move(event: TouchEvent) {
    if (!drag) return
    const touch = Array.from(event.touches).find(point => point.identifier === drag!.identifier)
    if (!touch || event.touches.length !== 1 || !event.cancelable || !drag.element.isConnected) { stopDrag(); return }
    event.preventDefault()
    event.stopPropagation()
    const coordinate = drag.axis === 'y' ? touch.clientY : touch.clientX
    const offset = Math.max(drag.min, Math.min(drag.max, drag.offset + (coordinate - drag.origin) * drag.ratio))
    drag.element.scrollTo({ [drag.axis === 'y' ? 'top' : 'left']: offset, behavior: 'instant' })
  }

  function end(event: TouchEvent) {
    if (drag && !Array.from(event.touches).some(point => point.identifier === drag!.identifier)) {
      event.stopPropagation()
      stopDrag()
    }
  }

  function start(event: TouchEvent) {
    if (event.touches.length !== 1) { stopDrag(); return }
    if (!event.cancelable || event.defaultPrevented) return
    const touch = event.touches[0]
    const hit = findScrollbar(event, touch.clientX, touch.clientY)
    if (!hit) return
    event.preventDefault()
    event.stopPropagation()
    stopDrag()
    drag = { ...hit, identifier: touch.identifier }
    hit.element.dispatchEvent(new Event('mew:scrollbar-drag-start', { bubbles: true }))
    document.addEventListener('touchmove', move, { capture: true, passive: false })
    document.addEventListener('touchend', end, { capture: true, passive: true })
    document.addEventListener('touchcancel', stopDrag, { capture: true, passive: true })
    document.addEventListener('visibilitychange', stopAll)
    window.addEventListener('blur', stopAll)
  }

  function pointerDown(event: PointerEvent) {
    if (event.pointerType === 'mouse') {
      if (event.button !== 0 || !event.isPrimary || event.defaultPrevented) return
      const hit = findMouseScrollbar(event, event.clientX, event.clientY)
      if (!hit) return
      // Reserved thumbs use native browser dragging; empty tracks and overlay thumbs jump/drag here.
      if (hit.onThumb && hit.reserved) return
      event.preventDefault()
      event.stopPropagation()
      stopMouseDrag()
      suppressClick = true
      const startOffset = hit.onThumb ? hit.offset : hit.targetOffset
      if (!hit.onThumb) {
        hit.element.scrollTo({ [hit.axis === 'y' ? 'top' : 'left']: startOffset, behavior: 'instant' })
      }
      hit.element.dispatchEvent(new Event('mew:scrollbar-drag-start', { bubbles: true }))
      mouseDrag = { ...hit, offset: startOffset, pointerId: event.pointerId }
      document.addEventListener('pointermove', mouseMove, { capture: true, passive: false })
      document.addEventListener('pointerup', mouseEnd, { capture: true, passive: true })
      document.addEventListener('pointercancel', stopMouseDrag, { capture: true, passive: true })
      document.addEventListener('mousedown', blockMouseDown, { capture: true, passive: false })
      document.addEventListener('visibilitychange', stopAll)
      window.addEventListener('blur', stopAll)
      return
    }
    if (event.pointerType !== 'touch' || !event.isPrimary || event.defaultPrevented || !event.target || !findScrollbar(event, event.clientX, event.clientY)) return
    // Keep ancestor focus capture while preventing content swipes and long presses.
    const target = event.target
    const block = (next: Event) => { if (next === event) next.stopImmediatePropagation() }
    target.addEventListener('pointerdown', block, { capture: true, once: true })
    setTimeout(() => target.removeEventListener('pointerdown', block, true), 0)
  }

  document.addEventListener('pointerdown', pointerDown, { capture: true, passive: false })
  document.addEventListener('click', blockClick, { capture: true, passive: false })
  document.addEventListener('touchstart', start, { capture: true, passive: false })
  return () => {
    stopAll()
    suppressClick = false
    if (clearClickTimer !== null) {
      window.clearTimeout(clearClickTimer)
      clearClickTimer = null
    }
    document.removeEventListener('pointerdown', pointerDown, true)
    document.removeEventListener('click', blockClick, true)
    document.removeEventListener('touchstart', start, true)
  }
}
