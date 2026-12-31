import { uiText } from '@mew/ui/i18n-core'
import { useUiLocale } from '@mew/ui/i18n'
import { KeyButton, KeyIcon, MobileKeyBar, type MobileKeyBarProps } from './MobileKeyBar'

export interface EditorMobileKeyBarProps extends Omit<MobileKeyBarProps, 'placement' | 'aboveEsc' | 'extraKeys' | 'children'> {
  /** 주면 Esc 위에 파일 첨부 아이콘이 뜬다. */
  onAttach?: () => void
  /** 주면 댓글 아이콘이 뜬다 — 선택(없으면 커서) 자리에 댓글을 단다. 폰에는 Alt+Shift+C가 없다 */
  onComment?: () => void
  /** 주면 코드블럭 아이콘이 뜬다 — 커서 문단을 코드블럭으로 바꾸거나 되돌린다(toggle). md 핫뷰만 넘긴다 */
  onCodeBlock?: () => void
  /** 주면 표 아이콘이 뜬다 — 슬래시 메뉴 '표'와 같은 3×3 표를 삽입한다. md 핫뷰만 넘긴다 */
  onTable?: () => void
  /** 주면 되돌리기 아이콘이 뜬다 — Ctrl+Z와 같은 경로(커서 보존)로 되돌린다 */
  onUndo?: () => void
  /** 주면 다시 실행 아이콘이 뜬다 — Ctrl+Y와 같은 경로로 다시 실행한다 */
  onRedo?: () => void
}

/**
 * 에디터 전용 모바일 보조키 바.
 * 공통 키(Esc, Tab, Ctrl, Shift, 방향키)는 MobileKeyBar에 위임하고,
 * 파일 첨부·댓글·코드블럭·표·되돌리기·다시 실행처럼 에디터에서만 쓰는 버튼만 소유한다.
 */
export function EditorMobileKeyBar({
  onAttach,
  onComment,
  onCodeBlock,
  onTable,
  onUndo,
  onRedo,
  ...commonProps
}: EditorMobileKeyBarProps) {
  useUiLocale()
  const attachButton = onAttach ? (
    <KeyButton label={uiText("파일 첨부")} onClick={onAttach}>
      <KeyIcon><path d="m20.5 11.5-8.2 8.2a5 5 0 0 1-7.1-7.1l8.2-8.2a3.5 3.5 0 1 1 5 5l-8.2 8.2a2 2 0 1 1-2.8-2.8l7.5-7.5" /></KeyIcon>
    </KeyButton>
  ) : undefined

  return (
    <MobileKeyBar {...commonProps} placement="fixed" aboveEsc={attachButton}>
      {onComment && (
        <KeyButton label={uiText("선택한 곳에 댓글")} onClick={onComment}>
          <KeyIcon><path d="M21 11.5a8.38 8.38 0 0 1-9 8.4 8.5 8.5 0 0 1-3.8-.9L3 21l1.9-5.2A8.5 8.5 0 0 1 4 11.5a8.38 8.38 0 0 1 8.5-8.4 8.38 8.38 0 0 1 8.5 8.4z" /></KeyIcon>
        </KeyButton>
      )}
      {onCodeBlock && (
        <KeyButton label={uiText("코드블럭")} onClick={onCodeBlock}>
          <KeyIcon><path d="m16 18 6-6-6-6M8 6l-6 6 6 6" /></KeyIcon>
        </KeyButton>
      )}
      {onTable && (
        <KeyButton label={uiText("표 삽입")} onClick={onTable}>
          <KeyIcon><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18M9 9v12m6-12v12" /></KeyIcon>
        </KeyButton>
      )}
      {onUndo && (
        <KeyButton label={uiText("되돌리기")} onClick={onUndo}>
          <KeyIcon><path d="m9 14-5-5 5-5m11 16v-7a4 4 0 0 0-4-4H4" /></KeyIcon>
        </KeyButton>
      )}
      {onRedo && (
        <KeyButton label={uiText("다시 실행")} onClick={onRedo}>
          <KeyIcon><path d="m15 14 5-5-5-5M4 20v-7a4 4 0 0 1 4-4h12" /></KeyIcon>
        </KeyButton>
      )}
    </MobileKeyBar>
  )
}
