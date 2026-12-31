import { uiText } from '@mew/ui/i18n-core'
import type { LandingSummary } from '../../shared/worktree-pool'

export function landingLabel(job: LandingSummary) {
  switch (job.phase) {
    case 'writing': return uiText('작업 중')
    case 'interrupted': return uiText('작업 중단됨')
    case 'verifying': return uiText('통합 검증 중')
    case 'repairing': return uiText('자동 복구 중')
    case 'publishing': return uiText('통합 중')
    case 'integrated': return uiText('통합 완료')
    case 'attention': return uiText('확인 필요')
    default: return uiText('합치기 대기')
  }
}
