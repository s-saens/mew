import fs from 'node:fs'
import { spawn, type ChildProcess } from 'node:child_process'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'

const BINARY = fileURLToPath(
  new URL(
    process.platform === 'win32'
      ? '../native/search-indexer/mew-search-indexer.exe'
      : '../native/search-indexer/mew-search-indexer',
    import.meta.url,
  ),
)

const IDLE_MS = 30_000

export interface RustIndexStats {
  reads: number
  added: number
  changed: number
  removed: number
  statMs: number
  readMs: number
  writeMs: number
}

interface PendingReq {
  resolve: (stats: RustIndexStats | undefined) => void
  reject: (err: Error) => void
}

interface HelperInstance {
  proc: ChildProcess
  ready: Promise<void>
  pending: Map<number, PendingReq>
  closed: boolean
}

let active: HelperInstance | null = null
let nextId = 1
let idleTimer: NodeJS.Timeout | undefined

export function rustSearchIndexerAvailable(): boolean {
  return process.env.MEW_SEARCH_INDEX_RUST === '1' && fs.existsSync(BINARY)
}

function scheduleIdle(): void {
  clearTimeout(idleTimer)
  if (!active || active.pending.size > 0) return
  active.proc.unref()
  idleTimer = setTimeout(() => {
    if (active && active.pending.size === 0) closeRustSearchIndexer()
  }, IDLE_MS)
  idleTimer.unref()
}

function ensureHelper(): Promise<HelperInstance> {
  if (active && !active.closed) {
    clearTimeout(idleTimer)
    active.proc.ref()
    return active.ready.then(() => active!)
  }
  const proc = spawn(BINARY, [], { stdio: ['pipe', 'pipe', 'ignore'] })
  const rl = readline.createInterface({ input: proc.stdout! })

  let resolveReady!: () => void
  let rejectReady!: (err: Error) => void
  const ready = new Promise<void>((res, rej) => {
    resolveReady = res
    rejectReady = rej
  })
  const inst: HelperInstance = { proc, ready, pending: new Map(), closed: false }
  active = inst
  let isReady = false

  rl.on('line', (line) => {
    let msg: { type?: string; version?: string; id?: number; ok?: boolean; stats?: RustIndexStats; error?: string }
    try {
      msg = JSON.parse(line)
    } catch {
      return
    }
    if (!isReady) {
      if (msg.type === 'ready' && msg.version === 'mew-search-indexer-v1') {
        isReady = true
        resolveReady()
      } else {
        rejectReady(new Error('Unexpected search-indexer handshake'))
      }
      return
    }
    if (typeof msg.id !== 'number') return
    const req = inst.pending.get(msg.id)
    if (!req) return
    inst.pending.delete(msg.id)
    if (msg.ok) req.resolve(msg.stats)
    else req.reject(new Error(msg.error || 'Rust search indexer request failed'))
    if (active === inst && inst.pending.size === 0) scheduleIdle()
  })

  const fail = (err: Error) => {
    inst.closed = true
    rl.close()
    if (active === inst) active = null
    if (!isReady) rejectReady(err)
    for (const req of inst.pending.values()) req.reject(err)
    inst.pending.clear()
  }
  proc.once('error', fail)
  proc.once('exit', () => fail(new Error('Rust search indexer exited')))

  return ready.then(() => inst)
}

async function sendRequest(payload: Record<string, unknown>): Promise<RustIndexStats | undefined> {
  const inst = await ensureHelper()
  const id = nextId++
  return new Promise((resolve, reject) => {
    inst.pending.set(id, { resolve, reject })
    try {
      inst.proc.stdin!.write(`${JSON.stringify({ ...payload, id })}\n`)
    } catch (err) {
      inst.pending.delete(id)
      if (active === inst && inst.pending.size === 0) scheduleIdle()
      reject(err as Error)
    }
  })
}

export function rustIndexFiles(params: {
  dbPath: string
  project: string
  scope: string
  projectRoot: string
  paths: string[]
  removeMissing: boolean
  removedPaths?: string[]
}): Promise<RustIndexStats | undefined> {
  return sendRequest({
    op: 'index',
    dbPath: params.dbPath,
    project: params.project,
    scope: params.scope,
    projectRoot: params.projectRoot,
    paths: params.paths,
    removeMissing: params.removeMissing,
    removedPaths: params.removedPaths ?? [],
  })
}

export function rustRemovePrefix(dbPath: string, project: string, prefixes: string[]): Promise<RustIndexStats | undefined> {
  return sendRequest({ op: 'remove_prefix', dbPath, project, prefixes })
}

export function closeRustSearchIndexer(): void {
  clearTimeout(idleTimer)
  const inst = active
  active = null
  if (!inst) return
  inst.closed = true
  try { inst.proc.stdin?.end() } catch { /* ignore */ }
  try { inst.proc.kill() } catch { /* ignore */ }
  for (const req of inst.pending.values()) req.reject(new Error('Rust search indexer closed'))
  inst.pending.clear()
}
