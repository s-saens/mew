import { WebSocketServer, WebSocket } from 'ws'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import type { HttpServer } from 'vite'
import { randomUUID } from 'node:crypto'
import { fileAccess, unrestrictedFiles, accessChanges } from './access-policy.ts'
import { resolveAuth, type RequestAuth } from './reqAuth.ts'
import { getUser } from './auth.ts'
import type { ActiveMewSession } from '../shared/active-sessions.ts'
import { SESSION_ACTIVITY_MAX_AGE_MS, validRunningAgentCount } from '../shared/active-sessions.ts'
import { recordPresence, endPresence } from './presence-history.ts'
import { webSocketOriginAllowed } from './websocket-origin.ts'
import { runAccountWorkspace } from './account-workspace.ts'
import { resolveWorkspaceScope, runRequestWorkspace, WorkspaceScopeError } from './workspace-scope.ts'
import { pathsForWorkspace, workspaceContext, workspacePaths, type WorkspacePaths } from './paths.ts'
import type { WorkspaceScope } from '../shared/workspace-scope.ts'

const WS_PATH = '/api/presence'
const FALLBACK_COLOR = '#737373' // 색을 아직 안 보낸(구버전) 클라이언트용 회색 — 정상 경로에서는 나오지 않음

const wss = new WebSocketServer({ noServer: true })
// 연결(세션)마다 "지금 포커스 중인 문서 경로 하나"(열어만 둔 탭은 안 셈)와, 사이드바·탭의 점을
// 커서 색과 일치시키기 위한 색상 하나, 그리고 이 연결이 어떤 권한으로 접속했는지(auth)를 들고 있다.
// participants 전송은 auth별로 필터링되므로 게스트는 자신이 볼 수 있는 경로의 참가자만 받는다.
const clientState = new Map<WebSocket, {
  path: string | null; color: string; auth: RequestAuth
  session: ActiveMewSession; focused: boolean; observedAt: number; alive: boolean; getAuth: () => RequestAuth
  scope: WorkspacePaths; explicitConnection: boolean
  subscriptions: WorkspacePaths[]
}>()
type ClientState = NonNullable<ReturnType<typeof clientState.get>>

function inClientWorkspace<T>(state: ClientState, action: () => T): T {
  return state.scope.explicit ? workspaceContext.run(state.scope, action) : runAccountWorkspace(state.auth.email, action)
}

function clientRoot(state: ClientState): string { return inClientWorkspace(state, () => workspacePaths.root) }

function currentPresenceScope(scope: WorkspacePaths, auth: RequestAuth): WorkspacePaths | undefined {
  if (scope.account !== auth.email) return undefined
  if (!scope.explicit) return scope
  try {
    const current = resolveWorkspaceScope(auth, { workspacePath: scope.root, projectPath: scope.projectPath ?? scope.root })
    return current.root === scope.root && current.projectPath === scope.projectPath ? current : undefined
  } catch { return undefined }
}

function subscribedScope(state: ClientState, root: string): WorkspacePaths | undefined {
  const scope = state.subscriptions.find(scope => scope.root === root)
    ?? (clientRoot(state) === root ? state.scope.explicit ? state.scope : pathsForWorkspace(root, state.auth.email) : undefined)
  return scope && currentPresenceScope(scope, state.getAuth())
}

function clientDevice(agent: string): Pick<ActiveMewSession, 'browser' | 'device'> {
  const browser = /Edg(?:e|A|iOS)?\//.test(agent) ? 'Edge'
    : /Firefox\/|FxiOS\//.test(agent) ? 'Firefox'
      : /Chrome\/|CriOS\//.test(agent) ? 'Chrome'
        : /Safari\//.test(agent) ? 'Safari' : null
  const device = /iPad/.test(agent) ? 'iPad' : /iPhone/.test(agent) ? 'iPhone'
    : /Android/.test(agent) ? 'Android' : /Windows/.test(agent) ? 'Windows'
      : /Macintosh|Mac OS X/.test(agent) ? 'Mac' : /Linux/.test(agent) ? 'Linux' : null
  return { browser, device }
}

function publicSessions(): ActiveMewSession[] {
  return [...clientState.entries()].filter(([ws]) => ws.readyState === WebSocket.OPEN).map(([, state]) => {
    const email = state.auth.role !== 'guest' && !state.auth.mustChangePassword ? state.auth.email : null
    const user = email ? getUser(email) : null
    const agents = state.session.agents
    const session = { ...state.session, agents: agents && Date.now() - agents.reportedAt <= SESSION_ACTIVITY_MAX_AGE_MS ? agents : null, email, displayName: email ? user?.displayName?.trim() || email.split('@')[0] : null }
    inClientWorkspace(state, () => recordPresence(session, state.observedAt))
    return session
  })
}

/** path는 클라이언트가 "{project}:{relPath}" 형식으로 보낸다(usePresence.ts) — guest 필터를 위해 분해 */
function splitProjectPath(qualified: string): { project: string; relPath: string } | null {
  const idx = qualified.indexOf(':')
  if (idx === -1) return null
  return { project: qualified.slice(0, idx), relPath: qualified.slice(idx + 1) }
}

function visibleTo(auth: RequestAuth, qualifiedPath: string): boolean {
  const parsed = splitProjectPath(qualifiedPath)
  if (!parsed) return false
  return fileAccess(auth, parsed.project, parsed.relPath).view
}

function computeParticipants(forAuth: RequestAuth, root: string): Record<string, string[]> {
  const participants: Record<string, string[]> = {}
  for (const state of clientState.values()) {
    if (state.path && clientRoot(state) === root && visibleTo(forAuth, state.path)) (participants[state.path] ??= []).push(state.color)
  }
  return participants
}

function currentOwner(ws: WebSocket, state: ClientState): RequestAuth | null {
  const auth = state.getAuth()
  if (auth.role === 'owner' && auth.email && !auth.mustChangePassword && auth.email === state.auth.email) return auth
  ws.terminate()
  return null
}

/** presence 소켓에 연결된 모든 세션에 메시지를 보낸다 — 트리 변경 알림(watcher) 등 내용 없는 신호 전용.
 * participants처럼 경로가 담긴 데이터는 이 함수를 쓰지 말고 sendParticipantsTo로 수신자별 필터링해야 한다. */
export function broadcast(msg: object, options: { global?: boolean } = {}) {
  const rooted = !options.global && 'type' in msg && ['tree', 'comments', 'workspace'].includes(String(msg.type))
  const root = workspacePaths.root
  const payload = JSON.stringify(msg), scopedPayload = JSON.stringify({ ...msg, workspacePath: root })
  for (const client of wss.clients) {
    const state = clientState.get(client)
    if (!state || !currentOwner(client, state) || (rooted && !subscribedScope(state, root))) continue
    if (client.readyState === WebSocket.OPEN) client.send(rooted && (state.explicitConnection || state.subscriptions.length) ? scopedPayload : payload)
  }
}

/** Push live worktree-pool changes to authenticated owners subscribed to `primaryRoot`. */
export function broadcastWorktreePool(primaryRoot: string) {
  const payload = JSON.stringify({ type: 'worktree-pool', workspacePath: primaryRoot })
  for (const client of wss.clients) {
    const state = clientState.get(client)
    if (!state || !currentOwner(client, state) || !subscribedScope(state, primaryRoot)) continue
    if (client.readyState === WebSocket.OPEN) client.send(payload)
  }
}

/** Workspace navigation belongs only to the authenticated account. */
export function broadcastAccount(email: string, msg: object) {
  const payload = JSON.stringify(msg)
  for (const [client, state] of clientState) {
    const auth = state.getAuth()
    if (client.readyState === WebSocket.OPEN && !auth.mustChangePassword && auth.email === email
      && !(state.explicitConnection && 'type' in msg && msg.type === 'workspace')) client.send(payload)
  }
}

/** Whether the account currently has at least one visible, focused browser session connected. */
export function hasActiveAccountSession(email: string): boolean {
  const normalized = email.trim().toLowerCase()
  for (const [client, state] of clientState) {
    if (client.readyState !== WebSocket.OPEN) continue
    const auth = state.getAuth()
    if (auth.role === 'owner' && !auth.mustChangePassword
      && auth.email?.trim().toLowerCase() === normalized
      && state.session.visible && state.focused) {
      return true
    }
  }
  return false
}

/**
 * 부분 tree invalidation은 부모 경로를 담는다. 로그인 역할에는 성능을 위해 범위를 보내되,
 * guest에게는 승인 밖 이름이 새지 않도록 기존의 내용 없는 전체 갱신 신호만 보낸다.
 */
export function treeSignalFor(
  auth: RequestAuth,
  msg: { type: 'tree'; project: string; version: number; parents: string[] },
): object {
  return auth.role === 'guest' || !unrestrictedFiles(auth, msg.project) ? { type: 'tree' } : msg
}

export function broadcastTree(msg: { type: 'tree'; project: string; version: number; parents: string[] }) {
  const root = workspacePaths.root
  for (const client of wss.clients) {
    if (client.readyState !== WebSocket.OPEN) continue
    const state = clientState.get(client)
    if (!state || !currentOwner(client, state)) continue
    const scope = subscribedScope(state, root)
    if (!scope) continue
    const signal = workspaceContext.run(scope, () => treeSignalFor(state.auth, msg))
    client.send(JSON.stringify(state.explicitConnection || state.subscriptions.length ? { ...signal, workspacePath: root } : signal))
  }
}

function sendParticipantsTo(ws: WebSocket, auth: RequestAuth, sessions: ActiveMewSession[]) {
  if (ws.readyState !== WebSocket.OPEN) return
  const state = clientState.get(ws)
  if (!state) return
  const root = clientRoot(state)
  const roots = new Map([...clientState.values()].map(client => [client.session.id, clientRoot(client)]))
  const activeSessions = auth.role !== 'guest' && !auth.mustChangePassword && state
    ? { selfId: state.session.id, sessions: sessions.map(session => session.project && (roots.get(session.id) !== root || !fileAccess(auth, session.project, session.path ?? '').view) ? { ...session, path: null, workspaceLabel: null, project: null } : session) } : undefined
  const workspaceParticipants = Object.fromEntries(state.subscriptions.flatMap(saved => {
    const scope = currentPresenceScope(saved, auth)
    return scope ? [[scope.root, workspaceContext.run(scope, () => computeParticipants(auth, scope.root))]] : []
  }))
  ws.send(JSON.stringify({ type: 'participants', participants: computeParticipants(auth, root), ...(state.subscriptions.length ? { workspaceParticipants } : {}), activeSessions }))
}

function broadcastParticipants() {
  // Revalidate before sharing identities, including after logout/password changes.
  for (const [ws, state] of clientState) {
    const auth = currentOwner(ws, state)
    if (!auth) continue
    const scope = currentPresenceScope(state.scope, auth)
    if (scope) state.scope = scope
    else if (state.scope.explicit) { state.path = null; state.session = { ...state.session, project: null, path: null, workspaceLabel: null } }
    state.auth = auth
  }
  const sessions = publicSessions()
  for (const [ws, state] of clientState) inClientWorkspace(state, () => sendParticipantsTo(ws, state.auth, sessions))
}

function registerClient(ws: WebSocket, req: IncomingMessage, getAuth: () => RequestAuth) {
  const scope = { ...(workspaceContext.getStore() ?? pathsForWorkspace(workspacePaths.root, getAuth().email)) }
  clientState.set(ws, {
    scope, explicitConnection: !!scope.explicit, subscriptions: [],
    path: null, color: FALLBACK_COLOR, auth: getAuth(), focused: true, observedAt: Date.now(), alive: true, getAuth,
    session: {
      id: randomUUID(), email: null, displayName: null, connectedAt: Date.now(),
      ...clientDevice(req.headers['user-agent'] ?? ''),
      workspaceLabel: null, project: null, path: null, visible: true, agents: null,
    },
  })
  broadcastParticipants()
  ws.on('pong', () => { const state = clientState.get(ws); if (state) { state.alive = true; state.observedAt = Date.now() } })

  ws.on('message', (raw) => {
    let msg: { type?: string; path?: unknown; color?: unknown; project?: unknown; workspaceLabel?: unknown; visible?: unknown; focused?: unknown; runningAgents?: unknown; workspaceScope?: unknown; scopes?: unknown }
    try {
      msg = JSON.parse(raw.toString())
    } catch {
      return
    }
    if (!msg || typeof msg !== 'object') return
    if (msg.type === 'workspace-subscriptions') {
      const state = clientState.get(ws)
      if (!state || !Array.isArray(msg.scopes) || msg.scopes.length > 50) return
      try {
        const scopes = msg.scopes.map((requested: WorkspaceScope) => {
          if (!requested || typeof requested.workspacePath !== 'string' || typeof requested.projectPath !== 'string') throw new Error('Invalid scope')
          return resolveWorkspaceScope(getAuth(), requested)
        })
        state.subscriptions = [...new Map(scopes.map(scope => [scope.root, scope])).values()]
      } catch { return }
      broadcastParticipants()
      return
    }
    if (msg.type === 'focus' && (typeof msg.path === 'string' || msg.path === null)) {
      if (typeof msg.path === 'string' && msg.path.length > 4096) return
      const color = typeof msg.color === 'string' ? msg.color : FALLBACK_COLOR
      const prev = clientState.get(ws)
      if (!prev) return
      let scope = prev.scope
      if (msg.workspaceScope === null) {
        if (prev.explicitConnection) return
        scope = runAccountWorkspace(getAuth().email, () => ({ ...workspaceContext.getStore()! }))
      } else if (msg.workspaceScope !== undefined) {
        const requested = msg.workspaceScope as WorkspaceScope
        if (!requested || typeof requested.workspacePath !== 'string' || typeof requested.projectPath !== 'string') return
        try { scope = resolveWorkspaceScope(getAuth(), requested) } catch { return }
        if (prev.explicitConnection && (scope.root !== prev.scope.root || scope.projectPath !== prev.scope.projectPath)) return
      }
      const focused = msg.path ? splitProjectPath(msg.path) : null
      const running = validRunningAgentCount(msg.runningAgents)
      const visible = msg.visible !== false
      clientState.set(ws, { ...prev, scope, focused: visible && msg.focused !== false, observedAt: Date.now(), path: msg.path || null, color, session: {
        ...prev.session,
        project: focused?.project ?? (typeof msg.project === 'string' ? msg.project.slice(0, 200) : null),
        path: focused?.relPath ?? null,
        workspaceLabel: typeof msg.workspaceLabel === 'string' ? msg.workspaceLabel.slice(0, 200) : null,
        visible,
        agents: running === null ? null : { running, reportedAt: Date.now() },
      } })
      broadcastParticipants()
    }
  })

  ws.on('close', () => {
    const state = clientState.get(ws)
    if (state) endPresence(state.session.id, Math.min(Date.now(), state.observedAt + 60_000))
    clientState.delete(ws)
    broadcastParticipants()
  })
}

export function attachPresenceWebSocket(
  httpServer: HttpServer,
  opts: { getAuth?: (req: IncomingMessage) => RequestAuth } = {},
) {
  const clients = new Set<WebSocket>()
  const heartbeat = setInterval(() => {
    for (const ws of clients) {
      const state = clientState.get(ws)
      if (!state?.alive) { ws.terminate(); continue }
      state.alive = false
      if (ws.readyState === WebSocket.OPEN) ws.ping()
    }
    broadcastParticipants()
  }, 30_000)
  heartbeat.unref()
  httpServer.once('close', () => {
    clearInterval(heartbeat)
    for (const ws of clients) ws.terminate()
  })
  httpServer.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? '', 'http://localhost')
    // 이 경로가 아니면 손대지 않고 통과시킨다 — tmux·Vite HMR 웹소켓 업그레이드와 공존해야 함
    if (url.pathname !== WS_PATH) return
    if (!webSocketOriginAllowed(req)) { socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); socket.destroy(); return }
    const getAuth = () => (opts.getAuth ?? resolveAuth)(req)
    const auth = getAuth()
    if (auth.role !== 'owner' || !auth.email || auth.mustChangePassword) { socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); socket.destroy(); return }
    try {
      runRequestWorkspace(req, getAuth(), () => wss.handleUpgrade(req, socket, head, (ws) => {
        clients.add(ws)
        ws.once('close', () => clients.delete(ws))
        registerClient(ws, req, getAuth)
      }))
    } catch (error) {
      const status = error instanceof WorkspaceScopeError ? error.status : 403
      if (!socket.destroyed) { socket.write(`HTTP/1.1 ${status} Rejected\r\nConnection: close\r\n\r\n`); socket.destroy() }
    }
  })
}

accessChanges.on('change', () => { broadcast({ type: 'permissions' }); broadcastParticipants() })
