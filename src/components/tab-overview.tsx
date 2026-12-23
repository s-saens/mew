import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { HoverTipLayer, MenuReorderHandle, useDragReorder, useOverlayDismiss } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { useUiLocale } from '@mew/ui/i18n'

export type TabOverviewItem = {
  id: string
  label: string
  icon?: ReactNode
  active?: boolean
  /** Status dot rendered immediately after the tab title. */
  statusDot?: ReactNode
  /** Answer/preview text placed after the status dot on wide panels, or on the next line when narrow. */
  inlineDetail?: ReactNode
}

/**
 * Tab-bar button for the left edge outside the scrolling strip. Opening it covers the enclosing
 * dock panel (or a positioned `data-tab-overview-host`), tab bar included, with every tab as a
 * numbered row. The cover is portaled there so tab-bar opacity and drag areas do not apply to it.
 */
export function TabOverview({ items, detail, onSelect, onReorder }: {
  items: TabOverviewItem[]
  /** Extra lines under a tab name. Called only while the overview is open. */
  detail?: (id: string) => ReactNode
  onSelect: (id: string) => void
  onReorder?: (from: number, to: number) => void
}) {
  useUiLocale()
  const [host, setHost] = useState<Element | null>(null)
  const open = !!host
  const [inset, setInset] = useState(0)
  const button = useRef<HTMLButtonElement>(null)
  const overlay = useRef<HTMLDivElement>(null)
  const label = uiText('전체 탭 보기')
  const close = () => {
    setHost(null)
    button.current?.focus({ preventScroll: true })
  }
  const select = (id: string) => {
    setHost(null)
    onSelect(id)
  }
  const reorder = (from: number, to: number) => {
    if (from !== to && from >= 0 && to >= 0 && from < items.length && to < items.length) onReorder?.(from, to)
  }
  const drag = useDragReorder({ onReorder: reorder, axis: 'y', handleOnly: true })
  useOverlayDismiss(open && close, { closeOnEscape: event => !!overlay.current?.contains(event.target as Node) })
  useLayoutEffect(() => {
    const element = overlay.current
    if (!open || !element || !button.current) return
    // The close button sits exactly where the opening button was, so a second press closes.
    setInset(button.current.getBoundingClientRect().left - element.getBoundingClientRect().left)
    const current = element.querySelector<HTMLElement>('[aria-current="true"] [data-tab-overview-select]')
      ?? element.querySelector<HTMLElement>('[data-tab-overview-select]')
    ;(current ?? element).focus({ preventScroll: true })
    current?.scrollIntoView({ block: 'nearest' })
  }, [open])

  return <>
    <HoverTipLayer className="flex h-full shrink-0 items-center">
      <button ref={button} type="button" data-tab-overview-button aria-label={label} data-tip={label}
        aria-expanded={open} onClick={event => setHost(event.currentTarget.closest('[data-dock-panel], [data-tab-overview-host]'))}
        className="flex h-full w-8 items-center justify-center text-ink-secondary hover:bg-surface-raised hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
        <TabCountIcon count={items.length} />
      </button>
    </HoverTipLayer>
    {host && createPortal(<div ref={overlay} data-tab-overview role="dialog" aria-label={uiText('전체 탭')} tabIndex={-1}
      onKeyDown={event => {
        if (event.defaultPrevented || event.repeat || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey
          || event.altKey || event.shiftKey || drag.dragIndex !== null || !/^[1-9]$/.test(event.key)) return
        const item = items[Number(event.key) - 1]
        if (!item) return
        event.preventDefault(); event.stopPropagation()
        select(item.id)
      }}
      className="pointer-events-auto absolute inset-0 z-30 flex min-h-0 flex-col bg-surface-deep text-ink outline-none">
      <HoverTipLayer className="flex h-9 shrink-0 items-center border-b border-edge">
        <button type="button" aria-label={label} data-tip={label} aria-expanded onClick={close} style={{ marginLeft: inset }}
          className="flex h-full w-8 shrink-0 items-center justify-center border-r border-edge bg-surface-raised text-ink transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
          <TabCountIcon count={items.length} />
        </button>
        <span className="min-w-0 truncate px-2.5 text-xs font-medium tabular-nums text-ink-secondary">{uiText('탭 {count}개', { count: items.length })}</span>
      </HoverTipLayer>
      <div className="@container min-h-0 flex-1 overflow-y-auto py-1">
        <div className="flex flex-col">
          {items.map((item, index) => {
            const { ref, ...handleProps } = drag.getItemProps(index)
            const extra = detail?.(item.id)
            const hasDetail = extra !== null && extra !== undefined && extra !== false
            const hasInlineDetail = item.inlineDetail !== null && item.inlineDetail !== undefined && item.inlineDetail !== false
            return <div key={item.id} ref={ref} data-tab-overview-item={item.id} aria-current={item.active || undefined}
              className={`group relative isolate flex min-h-7 items-center gap-1.5 px-2 py-1 text-xs transition-colors ${
                item.active ? 'bg-surface-raised/60 text-ink-bright' : 'text-ink hover:bg-surface-raised/40'
              } ${drag.dragIndex === index ? 'opacity-70 ring-1 ring-inset ring-accent' : ''}`}>
              <button type="button" data-tab-overview-select aria-label={item.label} onClick={() => select(item.id)}
                className="absolute inset-0 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent" />
              {onReorder && <span className="relative shrink-0 opacity-0 transition-opacity group-hover:opacity-75 group-focus-within:opacity-75">
                <MenuReorderHandle {...handleProps} onMove={direction => reorder(index, index + direction)}
                  onClick={() => { drag.consumeClick() }} aria-label={`${item.label} · ${uiText('드래그해서 순서 변경')}`} />
              </span>}
              <div className="pointer-events-none relative flex min-w-0 flex-1 flex-col gap-0.5 @lg:flex-row @lg:items-center @lg:gap-2">
                <div className="flex min-w-0 shrink-0 items-center gap-1.5">
                  <span aria-hidden="true" data-tab-overview-index className="inline-flex min-w-4 shrink-0 justify-end font-mono text-[11px] leading-none tabular-nums text-ink-muted">{index + 1}</span>
                  <span className={`min-w-0 truncate leading-5 ${item.active ? 'font-medium text-ink-bright' : 'text-ink'}`}>{item.label}</span>
                  {item.statusDot}
                </div>
                {hasInlineDetail && <div className="min-w-0 flex-1 pl-5 text-ink-muted @lg:pl-0">{item.inlineDetail}</div>}
                {!hasInlineDetail && hasDetail && <div className="min-w-0 flex-1 pl-5 @lg:pl-0">{extra}</div>}
              </div>
            </div>
          })}
        </div>
      </div>
    </div>, host)}
  </>
}

/** 탭 개수를 담은 네모 — 전체 탭 버튼 아이콘. 세 자리부터는 가로로 늘어난다. */
function TabCountIcon({ count }: { count: number }) {
  return <span aria-hidden="true" data-tab-count
    className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[3px] border-[1.5px] border-current px-px text-[10px] font-semibold leading-none tabular-nums">{count}</span>
}
