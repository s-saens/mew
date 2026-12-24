import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import type { TmuxManager } from '@mew/tmux-term/server'
import { stateDir } from './config.ts'
import { quotePowerShell } from '../packages/tmux-term/src/server/backends/psmux.ts'
import type { UpdateJob } from '../shared/updates.ts'
import type { SpawnSpec } from './agentRuntimes.ts'

export type StoredUpdateQueue = {
  lane?: string
  job: UpdateJob
  startedAt: number
  workerPid: number | null
  selected: { id: string; label: string; category: 'agent' | 'system' | 'dependency'; command: SpawnSpec }[]
  sessions: Record<string, string>
}

const legacyQueueFile = () => path.join(stateDir(), 'dependency-update-job.json')
const laneQueuesDir = () => path.join(stateDir(), 'dependency-update-jobs')
const queueHash = (value: string) => crypto.createHash('sha256').update(value).digest('hex').slice(0, 16)
const queueFile = (lane?: string) => lane ? path.join(laneQueuesDir(), `${queueHash(lane)}.json`) : legacyQueueFile()
const quoteShell = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'"

// A reconnect can arrive between the approved shutdown and the worker recording its queue.
const preparingRuntimes = new Set<string>()

export function setPreparingRuntimeUpdate(runtime: string | null): void {
  if (runtime === null) preparingRuntimes.clear()
  else preparingRuntimes.add(runtime)
}

export function addPreparingRuntimeUpdates(runtimes: Iterable<string>): void {
  for (const runtime of runtimes) preparingRuntimes.add(runtime)
}

export function removePreparingRuntimeUpdates(runtimes: Iterable<string>): void {
  for (const runtime of runtimes) preparingRuntimes.delete(runtime)
}

export function assertRuntimeCanStart(runtime: string): void {
  if (
    preparingRuntimes.has(runtime)
    || readAllUpdateQueues().some(queue => queue.job.running && queue.selected.some(row => row.category === 'agent' && row.id.split(':')[1] === runtime))
  ) {
    throw new Error('에이전트 업데이트가 끝난 뒤 다시 연결해 주세요.')
  }
}

export function updateSessionName(ids: string[], lane?: string): string {
  if (ids.length === 1) return `mewcmd-update-${queueHash(ids[0])}`
  if (!lane || lane === 'system') return 'mewcmd-updates-system'
  return `mewcmd-update-${queueHash(lane)}`
}

export function updateWorkerCommand(file: string, lane?: string): string {
  const quote = process.platform === 'win32' ? quotePowerShell : quoteShell
  const suffix = lane ? ` ${quote(lane)}` : ''
  return `${process.platform === 'win32' ? '& ' : ''}${quote(process.execPath)} ${quote(file)}${suffix}`
}

export function updateWorkerAlive(pid: number | null | undefined): boolean {
  if (!pid || !Number.isSafeInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return true } catch { return false }
}

function writeQueueAt(file: string, queue: StoredUpdateQueue): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const temporary = `${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`
  fs.writeFileSync(temporary, `${JSON.stringify(queue)}\n`, { encoding: 'utf-8', mode: 0o600 })
  fs.renameSync(temporary, file)
}

export function writeUpdateQueue(queue: StoredUpdateQueue, lane = queue.lane): void {
  const stored = lane && queue.lane !== lane ? { ...queue, lane } : queue
  writeQueueAt(queueFile(lane), stored)
}

function readQueueAt(file: string): StoredUpdateQueue | null {
  try {
    const queue = JSON.parse(fs.readFileSync(file, 'utf8')) as StoredUpdateQueue
    if (!queue.job || !Array.isArray(queue.job.items) || !Array.isArray(queue.selected) || typeof queue.startedAt !== 'number' || !queue.sessions || typeof queue.sessions !== 'object') return null
    if (queue.job.running && !(queue.workerPid ? updateWorkerAlive(queue.workerPid) : Date.now() - queue.startedAt < 30_000)) {
      queue.job.running = false
      for (const entry of queue.job.items) {
        if (entry.state !== 'running' && entry.state !== 'queued') continue
        entry.state = 'failed'
        entry.error = '업데이트 작업이 중단되었습니다. 세션 출력을 확인한 뒤 다시 시도해 주세요.'
      }
      writeQueueAt(file, queue)
    }
    return queue
  } catch { return null }
}

export function readUpdateQueue(lane?: string): StoredUpdateQueue | null {
  return readQueueAt(queueFile(lane))
}

export function readAllUpdateQueues(): StoredUpdateQueue[] {
  const queues: StoredUpdateQueue[] = []
  const legacy = readQueueAt(legacyQueueFile())
  if (legacy) queues.push(legacy)
  try {
    for (const name of fs.readdirSync(laneQueuesDir())) {
      if (!name.endsWith('.json')) continue
      const queue = readQueueAt(path.join(laneQueuesDir(), name))
      if (queue) queues.push(queue)
    }
  } catch { /* No per-lane update jobs yet. */ }
  return queues.toSorted((a, b) => a.startedAt - b.startedAt)
}

export function mergeUpdateQueues(queues: StoredUpdateQueue[]): { job: UpdateJob; sessions: Record<string, string> } {
  const itemsById = new Map<string, UpdateJob['items'][number]>()
  const sessions: Record<string, string> = {}
  let running = false
  for (const queue of queues) {
    if (queue.job.running) running = true
    Object.assign(sessions, queue.sessions)
    for (const entry of queue.job.items) itemsById.set(entry.id, entry)
  }
  return { job: { running, items: [...itemsById.values()] }, sessions }
}

export async function replaceUpdateSession(manager: Pick<TmuxManager, 'list' | 'kill' | 'startCommand'>, session: string, command: string, cwd: string): Promise<void> {
  if ((await manager.list()).some(row => row.name === session)) await manager.kill(session)
  await manager.startCommand(session, command, cwd)
}
