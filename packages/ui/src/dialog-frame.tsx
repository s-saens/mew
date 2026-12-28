import { canAutoFocusInput } from './input-focus'
import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useOverlayDismiss } from './useOverlayDismiss'

const focusable = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]'
const frames: HTMLElement[] = []

/** Shared app-owned modal: portal, focus containment/restoration and overlay-stack dismissal. */
export function DialogFrame({ children, labelledBy, describedBy, onClose, className = 'max-w-md max-h-[90dvh] overflow-y-auto', busy = false, closeOnEscape, size = 'default', overlayClassName = '', restoreFocus }: {
  children: ReactNode
  labelledBy: string
  describedBy?: string
  onClose: () => void
  className?: string
  busy?: boolean
  closeOnEscape?: (event: KeyboardEvent) => boolean
  /** `popup` puts the content directly on one blurred scrim, without an outer box. */
  size?: 'default' | 'settings' | 'popup'
  overlayClassName?: string
  restoreFocus?: () => HTMLElement | null
}) {
  const ref = useRef<HTMLDivElement>(null)
  const restoreFocusRef = useRef(restoreFocus)
  restoreFocusRef.current = restoreFocus
  useOverlayDismiss(() => { if (!busy) onClose() }, { closeOnEscape })

  useEffect(() => {
    const element = ref.current!
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    frames.push(element)
    const focusFirst = () => {
      const target = element.querySelector<HTMLElement>('[data-dialog-autofocus]') ?? element.querySelector<HTMLElement>(focusable) ?? element
      const opensKeyboard = target.matches('input:not([type="button"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="submit"]), textarea, [contenteditable]:not([contenteditable="false"])')
      ;(opensKeyboard && !canAutoFocusInput() ? element : target).focus()
    }
    focusFirst()
    const containFocus = (event: FocusEvent) => {
      const target = event.target as HTMLElement | null
      if (frames.at(-1) === element && !element.contains(target) && !target?.closest('[data-dialog-portal]')) focusFirst()
    }
    document.addEventListener('focusin', containFocus)
    return () => {
      document.removeEventListener('focusin', containFocus)
      frames.splice(frames.indexOf(element), 1)
      const target = restoreFocusRef.current ? restoreFocusRef.current() : previous
      if (target?.isConnected) target.focus()
    }
  }, [])

  return createPortal(
    <div className={`mew-dialog-overlay fixed inset-0 z-[1200] flex flex-col items-center justify-center ${size === 'popup' ? 'bg-(--agent-popup-scrim) backdrop-blur-[6px]' : 'bg-black/50'} ${overlayClassName}`} data-size={size} onPointerDown={(event) => {
      event.stopPropagation()
      if (event.target === event.currentTarget && !busy) onClose()
    }} onMouseDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={labelledBy} aria-describedby={describedBy} aria-busy={busy || undefined} tabIndex={-1}
        className={`mew-dialog w-full outline-none ${size === 'popup' ? 'h-full max-w-xl' : `overflow-hidden border border-edge-bright bg-surface shadow-2xl ${size === 'settings' ? 'h-[70vh] max-w-[740px] rounded-lg max-md:h-full max-md:rounded-none' : 'rounded-xl'}`} ${className}`}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault()
          if (event.key !== 'Tab') return
          const items = Array.from(ref.current!.querySelectorAll<HTMLElement>(focusable)).filter((item) => item.getClientRects().length > 0)
          const first = items[0]
          const last = items.at(-1)
          if (!first) { event.preventDefault(); ref.current?.focus(); return }
          if (event.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { event.preventDefault(); last?.focus() }
          else if (!event.shiftKey && (document.activeElement === last || document.activeElement === ref.current)) { event.preventDefault(); first.focus() }
        }}>
        {children}
      </div>
    </div>, document.body,
  )
}
