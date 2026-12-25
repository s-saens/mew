import path from 'node:path'
import type { HistoryPreview } from '../shared/agent-history.ts'
import { canUse } from './access-policy.ts'
import { readAgentHistoryPreview } from './agent-history-preview.ts'
import type { AgentEvent } from './agentAcp.ts'
import { resolveAgentCwd } from './agentCwd.ts'
import { isAcpRuntime } from './agentRuntimes.ts'
import type { RequestAuth } from './reqAuth.ts'
import { readAgentTabs, type StoredAgentTab } from './userUiState.ts'

export class AgentTabPreviewError extends Error {
  readonly status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

function account(auth: RequestAuth): string {
  if (!auth.email || !canUse(auth, 'agent')) throw new AgentTabPreviewError(403, 'Agent access is required')
  return auth.email
}

function target(tab: StoredAgentTab | undefined, workspace: string) {
  if (!tab?.runtime || !isAcpRuntime(tab.runtime)) return null
  let cwd: string
  try { cwd = resolveAgentCwd(tab.cwd || workspace, workspace) }
  catch { throw new AgentTabPreviewError(400, 'Invalid agent working directory') }
  const sessionId = tab.sessionIds?.[JSON.stringify([tab.runtime, cwd])]
  return sessionId ? { runtime: tab.runtime, cwd, sessionId } : null
}

const validTab = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id)

function ledger(auth: RequestAuth, workspace: unknown) {
  const email = account(auth)
  if (typeof workspace !== 'string' || !path.isAbsolute(workspace) || workspace.length > 4096) {
    throw new AgentTabPreviewError(400, 'Invalid agent tab request')
  }
  try { resolveAgentCwd(workspace, workspace) }
  catch { throw new AgentTabPreviewError(400, 'Invalid workspace directory') }
  return { email, workspace, tabs: readAgentTabs(email, workspace)?.tabs ?? [] }
}

/** The signed-in account's own tab, resolved from its ledger. A tab without a session has no target. */
export function savedAgentTab(auth: RequestAuth, workspace: unknown, tab: unknown) {
  const saved = ledger(auth, workspace)
  if (!validTab(tab)) throw new AgentTabPreviewError(400, 'Invalid agent tab request')
  return { email: saved.email, target: target(saved.tabs.find(item => item.id === tab), saved.workspace) }
}

/** Resolve a whole grid with one ledger read. A missing working directory affects only its own card. */
export function savedAgentCardTargets(auth: RequestAuth, workspace: unknown, ids: unknown) {
  const saved = ledger(auth, workspace)
  const requested = typeof ids === 'string' ? ids.split(',') : []
  if (!requested.length || !requested.every(validTab)) throw new AgentTabPreviewError(400, 'Invalid agent tab request')
  const wanted = new Set(requested)
  const targets = saved.tabs.flatMap(tab => {
    if (!wanted.has(tab.id)) return []
    try {
      const value = target(tab, saved.workspace)
      return value ? [{ id: tab.id, ...value }] : []
    } catch (error) {
      if (error instanceof AgentTabPreviewError) return []
      throw error
    }
  })
  return { email: saved.email, targets }
}

/** Saved display history is account-tab scoped and never starts or connects an agent. */
export async function readAgentTabPreview(
  currentAuth: () => RequestAuth,
  workspace: unknown,
  tab: unknown,
  readPreview: typeof readAgentHistoryPreview = readAgentHistoryPreview,
): Promise<HistoryPreview<AgentEvent> | null> {
  const { email, target: before } = savedAgentTab(currentAuth(), workspace, tab)
  if (!before) return null
  const preview = await readPreview(before.runtime, before.cwd, before.sessionId, { deferWork: true, turns: 3 })
  const { email: current, target: after } = savedAgentTab(currentAuth(), workspace, tab)
  if (current !== email) throw new AgentTabPreviewError(403, 'Agent account changed')
  if (!after || after.runtime !== before.runtime || after.cwd !== before.cwd || after.sessionId !== before.sessionId) return null
  return preview
}
