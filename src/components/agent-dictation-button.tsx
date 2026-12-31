import type { CSSProperties } from 'react'
import { Microphone } from 'iconoir-react'
import { HoverTipLayer, keepFocusOnPress } from '@mew/ui'
import { useUiLocale } from '@mew/ui/i18n'
import { uiText } from '@mew/ui/i18n-core'
import type { useDictation } from '../hooks/use-dictation'

const BAR_WEIGHTS = [0.55, 0.85, 1, 0.75, 0.5]

export function AgentDictationButton({ dictation }: { dictation: ReturnType<typeof useDictation> }) {
  useUiLocale()
  const { state } = dictation
  const downloading = typeof state === 'object' && state ? state.downloading : null
  const label = downloading !== null ? uiText('음성 모델 받는 중 {p0}% · 처음 한 번만 받습니다', { p0: downloading })
    : state === 'starting' ? uiText('마이크 권한 대기 중…')
      : state === 'recording' ? uiText('녹음 중')
        : state === 'finishing' ? uiText('녹음 마무리 중…')
          : uiText('음성 입력')
  return (
    <HoverTipLayer className="flex items-stretch">
      <div data-composer-tip-wrap data-tip={label} className="flex min-h-8 items-center">
        <button
          type="button"
          data-composer-dictation={typeof state === 'string' ? state : downloading !== null ? 'downloading' : 'idle'}
          aria-pressed={dictation.recording}
          aria-label={label}
          disabled={state === 'finishing'}
          onMouseDown={keepFocusOnPress}
          onClick={state === null ? dictation.start : downloading !== null ? dictation.cancel : dictation.stop}
          className="flex h-6 w-8 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised aria-pressed:text-accent"
        >
          {downloading !== null ? <span className="text-[10px] tabular-nums">{downloading}%</span>
            : state === 'recording' || state === 'finishing'
              ? <span ref={dictation.levelRef} className="dictation-level" aria-hidden="true">
                  {BAR_WEIGHTS.map((weight, index) => <span key={index} style={{ '--dictation-weight': weight } as CSSProperties} />)}
                </span>
              : <Microphone width={15} height={15} strokeWidth={1.8} aria-hidden="true" className={state === 'starting' ? 'animate-pulse' : undefined} />}
        </button>
      </div>
    </HoverTipLayer>
  )
}
