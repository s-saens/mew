import { useEffect, useRef, useState } from 'react'
import type { UpdateProcessConfirmation } from '../../shared/updates'
import { UpdateProcessConfirmationError } from '../api/client'
import { useWorkspaceApi } from '../api/workspace-api-context'

/** Each request retries only after the user accepts that exact process list. */
export function useConfirmedUpdate(open: boolean) {
  const { runUpdates } = useWorkspaceApi()
  const [challenge, setChallenge] = useState<UpdateProcessConfirmation | null>(null)
  const answer = useRef<((approved: boolean) => void) | null>(null)
  const generation = useRef(0)
  useEffect(() => () => {
    generation.current++
    answer.current?.(false)
    answer.current = null
  }, [open])

  async function start(ids: string[]) {
    const current = generation.current
    let confirmation: string | undefined
    while (true) {
      try { return await runUpdates(ids, confirmation) }
      catch (error) {
        if (!(error instanceof UpdateProcessConfirmationError)) throw error
        if (!open || current !== generation.current) return null
        setChallenge(error.challenge)
        const approved = await new Promise<boolean>(resolve => { answer.current = resolve })
        answer.current = null
        setChallenge(null)
        if (!approved || current !== generation.current) return null
        confirmation = error.challenge.confirmation
      }
    }
  }

  return { start, challenge: open ? challenge : null, answer: (approved: boolean) => answer.current?.(approved) }
}
