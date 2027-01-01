import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { useWorkspaceApi } from '../api/workspace-api-context'
import { createWorkspaceClient, type AgentSessionClaim, type WorkspaceClient } from '../api/client'
import type { WorktreePoolSummary } from '../../shared/worktree-pool'
import { useAgentTabPreviews } from '../hooks/use-agent-tab-previews'
import { createSessionStore, type SessionStore } from '../utils/agent-session-items'
import type { AgentTabPreview } from '../utils/agent-tab-previews'
import { createAgentTabsSync } from '../utils/agent-tabs-sync'
import { sessionIdOf, type AgentTab } from '../utils/agentTabs'
import type { Item } from '../utils/agentFold'
import type { WaitingMessage } from '../utils/agent-waiting-messages'
import type { AgentTabInfo } from './agent-session-grid'
import { isTerminalRuntime, RUNTIMES, runtimeOf } from './agentRuntimes'

const LEGACY_PENDING_TAB_LABEL = '새 대화'

export type OtherProjectSnapshot = {
  workspacePath: string
  api: WorkspaceClient
  worktreePool: WorktreePoolSummary | null
  setWorktreePool: (pool: WorktreePoolSummary) => void
  refreshWorktreePool: () => void
  tabs: AgentTab[]
  agentTabs: AgentTab[]
  activeId: string | null
  tabsSynced: boolean
  opened: Set<string>
  infos: Record<string, AgentTabInfo>
  liveInfos: Record<string, AgentTabInfo>
  resumeRevisions: Record<string, number>
  sessionItems: SessionStore<Item[]>
  sessionQueues: SessionStore<WaitingMessage[] | null>
  savedItems: (tab: AgentTab) => Item[] | null
  savedPreview: (tab: AgentTab) => AgentTabPreview | null
  setTabs: Dispatch<SetStateAction<AgentTab[]>>
  setActiveId: Dispatch<SetStateAction<string | null>>
  setOpened: Dispatch<SetStateAction<Set<string>>>
  setInfos: Dispatch<SetStateAction<Record<string, AgentTabInfo>>>
  setResumeRevisions: Dispatch<SetStateAction<Record<string, number>>>
}

/**
 * Headless sync controller for one non-active project inside the agent session grid.
 * Reuses the same ledger sync, saved previews, and live card polling as the main project
 * without writing an empty ledger or starting idle supervisors on load.
 */
export function OtherProjectAgentSync({
  workspacePath,
  cacheAccount,
  allowAgent,
  gridVisible,
  foldPreview,
  onSnapshot,
  onClaims,
  onRemove,
}: {
  workspacePath: string
  cacheAccount: string
  allowAgent: boolean
  gridVisible: boolean
  foldPreview: (preview: AgentTabPreview) => Item[]
  onSnapshot: (snapshot: OtherProjectSnapshot) => void
  onClaims: (claims: AgentSessionClaim[]) => void
  onRemove: (workspacePath: string) => void
}) {
  const { fetchAgentTabs, saveAgentTabs } = useWorkspaceApi()
  const [tabs, setTabs] = useState<AgentTab[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [tabsSynced, setTabsSynced] = useState(false)
  const [opened, setOpened] = useState<Set<string>>(() => new Set())
  const [liveInfos, setInfos] = useState<Record<string, AgentTabInfo>>({})
  const [resumeRevisions, setResumeRevisions] = useState<Record<string, number>>({})
  const [sessionItems] = useState(createSessionStore<Item[]>)
  const [sessionQueues] = useState(createSessionStore<WaitingMessage[] | null>)
  const syncRef = useRef<ReturnType<typeof createAgentTabsSync> | null>(null)
  const stateRef = useRef({ tabs, activeId })
  stateRef.current = { tabs, activeId }
  const foldPreviewRef = useRef(foldPreview)
  foldPreviewRef.current = foldPreview
  const onClaimsRef = useRef(onClaims)
  onClaimsRef.current = onClaims
  const onSnapshotRef = useRef(onSnapshot)
  onSnapshotRef.current = onSnapshot
  const onRemoveRef = useRef(onRemove)
  onRemoveRef.current = onRemove

  // The surrounding API client follows the current project, so this project's worktrees need their own.
  const api = useMemo(() => createWorkspaceClient({ workspacePath, projectPath: workspacePath }), [workspacePath])
  const [worktreePool, setWorktreePool] = useState<WorktreePoolSummary | null>(null)
  const refreshWorktreePool = useCallback(() => {
    void api.fetchWorktreePool().then(pool => { if (typeof pool?.supported === 'boolean') setWorktreePool(pool) }, () => {})
  }, [api])
  useEffect(() => {
    if (!allowAgent || !gridVisible || !tabsSynced) return
    refreshWorktreePool()
    const onChanged = (event: Event) => {
      if ((event as CustomEvent<{ workspacePath?: string }>).detail?.workspacePath === workspacePath) refreshWorktreePool()
    }
    window.addEventListener('mew:worktree-pool-changed', onChanged)
    window.addEventListener('focus', refreshWorktreePool)
    return () => {
      window.removeEventListener('mew:worktree-pool-changed', onChanged)
      window.removeEventListener('focus', refreshWorktreePool)
    }
  }, [allowAgent, gridVisible, tabsSynced, workspacePath, refreshWorktreePool])

  const agentTabs = useMemo(() => tabs.filter(tab => !isTerminalRuntime(tab.runtime)), [tabs])
  const connectedTabs = useMemo(
    () => new Set([...opened].filter(id => liveInfos[id]?.connected && liveInfos[id]?.sessionId)),
    [opened, liveInfos],
  )
  const { previews: savedPreviews, cards, previewVersion } = useAgentTabPreviews(
    cacheAccount,
    workspacePath,
    agentTabs,
    activeId,
    allowAgent && tabsSynced,
    gridVisible,
    connectedTabs,
  )

  const infos = useMemo(() => {
    if (!cards.length) return liveInfos
    const next = { ...liveInfos }
    for (const card of cards) {
      const { sessionId, busy, awaitingApproval, backgroundTasks } = card
      next[card.id] = { sessionId, busy, awaitingApproval, backgroundTasks, card }
    }
    return next
  }, [liveInfos, cards])

  useEffect(() => {
    const ids = new Set(tabs.map(tab => tab.id))
    sessionItems.keep(ids)
    sessionQueues.keep(ids)
  }, [sessionItems, sessionQueues, tabs])

  useEffect(() => {
    if (tabsSynced) syncRef.current?.change({ tabs, activeId })
  }, [activeId, tabs, tabsSynced])

  useEffect(() => {
    let alive = true
    setTabsSynced(false)
    const controller = createAgentTabsSync({ tabs: [], activeId: null }, {
      read: async () => {
        const { state, claims } = await fetchAgentTabs(workspacePath)
        if (!alive) return null
        onClaimsRef.current(claims)
        // Return an empty baseline instead of null so viewing another project never writes an empty ledger.
        if (!state) return { tabs: [], activeId: null }
        const restoredTabs = state.tabs
          .filter(tab => !(tab.runtime === null && tab.label === LEGACY_PENDING_TAB_LABEL))
          .filter(tab => !!tab.teamId || tab.runtime === null || tab.runtime === undefined || RUNTIMES.some(runtime => runtime.id === tab.runtime))
          .map(tab => !tab.teamId && tab.label === LEGACY_PENDING_TAB_LABEL && tab.runtime
            ? { ...tab, label: runtimeOf(tab.runtime).label, renamed: true }
            : tab)
        const restoredActiveId = state.activeId && restoredTabs.some(tab => tab.id === state.activeId)
          ? state.activeId
          : (restoredTabs[0]?.id ?? null)
        return { tabs: restoredTabs, activeId: restoredActiveId }
      },
      write: async state => (await saveAgentTabs(workspacePath, state)).state,
      apply: (state, initial) => {
        const previous = stateRef.current
        const remaining = new Set(state.tabs.map(tab => tab.id))
        const rendered = new Set(previous.tabs.map(tab => tab.id))
        setTabs(current => {
          const live = new Set(current.map(tab => tab.id))
          const merged = state.tabs.filter(tab => live.has(tab.id) || !rendered.has(tab.id)).map(tab => {
            const existing = current.find(candidate => candidate.id === tab.id)
            return existing && JSON.stringify(existing) === JSON.stringify(tab) ? existing : tab
          })
          return [...merged, ...current.filter(tab => !rendered.has(tab.id) && !remaining.has(tab.id))]
        })
        setActiveId(current => !initial && current && !rendered.has(current) ? current : state.activeId)
        setOpened(current => initial ? new Set() : new Set([...current].filter(id => remaining.has(id) || !rendered.has(id))))
      },
      ready: () => { if (alive) setTabsSynced(true) },
      onError: console.error,
    })
    syncRef.current = controller
    const refresh = () => { void controller.refresh() }
    const onSignal = (event: Event) => {
      if ((event as CustomEvent<{ workspacePath?: string }>).detail?.workspacePath === workspacePath) refresh()
    }
    const onVisibility = () => { if (document.visibilityState !== 'hidden') refresh() }
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) refresh() }
    window.addEventListener('mew:agent-tabs-changed', onSignal)
    window.addEventListener('mew:permissions-changed', refresh)
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)
    window.addEventListener('pageshow', onPageShow)
    document.addEventListener('visibilitychange', onVisibility)
    void controller.refresh()
    return () => {
      alive = false
      controller.dispose()
      if (syncRef.current === controller) syncRef.current = null
      window.removeEventListener('mew:agent-tabs-changed', onSignal)
      window.removeEventListener('mew:permissions-changed', refresh)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
      window.removeEventListener('pageshow', onPageShow)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [workspacePath, cacheAccount, fetchAgentTabs, saveAgentTabs])

  useEffect(() => {
    const savedPreview = (tab: AgentTab) => {
      const sessionId = tab.runtime && tab.cwd ? sessionIdOf(tab, tab.runtime, tab.cwd) : null
      return sessionId ? savedPreviews.get({ id: tab.id, runtime: tab.runtime!, cwd: tab.cwd!, sessionId }) : null
    }
    const savedItems = (tab: AgentTab) => {
      const preview = savedPreview(tab)
      return preview ? foldPreviewRef.current(preview) : null
    }
    onSnapshotRef.current({
      workspacePath,
      api,
      worktreePool,
      setWorktreePool,
      refreshWorktreePool,
      tabs,
      agentTabs,
      activeId,
      tabsSynced,
      opened,
      infos,
      liveInfos,
      resumeRevisions,
      sessionItems,
      sessionQueues,
      savedItems,
      savedPreview,
      setTabs,
      setActiveId,
      setOpened,
      setInfos,
      setResumeRevisions,
    })
  }, [workspacePath, tabs, agentTabs, activeId, tabsSynced, opened, infos, liveInfos, resumeRevisions, sessionItems, sessionQueues, savedPreviews, previewVersion, api, worktreePool, refreshWorktreePool])

  useEffect(() => () => onRemoveRef.current(workspacePath), [workspacePath])

  return null
}
