import type { AgentNoticeTarget, BackgroundNoticeKind, NoticeLevel } from './notifications.ts'

export type TrackableAgentEvent =
  | { type: 'replay' | 'reset' }
  | { type: 'turn_start'; bubbleId?: string }
  | { type: 'permission'; id: string }
  | { type: 'error' | 'fatal' }
  | { type: 'auth'; error?: string }
  | { type: 'turn_end'; stopReason: string; endedAt?: number }
  | { type: 'meta'; meta: { busy: boolean; queued: readonly unknown[]; activeTask?: unknown } }
  | { type: string }

export interface AgentNoticeOutput {
  key: string
  kind: BackgroundNoticeKind
  level: NoticeLevel
  source: string
  target: AgentNoticeTarget
}

/** Consume live events only. Replays restore the conversation, never announce old work.
 *  Never serialize raw error text, prompts, or tool commands into notices. */
export function createAgentNoticeTracker(source: string, target: AgentNoticeTarget) {
  let failed = false
  let completed = false
  let turn = 0
  let turnSuffix = '0'
  const notice = (kind: BackgroundNoticeKind, level: NoticeLevel, suffix = turnSuffix): AgentNoticeOutput => ({
    key: `${target.cwd}:${target.tabId}:${kind}:${suffix}`,
    kind,
    level,
    source,
    target,
  })
  return (event: TrackableAgentEvent, watching = false): AgentNoticeOutput | null => {
    if (event.type === 'replay' || event.type === 'reset' || event.type === 'turn_start') {
      failed = false
      completed = false
      turn += 1
      const bubbleId = event.type === 'turn_start' && 'bubbleId' in event && typeof event.bubbleId === 'string' && event.bubbleId ? event.bubbleId : ''
      turnSuffix = bubbleId || String(turn)
    }
    if (event.type === 'permission' && 'id' in event && typeof event.id === 'string') {
      return notice('permission', 'warning', event.id)
    }
    if (event.type === 'error' || event.type === 'fatal'
      || (event.type === 'auth' && 'error' in event && !!event.error)
      || (event.type === 'turn_end' && 'stopReason' in event && event.stopReason === 'error')) {
      completed = false
      if (failed) return null
      failed = true
      return notice('error', 'danger')
    }
    if (event.type === 'turn_end' && 'stopReason' in event) {
      completed = !failed && event.stopReason === 'end_turn'
      if (!failed && event.stopReason !== 'end_turn' && event.stopReason !== 'cancelled') return notice('stopped', 'warning')
    }
    // The server publishes meta after draining the queue. Intermediate turns must not announce "all done".
    if (event.type === 'meta' && 'meta' in event && event.meta && completed && !event.meta.busy && event.meta.queued.length === 0 && !event.meta.activeTask) {
      completed = false
      return watching ? null : notice('complete', 'success')
    }
    return null
  }
}
