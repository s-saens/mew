import type { SessionMeta } from './agentFold.ts'

/** A queued message or a scheduled one, as listed by the session card. */
export type WaitingMessage = { text: string; kind: 'prompt' | 'clear' | 'cli' | 'scheduled'; at?: string; scheduleId?: string }

export function waitingMessages({ queued, queuedKinds, queuedScheduled }: Pick<SessionMeta, 'queued' | 'queuedKinds' | 'queuedScheduled'>): WaitingMessage[] {
  return queued.map((text, index) => {
    const slot = queuedScheduled?.[index]
    return { text, kind: queuedKinds?.[index] ?? (text === '/clear' ? 'clear' : 'prompt'), ...(slot ? { at: slot.at, scheduleId: slot.id } : {}) }
  })
}

/** Queue order first, then the schedules that hold no queue slot. */
export function withSchedules(queue: readonly WaitingMessage[], jobs: readonly { id: string; text: string; at: string }[]): WaitingMessage[] {
  const slots = new Set(queue.map(item => item.scheduleId))
  return [...queue, ...jobs.filter(job => !slots.has(job.id)).map(job => ({ text: job.text, kind: 'scheduled' as const, at: job.at, scheduleId: job.id }))]
}
