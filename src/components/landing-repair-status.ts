import { uiText } from '@mew/ui/i18n-core'
import type { BubbleState } from './agent-bubble-state'

/** One line for a conflict repair. The server merges after the turn, so a finished turn only claims the repair. */
export function landingRepairStatus(branch: string, state: BubbleState): string {
  switch (state) {
    case 'running': return uiText('{p0}에 병합 중…', { p0: branch })
    case 'done': return uiText('{p0}과의 충돌 해결 완료', { p0: branch })
    case 'awaitingApproval': return uiText('{p0}에 병합 중 · 승인 대기', { p0: branch })
    default: return uiText('{p0}에 병합하지 못함', { p0: branch })
  }
}
