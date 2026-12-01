import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { ArrowUpLeft, NavArrowDown, NavArrowUp } from 'iconoir-react'
import { HoverTipLayer } from '@mew/ui'
import { useUiLocale } from '@mew/ui/i18n'
import { uiText } from '@mew/ui/i18n-core'

type Size = { width: number; height: number }
type ResizeDrag = Size & { pointerId: number; x: number; y: number; scaleX: number; scaleY: number }

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(value)))
const KEYBOARD_STEP = 16

export function GitChangesDrawer({ history, actions, children, loading, composerOpen, onCollapse }: {
  history: ReactNode
  actions: ReactNode
  children: ReactNode
  loading: boolean
  composerOpen: boolean
  onCollapse: () => void
}) {
  useUiLocale()
  const layout = useRef<HTMLDivElement>(null)
  const drag = useRef<ResizeDrag | null>(null)
  const regionId = useId()
  const [available, setAvailable] = useState<Size>({ width: 0, height: 0 })
  const [preferred, setPreferred] = useState<Size | null>(null)
  const [expanded, setExpanded] = useState(true)

  useLayoutEffect(() => {
    const parent = layout.current
    if (!parent) return
    const measure = () => {
      const width = parent.clientWidth
      const height = parent.clientHeight
      if (width && height) setAvailable(current => current.width === width && current.height === height ? current : { width, height })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(parent)
    return () => observer.disconnect()
  }, [])

  const minWidth = Math.min(available.width, 224)
  const maxWidth = Math.max(minWidth, available.width - 16)
  const maxHeight = available.height - Math.min(64, Math.floor(available.height / 3))
  const minHeight = Math.min(maxHeight, composerOpen ? 240 : 112)
  const width = clamp(preferred?.width ?? available.width * 0.82, minWidth, maxWidth)
  const height = clamp(preferred?.height ?? available.height * 0.7, minHeight, maxHeight)
  const resize = (nextWidth: number, nextHeight: number) => {
    const next = { width: clamp(nextWidth, minWidth, maxWidth), height: clamp(nextHeight, minHeight, maxHeight) }
    if (next.width !== width || next.height !== height) setPreferred(next)
  }
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const active = drag.current
    if (active?.pointerId !== event.pointerId) return
    resize(active.width + (active.x - event.clientX) / active.scaleX, active.height + (active.y - event.clientY) / active.scaleY)
  }
  const end = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return
    drag.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }
  const toggleLabel = expanded ? uiText('변경사항 접기') : uiText('변경사항 펼치기')
  const resizeLabel = uiText('변경사항 크기 조절')

  return <div ref={layout} className="relative isolate flex min-h-0 flex-1 flex-col overflow-hidden" aria-busy={loading}
    style={{ '--git-history-clearance': `${expanded ? height : 0}px` } as CSSProperties}>
    {history}
    <div data-git-changes-drawer
      className="absolute right-0 bottom-0 z-10 max-h-full max-w-full overflow-hidden rounded-tl-[10px] border-t border-l border-edge-strong bg-surface shadow-[-8px_-9px_24px_-4px_rgba(0,0,0,0.26),-2px_-2px_7px_rgba(0,0,0,0.12)]"
      style={expanded ? { width, height } : { width: '2.25rem', height: '2.25rem' }}>
      <HoverTipLayer className="@container relative h-full">
        <button type="button" aria-expanded={expanded} aria-controls={regionId} aria-label={toggleLabel} data-tip={toggleLabel}
          className={`absolute z-10 flex cursor-pointer items-center justify-center text-ink-secondary hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${expanded ? 'top-1 right-1 size-7 rounded-md' : 'inset-0 bg-surface-raised'}`}
          onClick={event => {
            event.currentTarget.focus({ preventScroll: true })
            if (expanded) onCollapse()
            setExpanded(!expanded)
          }}>
          {expanded ? <NavArrowDown width={16} height={16} aria-hidden="true" /> : <NavArrowUp width={16} height={16} aria-hidden="true" />}
        </button>
        <section id={regionId} aria-label={uiText('현재 변경사항')} className={expanded ? 'flex h-full min-h-0 flex-col' : 'hidden'}>
          <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-edge bg-surface-raised pr-9 pl-8">
            <div role="separator" tabIndex={0} aria-label={resizeLabel} aria-controls={regionId} aria-orientation="horizontal"
              aria-valuemin={minHeight} aria-valuemax={maxHeight} aria-valuenow={height} aria-valuetext={`${width} × ${height} px`}
              aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Home End" data-tip={resizeLabel}
              className="absolute top-0 left-0 flex h-9 w-8 cursor-nwse-resize touch-none items-center justify-center text-ink-muted hover:bg-surface-hover hover:text-accent focus-visible:text-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
              onPointerDown={event => {
                const parent = layout.current
                if (!parent || event.button !== 0 || !event.isPrimary || drag.current) return
                const bounds = parent.getBoundingClientRect()
                event.preventDefault()
                event.currentTarget.setPointerCapture(event.pointerId)
                event.currentTarget.focus({ preventScroll: true })
                drag.current = {
                  pointerId: event.pointerId, x: event.clientX, y: event.clientY, width, height,
                  scaleX: bounds.width / parent.clientWidth, scaleY: bounds.height / parent.clientHeight,
                }
              }}
              onPointerMove={move} onPointerUp={event => { move(event); end(event) }} onPointerCancel={end} onLostPointerCapture={end}
              onKeyDown={event => {
                switch (event.key) {
                  case 'ArrowLeft': resize(width + KEYBOARD_STEP, height); break
                  case 'ArrowRight': resize(width - KEYBOARD_STEP, height); break
                  case 'ArrowUp': resize(width, height + KEYBOARD_STEP); break
                  case 'ArrowDown': resize(width, height - KEYBOARD_STEP); break
                  case 'Home': resize(minWidth, minHeight); break
                  case 'End': resize(maxWidth, maxHeight); break
                  default: return
                }
                event.preventDefault()
                event.stopPropagation()
              }}>
              <ArrowUpLeft width={14} height={14} aria-hidden="true" />
            </div>
            <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink">{uiText('변경사항')}</span>
            {actions}
          </div>
          {children}
        </section>
      </HoverTipLayer>
    </div>
  </div>
}
