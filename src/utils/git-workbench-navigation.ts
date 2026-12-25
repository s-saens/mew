import type { GitChangedFile } from '../api/client'

export type GitWorkbenchView =
  | { kind: 'graph' }
  | { kind: 'changes' }
  | { kind: 'commit'; hash: string }
  | { kind: 'pulls' }
  | { kind: 'pull'; number: number }
  | { kind: 'pull-create' }
  | { kind: 'diff'; source: { kind: 'working' } | { kind: 'commit'; hash: string }; file: GitChangedFile }

export type GitWorkbenchTab = 'graph' | 'changes' | 'pulls'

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
