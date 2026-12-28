import { useId, type ReactNode } from 'react'
import { scopeOptionClass, scopeToggleClass } from './scope-toggle-styles'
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
    { key: 'graph', label: uiText('커밋기록'), Icon: GitCommit, content: history },
    { key: 'changes', label: uiText('변경사항'), Icon: PageEdit, content: changes },
    { key: 'pulls', label: 'PR', Icon: GitPullRequest, content: pulls },
  ] as const

  return <>
    <div className={`flex shrink-0 items-center border-b border-edge p-1 ${disabled ? 'pointer-events-none select-none opacity-45' : ''}`}>
      <div role="tablist" aria-label="Git" aria-disabled={disabled || undefined} className={scopeToggleClass}>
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
            className={`${scopeOptionClass(active === key)} flex items-center justify-center gap-1 whitespace-nowrap disabled:cursor-default`}>
            <Icon width={15} height={15} aria-hidden="true" className="hidden shrink-0 @min-[420px]:block" />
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
