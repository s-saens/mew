import { uiText } from '@mew/ui/i18n-core'
import { useUiLocale } from '@mew/ui/i18n'

export function GitBranchSwitchOverlay({ branch, fullScreen = false }: {
  branch?: string | null
  fullScreen?: boolean
}) {
  useUiLocale()
  return (
    <div
      role="status"
      aria-live="polite"
      data-git-branch-overlay
      className={`${fullScreen ? 'fixed z-[1300]' : 'absolute z-10'} inset-0 flex flex-col items-center justify-center gap-2.5 bg-surface/75 px-4 text-center backdrop-blur-[1px]`}
    >
      <span aria-hidden="true" className="agent-work-spinner" />
      <p className="text-sm font-medium text-ink">{uiText('브랜치 전환 중')}</p>
      {branch && <p className="max-w-full truncate text-xs text-ink-secondary">{branch}</p>}
    </div>
  )
}
