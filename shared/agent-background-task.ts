/** A runtime background task (background shell command, async subagent, monitor) still running in an agent session. */
export type AgentBackgroundTask = {
  id: string
  description: string
  /** Runtime task type such as `local_bash`, `local_agent`, or `monitor`. */
  kind: string
  startedAt: number
}
