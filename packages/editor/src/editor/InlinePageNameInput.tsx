import { useLayoutEffect, useRef } from 'react'
import { uiText } from '@mew/ui/i18n-core'

export function InlinePageNameInput({ onSubmit, onCancel }: { onSubmit: (name: string) => void; onCancel: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => { input.current?.focus({ preventScroll: true }) }, [])

  const placeholder = uiText('새 문서 이름')
  return <label className="mew-child-page-draft" data-file-link-kind="subdocument">
    <input ref={input} aria-label={placeholder} placeholder={placeholder} enterKeyHint="done"
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return
        if (event.key === 'Enter') {
          event.preventDefault()
          const title = event.currentTarget.value.trim()
          if (title) onSubmit(title)
        } else if (event.key === 'Escape') {
          event.preventDefault()
          onCancel()
        }
      }} />
  </label>
}
