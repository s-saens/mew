// Preloaded into the bundled Claude ACP adapter with `NODE_OPTIONS=--import`.
// The adapter keeps the SDK's background-task set and session run state internal, so this tap forwards
// them to Mew as ACP extension notifications. Unknown adapter shapes degrade to no reporting, never to a failed launch.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const BACKGROUND_TASKS_METHOD = '_mew/background_tasks'
export const SESSION_STATE_METHOD = '_mew/session_state'
const TAPPED = Symbol.for('mew.backgroundTaskTap')

/** SDK `background_tasks_changed` carries the complete live set (replace semantics). */
export function backgroundTasksFromMessage(message) {
  if (message?.type !== 'system' || message.subtype !== 'background_tasks_changed' || !Array.isArray(message.tasks)) return null
  return message.tasks
    .filter(task => typeof task?.task_id === 'string' && task.task_id)
    .map(task => ({
      id: task.task_id,
      kind: typeof task.task_type === 'string' ? task.task_type : 'task',
      description: typeof task.description === 'string' ? task.description : '',
    }))
}

/** Maps the SDK messages Mew needs onto extension notifications; everything else stays adapter-internal. */
export function notificationFromMessage(message) {
  const tasks = backgroundTasksFromMessage(message)
  if (tasks) return { method: BACKGROUND_TASKS_METHOD, params: { tasks } }
  // `running` without a client prompt is the SDK waking itself, e.g. for a finished background task.
  if (message?.type === 'system' && message.subtype === 'session_state_changed' && typeof message.state === 'string') {
    return { method: SESSION_STATE_METHOD, params: { state: message.state } }
  }
  return null
}

export function tapQuery(query, report) {
  const next = query.next.bind(query)
  query.next = async (...args) => {
    const result = await next(...args)
    try {
      const notification = result.done ? null : notificationFromMessage(result.value)
      if (notification) report(notification)
    } catch { /* reporting must never break the adapter's consumer */ }
    return result
  }
}

/** Wraps the per-session consumer start, the single point where the adapter begins draining `session.query`. */
export function installBackgroundTaskTap(Agent) {
  const proto = Agent?.prototype
  if (typeof proto?.ensureConsumer !== 'function') return false
  const ensureConsumer = proto.ensureConsumer
  proto.ensureConsumer = function (session, sessionId) {
    if (!session?.consumer && session?.query && !session[TAPPED]) {
      session[TAPPED] = true
      tapQuery(session.query, ({ method, params }) => {
        Promise.resolve(this.client?.extNotification?.(method, { sessionId, ...params })).catch(() => {})
      })
    }
    return ensureConsumer.call(this, session, sessionId)
  }
  return true
}

/** Removes this preload from NODE_OPTIONS so the SDK's Claude CLI child does not inherit it. */
export function withoutPreload(nodeOptions, url) {
  return (nodeOptions ?? '').split(/\s+/).filter(option => option && option !== `--import=${url}`).join(' ')
}

function adapterModule(argv) {
  if (!argv[1] || argv.includes('--cli')) return null
  let entry
  try { entry = fs.realpathSync(argv[1]) } catch { return null }
  const dir = path.dirname(entry)
  if (path.basename(entry) !== 'index.js' || path.basename(path.dirname(dir)) !== 'claude-agent-acp') return null
  const module = path.join(dir, 'acp-agent.js')
  return fs.existsSync(module) ? pathToFileURL(module).href : null
}

const self = import.meta.url
if (process.env.NODE_OPTIONS?.includes(self)) {
  const rest = withoutPreload(process.env.NODE_OPTIONS, self)
  if (rest) process.env.NODE_OPTIONS = rest
  else delete process.env.NODE_OPTIONS
  const module = adapterModule(process.argv)
  if (module) {
    try {
      // Same URL as the adapter entry's static import, so this patches the instance it will use.
      if (!installBackgroundTaskTap((await import(module)).ClaudeAcpAgent)) {
        console.error('[mew:background-tasks] adapter shape changed; background task reporting is off')
      }
    } catch (err) {
      console.error('[mew:background-tasks] tap failed:', err)
    }
  }
}
