import { useLayoutEffect, useRef } from 'react'

/** Measure only explicit toggles. Restoring history and streaming text keep their natural height. */
export function useAgentBubbleMotion(open: boolean) {
  const question = useRef<HTMLSpanElement>(null)
  const answer = useRef<HTMLDivElement>(null)
  const startHeight = useRef<number | null>(null)

  function prepareToggle() {
    startHeight.current = question.current?.offsetHeight ?? 0
  }

  useLayoutEffect(() => {
    const from = startHeight.current
    startHeight.current = null
    const body = question.current ?? answer.current
    if (!body || from === null || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    // Measure the real two-line preview, then keep all lines visible inside the shrinking clip.
    const to = body.offsetHeight
    if (!open && question.current) {
      body.style.display = 'block'
      body.style.whiteSpace = 'pre-wrap'
    }
    const animation = body.animate([
      { height: `${from}px`, overflow: 'clip', opacity: open ? 0.55 : from === to ? 0.8 : 1 },
      { height: `${to}px`, overflow: 'clip', opacity: 1 },
    ], { duration: 220, easing: 'ease-out' })
    const restore = () => {
      if (open) return
      body.style.removeProperty('display')
      body.style.removeProperty('white-space')
    }
    animation.onfinish = restore
    return () => {
      animation.onfinish = null
      animation.cancel()
      restore()
    }
  }, [open])

  return { question, answer, prepareToggle }
}
