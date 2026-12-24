import { uiText } from '@mew/ui/i18n-core'
import { isTurnComplete, type Item } from '../utils/agentFold'

/** 버블 상태 — 색은 한 곳에서만 정한다(턴 버블·작업 묶음·세션 칸이 같은 뜻이면 같은 색이어야 한다) */
export type BubbleState = 'awaitingApproval' | 'running' | 'failed' | 'cancelled' | 'done'
export const BUBBLE_DOT: Record<BubbleState, string> = {
  awaitingApproval: 'bg-orange-500',
  running: 'bg-blue-500',
  failed: 'bg-danger',
  cancelled: 'bg-ink-muted',
  done: 'bg-success',
}
export const BUBBLE_LABEL: Record<BubbleState, string> = {
  get awaitingApproval() { return uiText("승인 대기") },
  get running() { return uiText("작업 중") },
  get failed() { return uiText("에러") },
  get cancelled() { return uiText("중단됨") },
  get done() { return uiText("완료") },
}

export function turnState(item: Extract<Item, { kind: 'turn' }>, busy: boolean | null): BubbleState {
  if (!isTurnComplete(item, busy)) return item.children.some(child => child.kind === 'permission' && !child.answered) ? 'awaitingApproval' : 'running'
  if (item.stopReason === 'error' || item.children.some((c) => c.kind === 'error')) return 'failed'
  if (item.stopReason === 'cancelled') return 'cancelled'
  return 'done'
}
