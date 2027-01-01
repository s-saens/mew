import { useEffect, useRef, useState, type RefObject } from 'react'
import { uiText } from '@mew/ui/i18n-core'
import { usesTouchKeyboard } from '@mew/ui/virtual-keyboard'
import type { MentionInputHandle } from '../components/agent-composer-input.tsx'
import { spokenLanguage } from '../utils/dictation-language.ts'
import { startDictation, type Dictation, type DictationFailure, type DictationState } from '../utils/dictation.ts'

/** One microphone for the whole window: starting in another composer stops the previous one. */
let active: Dictation | null = null

function failureText(failure: DictationFailure): string {
  switch (failure) {
    case 'browser': return uiText('이 브라우저에서는 녹음할 수 없습니다. HTTPS 또는 localhost에서 지원 브라우저를 사용하세요.')
    case 'permission': return uiText('마이크 접근이 차단되었습니다. 브라우저 권한과 연결 보안을 확인하세요.')
    case 'microphone': return uiText('녹음하지 못했습니다. 마이크를 확인하고 다시 시도하세요.')
    case 'unsupported': return uiText('Mew가 실행 중인 기기에서 음성 인식을 지원하지 않습니다.')
    case 'download': return uiText('음성 모델을 내려받지 못했습니다. 네트워크와 저장 공간을 확인하고 다시 시도하세요.')
    case 'busy': return uiText('음성 입력을 쓰는 사용자가 많습니다. 잠시 후 다시 시도하세요.')
    default: return uiText('음성 인식이 중단되었습니다. 다시 시도하세요.')
  }
}

/**
 * Dictates into a composer. Recognized text is typed at the caret, so it mixes with manual edits.
 * `target` names the edited draft; switching drafts drops the session instead of typing into the wrong one.
 */
export function useDictation({ openSocket, inputRef, target, visible, onFailure }: {
  openSocket: (url: string) => WebSocket
  inputRef: RefObject<MentionInputHandle | null>
  target: string
  visible: boolean
  onFailure: (detail: string) => void
}) {
  const [state, setState] = useState<DictationState | null>(null)
  const session = useRef<Dictation | null>(null)
  const levelRef = useRef<HTMLSpanElement>(null)
  const failureRef = useRef(onFailure)
  failureRef.current = onFailure

  useEffect(() => () => session.current?.cancel(), [target])
  useEffect(() => { if (!visible) session.current?.stop() }, [visible])

  const start = () => {
    if (session.current) return
    active?.stop()
    // Speaking replaces the on-screen keyboard. The caret stays where it was, so text still lands there.
    if (usesTouchKeyboard()) (inputRef.current?.element?.ownerDocument.activeElement as HTMLElement | null)?.blur()
    let typed = false
    const current = startDictation(openSocket, spokenLanguage(), {
      onState: setState,
      onLevel: level => levelRef.current?.style.setProperty('--dictation-level', level.toFixed(2)),
      onText: text => {
        const input = inputRef.current
        if (!input) return
        const before = input.value?.[input.selectionStart - 1]
        if (!typed) input.markRevisable?.()
        input.insertText?.(!typed && before && !/\s/.test(before) ? ` ${text}` : text)
        typed = true
      },
      onRevise: (before, after) => inputRef.current?.reviseText?.(before, after),
      onEnd: ({ failure }) => {
        if (active === current) active = null
        session.current = null
        setState(null)
        if (failure) failureRef.current(failureText(failure))
      },
    })
    session.current = active = current
  }
  return {
    state,
    /** The microphone is in use or its last words are still arriving. */
    recording: typeof state === 'string',
    levelRef,
    start,
    stop: () => session.current?.stop(),
    cancel: () => session.current?.cancel(),
  }
}
