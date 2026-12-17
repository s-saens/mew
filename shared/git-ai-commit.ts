import type { ToolDisplayMeta } from './agent-display.ts'

export type GitAiCommitState = 'starting' | 'running' | 'review' | 'committing' | 'completed' | 'failed' | 'cancelled'
export interface GitCommitGroup { title: string; description: string; files: string[]; summary?: string }
export interface GitCommitPlan { commits: GitCommitGroup[]; skipped: { file: string; reason: string }[] }
export interface GitCommitResult extends GitCommitGroup { hash: string }

export interface GitAiCommitPlanEntry {
  content: string
  status: 'pending' | 'in_progress' | 'completed'
  priority?: string
}

export type GitAiCommitEvent =
  | {
      type: 'update'
      update:
        | { sessionUpdate: 'agent_message_chunk' | 'agent_thought_chunk'; messageId?: string; content: { type: 'text'; text: string } }
        | { sessionUpdate: 'tool_call'; toolCallId: string; title: string; status?: string; kind?: string; display?: ToolDisplayMeta }
        | { sessionUpdate: 'tool_call_update'; toolCallId: string; title?: string | null; status?: string | null; kind?: string | null; display?: ToolDisplayMeta }
        | { sessionUpdate: 'plan'; entries: GitAiCommitPlanEntry[] }
    }
  | { type: 'turn_end'; stopReason: string; durationMs?: number; endedAt?: number }

export interface GitAiCommitJob {
  mode?: 'commit'
  runtime?: string
  phase?: string
  files?: string[]
  id: string
  agentName: string
  state: GitAiCommitState
  startedAt: number
  finishedAt?: number
  output: string
  events?: GitAiCommitEvent[]
  plan?: GitCommitPlan
  execution?: boolean
  result?: { commits: GitCommitResult[]; skipped: GitCommitPlan['skipped'] }
  error?: string
  truncated: boolean
}

export function gitAiCommitActive(job: GitAiCommitJob | null): boolean {
  return job?.state === 'starting' || job?.state === 'running' || job?.state === 'committing'
}
