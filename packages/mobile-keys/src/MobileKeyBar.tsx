import { HoverTipLayer } from '@mew/ui'
import { useUiLocale } from '@mew/ui/i18n'
import { getVirtualKeyboard, virtualKeyboardViewportBottom } from '@mew/ui/virtual-keyboard'
import { useEffect, useRef, type ReactNode } from 'react'
import { useArrowKeyPress } from './useArrowKeyPress'

export type ArrowDirection = 'up' | 'down' | 'left' | 'right'

export interface ExtraKey {
  label: string
  ariaLabel?: string
  onClick: () => void
}

/**
 * Shared key button styled as an independent translucent floating key.
 * Both editor (fixed) and terminal (flow) placements share this exact visual style.
 */
export function KeyButton({
  label,
  ariaLabel,
  active,
  onClick,
  arrow,
  className = '',
  children,
}: {
  label: string
  ariaLabel?: string
  active?: boolean
  onClick: () => void
  arrow?: ArrowDirection
  className?: string
  children?: ReactNode
}) {
  return (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()} // 포커스(=키보드)를 안 뺏기게 — 버튼 탭이 blur를 유발하면 안 됨
      onClick={event => { if (!arrow || event.detail === 0) onClick() }}
      data-mobile-arrow={arrow}
      aria-label={ariaLabel ?? label}
      data-tip={ariaLabel ?? label}
      aria-pressed={active}
      className={`pointer-events-auto flex h-8 min-w-6 max-w-10 flex-1 items-center justify-center rounded-[10px] px-0.5 select-none text-[11px] leading-none font-medium whitespace-nowrap shadow-sm backdrop-blur-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink max-[360px]:text-[10px] ${active
        ? 'bg-accent text-ink-on-accent active:bg-accent-strong'
        : 'bg-surface-raised/75 text-ink hover:bg-surface-hover/90 active:bg-surface-hover'
      } ${arrow ? 'touch-none data-[held]:bg-surface-hover' : ''} ${className}`}
    >
      {children ?? label}
    </button>
  )
}

export function KeyIcon({ children }: { children: ReactNode }) {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  )
}

export interface MobileKeyBarProps {
  ctrlActive: boolean
  shiftActive: boolean
  onToggleCtrl: () => void
  onToggleShift: () => void
  onEsc: () => void
  onTab: () => void
  onArrow: (dir: ArrowDirection) => void
  /** 터미널처럼 입력칸과 함께 레이아웃 공간을 차지해야 하면 flow를 쓴다. */
  placement?: 'fixed' | 'flow'
  /** Esc 바로 위에 쌓을 보조 버튼 슬롯 (예: 에디터 파일 첨부). */
  aboveEsc?: ReactNode
  /** Esc/Tab/Ctrl/Shift 뒤에 붙일 텍스트 보조키 (예: 터미널 Home/End/^C). */
  extraKeys?: ExtraKey[]
  /** 공통 키와 화살표 사이에 놓을 호스트 전용 액션 버튼 (예: 에디터 댓글/코드블럭/표/Undo/Redo). */
  children?: ReactNode
}

// 모바일 입력 영역의 공통 보조키 바 (Esc, Tab, Ctrl, Shift, 방향키).
// 키보드가 떠 있을 때만 쓰는 게 아니라 — 키보드를 내린 채 방향키로 스크롤하거나 Esc를 보내는 데도
// 쓰므로 — 띄울지 말지는 useMobileLayout(화면 폭)이 정한다.
// 이 컴포넌트는 Ctrl/Shift 토글 상태만 노출한다. 그 토글을 다음에 입력될 글자에 어떻게 결합할지는
// 호스트가 정한다 — 터미널은 onData를 가로채고, 에디터는 beforeinput을 가로채 단축키로 처리한다.
export function MobileKeyBar({
  ctrlActive,
  shiftActive,
  onToggleCtrl,
  onToggleShift,
  onEsc,
  onTab,
  onArrow,
  placement = 'fixed',
  aboveEsc,
  extraKeys = [],
  children,
}: MobileKeyBarProps) {
  useUiLocale()
  const floating = placement === 'fixed'
  const barRef = useRef<HTMLDivElement>(null)
  useArrowKeyPress(barRef, onArrow, placement)
  useEffect(() => {
    if (!floating) return
    const viewport = window.visualViewport
    const keyboard = getVirtualKeyboard()
    const bar = barRef.current
    const originalBottom = bar?.style.bottom ?? ''
    const update = () => {
      if (!bar) return
      const bottom = Math.min((viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight), virtualKeyboardViewportBottom())
      const cssZoom = bar.currentCSSZoom ?? (parseFloat(getComputedStyle(document.documentElement).zoom) || 1)
      const viewportInset = Math.max(0, window.innerHeight - bottom) / cssZoom
      bar.style.bottom = `calc(max(var(--mobile-dock-space, 0px), ${viewportInset}px) + var(--editor-status-bar-height, 0px))`
    }
    update()
    viewport?.addEventListener('resize', update)
    viewport?.addEventListener('scroll', update)
    keyboard?.addEventListener('geometrychange', update)
    document.addEventListener('fullscreenchange', update)
    window.addEventListener('resize', update)
    window.addEventListener('mew:workspace-zoom', update)
    return () => {
      viewport?.removeEventListener('resize', update)
      viewport?.removeEventListener('scroll', update)
      keyboard?.removeEventListener('geometrychange', update)
      document.removeEventListener('fullscreenchange', update)
      window.removeEventListener('resize', update)
      window.removeEventListener('mew:workspace-zoom', update)
      if (bar) bar.style.bottom = originalBottom
    }
  }, [floating])

  return (
    // z-20 — 전체 화면 오버레이(사이드바·에이전트·터미널)는 z-30이다. 같은 z-30으로 두면
    // DOM 순서상 에디터가 사이드바보다 뒤라 보조키가 사이드바 위에 떠 버린다
    <HoverTipLayer className="contents">
      <div
        ref={barRef}
        data-mobile-key-bar
        data-keep-keyboard={floating ? undefined : ''}
        className={floating
          ? 'pointer-events-none fixed inset-x-0 bottom-0 z-20 flex items-end gap-1.5 px-1.5 py-1.5 max-[360px]:gap-1 max-[360px]:px-1'
          : 'relative z-20 flex shrink-0 items-end gap-1.5 px-1.5 py-1.5 max-[360px]:gap-1 max-[360px]:px-1'}
      >
        <div className="flex min-w-0 flex-1 items-end gap-0.5 min-[400px]:gap-1">
          {aboveEsc ? (
            <div className="grid min-w-6 max-w-10 flex-1 gap-0.5">
              {aboveEsc}
              <KeyButton label="Esc" onClick={onEsc} />
            </div>
          ) : (
            <KeyButton label="Esc" onClick={onEsc} />
          )}
          <KeyButton label="Tab" onClick={onTab} />
          <KeyButton label="Ctrl" active={ctrlActive} onClick={onToggleCtrl} />
          <KeyButton label="Shift" active={shiftActive} onClick={onToggleShift} />
          {extraKeys.map(key => <KeyButton key={key.label} {...key} />)}
          {children}
        </div>
        <div className="grid shrink-0 grid-cols-[repeat(3,1.5rem)] grid-rows-2 gap-0.5 min-[361px]:grid-cols-[repeat(3,1.75rem)] min-[400px]:grid-cols-[repeat(3,2rem)]">
          <KeyButton arrow="left" className="col-start-1 row-start-2" label="←" onClick={() => onArrow('left')}>
            <KeyIcon><path d="m12 5-7 7 7 7M5 12h14" /></KeyIcon>
          </KeyButton>
          <KeyButton arrow="up" className="col-start-2 row-start-1" label="↑" onClick={() => onArrow('up')}>
            <KeyIcon><path d="m5 12 7-7 7 7M12 5v14" /></KeyIcon>
          </KeyButton>
          <KeyButton arrow="down" className="col-start-2 row-start-2" label="↓" onClick={() => onArrow('down')}>
            <KeyIcon><path d="m5 12 7 7 7-7M12 5v14" /></KeyIcon>
          </KeyButton>
          <KeyButton arrow="right" className="col-start-3 row-start-2" label="→" onClick={() => onArrow('right')}>
            <KeyIcon><path d="m12 5 7 7-7 7M5 12h14" /></KeyIcon>
          </KeyButton>
        </div>
      </div>
    </HoverTipLayer>
  )
}
