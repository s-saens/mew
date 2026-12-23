// Opt-in Node client bridge for the shared Rust agent daemon (`native/agent-daemon`).
// Phase 1 keeps `server/agentHost.ts` as the production default (ADR 0288).
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import type { Socket } from 'node:net'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const ipcAuth = require('./platform/common/ipc-auth.cjs') as {
  connect: (endpoint: string, directory: string) => Promise<Socket>
}

export interface DaemonPoolSummary {
  poolKey: string
  runtime: string
  adapterPid: number
  activeSessions: number
  initialized: boolean
  alive: boolean
}

export interface DaemonSessionSummary {
  tabId: string
  poolKey: string
  runtime: string
  cwd: string
  sessionId: string | null
  state: 'cold' | 'active' | 'hibernated'
  busy: boolean
  pendingPermissions: number
  displayEvents: number
  lastActivityMs: number
}

export interface DaemonStatus {
  pid: number
  version: string
  pools: DaemonPoolSummary[]
  sessions: DaemonSessionSummary[]
}

export interface DaemonEventPush {
  type: 'event'
  tabId: string
  event: Record<string, unknown>
}

export interface OpenSessionOptions {
  tabId: string
  poolKey: string
  runtime: string
  cwd: string
  adapterCmd: string[]
  adapterEnv?: Record<string, string>
  sessionId?: string | null
}

export interface OpenSessionResult {
  tabId: string
  poolKey: string
  sessionId: string
  state: 'active'
  reusedPool: boolean
  adapterPid: number
}

export interface StartAgentDaemonOptions {
  binary?: string
  socketPath: string
  ipcDir: string
  idleHibernateMs?: number
  maxDisplayEvents?: number
}

const DEFAULT_BINARY_CANDIDATES = [
  path.resolve(import.meta.dirname, '../native/agent-daemon/target/release/mew-agent-daemon'),
  path.resolve(import.meta.dirname, '../native/agent-daemon/target/debug/mew-agent-daemon'),
]

export function findAgentDaemonBinary(): string | null {
  for (const candidate of DEFAULT_BINARY_CANDIDATES) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK)
      if (fs.statSync(candidate).isFile()) return candidate
    } catch { /* next */ }
  }
  return null
}

export function spawnAgentDaemon(options: StartAgentDaemonOptions): ChildProcess {
  const binary = options.binary ?? findAgentDaemonBinary()
  if (!binary) {
    throw new Error('mew-agent-daemon binary not found; build native/agent-daemon first')
  }
  const args = ['--socket', options.socketPath, '--ipc-dir', options.ipcDir]
  if (options.idleHibernateMs !== undefined) args.push('--idle-ms', String(options.idleHibernateMs))
  if (options.maxDisplayEvents !== undefined) args.push('--max-events', String(options.maxDisplayEvents))
  return spawn(binary, args, { stdio: ['ignore', 'ignore', 'pipe'] })
}

type PendingCall = {
  resolve: (value: unknown) => void
  reject: (err: Error) => void
}

export class AgentDaemonClient {
  private nextId = 1
  private buffer = ''
  private pending = new Map<number, PendingCall>()
  private listeners = new Set<(push: DaemonEventPush) => void>()
  private readonly socket: Socket
  private closed = false

  private constructor(socket: Socket) {
    this.socket = socket
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => this.handleData(chunk))
    socket.on('close', () => this.handleClose(new Error('agent daemon connection closed')))
    socket.on('error', (err) => this.handleClose(err))
    // `ipc-auth.cjs` pauses the socket after reading the handshake frame.
    socket.resume()
  }

  static async connect(socketPath: string, ipcDir: string, timeoutMs = 5_000): Promise<AgentDaemonClient> {
    const deadline = Date.now() + timeoutMs
    let lastError: unknown = new Error('agent daemon socket unavailable')
    while (Date.now() < deadline) {
      try {
        const socket = await ipcAuth.connect(socketPath, ipcDir)
        return new AgentDaemonClient(socket)
      } catch (err) {
        lastError = err
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
    }
    throw lastError
  }

  onEvent(listener: (push: DaemonEventPush) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private handleData(chunk: string) {
    this.buffer += chunk
    let nl = this.buffer.indexOf('\n')
    while (nl >= 0) {
      const line = this.buffer.slice(0, nl)
      this.buffer = this.buffer.slice(nl + 1)
      nl = this.buffer.indexOf('\n')
      if (!line.trim()) continue
      let msg: Record<string, unknown>
      try { msg = JSON.parse(line) as Record<string, unknown> } catch { continue }
      if (msg.type === 'event' && typeof msg.tabId === 'string') {
        for (const listener of this.listeners) listener(msg as unknown as DaemonEventPush)
        continue
      }
      if (typeof msg.id === 'number') {
        const entry = this.pending.get(msg.id)
        if (!entry) continue
        this.pending.delete(msg.id)
        if (msg.ok === true) entry.resolve(msg.result)
        else entry.reject(new Error(typeof msg.error === 'string' ? msg.error : 'daemon request failed'))
      }
    }
  }

  private handleClose(err: Error) {
    if (this.closed) return
    this.closed = true
    for (const [, entry] of this.pending) entry.reject(err)
    this.pending.clear()
  }

  request<T>(op: string, fields: Record<string, unknown> = {}): Promise<T> {
    if (this.closed) return Promise.reject(new Error('agent daemon client is closed'))
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
      })
      this.socket.write(`${JSON.stringify({ id, op, ...fields })}\n`)
    })
  }

  subscribe(tabIds?: string[]) {
    return this.request<{ subscribed: boolean }>('subscribe', tabIds ? { tabIds } : {})
  }

  status() {
    return this.request<DaemonStatus>('status')
  }

  listSessions() {
    return this.request<{ sessions: DaemonSessionSummary[] }>('list_sessions')
  }

  history(tabId: string, offset = 0, limit = 200) {
    return this.request<{ tabId: string; total: number; events: unknown[] }>('history', { tabId, offset, limit })
  }

  openSession(options: OpenSessionOptions) {
    return this.request<OpenSessionResult>('open_session', { ...options })
  }

  prompt(tabId: string, prompt: unknown[]) {
    return this.request<Record<string, unknown>>('prompt', { tabId, prompt })
  }

  cancel(tabId: string) {
    return this.request<{ cancelled: boolean }>('cancel', { tabId })
  }

  resolvePermission(tabId: string, handle: number, optionId: string | null) {
    return this.request<{ resolved: boolean }>('resolve_permission', { tabId, handle, optionId })
  }

  hibernateSession(tabId: string) {
    return this.request<{ hibernated: boolean; drainedPool: boolean }>('hibernate_session', { tabId })
  }

  closeSession(tabId: string) {
    return this.request<{ closed: boolean; drainedPool: boolean }>('close_session', { tabId })
  }

  shutdown() {
    return this.request<{ stopping: boolean }>('shutdown')
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.socket.destroy()
  }
}
