import { workspaceScopeUrl, WORKSPACE_SCOPE_VERSION, type WorkspaceScope } from '../../shared/workspace-scope.ts'
import { editorFile } from './editor-files.ts'
import type { StoredTabs } from './editor-tab-state.ts'

/** Old clients could copy a rootless browser list into a project's saved tabs. */
export function recoverLegacyEditorTabs(
  stored: StoredTabs, legacy: StoredTabs | null, project: string, scope: WorkspaceScope,
  requestFetch: typeof fetch, signal: AbortSignal,
): StoredTabs | Promise<StoredTabs> {
  if (!legacy || signal.aborted || scope.projectPath !== scope.workspacePath) return stored
  const saved = new Set(stored.panes.flatMap(pane => pane.tabs.map(tab => tab.path)))
  const legacyPaths = [...new Set(legacy.panes.flatMap(pane => pane.tabs.map(tab => tab.path)))]
  // A single shared name such as README.md in a larger list is weak evidence.
  if (!legacyPaths.length || (legacyPaths.length === 1 && saved.size !== 1) || !legacyPaths.every(path => saved.has(path))) return stored
  return findMissingEditorFiles(legacyPaths, project, scope, requestFetch, signal).then(missing => {
    if (!missing.size) return stored
    return { ...stored, panes: stored.panes.map(pane => {
      const tabs = pane.tabs.filter(tab => !missing.has(tab.path))
      const activePath = pane.activePath && missing.has(pane.activePath) ? tabs[0]?.path ?? null : pane.activePath
      return { ...pane, tabs, activePath }
    }) }
  })
}

/** Only an explicit file 404 under a confirmed primary root can retire a restored tab. */
export async function findMissingEditorFiles(
  paths: string[], project: string, scope: WorkspaceScope, requestFetch: typeof fetch, signal: AbortSignal,
): Promise<Set<string>> {
  if (scope.workspacePath !== scope.projectPath) return new Set()
  const checkSignal = AbortSignal.any([signal, AbortSignal.timeout(5_000)])
  const missing = new Set<string>()
  for (let start = 0; start < paths.length; start += 6) {
    if (checkSignal.aborted) return new Set<string>()
    await Promise.all(paths.slice(start, start + 6).map(async tabPath => {
      const file = editorFile(tabPath, project)
      if (!['.workspace', 'docs'].includes(file.project) || file.path.startsWith('mew:')) return
      const query = new URLSearchParams({ path: file.path, project: file.project })
      try {
        const response = await requestFetch(workspaceScopeUrl(`/api/raw?${query}`, scope), { method: 'HEAD', signal: checkSignal, cache: 'no-store' })
        if (response.status === 404) missing.add(tabPath)
      } catch { /* An unavailable file cannot be classified as missing. */ }
    }))
  }
  if (!missing.size || checkSignal.aborted) return new Set<string>()
  // A missing root also yields 404. Verify the server honored the requested
  // scope before removing anything from the shared editor ledger.
  try {
    const response = await requestFetch(workspaceScopeUrl('/api/workspace', scope), { signal: checkSignal, cache: 'no-store' })
    if (!response.ok) return new Set<string>()
    const info = await response.json()
    if (checkSignal.aborted || info.workspaceScopeVersion !== WORKSPACE_SCOPE_VERSION || info.hasProject !== true
      || info.path !== scope.workspacePath || info.projectPath !== scope.projectPath) return new Set<string>()
  } catch { return new Set<string>() }
  return missing
}
