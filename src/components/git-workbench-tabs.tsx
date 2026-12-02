import { useId, type ReactNode, type Ref } from 'react'
import { GitCommit, PageEdit } from 'iconoir-react'
import { useUiLocale } from '@mew/ui/i18n'
import { uiText } from '@mew/ui/i18n-core'
import type { GitWorkbenchTab } from '../utils/git-workbench-navigation'

export function GitWorkbenchTabs({ active, onChange, changesCount, changesTabRef, loading, history, changes }: {
  active: GitWorkbenchTab
  onChange: (tab: GitWorkbenchTab) => void
  changesCount: number
  changesTabRef: Ref<HTMLButtonElement>
  loading: boolean
  history: ReactNode
  changes: ReactNode
}) {
  useUiLocale()
  const id = useId()
  const tabs = [
    { key: 'graph', label: uiText('커밋 기록'), Icon: GitCommit, content: history },
    { key: 'changes', label: uiText('현재 변경사항'), Icon: PageEdit, content: changes },
  ] as const

  return <>
    <div className="flex shrink-0 items-center border-b border-edge px-2 py-1.5 @min-[400px]:px-3">
      <div role="tablist" aria-label="Git" className="grid w-full grid-cols-2 gap-0.5 rounded-lg border border-edge bg-surface-deep/60 p-0.5 @min-[400px]:w-auto">
        {tabs.map(({ key, label, Icon }, index) => (
          <button key={key} ref={key === 'changes' ? changesTabRef : undefined} type="button" role="tab"
            id={`${id}-${key}-tab`} aria-controls={`${id}-${key}`} aria-selected={active === key} tabIndex={active === key ? 0 : -1}
            onClick={() => onChange(key)}
            onKeyDown={event => {
              const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1
                : event.key === 'ArrowLeft' || event.key === 'ArrowRight' ? 1 - index : null
              if (next === null) return
              event.preventDefault()
              event.stopPropagation()
              onChange(tabs[next].key)
              event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
            }}
            className="flex h-8 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium whitespace-nowrap text-ink-secondary hover:bg-surface-hover/60 hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent aria-selected:bg-surface-raised aria-selected:text-ink-bright aria-selected:shadow-sm aria-selected:ring-1 aria-selected:ring-inset aria-selected:ring-edge-strong @min-[400px]:px-3">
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
        className={active === key ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'hidden'} aria-busy={loading}>
        <section aria-label={label} className="flex min-h-0 min-w-0 flex-1 flex-col">{content}</section>
      </div>
    ))}
  </>
}
