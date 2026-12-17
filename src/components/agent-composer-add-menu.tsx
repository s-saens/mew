import { useState } from 'react'
import { Attachment, EditPencil, Plus } from 'iconoir-react'
import { ActionMenu, ActionMenuItem, HoverTipLayer, keepFocusOnPress } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { useUiLocale } from '@mew/ui/i18n'

/** 입력칸의 + 버튼 — 그림 그리기와 파일 첨부를 한 메뉴에 담는다. */
export function AgentComposerAddMenu({ disabled, onDraw, onAttach }: {
  disabled: boolean
  onDraw: () => void
  onAttach: () => void
}) {
  useUiLocale()
  const [menu, setMenu] = useState<{ x: number; y: number; byPointer: boolean } | null>(null)
  return <>
    <HoverTipLayer className="flex items-stretch">
      <div data-composer-tip-wrap data-tip={uiText('추가')} className="flex min-h-8 items-center">
        <button type="button" data-composer-add disabled={disabled} aria-label={uiText('추가')}
          aria-haspopup="menu" aria-expanded={menu !== null}
          className="flex h-7 w-8 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40"
          onMouseDown={keepFocusOnPress}
          onClick={event => {
            const rect = event.currentTarget.getBoundingClientRect()
            // 포인터로 열면 입력칸 포커스를 그대로 둔다 — 모바일 키보드가 내려가지 않게
            setMenu({ x: rect.left, y: rect.top, byPointer: event.detail > 0 })
          }}><Plus width={18} height={18} aria-hidden="true" /></button>
      </div>
    </HoverTipLayer>
    {menu && !disabled && <ActionMenu x={menu.x} y={menu.y} above autoFocus={!menu.byPointer} label={uiText('추가')} onClose={() => setMenu(null)}>
      <ActionMenuItem icon={<EditPencil />} aria-keyshortcuts="Control+Alt+D Meta+Alt+D" onClick={onDraw}>{uiText('그림 그리기')}</ActionMenuItem>
      <ActionMenuItem icon={<Attachment />} onClick={onAttach}>{uiText('파일 첨부')}</ActionMenuItem>
    </ActionMenu>}
  </>
}
