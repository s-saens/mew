import type { GitChangedFile } from '../api/client'

export type GitWorkbenchView =
  | { kind: 'graph' }
  | { kind: 'changes' }
  | { kind: 'commit'; hash: string }
  | { kind: 'pulls' }
  | { kind: 'pull'; number: number }
  | { kind: 'pull-create' }
  | { kind: 'diff'; source: { kind: 'working' } | { kind: 'commit'; hash: string }; file: GitChangedFile }

/** Tabs in displayed order. */
export const GIT_WORKBENCH_TABS = ['graph', 'changes', 'pulls'] as const
export type GitWorkbenchTab = typeof GIT_WORKBENCH_TABS[number]

/** The tab reached by next/previous navigation, wrapping at both ends; detail views and forms stay open. */
export function adjacentGitWorkbenchTab(view: GitWorkbenchView, offset: number): GitWorkbenchTab | null {
  const index = GIT_WORKBENCH_TABS.findIndex(tab => tab === view.kind)
  const count = GIT_WORKBENCH_TABS.length
  return index < 0 || offset % count === 0 ? null : GIT_WORKBENCH_TABS[((index + offset) % count + count) % count]
}

/** The list shown when the Git panel opens, switches repositories, or returns from a detail view. */
export const DEFAULT_GIT_WORKBENCH_VIEW: GitWorkbenchView = { kind: 'changes' }

export interface GitWorkbenchNavigation {
  view: GitWorkbenchView
  onChange: (view: GitWorkbenchView) => void
  /** Returns to the given list, or to the default list. */
  back: (list?: GitWorkbenchView) => boolean
}

export function gitWorkbenchScreenKey(view: GitWorkbenchView): string {
  if (view.kind === 'graph' || view.kind === 'changes' || view.kind === 'pulls' || view.kind === 'pull-create') return view.kind
  if (view.kind === 'pull') return `pull:${view.number}`
  if (view.kind === 'commit') return `commit:${view.hash}`
  return JSON.stringify(['diff', view.source.kind, view.source.kind === 'commit' ? view.source.hash : null, view.file.path])
}
