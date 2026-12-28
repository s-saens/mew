import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'
import { mergeSessionSearchResults, type SessionSearchResult } from '../shared/agent-session-search.ts'
import { Worker } from 'node:worker_threads'
import { workload, type HistorySample } from './workload-profile.ts'
import { agentSettingsAccount, runWithAgentAccount } from './agent-account-settings.ts'
import { resolvedSpec } from './agentRuntimes.ts'
import { deletedAgentSessionKeys } from './agentTranscript.ts'
import { DATA_DIR } from './dataDir.ts'

type SearchResult = { sessions: SessionSearchResult[]; error?: string }
type IndexSearchResult = SearchResult & { superseded?: string[] }

const NATIVE_HISTORY_BIN = fileURLToPath(
  new URL(
    process.platform === 'win32'
      ? '../native/history-search/mew-history-search.exe'
      : '../native/history-search/mew-history-search',
    import.meta.url,
  ),
)

export function historySearchBackend(): 'rust' | 'worker' {
  return process.env.MEW_HISTORY_SEARCH_RUST === '1' && fs.existsSync(NATIVE_HISTORY_BIN) ? 'rust' : 'worker'
}

interface RustHelperInstance {
  proc: ChildProcess
  ready: Promise<void>
  pending: Map<number, { resolve: (result: IndexSearchResult) => void; reject: (error: Error) => void }>
  closed: boolean
}

let worker: Worker | null = null
let rustHelper: RustHelperInstance | null = null
let sequence = 0
let idleTimer: NodeJS.Timeout | undefined
/** The worker holds its own module graph (about 66 MB on Node 24); searches come in bursts. */
const IDLE_MS = 60_000
const pending = new Map<number, { resolve: (result: IndexSearchResult) => void; reject: (error: Error) => void }>()

function resolveRuntimeHome(runtime: string): string | undefined {
  if (runtime !== 'codex' && runtime !== 'claude') return undefined
  const key = runtime === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR'
  return runWithAgentAccount(agentSettingsAccount(), () =>
    path.resolve(resolvedSpec(runtime)?.env?.[key] || process.env[key] || path.join(os.homedir(), runtime === 'codex' ? '.codex' : '.claude')),
  )
}

function scheduleRustIdle(inst: RustHelperInstance): void {
  inst.proc.unref()
  clearTimeout(idleTimer)
  idleTimer = setTimeout(() => {
    if (rustHelper !== inst || inst.pending.size) return
    rustHelper = null
    inst.closed = true
    try { inst.proc.stdin?.end() } catch { /* ignore */ }
    try { inst.proc.kill() } catch { /* ignore */ }
  }, IDLE_MS)
  idleTimer.unref()
}

function ensureRustHelper(): Promise<RustHelperInstance> {
  if (rustHelper && !rustHelper.closed) {
    clearTimeout(idleTimer)
    rustHelper.proc.ref()
    return rustHelper.ready.then(() => rustHelper!)
  }
  const proc = spawn(NATIVE_HISTORY_BIN, [], { stdio: ['pipe', 'pipe', 'ignore'] })
  const rl = readline.createInterface({ input: proc.stdout! })
  let resolveReady!: () => void
  let rejectReady!: (err: Error) => void
  const ready = new Promise<void>((res, rej) => {
    resolveReady = res
    rejectReady = rej
  })
  const inst: RustHelperInstance = { proc, ready, pending: new Map(), closed: false }
  rustHelper = inst
  let isReady = false

  rl.on('line', (line) => {
    let msg: { type?: string; version?: string; id?: number; result?: IndexSearchResult; sample?: { workMs?: number; added?: number; changed?: number; removed?: number } }
    try {
      msg = JSON.parse(line)
    } catch {
      return
    }
    if (!isReady) {
      if (msg.type === 'ready' && msg.version === 'mew-history-search-v1') {
        isReady = true
        resolveReady()
      } else {
        rejectReady(new Error('Unexpected history-search handshake'))
      }
      return
    }
    if (typeof msg.id !== 'number' || !msg.result) return
    const req = inst.pending.get(msg.id)
    if (!req) return
    if (workload && msg.sample) {
      const history = workload.history
      history.requests++
      history.workMs += msg.sample.workMs ?? 0
      history.added += msg.sample.added ?? 0
      history.changed += msg.sample.changed ?? 0
      history.removed += msg.sample.removed ?? 0
    }
    inst.pending.delete(msg.id)
    req.resolve(msg.result)
    if (rustHelper === inst && !inst.pending.size) scheduleRustIdle(inst)
  })

  const failed = (error: Error) => {
    inst.closed = true
    rl.close()
    if (rustHelper === inst) rustHelper = null
    if (!isReady) rejectReady(error)
    for (const req of inst.pending.values()) req.reject(error)
    inst.pending.clear()
  }
  proc.once('error', failed)
  proc.once('exit', () => failed(new Error('대화 검색 작업이 종료되었습니다')))
  return ready.then(() => inst)
}

function searchWorker(): Worker {
  if (worker) return worker
  const current = new Worker(new URL('./agent-session-search-worker.ts', import.meta.url))
  worker = current
  current.on('message', (message: { id: number; result: IndexSearchResult; sample?: HistorySample }) => {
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

export const sessionSearchWorkerRunning = (): boolean => worker !== null || rustHelper !== null

async function searchIndexRust(runtime: string, cwd: string, query: string, localOnly = false): Promise<IndexSearchResult> {
  const inst = await ensureRustHelper()
  const id = ++sequence
  const runtimeHome = resolveRuntimeHome(runtime)
  return new Promise((resolve, reject) => {
    inst.pending.set(id, { resolve, reject })
    try {
      inst.proc.stdin!.write(`${JSON.stringify({ id, dataDir: DATA_DIR, runtime, runtimeHome, cwd, query, localOnly })}\n`)
    } catch (error) {
      inst.pending.delete(id)
      if (rustHelper === inst && !inst.pending.size) scheduleRustIdle(inst)
      reject(error as Error)
    }
  })
}

function searchIndex(runtime: string, cwd: string, query: string, localOnly = false): Promise<IndexSearchResult> {
  if (historySearchBackend() === 'rust') {
    return searchIndexRust(runtime, cwd, query, localOnly)
  }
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
  const inst = rustHelper
  rustHelper = null
  clearTimeout(idleTimer)
  for (const request of pending.values()) request.reject(new Error('대화 검색 작업이 종료되었습니다'))
  pending.clear()
  if (inst) {
    inst.closed = true
    for (const req of inst.pending.values()) req.reject(new Error('대화 검색 작업이 종료되었습니다'))
    inst.pending.clear()
    try { inst.proc.stdin?.end() } catch { /* ignore */ }
    try { inst.proc.kill() } catch { /* ignore */ }
  }
  await current?.terminate()
}

export async function searchSessionHistory(
  runtime: string,
  cwd: string,
  query: string,
  listSessions: () => Promise<SessionSearchResult[]>,
  onPartial?: (result: SearchResult) => void,
): Promise<SearchResult> {
  const sources: [PromiseSettledResult<IndexSearchResult> | undefined, PromiseSettledResult<SearchResult> | undefined] = [undefined, undefined]
  let completed = 0
  const filterDeleted = (sessions: SessionSearchResult[]): SessionSearchResult[] => {
    const deleted = deletedAgentSessionKeys(cwd)
    if (!deleted.size) return sessions
    return sessions.filter(session => !deleted.has(JSON.stringify([session.runtime ?? runtime, session.sessionId])))
  }
  const merged = (): SearchResult => {
    const index = sources[0]?.status === 'fulfilled' ? sources[0].value : null
    const provider = sources[1]?.status === 'fulfilled' ? sources[1].value : null
    const superseded = index?.superseded?.length ? new Set(index.superseded) : null
    const providerSessions = provider
      ? (superseded ? provider.sessions.filter(session => !superseded.has(session.sessionId)) : provider.sessions)
      : []
    const settled = sources.filter((source): source is PromiseSettledResult<SearchResult> => source !== undefined)
    return {
      sessions: filterDeleted(mergeSessionSearchResults([...(index?.sessions ?? []), ...providerSessions], query)),
      ...(settled.some(source => source.status === 'rejected' || !!source.value.error) ? { error: '일부 대화를 검색하지 못했습니다' } : {}),
    }
  }
  await Promise.all([
    searchIndex(runtime, cwd, query).then(
      value => { sources[0] = { status: 'fulfilled', value } },
      reason => { sources[0] = { status: 'rejected', reason } },
    ).finally(() => { if (++completed === 1) onPartial?.(merged()) }),
    Promise.resolve().then(listSessions).then(
      sessions => { sources[1] = { status: 'fulfilled', value: { sessions: sessions.map(session => ({ ...session, runtime })) } } },
      reason => { sources[1] = { status: 'rejected', reason } },
    ).finally(() => { if (++completed === 1) onPartial?.(merged()) }),
  ])
  return merged()
}

/** Warm the saved metadata list without provider listing or original-history indexing. */
export async function searchLocalSessionHistory(runtime: string, cwd: string, query = ''): Promise<SearchResult> {
  const { sessions, error } = await searchIndex(runtime, cwd, query, true)
  const deleted = deletedAgentSessionKeys(cwd)
  const visible = deleted.size
    ? sessions.filter(session => !deleted.has(JSON.stringify([session.runtime ?? runtime, session.sessionId])))
    : sessions
  return error ? { sessions: visible, error } : { sessions: visible }
}
