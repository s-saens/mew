import { mergeSessionSearchResults, type SessionSearchResult } from '../shared/agent-session-search.ts'
import { Worker } from 'node:worker_threads'
import { workload, type HistorySample } from './workload-profile.ts'
import { agentSettingsAccount } from './agent-account-settings.ts'

type SearchResult = { sessions: SessionSearchResult[]; error?: string }
let worker: Worker | null = null
let sequence = 0
let idleTimer: NodeJS.Timeout | undefined
/** The worker holds its own module graph (about 66 MB on Node 24); searches come in bursts. */
const IDLE_MS = 60_000
const pending = new Map<number, { resolve: (result: SearchResult) => void; reject: (error: Error) => void }>()

function searchWorker(): Worker {
  if (worker) return worker
  const current = new Worker(new URL('./agent-session-search-worker.ts', import.meta.url))
  worker = current
  current.on('message', (message: { id: number; result: SearchResult; sample?: HistorySample }) => {
    const request = pending.get(message.id)
    if (!request) return
    const sample = message.sample
    if (workload && sample) {
      const history = workload.history
      history.requests++
      history.startupWaitMs += sample.startupWaitMs
      history.dispatchMs += sample.dispatchMs
      history.queueMs += sample.queueMs
      history.workMs += sample.workMs
      history.replyMs += performance.now() - sample.finished
      history.added += sample.added
      history.changed += sample.changed
      history.removed += sample.removed
    }
    pending.delete(message.id)
    request.resolve(message.result)
    if (!pending.size) idle(current)
  })
  const failed = (error: Error) => {
    if (worker !== current) return
    worker = null
    for (const request of pending.values()) request.reject(error)
    pending.clear()
  }
  current.on('error', failed)
  current.on('exit', () => failed(new Error('대화 검색 작업이 종료되었습니다')))
  return current
}

function idle(current: Worker): void {
  current.unref()
  clearTimeout(idleTimer)
  idleTimer = setTimeout(() => {
    if (worker !== current || pending.size) return
    worker = null
    void current.terminate()
  }, IDLE_MS)
  idleTimer.unref()
}

export const sessionSearchWorkerRunning = (): boolean => worker !== null

function searchIndex(runtime: string, cwd: string, query: string, localOnly = false): Promise<SearchResult> {
  const current = searchWorker(), id = ++sequence
  clearTimeout(idleTimer)
  current.ref()
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    try { current.postMessage({ id, runtime, cwd, query, localOnly, account: agentSettingsAccount(), sent: workload && performance.now() }) }
    catch (error) {
      pending.delete(id)
      if (!pending.size) idle(current)
      reject(error)
    }
  })
}

export async function closeSessionSearchWorker(): Promise<void> {
  const current = worker
  worker = null
  clearTimeout(idleTimer)
  for (const request of pending.values()) request.reject(new Error('대화 검색 작업이 종료되었습니다'))
  pending.clear()
  await current?.terminate()
}

export async function searchSessionHistory(
  runtime: string,
  cwd: string,
  query: string,
  listSessions: () => Promise<SessionSearchResult[]>,
  onPartial?: (result: SearchResult) => void,
): Promise<SearchResult> {
  const sources: PromiseSettledResult<SearchResult>[] = []
  let completed = 0
  const merged = (): SearchResult => ({
    sessions: mergeSessionSearchResults(sources.flatMap(source => source.status === 'fulfilled' ? source.value.sessions : []), query),
    ...(sources.some(source => source.status === 'rejected' || !!source.value.error) ? { error: '일부 대화를 검색하지 못했습니다' } : {}),
  })
  await Promise.all([
    searchIndex(runtime, cwd, query),
    Promise.resolve().then(listSessions).then(sessions => ({ sessions: sessions.map(session => ({ ...session, runtime })) } as SearchResult)),
  ].map(async (source, index) => {
    try { sources[index] = { status: 'fulfilled', value: await source } }
    catch (reason) { sources[index] = { status: 'rejected', reason } }
    if (++completed === 1) onPartial?.(merged())
  }))
  return merged()
}

/** Warm the saved metadata list without provider listing or original-history indexing. */
export function searchLocalSessionHistory(runtime: string, cwd: string, query = ''): Promise<SearchResult> {
  return searchIndex(runtime, cwd, query, true)
}
