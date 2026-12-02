import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { SendDiagonal } from 'iconoir-react'
import { HoverTipLayer } from '@mew/ui'
import { useUiLocale } from '@mew/ui/i18n'
import { uiText } from '@mew/ui/i18n-core'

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
  const [height, setHeight] = useState(108)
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

  const maxHeight = Math.min(availableHeight, Math.max(96, Math.floor(availableHeight * 0.7)))
  const minHeight = Math.min(96, maxHeight)
  const clamp = (value: number) => Math.max(minHeight, Math.min(maxHeight, value))
  const visibleHeight = clamp(height)
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const active = drag.current
    if (active?.pointerId === event.pointerId) setHeight(clamp(active.height + active.y - event.clientY))
  }
  const end = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return
    drag.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  const sendLabel = committing ? uiText('커밋 중…') : uiText('전송')
  const aiLabel = uiText('AI 자동 커밋')
  return <form ref={form} aria-label={uiText('커밋 작성')} className="mew-panel-surface relative shrink-0 border-t border-edge bg-surface-deep"
    style={{ height: visibleHeight }} onSubmit={event => { event.preventDefault(); onSubmit() }}>
    <div role="separator" tabIndex={0} aria-label={uiText('입력창 높이 조절')} aria-orientation="horizontal"
      aria-valuemin={minHeight} aria-valuemax={maxHeight} aria-valuenow={visibleHeight}
      title={uiText('끌어서 입력창 높이 조절')}
      className="group absolute inset-x-0 -top-1.5 z-10 h-3 cursor-row-resize touch-none outline-none"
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
      onKeyDown={event => {
        const next = event.key === 'ArrowUp' ? visibleHeight + 12 : event.key === 'ArrowDown' ? visibleHeight - 12 : event.key === 'Home' ? minHeight : event.key === 'End' ? maxHeight : null
        if (next === null) return
        event.preventDefault()
        event.stopPropagation()
        setHeight(clamp(next))
      }}>
      <span className="pointer-events-none absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-transparent group-hover:bg-accent group-focus-visible:bg-accent" />
    </div>
    <div className="flex h-full min-h-0 flex-col gap-1.5 overflow-auto p-2 @min-[400px]:px-3">
      <HoverTipLayer className="flex shrink-0 items-center gap-1.5">
        <input value={title} disabled={busy} onChange={event => onTitleChange(event.target.value)} maxLength={500}
          placeholder={uiText('커밋 제목')} aria-label={uiText('커밋 제목')}
          className="h-8 min-w-0 flex-1 rounded-md border border-edge bg-surface px-2 text-sm text-ink outline-none placeholder:text-ink-muted focus:border-accent" />
        <button type="submit" disabled={busy || !title.trim() || selectedCount === 0} aria-label={sendLabel} data-tip={sendLabel}
          className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md bg-accent text-ink-on-accent hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-default disabled:opacity-40">
          <SendDiagonal width={15} height={15} aria-hidden="true" />
        </button>
        <button type="button" disabled={busy} onClick={onOpenAiCommit} aria-label={aiLabel} data-tip={aiLabel}
          className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-ink-secondary hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-default disabled:opacity-40">
          <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 3v4M3 12v5m18-5v5" />
            <rect x="5" y="7" width="14" height="14" rx="3" />
            <path d="M9 12v2m6-2v2m-6 3h6" />
          </svg>
        </button>
      </HoverTipLayer>
      <textarea value={description} disabled={busy} onChange={event => onDescriptionChange(event.target.value)} maxLength={20000}
        placeholder={uiText('설명 (선택)')} aria-label={uiText('커밋 설명')}
        className="min-h-7 w-full flex-1 resize-none rounded-md border border-edge bg-surface px-2 py-1.5 text-xs text-ink outline-none placeholder:text-ink-muted focus:border-accent" />
    </div>
  </form>
}
