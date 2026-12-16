import type { AgentChoice } from './agent-choice.ts'

export const AGENT_TASKS = ['assistant', 'gitCommit', 'schedule', 'projectCreation'] as const
export type AgentTask = typeof AGENT_TASKS[number]
export type AgentTaskBindings = Partial<Record<AgentTask, AgentChoice>>

export function normalizeTaskBindings(input: unknown, normalize: (value: unknown) => AgentChoice): AgentTaskBindings {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid agent task bindings')
  const source = input as Record<string, unknown>
  const result: AgentTaskBindings = {}
  for (const key of Object.keys(source)) {
    if (!AGENT_TASKS.includes(key as AgentTask)) throw new Error('Unknown agent task')
    if (source[key] === '' || source[key] === null) continue
    result[key as AgentTask] = normalize(source[key])
  }
  return result
}
