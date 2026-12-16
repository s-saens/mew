/** A runtime background task (background shell command, async subagent, monitor) still running in an agent session. */
export type AgentBackgroundTask = {
  id: string
  description: string
  /** Runtime task type such as `local_bash`, `local_agent`, `monitor`, `execute`, or `subagent`. */
  kind: string
  startedAt: number
  /** Latest progress summary or status note reported for this task. */
  progress?: string
  /** Most recent tool name running inside this task or subagent. */
  lastTool?: string
  /** Cumulative tool invocations reported for this task. */
  toolUses?: number
  /** Authoritative runtime task registry (`runtime`) or ACP tool-call tracking (`tool`). */
  source?: 'runtime' | 'tool'
}
