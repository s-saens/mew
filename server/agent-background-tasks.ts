// Runtime background tasks and self-started turns reported by the Claude ACP preload (claude-acp-background-tasks.mjs),
// plus ACP tool-call background tracking for runtimes without an internal task registry (e.g. Antigravity, Codex).
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  BACKGROUND_TASKS_METHOD,
  BACKGROUND_TASK_PROGRESS_METHOD,
  SESSION_STATE_METHOD,
} from './claude-acp-background-tasks.mjs'
import type { AgentBackgroundTask } from '../shared/agent-background-task.ts'

export { BACKGROUND_TASKS_METHOD, BACKGROUND_TASK_PROGRESS_METHOD, SESSION_STATE_METHOD }

const PRELOAD_URL = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), 'claude-acp-background-tasks.mjs')).href
const MAX_TASKS = 50
const MAX_TEXT = 300
const TERMINAL_TASK_STATUSES = new Set(['completed', 'failed', 'killed', 'stopped', 'cancelled'])
const SUBAGENT_TITLE_RE = /\b(?:invoke_subagent|subagent)\b/i

/** Adds the adapter preload once; the preload strips itself before the SDK starts the Claude CLI. */
export function withBackgroundTaskPreload(nodeOptions: string | undefined): string {
  const option = `--import=${PRELOAD_URL}`
  const rest = (nodeOptions ?? '').split(/\s+/).filter(value => value && value !== option)
  return [...rest, option].join(' ')
}

const text = (value: unknown) => typeof value === 'string' ? value.trim().slice(0, MAX_TEXT) : ''

export type BackgroundTaskProgressPatch = {
  id: string
  description?: string
  progress?: string
  lastTool?: string
  toolUses?: number
  status?: string
}

/** Validates the extension notification; anything malformed is ignored rather than trusted. */
export function backgroundTaskNotification(params: Record<string, unknown>): { sessionId: string; tasks: { id: string; kind: string; description: string }[] } | null {
  if (typeof params.sessionId !== 'string' || !params.sessionId || !Array.isArray(params.tasks)) return null
  const tasks = params.tasks.flatMap((task: unknown) => {
    if (!task || typeof task !== 'object') return []
    const { id, kind, description } = task as Record<string, unknown>
    return typeof id === 'string' && id ? [{ id: id.slice(0, MAX_TEXT), kind: text(kind) || 'task', description: text(description) }] : []
  }).slice(0, MAX_TASKS)
  return { sessionId: params.sessionId, tasks }
}

/** Validates an incremental task progress / terminal-status notification from the Claude preload. */
export function backgroundTaskProgressNotification(params: Record<string, unknown>): { sessionId: string; patch: BackgroundTaskProgressPatch } | null {
  if (typeof params.sessionId !== 'string' || !params.sessionId) return null
  if (typeof params.id !== 'string' || !params.id) return null
  const patch: BackgroundTaskProgressPatch = { id: params.id.slice(0, MAX_TEXT) }
  const description = text(params.description)
  if (description) patch.description = description
  const progress = text(params.progress)
  if (progress) patch.progress = progress
  const lastTool = text(params.lastTool)
  if (lastTool) patch.lastTool = lastTool
  if (typeof params.toolUses === 'number' && Number.isFinite(params.toolUses) && params.toolUses >= 0) {
    patch.toolUses = Math.floor(params.toolUses)
  }
  const status = text(params.status)
  if (status) patch.status = status
  return Object.keys(patch).length > 1 ? { sessionId: params.sessionId, patch } : null
}

/** Replace semantics with stable start times and preserved progress metadata for tasks already running. */
export function nextBackgroundTasks(previous: readonly AgentBackgroundTask[], reported: { id: string; kind: string; description: string }[], now: number): AgentBackgroundTask[] {
  return reported.map(task => {
    const old = previous.find(item => item.id === task.id)
    return {
      ...task,
      startedAt: old?.startedAt ?? now,
      ...(old?.progress ? { progress: old.progress } : {}),
      ...(old?.lastTool ? { lastTool: old.lastTool } : {}),
      ...(old?.toolUses !== undefined ? { toolUses: old.toolUses } : {}),
      source: 'runtime' as const,
    }
  })
}

/** Applies an incremental progress or terminal-status update to an existing task list; returns null if unchanged. */
export function applyBackgroundTaskProgress(previous: readonly AgentBackgroundTask[], patch: BackgroundTaskProgressPatch): AgentBackgroundTask[] | null {
  const index = previous.findIndex(task => task.id === patch.id)
  if (index < 0) return null
  if (patch.status && TERMINAL_TASK_STATUSES.has(patch.status)) {
    return previous.filter(task => task.id !== patch.id)
  }
  const current = previous[index]
  const next: AgentBackgroundTask = {
    ...current,
    ...(patch.description ? { description: patch.description } : {}),
    ...(patch.progress ? { progress: patch.progress } : {}),
    ...(patch.lastTool ? { lastTool: patch.lastTool } : {}),
    ...(patch.toolUses !== undefined ? { toolUses: patch.toolUses } : {}),
  }
  if (
    next.description === current.description &&
    next.progress === current.progress &&
    next.lastTool === current.lastTool &&
    next.toolUses === current.toolUses
  ) return null
  return previous.map((task, i) => (i === index ? next : task))
}

/** SDK run state for one ACP session; `running` without a Mew prompt is a runtime-started follow-up turn. */
export function sessionStateNotification(params: Record<string, unknown>): { sessionId: string; state: 'running' | 'idle' } | null {
  if (typeof params.sessionId !== 'string' || !params.sessionId) return null
  return params.state === 'running' || params.state === 'idle' ? { sessionId: params.sessionId, state: params.state } : null
}

type TrackedTool = {
  id: string
  kind: 'execute' | 'subagent'
  description: string
  progress?: string
  startedAt: number
  visible: boolean
}

function isSubagentTool(update: Record<string, unknown>): boolean {
  const kind = typeof update.kind === 'string' ? update.kind : ''
  if (kind === 'subagent') return true
  const meta = update._meta as Record<string, unknown> | undefined
  const codex = meta?.codex as Record<string, unknown> | undefined
  if (codex && ('subagent' in codex || 'collabAgentToolCall' in codex)) return true
  const title = typeof update.title === 'string' ? update.title : ''
  return SUBAGENT_TITLE_RE.test(title)
}

function toolDescription(update: Record<string, unknown>): string {
  const title = text(update.title)
  if (title) return title.replace(/^Running\s+/i, '').trim() || title
  const rawInput = update.rawInput as Record<string, unknown> | undefined
  if (rawInput && typeof rawInput === 'object') {
    const command = text(rawInput.CommandLine ?? rawInput.command ?? rawInput.prompt)
    if (command) return command
  }
  return ''
}

function toolProgressText(update: Record<string, unknown>): string | undefined {
  const meta = update._meta as Record<string, unknown> | undefined
  const codex = meta?.codex as Record<string, unknown> | undefined
  const subagent = codex?.subagent as Record<string, unknown> | undefined
  const activity = text(subagent?.status ?? subagent?.summary ?? codex?.summary)
  if (activity) return activity
  return undefined
}

/**
 * Tracks long-running background commands and subagents from standard ACP `tool_call` / `tool_call_update`
 * notifications for runtimes that do not expose an internal background-task registry.
 */
export class ToolBackgroundTracker {
  readonly #runtime: string
  #tracked = new Map<string, TrackedTool>()

  constructor(runtime: string) {
    this.#runtime = runtime
  }

  onUpdate(rawUpdate: unknown, now = Date.now()): boolean {
    if (!rawUpdate || typeof rawUpdate !== 'object') return false
    const update = rawUpdate as Record<string, unknown>
    const sessionUpdate = update.sessionUpdate

    if (sessionUpdate === 'tool_call') {
      const id = text(update.toolCallId)
      if (!id) return false
      const status = typeof update.status === 'string' ? update.status : 'in_progress'
      if (TERMINAL_TASK_STATUSES.has(status)) {
        const existing = this.#tracked.get(id)
        this.#tracked.delete(id)
        return Boolean(existing?.visible)
      }
      // If an earlier execute command is still running when a new tool starts, it is running concurrently in the background.
      let changed = this.#promoteOpenExecs(id)
      const subagent = isSubagentTool(update)
      const kind = typeof update.kind === 'string' ? update.kind : ''
      if (!subagent && kind !== 'execute') return changed
      const existing = this.#tracked.get(id)
      const description = toolDescription(update) || existing?.description || ''
      const progress = toolProgressText(update) ?? existing?.progress
      const visible = subagent || Boolean(existing?.visible)
      this.#tracked.set(id, {
        id,
        kind: subagent ? 'subagent' : 'execute',
        description,
        ...(progress ? { progress } : {}),
        startedAt: existing?.startedAt ?? now,
        visible,
      })
      if (visible && (!existing?.visible || existing.description !== description || existing.progress !== progress)) {
        changed = true
      }
      return changed
    }

    if (sessionUpdate === 'tool_call_update') {
      const id = text(update.toolCallId)
      if (!id) return false
      const status = typeof update.status === 'string' ? update.status : ''
      const existing = this.#tracked.get(id)
      if (TERMINAL_TASK_STATUSES.has(status)) {
        this.#tracked.delete(id)
        return Boolean(existing?.visible)
      }
      if (!existing) {
        // Handle adapters that upgrade a permission frame via tool_call_update(status: 'in_progress').
        if (status !== 'in_progress') return false
        const subagent = isSubagentTool(update)
        const kind = typeof update.kind === 'string' ? update.kind : ''
        if (!subagent && kind !== 'execute') return false
        let changed = this.#promoteOpenExecs(id)
        const description = toolDescription(update)
        const progress = toolProgressText(update)
        this.#tracked.set(id, {
          id,
          kind: subagent ? 'subagent' : 'execute',
          description,
          ...(progress ? { progress } : {}),
          startedAt: now,
          visible: subagent,
        })
        return changed || subagent
      }
      const incomingTitle = toolDescription(update)
      const keepSubagentTitle = existing.kind === 'subagent' && Boolean(existing.description) && Boolean(incomingTitle) && incomingTitle !== existing.description
      const nextDescription = keepSubagentTitle ? existing.description : (incomingTitle || existing.description)
      const nextProgress = toolProgressText(update) ?? (keepSubagentTitle ? incomingTitle : existing.progress)
      const modified = nextDescription !== existing.description || nextProgress !== existing.progress
      if (modified) {
        this.#tracked.set(id, { ...existing, description: nextDescription, ...(nextProgress ? { progress: nextProgress } : {}) })
      }
      return existing.visible && modified
    }

    // Subsequent model thinking/output while an execute tool is still open means the command is running in the background.
    if (sessionUpdate === 'agent_thought_chunk' || sessionUpdate === 'agent_message_chunk') {
      return this.#promoteOpenExecs()
    }

    return false
  }

  /**
   * Reconciles open tracked tools when a turn finishes.
   * Antigravity intentionally leaves background exec commands open across clean `end_turn` (`persisted_open_tool_calls`),
   * while cancelling/errors or other runtimes flush turn-local tools.
   */
  onTurnEnd(stopReason: string): boolean {
    let changed = false
    const persistAntigravityExec = this.#runtime === 'antigravity' && stopReason === 'end_turn'
    for (const [id, entry] of this.#tracked) {
      if (persistAntigravityExec && entry.kind === 'execute') {
        if (!entry.visible) {
          this.#tracked.set(id, { ...entry, visible: true })
          changed = true
        }
        continue
      }
      this.#tracked.delete(id)
      if (entry.visible) changed = true
    }
    return changed
  }

  clear(): boolean {
    const hadVisible = this.tasks().length > 0
    this.#tracked.clear()
    return hadVisible
  }

  activeIds(): string[] {
    const ids: string[] = []
    for (const entry of this.#tracked.values()) {
      if (entry.visible) ids.push(entry.id)
    }
    return ids
  }

  tasks(): AgentBackgroundTask[] {
    const list: AgentBackgroundTask[] = []
    for (const entry of this.#tracked.values()) {
      if (!entry.visible) continue
      list.push({
        id: entry.id,
        kind: entry.kind,
        description: entry.description,
        startedAt: entry.startedAt,
        ...(entry.progress ? { progress: entry.progress } : {}),
        source: 'tool',
      })
      if (list.length >= MAX_TASKS) break
    }
    return list
  }

  #promoteOpenExecs(exceptId?: string): boolean {
    let changed = false
    for (const [id, entry] of this.#tracked) {
      if (id === exceptId || entry.kind !== 'execute' || entry.visible) continue
      this.#tracked.set(id, { ...entry, visible: true })
      changed = true
    }
    return changed
  }
}
