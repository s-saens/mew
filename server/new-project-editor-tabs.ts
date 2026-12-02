import { readJsonRecord, writeFileAtomic } from './dataDir.ts'
import type { StoredEditorTabsSnapshot, StoredWorkspaceUi } from './userUiState.ts'

type AccountState = {
  workspaceUi?: Record<string, StoredWorkspaceUi>
  editorTabs?: Record<string, StoredEditorTabsSnapshot>
}

/** A newly created directory can reuse the path of an older project. */
export function initializeNewProjectEditorTabs(file: string, owner: string, directory: string): void {
  const accounts = readJsonRecord<AccountState>(file) ?? {}
  const state = {
    '.workspace': {
      unifiedScopes: true,
      panes: [{ id: 'main', tabs: [], activePath: null }],
      layout: { kind: 'leaf', pane: 'main' },
      focusedPaneId: 'main',
    },
  }
  accounts[owner] ??= {}
  for (const [account, saved] of Object.entries(accounts)) {
    const previous = saved.editorTabs?.[directory]
    if (account !== owner && !previous && !saved.workspaceUi?.[directory]) continue
    saved.editorTabs = {
      ...saved.editorTabs,
      [directory]: { state, revision: (previous?.revision ?? 0) + 1 },
    }
  }
  writeFileAtomic(file, `${JSON.stringify(accounts, null, 2)}\n`)
}
