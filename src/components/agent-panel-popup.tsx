import { createContext, useContext, useEffect, useRef, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { useOverlayDismiss } from '@mew/ui'

interface PopupHost {
  /** Positioned element the popup covers. */
  element: HTMLElement | null
  /** A hidden panel leaves Esc and Back to the foreground. */
  onScreen: boolean
  /** Changes when the panel shows something else, which would otherwise open behind the popup. */
  surface?: string
}

const PopupHostContext = createContext<PopupHost | null>(null)
export const AgentPopupHost = PopupHostContext.Provider

/** Width at which a popup has room for its list beside the details; matches the `@2xl` container variant. */
const SPLIT_WIDTH = 672
export const popupIsNarrow = (dialog: HTMLElement | null) => !!dialog && dialog.clientWidth < SPLIT_WIDTH

const focusable = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), summary, a[href], [tabindex="0"]'

/** Skills, MCP, and guidance cover only the agent panel; the rest of the workspace stays usable. */
export function AgentPanelPopup({ label, labelledBy, wide = false, dialogRef, onClose, children }: {
  label?: string
  labelledBy?: string
  wide?: boolean
  dialogRef?: Ref<HTMLDivElement>
  onClose: () => void
  children: ReactNode
}) {
  const host = useContext(PopupHostContext)
  const root = useRef<HTMLDivElement>(null), closeRef = useRef(onClose), surface = useRef(host?.surface)
  closeRef.current = onClose
  const onScreen = host?.onScreen ?? true
  useOverlayDismiss(onScreen && onClose, {
    closeOnEscape: event => !event.isComposing && event.target instanceof Node
      && (event.target === document.body || !!(host?.element?.parentElement ?? document.body).contains(event.target)),
  })
  useEffect(() => {
    if (surface.current === host?.surface) return
    surface.current = host?.surface
    closeRef.current()
  }, [host?.surface])
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    return () => { if (opener?.isConnected && document.activeElement === document.body) opener.focus() }
  }, [])
  useEffect(() => {
    if (!onScreen) return
    const onKeyDown = (event: KeyboardEvent) => {
      const active = document.activeElement
      if (event.key !== 'Tab' || event.defaultPrevented || !root.current || active !== document.body && !root.current.contains(active)) return
      const scope = root.current.querySelector('[role="alertdialog"]') ?? root.current
      const items = Array.from(scope.querySelectorAll<HTMLElement>(focusable)).filter(item => item.getClientRects().length && !item.closest('[inert]'))
      const first = items[0], last = items.at(-1)
      if (!scope.contains(active) || active === (event.shiftKey ? first : last)) { event.preventDefault(); (event.shiftKey ? last : first)?.focus() }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onScreen])
  const target = host ? host.element : document.body
  return target && createPortal(<div ref={root} data-agent-panel-popup data-cmd-overlay
    className={`mew-popup-backdrop @container ${host ? 'absolute z-30' : 'fixed z-[1100]'} inset-0 p-2 text-ink transition-opacity duration-200 ease-out starting:opacity-0 motion-reduce:transition-none`}
    onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div ref={dialogRef} role="dialog" aria-label={label} aria-labelledby={labelledBy} tabIndex={-1}
      className={`mx-auto flex h-full w-full min-w-0 flex-col gap-2 outline-none ${wide ? 'max-w-5xl' : 'max-w-xl'}`}>{children}</div>
  </div>, target)
}
