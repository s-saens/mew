// Runtime background tasks and self-started turns reported by the Claude ACP preload (claude-acp-background-tasks.mjs).
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { BACKGROUND_TASKS_METHOD, SESSION_STATE_METHOD } from './claude-acp-background-tasks.mjs'
import type { AgentBackgroundTask } from '../shared/agent-background-task.ts'

export { BACKGROUND_TASKS_METHOD, SESSION_STATE_METHOD }

const PRELOAD_URL = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), 'claude-acp-background-tasks.mjs')).href
const MAX_TASKS = 50
const MAX_TEXT = 300

/** Adds the adapter preload once; the preload strips itself before the SDK starts the Claude CLI. */
export function withBackgroundTaskPreload(nodeOptions: string | undefined): string {
  const option = `--import=${PRELOAD_URL}`
  const rest = (nodeOptions ?? '').split(/\s+/).filter(value => value && value !== option)
  return [...rest, option].join(' ')
}

const text = (value: unknown) => typeof value === 'string' ? value.slice(0, MAX_TEXT) : ''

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

/** Replace semantics with stable start times for tasks that were already running. */
export function nextBackgroundTasks(previous: readonly AgentBackgroundTask[], reported: { id: string; kind: string; description: string }[], now: number): AgentBackgroundTask[] {
  return reported.map(task => ({ ...task, startedAt: previous.find(old => old.id === task.id)?.startedAt ?? now }))
}

/** SDK run state for one ACP session; `running` without a Mew prompt is a runtime-started follow-up turn. */
export function sessionStateNotification(params: Record<string, unknown>): { sessionId: string; state: 'running' | 'idle' } | null {
  if (typeof params.sessionId !== 'string' || !params.sessionId) return null
  return params.state === 'running' || params.state === 'idle' ? { sessionId: params.sessionId, state: params.state } : null
}
