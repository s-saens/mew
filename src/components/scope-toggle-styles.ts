export const scopeToggleClass = 'flex min-w-0 flex-1 rounded-md bg-surface p-0.5 not-dark:bg-ink/8 text-xs'
export const scopeOptionClass = (selected: boolean) =>
  `min-w-0 flex-1 rounded px-3 py-1.5 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40 ${selected ? 'bg-surface-raised text-ink not-dark:bg-surface-deep/90 not-dark:shadow-sm' : 'text-ink-muted hover:text-ink-secondary'}`
