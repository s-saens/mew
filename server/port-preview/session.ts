import { randomBytes } from 'node:crypto'
import type { IncomingMessage, Server } from 'node:http'
import type { Http2SecureServer } from 'node:http2'
import { createRequire } from 'node:module'
import type { CookieJar } from 'tough-cookie'
import { localAppTarget, PORT_PREVIEW_PREFIX } from '../../shared/port-preview.ts'
import { accessChanges, canUse } from '../access-policy.ts'
import { getSession } from '../auth.ts'
import { resolveAuth } from '../reqAuth.ts'
import { sessionTokenFromRequest } from '../authRoutes.ts'
import { remoteContext, remoteTransport } from '../remote-access-context.ts'

export class PreviewError extends Error {
  readonly status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

export class PreviewLoginRequired extends PreviewError {
  constructor() { super(403, 'Mew에 로그인한 후 앱을 다시 열어 주세요.') }
}

type Listener = Server | Http2SecureServer
const listeners = new Set<Listener>()
export function registerPreviewListener(server: Listener) {
  listeners.add(server)
  server.once('close', () => listeners.delete(server))
}

function allowedPort(url: URL, requestPort?: number): boolean {
  const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80))
  if (port === requestPort || port === 4999 || port === Number(process.env.MEW_TEAM_PORT ?? 5000)) return false
  for (const server of listeners) {
    const address = server.address()
    if (address && typeof address !== 'string' && address.port === port) return false
  }
  return true
}

export interface PreviewSession {
  token: string
  origin: string
  remote: boolean
  expires: number
  active(): boolean
  account: string
  /** The Mew login that opened a direct session. */
  login: string | null
  /** Served at /p:PORT on the Mew origin, outside the isolated frame. */
  shortcut?: boolean
  handoff?: { key: string; target: URL; expires: number }
  cookies: CookieJar
  storage: { local: Map<string, string>; session: Map<string, string> }
}
const sessions = new Map<string, PreviewSession>()
const MAX_SESSIONS = 128
const TTL_MS = 30 * 60_000

function activeSession(session: PreviewSession): boolean {
  const now = Date.now()
  return session.expires > now && (!session.handoff || session.handoff.expires > now)
    && session.active() && allowedPort(new URL(session.origin))
}

function sweep() {
  for (const session of sessions.values()) if (!activeSession(session)) sessions.delete(session.token)
}
const timer = setInterval(sweep, 60_000)
timer.unref()
accessChanges.on('change', sweep)

export function openPreview(req: IncomingMessage, raw: unknown): { session: PreviewSession; target: URL } {
  const auth = resolveAuth(req)
  if (!auth.email || auth.mustChangePassword) throw new PreviewLoginRequired()
  if (!canUse(auth, 'terminal')) throw new PreviewError(403, '앱 연결 권한이 없습니다.')
  let target: URL
  try { target = localAppTarget(raw) } catch { throw new PreviewError(400, '호스트의 로컬 HTTP(S) 앱 주소가 필요합니다.') }
  if (!allowedPort(target, req.socket.localPort)) throw new PreviewError(403, 'Mew 자체 포트는 열 수 없습니다.')
  const remote = remoteContext(req)
  const sessionId = remote ? null : sessionTokenFromRequest(req)
  const account = auth.email
  const session: PreviewSession = {
    token: 'v1.' + randomBytes(32).toString('base64url'), account, login: sessionId, origin: target.origin,
    remote: !!remote, expires: Date.now() + TTL_MS, cookies: new (createRequire(import.meta.url)('tough-cookie') as typeof import('tough-cookie')).CookieJar(),
    storage: { local: new Map(), session: new Map() },
    active() {
      if (remote?.alive && !remote.alive()) return false
      const owner = remote ? remote.current() : getSession(sessionId)
      return !!owner && owner.email === account && owner.user.role === 'owner' && canUse({ role: owner.user.role, email: owner.email, mustChangePassword: owner.user.mustChangePassword }, 'terminal')
    },
  }
  if (sessions.size >= MAX_SESSIONS) sweep()
  if (sessions.size >= MAX_SESSIONS) throw new PreviewError(429, '열린 앱이 너무 많습니다. 다른 앱 탭을 닫아 주세요.')
  sessions.set(session.token, session)
  return { session, target }
}

/**
 * /p:PORT carries no token, so every request passes the full launch check. Requests
 * from one login share a session per app, which keeps the app's cookies until sign-out.
 */
export function openShortcut(req: IncomingMessage, raw: unknown): { session: PreviewSession; target: URL } {
  const { session: opened, target } = openPreview(req, raw)
  for (const session of sessions.values()) {
    if (!session.shortcut || session.login !== opened.login || session.origin !== opened.origin || !activeSession(session)) continue
    sessions.delete(opened.token)
    return { session, target }
  }
  opened.shortcut = true
  opened.expires = Infinity
  return { session: opened, target }
}

/** The path on the Mew origin that stands for the root of the app. */
export function previewBase(session: PreviewSession): string {
  return session.shortcut ? '/p:' + (new URL(session.origin).port || 80) : PORT_PREVIEW_PREFIX + '/' + session.token
}

export function requirePreview(req: IncomingMessage, token: unknown, remote: boolean): PreviewSession {
  const session = typeof token === 'string' ? sessions.get(token) : undefined
  if (!session || !activeSession(session) || remote !== session.remote || remote !== !!remoteContext(req)) throw new PreviewError(403, '앱 세션이 만료되었습니다. 명령 메뉴에서 다시 열어 주세요.')
  const auth = resolveAuth(req)
  // The frame has no Mew cookie, so its short-lived token stands alone. A shortcut
  // page has the cookie, and its token lasts as long as the login.
  if (session.shortcut && (!auth.email || sessionTokenFromRequest(req) !== session.login)) throw new PreviewError(403, '앱 연결 권한이 없습니다.')
  if (remote && (!remoteTransport(req) || remoteContext(req)?.capability !== 'port-preview' || auth.email !== session.account)) throw new PreviewError(403, '앱 연결 권한이 없습니다.')
  if (auth.email && (auth.email !== session.account || !canUse(auth, 'terminal'))) throw new PreviewError(403, '앱 연결 권한이 없습니다.')
  return session
}

// The native client's URLSession owns the Mew cookie. An external browser receives only
// this short-lived, single-use ticket for the already authorized direct preview.
export function createPreviewHandoff(req: IncomingMessage, raw: unknown): string {
  if (remoteContext(req)) throw new PreviewError(403, '직접 연결에서만 사용할 수 있습니다.')
  const { session, target } = openPreview(req, raw)
  const key = randomBytes(32).toString('base64url')
  session.handoff = { key, target, expires: Date.now() + 60_000 }
  return key
}

export function consumePreviewHandoff(req: IncomingMessage, key: unknown): { session: PreviewSession; target: URL } {
  if (typeof key === 'string' && /^[A-Za-z0-9_-]{43}$/.test(key)) {
    for (const session of sessions.values()) {
      if (session.handoff?.key !== key) continue
      requirePreview(req, session.token, false)
      const { target } = session.handoff
      delete session.handoff
      return { session, target }
    }
  }
  throw new PreviewError(403, '앱 열기 링크가 만료되었습니다. 명령 메뉴에서 다시 열어 주세요.')
}

export function closeDirectPreview(req: IncomingMessage, token: unknown) {
  const session = requirePreview(req, token, false)
  sessions.delete(session.token)
}

export function previewAlive(session: PreviewSession) {
  return sessions.get(session.token) === session && activeSession(session)
}

export function closePreview(req: IncomingMessage, token: unknown) {
  const session = typeof token === 'string' ? sessions.get(token) : undefined
  if (session && resolveAuth(req).email === session.account) sessions.delete(session.token)
}

export function pathOnOrigin(session: PreviewSession, path: string): URL {
  if (!path.startsWith('/') || path.startsWith('//') || /[\\\r\n\0]/.test(path)) throw new PreviewError(400, '잘못된 앱 경로입니다.')
  const url = new URL(path, session.origin)
  if (url.origin !== session.origin) throw new PreviewError(403, '다른 앱으로 연결할 수 없습니다.')
  return url
}
