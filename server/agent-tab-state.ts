import { closeExistingAgentHost } from './agentHost.ts'
import { agentTeamEngine } from './agent-team-runner.ts'
import { adoptWorktreeSlot } from './git-worktree-pool.ts'
import { normalizeAgentTabs, readAgentTabs, writeAgentTabs, type StoredAgentTab } from './userUiState.ts'
import { prepareClosedSlot } from './worktree-auto-land.ts'
import { mergeAgentTabs } from '../shared/agent-tabs.ts'

function connectionsFor(tab: StoredAgentTab, workspacePath: string): Array<[string, string]> {
  const connections = new Map<string, [string, string]>()
  const add = (runtime: string, cwd: string) => connections.set(JSON.stringify([runtime, cwd]), [runtime, cwd])
  if (tab.runtime) add(tab.runtime, tab.cwd || workspacePath)
  for (const slot of Object.keys(tab.sessionIds ?? {})) {
    try {
      const pair: unknown = JSON.parse(slot)
      if (Array.isArray(pair) && pair.length === 2 && pair.every(value => typeof value === 'string')) add(pair[0], pair[1])
    } catch { /* Older pointers may not use runtime/cwd keys. */ }
  }
  return [...connections.values()]
}

export async function saveAgentTabs(email: string, workspacePath: string, input: unknown) {
  const previous = readAgentTabs(email, workspacePath)
  const next = normalizeAgentTabs(input)
  const options = input as { base?: unknown; initialize?: unknown }
  if (options.initialize === true && previous) return previous
  const base = options.base === undefined ? null : normalizeAgentTabs(options.base)
  const value = base ? mergeAgentTabs(previous ?? { tabs: [], activeId: null }, base, next) : next
  const state = writeAgentTabs(email, workspacePath, value)
  const remaining = new Set(state.tabs.map(tab => tab.id))
  const known = new Set(previous?.tabs.map(tab => tab.id))
  // A reopened session has a new tab ID but continues in the slot that its conversation belongs to.
  await Promise.all(state.tabs.filter(tab => tab.worktreeSlot && !known.has(tab.id)).map(tab =>
    adoptWorktreeSlot(workspacePath, tab.worktreeSlot!, tab.id, email, id => remaining.has(id))
      .catch(err => console.error('[mew:agent-tabs] 다시 연 탭의 슬롯 연결 실패:', err))))
  const removed = previous?.tabs.filter(tab => !remaining.has(tab.id)) ?? []
  await Promise.all(removed.map(async tab => {
    if (tab.teamId) {
      try { agentTeamEngine.cancelTabRuns(email, tab.id) }
      catch (err) { console.error('[mew:agent-tabs] 닫힌 팀 세션 중단 실패:', err) }
      return
    }
    // The host knows whether its last turn finished, so ask before closing it.
    const landSlot = tab.worktreeSlot ? await prepareClosedSlot(workspacePath, email, tab).catch(() => null) : null
    await Promise.all(connectionsFor(tab, workspacePath).map(async ([runtime, cwd]) => {
      try { await closeExistingAgentHost(runtime, tab.id, cwd) }
      catch (err) { console.error('[mew:agent-tabs] 닫힌 탭의 감독 종료 실패:', err) }
    }))
    await landSlot?.().catch(err => console.error('[mew:agent-tabs] 닫힌 탭의 작업 반영 실패:', err))
  }))
  return state
}
