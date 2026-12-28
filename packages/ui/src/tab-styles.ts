/** Tab fills. In light themes the selected tab is brighter than the unselected ones; dark themes keep their raised selected tab. */
export const selectedTab = 'bg-surface-raised text-ink not-dark:bg-surface-deep/90'
export const unselectedTab = 'text-ink-secondary hover:bg-surface-raised not-dark:bg-ink/8 not-dark:hover:bg-ink/5 not-dark:hover:text-ink'

/** Pill tabs above a popup. Both states keep a border so selecting one does not change its size. */
export const selectedPillTab = 'border-edge-bright bg-surface-raised/95 text-ink shadow-sm not-dark:bg-surface-deep/90'
export const unselectedPillTab = 'border-edge/70 bg-surface-deep/90 text-ink-secondary hover:border-edge-bright/80 hover:bg-surface-raised/95 hover:text-ink not-dark:border-transparent not-dark:bg-ink/8 not-dark:hover:border-transparent not-dark:hover:bg-ink/5'
