// Shared file store for one-time agent-tab scheduled prompts. The server owns the timer;
// agent host processes read it to gate their queues and add usage-limit continuations.
import crypto from 'node:crypto'
import path from 'node:path'
import { DATA_DIR, readJsonFile, writeFileAtomic } from './dataDir.ts'
import { isAgentExecutionOptions, type AgentExecutionOptions } from '../shared/agent-execution-options.ts'
import type { AgentReplyReference } from '../shared/agent-reply.ts'

const FILE = path.join(DATA_DIR, 'agent-scheduled-prompts.json')

export type AgentScheduledPrompt = { slotLease?: string; account?: string | null; id: string; runtime: string; tab: string; cwd: string; sessionId: string; text: string; skills: string[]; execution?: AgentExecutionOptions; disableMewInstructions?: boolean; reply?: AgentReplyReference; at: string; createdAt: string }
export class AgentScheduledPromptError extends Error {}

export function readScheduledPrompts(): AgentScheduledPrompt[] {
  const saved = readJsonFile<unknown>(FILE)
  if (saved === null) return []
  if (!Array.isArray(saved)) throw new AgentScheduledPromptError('예약 전송 목록 형식이 올바르지 않습니다')
  return saved.filter((item): item is AgentScheduledPrompt => {
    const job = item as Partial<AgentScheduledPrompt>
    return typeof job?.id === 'string' && typeof job.runtime === 'string' && typeof job.tab === 'string' && typeof job.cwd === 'string'
      && typeof job.sessionId === 'string' && typeof job.text === 'string' && Array.isArray(job.skills) && typeof job.at === 'string' && typeof job.createdAt === 'string'
      && (job.execution === undefined || isAgentExecutionOptions(job.execution))
  })
}

// ponytail: read-modify-write across the server and host processes without a lock; writers touch
// different jobs and the window is a few milliseconds. Add a lock file if lost updates show up.
export function writeScheduledPrompts(jobs: AgentScheduledPrompt[]) { writeFileAtomic(FILE, JSON.stringify(jobs, null, 2)) }

type Scope = { runtime: string; tab: string; cwd: string; account: string | null }

/** Pending jobs of one agent tab, oldest send time first. */
export function scheduledPromptsForTab(scope: Scope): AgentScheduledPrompt[] {
  return readScheduledPrompts()
    .filter(job => (job.account === undefined || job.account === scope.account) && job.runtime === scope.runtime && job.tab === scope.tab && job.cwd === scope.cwd)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
}

/** Adds a job without arming a timer; the server's polling timer picks it up. */
export function addScheduledPrompt(job: Omit<AgentScheduledPrompt, 'id' | 'createdAt'>): AgentScheduledPrompt {
  const saved = { ...job, id: crypto.randomUUID(), createdAt: new Date().toISOString() }
  writeScheduledPrompts([...readScheduledPrompts(), saved])
  return saved
}

export function removeScheduledPrompt(id: string): boolean {
  const jobs = readScheduledPrompts()
  const keep = jobs.filter(job => job.id !== id)
  if (keep.length === jobs.length) return false
  writeScheduledPrompts(keep)
  return true
}
