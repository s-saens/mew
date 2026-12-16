import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

type ClearFeedback = 'clearingIdle' | 'clearing' | 'cleared' | 'queued' | null

export function useAgentClearFeedback() {
  const [feedback, setFeedback] = useState<ClearFeedback>(null)
  const pending = useRef(false)
  const queueCount = useRef(0)
  const baseline = useRef(0)
  const dismissTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const cancel = useCallback(() => {
    clearTimeout(dismissTimer.current)
    pending.current = false
    setFeedback(null)
  }, [])

  const complete = useCallback((result: 'cleared' | 'queued') => {
    if (!pending.current) return false
    pending.current = false
    setFeedback(result)
    dismissTimer.current = setTimeout(() => setFeedback(null), 1200)
    return true
  }, [])

  const observeQueue = useCallback((queued: string[], kinds?: string[]) => {
    queueCount.current = queued.filter((text, index) => kinds?.[index] === 'clear' || (!kinds?.[index] && text === '/clear')).length
    if (queueCount.current > baseline.current) complete('queued')
  }, [complete])

  const request = useCallback((socket: WebSocket, idle: boolean) => {
    if (socket.readyState !== WebSocket.OPEN || pending.current) return
    clearTimeout(dismissTimer.current)
    pending.current = true
    baseline.current = queueCount.current
    flushSync(() => setFeedback(idle ? 'clearingIdle' : 'clearing'))
    try {
      socket.send(JSON.stringify({ type: 'clear_session' }))
    } catch (error) {
      cancel()
      throw error
    }
  }, [cancel])

  useEffect(() => () => {
    clearTimeout(dismissTimer.current)
  }, [])

  const hideTranscript = feedback === 'clearingIdle'
  return { feedback: hideTranscript ? 'clearing' : feedback, hideTranscript, request, complete, observeQueue, cancel }
}
