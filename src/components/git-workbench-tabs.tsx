import { useId, type ReactNode } from 'react'
import { GitCommit, GitPullRequest, PageEdit } from 'iconoir-react'
import { useUiLocale } from '@mew/ui/i18n'
import { uiText } from '@mew/ui/i18n-core'
import type { GitWorkbenchTab } from '../utils/git-workbench-navigation'

export function GitWorkbenchTabs({ active, onChange, changesCount, loading, disabled = false, history, changes, pulls }: {
  active: GitWorkbenchTab
  onChange: (tab: GitWorkbenchTab) => void
  changesCount: number
  loading: boolean
  disabled?: boolean
  history: ReactNode
  changes: ReactNode
  pulls: ReactNode
}) {
  useUiLocale()
  const id = useId()
  const tabs = [
    { key: 'graph', label: uiText('커밋 기록'), Icon: GitCommit, content: history },
    { key: 'changes', label: uiText('현재 변경사항'), Icon: PageEdit, content: changes },
    { key: 'pulls', label: 'PR', Icon: GitPullRequest, content: pulls },
  ] as const

  return <>
    <div className={`flex shrink-0 items-center border-b border-edge px-2 py-1.5 @min-[400px]:px-3 ${disabled ? 'pointer-events-none select-none opacity-45' : ''}`}>
      <div role="tablist" aria-label="Git" aria-disabled={disabled || undefined} className="grid w-full grid-cols-[1fr_1fr_auto] gap-0.5 rounded-lg border border-edge bg-surface-deep/60 p-0.5">
        {tabs.map(({ key, label, Icon }, index) => (
          <button key={key} type="button" role="tab" disabled={disabled}
            id={`${id}-${key}-tab`} aria-controls={`${id}-${key}`} aria-selected={active === key} tabIndex={!disabled && active === key ? 0 : -1}
            onClick={() => { if (!disabled) onChange(key) }}
            onKeyDown={event => {
              if (disabled) return
              const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
                : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length
                  : event.key === 'ArrowRight' ? (index + 1) % tabs.length : null
              if (next === null) return
              event.preventDefault()
              event.stopPropagation()
              onChange(tabs[next].key)
              event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
            }}
            className="flex h-8 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium whitespace-nowrap text-ink-secondary hover:bg-surface-hover/60 hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:cursor-default disabled:hover:bg-transparent aria-selected:bg-surface-raised aria-selected:text-ink-bright aria-selected:shadow-sm aria-selected:ring-1 aria-selected:ring-inset aria-selected:ring-edge-strong @min-[400px]:px-3">
            <Icon width={15} height={15} aria-hidden="true" className={`hidden shrink-0 @min-[360px]:block ${active === key ? 'text-accent' : ''}`} />
            <span className="truncate">{label}</span>
            {key === 'changes' && changesCount > 0 && (
              <span aria-hidden="true" className="rounded-full bg-accent/10 px-1.5 text-[10px] leading-4 font-semibold tabular-nums text-accent">{changesCount}</span>
            )}
          </button>
        ))}
      </div>
    </div>
    {tabs.map(({ key, label, content }) => (
      <div key={key} role="tabpanel" id={`${id}-${key}`} aria-labelledby={`${id}-${key}-tab`} hidden={active !== key}
        inert={disabled || undefined}
        className={active === key ? `flex min-h-0 min-w-0 flex-1 flex-col ${disabled ? 'pointer-events-none select-none opacity-45' : ''}` : 'hidden'} aria-busy={loading || disabled}>
        <section aria-label={label} className="flex min-h-0 min-w-0 flex-1 flex-col">{content}</section>
      </div>
    ))}
  </>
}
