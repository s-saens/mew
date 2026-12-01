import { useEffect, useState } from 'react'
import { copyText } from '@mew/ui'
import { useUiLocale } from '@mew/ui/i18n'

/** 버블 텍스트를 통째로 클립보드에 넣는다 — 끌어 고르지 않고 한 번에 가져가는 길 */
export function CopyButton({ text, label, onCopy, className = 'm-1.5 size-6' }: { text: string; label: string; onCopy?: () => void; className?: string }) {
  useUiLocale()
  const [done, setDone] = useState(false)
  useEffect(() => {
    if (!done) return
    const timer = setTimeout(() => setDone(false), 1200)
    return () => clearTimeout(timer)
  }, [done])
  if (!text.trim()) return null
  return (
    <button
      type="button"
      onClick={() => void copyText(text).then(ok => {
        if (ok) { setDone(true); onCopy?.() }
      })}
      className={`flex shrink-0 items-center justify-center rounded text-ink-muted hover:bg-surface-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-ink ${className}`}
      aria-label={label}
      title={label}
      data-tip={label}
    >
      {done ? <CheckGlyph /> : <CopyGlyph />}
    </button>
  )
}

function CopyGlyph() {
  useUiLocale()
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect width="13" height="13" x="9" y="9" rx="2" />
      <path d="M5 15c-1.1 0-2-.9-2-2V5c0-1.1.9-2 2-2h8c1.1 0 2 .9 2 2" />
    </svg>
  )
}

function CheckGlyph() {
  useUiLocale()
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m4 12 5 5L20 6" />
    </svg>
  )
}
