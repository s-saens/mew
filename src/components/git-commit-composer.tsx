import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { Send as SendIcon } from 'iconoir-react'
import { HoverTipLayer } from '@mew/ui'
import { useUiLocale } from '@mew/ui/i18n'
import { uiText } from '@mew/ui/i18n-core'

const DEFAULT_HEIGHT = 132
const MIN_HEIGHT = 116

export function GitCommitComposer({ title, description, selectedCount, busy, committing, onTitleChange, onDescriptionChange, onSubmit, onOpenAiCommit }: {
  title: string
  description: string
  selectedCount: number
  busy: boolean
  committing: boolean
  onTitleChange: (value: string) => void
  onDescriptionChange: (value: string) => void
  onSubmit: () => void
  onOpenAiCommit: () => void
}) {
  useUiLocale()
  const form = useRef<HTMLFormElement>(null)
  const drag = useRef<{ pointerId: number; y: number; height: number } | null>(null)
  const [height, setHeight] = useState(DEFAULT_HEIGHT)
  const [availableHeight, setAvailableHeight] = useState(0)
  useLayoutEffect(() => {
    const parent = form.current?.parentElement
    if (!parent) return
    const measure = () => { if (parent.clientHeight > 0) setAvailableHeight(parent.clientHeight) }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(parent)
    return () => observer.disconnect()
  }, [])

  const maxHeight = Math.min(availableHeight, Math.max(MIN_HEIGHT, Math.floor(availableHeight * 0.7)))
  const minHeight = Math.min(MIN_HEIGHT, maxHeight)
  const clamp = (value: number) => Math.max(minHeight, Math.min(maxHeight, value))
  const visibleHeight = clamp(height)
  // The card floats over the list, which reserves this height below its last row.
  useLayoutEffect(() => { form.current?.parentElement?.style.setProperty('--git-composer-height', `${visibleHeight}px`) }, [visibleHeight])
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const active = drag.current
    if (active?.pointerId === event.pointerId) setHeight(clamp(active.height + active.y - event.clientY))
  }
  const end = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return
    drag.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  const canSubmit = !busy && !!title.trim() && selectedCount > 0
  const sendLabel = committing ? uiText('커밋 중…') : uiText('전송')
  const aiLabel = uiText('AI 자동 커밋')
  return <form ref={form} aria-label={uiText('커밋 작성')} className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-col p-2"
    style={{ height: visibleHeight }} onSubmit={event => { event.preventDefault(); onSubmit() }}>
    {/* Concentric with the send button: its radius plus the 4px (mx-1 mb-1) gap to this edge. */}
    <div data-git-commit-input className="mew-overlay-surface pointer-events-auto relative flex min-h-0 flex-1 flex-col rounded-2xl bg-surface shadow-[0_0_0_1px_var(--color-edge-bright)]">
      <div role="separator" tabIndex={0} aria-label={uiText('입력창 높이 조절')} aria-orientation="horizontal"
        aria-valuemin={minHeight} aria-valuemax={maxHeight} aria-valuenow={visibleHeight}
        title={uiText('끌어서 입력창 높이 조절')}
        className="group absolute inset-x-4 -top-1.5 z-20 h-3 cursor-row-resize touch-none outline-none"
        onPointerDown={event => {
          if (event.button !== 0 || !event.isPrimary || drag.current) return
          event.preventDefault()
          event.currentTarget.setPointerCapture(event.pointerId)
          event.currentTarget.focus({ preventScroll: true })
          drag.current = { pointerId: event.pointerId, y: event.clientY, height: visibleHeight }
        }}
        onPointerMove={move}
        onPointerUp={event => { move(event); end(event) }}
        onPointerCancel={end}
        onLostPointerCapture={end}
        onDoubleClick={() => setHeight(DEFAULT_HEIGHT)}
        onKeyDown={event => {
          const next = event.key === 'ArrowUp' ? visibleHeight + 12 : event.key === 'ArrowDown' ? visibleHeight - 12 : event.key === 'Home' ? minHeight : event.key === 'End' ? maxHeight : null
          if (next === null) return
          event.preventDefault()
          event.stopPropagation()
          setHeight(clamp(next))
        }}>
        <span className="pointer-events-none absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-transparent group-hover:bg-accent group-focus-visible:bg-accent" />
      </div>
      <input value={title} disabled={busy} onChange={event => onTitleChange(event.target.value)} maxLength={500}
        placeholder={uiText('커밋 제목')} aria-label={uiText('커밋 제목')}
        className="w-full shrink-0 bg-transparent px-3.5 pt-2.5 pb-0.5 text-sm font-medium text-ink outline-none placeholder:font-normal placeholder:text-ink-muted disabled:opacity-50" />
      <textarea value={description} disabled={busy} onChange={event => onDescriptionChange(event.target.value)} maxLength={20000}
        placeholder={uiText('설명 (선택)')} aria-label={uiText('커밋 설명')}
        onKeyDown={event => {
          if (!event.nativeEvent.isComposing && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault()
            if (canSubmit) onSubmit()
          }
        }}
        className="min-h-0 w-full flex-1 resize-none bg-transparent px-3.5 pt-1 pb-1 text-xs leading-5 text-ink outline-none placeholder:text-ink-muted disabled:opacity-50" />
      <HoverTipLayer className="mx-1 mb-1 flex shrink-0 items-center justify-end gap-1">
        <button type="button" disabled={busy} onClick={onOpenAiCommit} aria-label={aiLabel} data-tip={aiLabel}
          className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-xl text-ink-secondary hover:bg-ink/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-default disabled:opacity-40">
          <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 3v4M3 12v5m18-5v5" />
            <rect x="5" y="7" width="14" height="14" rx="3" />
            <path d="M9 12v2m6-2v2m-6 3h6" />
          </svg>
        </button>
        <button type="submit" disabled={!canSubmit} aria-label={sendLabel} data-tip={sendLabel}
          className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-accent text-ink-on-accent hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-default disabled:opacity-40">
          <SendIcon width={17} height={17} aria-hidden="true" />
        </button>
      </HoverTipLayer>
    </div>
  </form>
}
