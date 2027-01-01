import fs from 'node:fs'
import path from 'node:path'
import { jobFor, landingPolicy, landingRoots } from './worktree-landing-store.ts'
import { processLandings } from './verified-landing.ts'
import type { AgentCardSnapshot } from '../shared/agent-tabs.ts'
import { canUse } from './access-policy.ts'
import { connectExistingAgentHost, type AgentHostClient } from './agentHost.ts'
import { getUser } from './auth.ts'
import { invalidateGit } from './git.ts'
import { gitConnections, gitIdentityEnv } from './git-connections.ts'
import {
  headOf,
  inspectWorktreePool,
  isManagedWorktreeSlotPath,
  isTeamSlot,
  pruneUnusedSlots,
  readPoolState, withRepoLock, writePoolState,
  releaseWorktreeSlot,
  resolvePrimaryCheckout,
  type PersistedSlotRecord,
} from './git-worktree-pool.ts'
import { WORKSPACE_PROJECT, workspacePaths } from './paths.ts'
import { broadcastWorktreePool } from './presence.ts'
import { readAgentTabs, type StoredAgentTab } from './userUiState.ts'
import { syncActiveWorktreeSlotWatchers } from './worktree-pool-watcher.ts'
import { autoLandWorktreeSlot, markWorktreeSlotUnfinished } from './worktree-slot-landing.ts'

const SWEEP_MS = 60_000
/** Repositories whose waiting work the sweep retries, besides the current workspace. */
const roots = new Set<string>()
const HOST_REPLY_MS = 3_000
/** A slot exists shortly before its tab is saved, so a new one without a tab is not abandoned. */
const NEW_SLOT_MS = 10 * 60_000

export type SlotSessionState =
  | 'finished' | 'stopped'
  /** Working, waiting for approval, or not answering. */
  | 'active'
  /** No agent process is left that could still write to the slot. */
  | 'absent'

export function slotSessionState(card: AgentCardSnapshot | null): SlotSessionState {
  if (!card || card.busy || card.awaitingApproval || card.backgroundTasks > 0) return 'active'
  return card.outcome === 'done' ? 'finished' : 'stopped'
}

type SlotSession = { state: SlotSessionState; client?: AgentHostClient }

/** Ask the slot's existing agent host. Never starts an agent. */
async function readSlotSession(runtime: string, tabId: string, cwd: string): Promise<SlotSession> {
  let timer: NodeJS.Timeout | undefined
  let reply: (card: AgentCardSnapshot | null) => void = () => {}
  const card = new Promise<AgentCardSnapshot | null>(resolve => { reply = resolve })
  try {
    const client = await connectExistingAgentHost(runtime, tabId, cwd, {
      onCard: reply, onFatal: () => reply(null), onClose: () => reply(null),
    })
    timer = setTimeout(() => reply(null), HOST_REPLY_MS)
    return { state: slotSessionState(await card), client }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    return { state: code === 'ENOENT' || code === 'ECONNREFUSED' ? 'absent' : 'active' }
  } finally {
    clearTimeout(timer)
  }
}

/** The same access that the manual merge route requires. */
function mayLand(email: string): boolean {
  const user = getUser(email)
  if (!user || user.mustChangePassword) return false
  const auth = { email, role: user.role, mustChangePassword: false }
  return canUse(auth, 'agent') && canUse(auth, 'git') && canUse(auth, 'filesWrite')
}

async function refreshPool(primaryRoot: string): Promise<void> {
  const summary = await inspectWorktreePool(primaryRoot)
  if (!summary.supported) return
  const active = summary.slots.filter(slot => slot.state === 'in_use').map(slot => slot.path)
  syncActiveWorktreeSlotWatchers(primaryRoot, active, () => broadcastWorktreePool(primaryRoot))
  broadcastWorktreePool(primaryRoot)
}

async function landSlot(primaryRoot: string, slot: PersistedSlotRecord, tab: StoredAgentTab | undefined, closed: boolean, known?: SlotSessionState): Promise<boolean> {
  const email = slot.ownerAccount
  if (!email || !mayLand(email)) return false
  const session: SlotSession = known ? { state: known }
    : tab?.runtime ? await readSlotSession(tab.runtime, tab.id, slot.path) : { state: 'absent' }
  try {
    if (session.state === 'active') return false
    if (session.state === 'stopped') {
      if (slot.blocked) await markWorktreeSlotUnfinished(primaryRoot, slot.slotId)
      return !!slot.blocked
    }
    const connection = gitConnections.get(email)
    const result = await autoLandWorktreeSlot(primaryRoot, slot.slotId, {
      finished: session.state === 'finished',
      canRepair: !!session.client && !closed,
      message: tab?.title || (tab?.renamed ? tab.label : undefined),
      gitEnv: connection ? gitIdentityEnv(connection.identity) : undefined,
    })
    if (result.status === 'landed' && primaryRoot === workspacePaths.root) invalidateGit(WORKSPACE_PROJECT)
    if (result.status === 'blocked' && result.repairPrompt) {
      session.client?.send({ type: 'prompt', text: result.repairPrompt, promptText: result.repairPrompt, automatic: true })
    }
    const released = closed && (result.status === 'landed' || result.status === 'clean')
      // The session may have been reopened while its work was landing.
      && readPoolState(primaryRoot).slots[slot.slotId]?.ownerTabId === slot.ownerTabId
      // Refuses, and keeps the slot reachable, while anything such as a temporary file is left in it.
      && await releaseWorktreeSlot(primaryRoot, slot.slotId).then(value => value.released, () => false)
    return released || result.status === 'landed'
      || JSON.stringify(result.status === 'blocked' ? result.block : undefined) !== JSON.stringify(slot.blocked)
  } finally {
    session.client?.close()
  }
}

const activeSlots = (primaryRoot: string) => Object.values(readPoolState(primaryRoot).slots)
  .filter(slot => slot.state === 'in_use' && !slot.landingKey && !isTeamSlot(slot))

async function landAll(primaryRoot: string): Promise<void> {
  let changed = false
  // One at a time: every landing moves the commit that the next one has to build on.
  for (const slot of activeSlots(primaryRoot)) {
    const tab = slot.ownerAccount
      ? readAgentTabs(slot.ownerAccount, primaryRoot)?.tabs.find(item => item.id === slot.ownerTabId && item.worktreeSlot === slot.slotId)
      : undefined
    if (!tab && Date.now() - (slot.acquiredAt ?? 0) < NEW_SLOT_MS && !slot.blocked) continue
    try {
      changed = await landSlot(primaryRoot, slot, tab, !tab) || changed
    } catch (error) {
      console.error(`[mew:worktree] Could not check ${slot.slotId}:`, error)
    }
  }
  if (changed) await refreshPool(primaryRoot)
}

const running = new Map<string, { again: boolean; done: Promise<void> }>()

/** Land every finished slot of a repository. Calls made while one runs are combined into one more pass. */
export async function landFinishedSlots(directory: string): Promise<void> {
  const primaryRoot = (await resolvePrimaryCheckout(directory))?.primaryRoot
  if (!primaryRoot) return
  if (landingPolicy(primaryRoot)) {
    const notify = () => {
      if (primaryRoot === workspacePaths.root) invalidateGit(WORKSPACE_PROJECT)
      broadcastWorktreePool(primaryRoot)
    }
    const seen = new Set<string>()
    for (;;) {
      await processLandings(primaryRoot, notify)
      if (!fs.existsSync(primaryRoot)) break
      const head = await headOf(primaryRoot)
      const pending = Object.values(readPoolState(primaryRoot).slots).flatMap(slot => {
        if (!slot.landingKey || slot.state !== 'in_use') return []
        const job = jobFor(primaryRoot, slot)
        return job?.phase === 'queued' && job.base !== head && !seen.has(`${job.id}:${head}`) ? [`${job.id}:${head}`] : []
      })
      if (!pending.length) break
      for (const token of pending) seen.add(token)
    }
    return
  }
  if (activeSlots(primaryRoot).length === 0) return
  roots.add(primaryRoot)
  const current = running.get(primaryRoot)
  if (current) { current.again = true; return current.done }
  const entry = { again: false, done: Promise.resolve() }
  running.set(primaryRoot, entry)
  entry.done = (async () => {
    try {
      do { entry.again = false; await landAll(primaryRoot) } while (entry.again)
    } finally { running.delete(primaryRoot) }
  })()
  return entry.done
}

/** Read whether a tab's work is finished before closing its host, then call the result to land and recycle its slot. */
export async function prepareClosedSlot(directory: string, email: string, tab: StoredAgentTab): Promise<() => Promise<void>> {
  const primaryRoot = (await resolvePrimaryCheckout(directory))?.primaryRoot
  if (primaryRoot && landingPolicy(primaryRoot)) {
    const id = tab.worktreeSlot
    const lease = id && readPoolState(primaryRoot).slots[id]?.lease
    return async () => {
      if (!id || !lease) return
      await withRepoLock(primaryRoot, async () => {
        const state = readPoolState(primaryRoot)
        const slot = state.slots[id]
        if (!slot || slot.lease !== lease || !slot.landingKey || slot.ownerTabId !== tab.id || slot.ownerAccount !== email || isTeamSlot(slot)) return
        slot.closed = true
        writePoolState(primaryRoot, state)
      })
      void landFinishedSlots(primaryRoot).catch(error => console.error('[mew:landing]', error))
    }
  }
  const slot = primaryRoot ? activeSlots(primaryRoot).find(item => item.slotId === tab.worktreeSlot && item.ownerTabId === tab.id) : undefined
  if (!primaryRoot || !slot || (slot.ownerAccount && slot.ownerAccount !== email)) return async () => {}
  const session: SlotSession = tab.runtime ? await readSlotSession(tab.runtime, tab.id, slot.path) : { state: 'absent' }
  session.client?.close()
  return async () => {
    if (await landSlot(primaryRoot, { ...slot, ownerAccount: email }, tab, true, session.state)) await refreshPool(primaryRoot)
  }
}

/** Land when an agent reports a finished turn, and retry work that had to wait. */
export function startWorktreeAutoLand(): { onAgentNotice: (cwd: string | undefined) => void; close: () => void } {
  const land = (root: string) => { void landFinishedSlots(root).catch(error => console.error('[mew:worktree] Automatic landing failed:', error)) }
  const sweep = () => {
    try {
      for (const root of new Set([path.resolve(workspacePaths.root), ...roots, ...landingRoots()])) {
        land(root)
        void Promise.resolve().then(() => pruneUnusedSlots(root)).then(pruned => { if (pruned.length > 0) broadcastWorktreePool(root) })
          .catch(error => console.error('[mew:worktree] Could not remove unused slots:', error))
      }
    } catch (error) { console.error('[mew:landing] Cannot read policy:', error) }
  }
  try { for (const root of landingRoots()) land(root) } catch (error) { console.error('[mew:landing]', error) }
  const timer = setInterval(sweep, SWEEP_MS)
  timer.unref()
  return {
    onAgentNotice(cwd) {
      const slot = cwd ? isManagedWorktreeSlotPath(cwd) : null
      if (!slot) return
      land(slot.primaryRoot)
    },
    close: () => clearInterval(timer),
  }
}
