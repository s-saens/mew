import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react'
import { getFixedPopupLayout } from '@mew/ui'

/** Places a body-level popup above or below its button, whichever has more room, and moves focus into it. */
export function useAnchoredPopup(open: boolean, buttonRef: RefObject<HTMLElement | null>, popupRef: RefObject<HTMLElement | null>): CSSProperties | undefined {
  const [position, setPosition] = useState<CSSProperties>()
  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const button = buttonRef.current?.getBoundingClientRect()
      const popup = popupRef.current
      if (!button || !popup) return
      const { bounds, toStyle } = getFixedPopupLayout(document.body)
      const maxWidth = Math.max(0, bounds.width - 16)
      const above = button.top - bounds.top - 12
      const below = bounds.bottom - button.bottom - 12
      const maxHeight = Math.max(0, above, below)
      // Constrain max bounds before measuring so content-hugging popups stay inside the viewport.
      const limits = toStyle({ maxWidth, maxHeight })
      popup.style.maxWidth = `${limits.maxWidth}px`
      popup.style.maxHeight = `${limits.maxHeight}px`
      const width = Math.min(popup.getBoundingClientRect().width, maxWidth)
      const next = toStyle({
        left: Math.max(bounds.left + 8, Math.min(button.right - width, bounds.right - width - 8)),
        maxWidth, maxHeight,
        ...(above >= below ? { bottom: window.innerHeight - button.top + 4 } : { top: button.bottom + 4 }),
      })
      setPosition(previous => previous && Object.keys(next).length === Object.keys(previous).length && Object.keys(next).every(key => previous[key as keyof CSSProperties] === next[key as keyof CSSProperties]) ? previous : next)
    }
    place()
    popupRef.current?.focus({ preventScroll: true })
    const observer = new ResizeObserver(place)
    if (buttonRef.current) observer.observe(buttonRef.current)
    if (popupRef.current) observer.observe(popupRef.current)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    window.visualViewport?.addEventListener('resize', place)
    window.visualViewport?.addEventListener('scroll', place)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
      window.visualViewport?.removeEventListener('resize', place)
      window.visualViewport?.removeEventListener('scroll', place)
    }
  }, [open, buttonRef, popupRef])
  return position
}
