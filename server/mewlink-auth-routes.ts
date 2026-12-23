import express from 'express'
import { remoteContext } from './remote-access-context.ts'
import { requireRole } from './reqAuth.ts'
import {
  MewlinkAccessError, getMewlinkAccessStatus,
  listMewlinkAccess, unlinkMewlinkIdentity, resolveMewlinkSession,
  linkMewlinkToAccount, adoptRegisteredMewlinkIdentity,
} from './mewlink-identities.ts'
import { createSession, getSession, getUser, readOwnerMewlinkState, type AuthenticatedSession } from './auth.ts'
import { readRemoteRegistration } from './remote-access-state.ts'
import { finishMewlinkDirectLogin, MEWLINK_LOGIN_COOKIE, MEWLINK_LOGIN_TTL_MS, startMewlinkDirectLogin } from './mewlink-direct-login.ts'
import {
  configuredMewlinkOrigin,
  finishMewlinkOwnerLogin,
  MEWLINK_OWNER_LOGIN_TTL_MS,
  MEWLINK_SETUP_COOKIE,
  startMewlinkOwnerLogin,
} from './mewlink-owner-login.ts'
import { createFirstOwnerWithMewlink, FirstOwnerSetupError, verifyFirstOwnerSetupToken } from './first-owner-setup.ts'
import { AccountStorageBusyError } from './account-storage.ts'

/** Cookie handling stays with the auth router that owns the session cookie. */
export interface DirectLoginCookies {
  read(req: express.Request, name: string): string | undefined
  write(req: express.Request, res: express.Response, name: string, value: string, maxAgeSeconds: number, path: string): void
  setSession(req: express.Request, res: express.Response, token: string): void
  authStatus?(req: express.Request, session: AuthenticatedSession | null): unknown
  prepareFirstOwnerWorkspace?(email: string, workspace: string): void | Promise<void>
}

function routeErrors(action: (req: express.Request, res: express.Response) => void): express.RequestHandler {
  return (req, res, next) => {
    try { action(req, res) } catch (error) {
      if (error instanceof MewlinkAccessError) res.status(error.status).json({ error: error.message })
      else next(error)
    }
  }
}

const DIRECT_COOKIE_PATH = '/api/auth/mewlink/direct'
const SETUP_COOKIE_PATH = '/api/auth/mewlink/setup'

/** Identity comes only from the verified in-process P2P transport or a central assertion bound to a direct-login state. */
export function createMewlinkAuthRouter(cookies?: DirectLoginCookies) {
  const router = express.Router()
  router.use(express.json({ limit: '2kb' }))
  router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next() })
  router.get('/', routeErrors((req, res) => {
    const context = remoteContext(req)
    const identity = context && (context.alive?.() ?? true) ? context.identity?.() ?? null : null
    res.json(getMewlinkAccessStatus(identity))
  }))
  router.post('/login', routeErrors((req, res) => {
    const context = remoteContext(req)
    const identity = context && (context.alive?.() ?? true) ? context.identity?.() ?? null : null
    if (!identity || !context?.activateMewlink) { res.status(401).json({ error: 'Mewlink에 로그인한 연결에서 접속하세요' }); return }
    const session = resolveMewlinkSession(identity)
    if (!session) { res.status(403).json({ error: '소유자 계정으로 로그인하세요' }); return }
    context.activateMewlink()
    res.setHeader('x-mew-session', '')
    res.json({ ok: true, email: session.email, role: session.user.role, mustChangePassword: false })
  }))
  router.post('/link', routeErrors((req, res) => {
    const context = remoteContext(req)
    const identity = context && (context.alive?.() ?? true) ? context.identity?.() ?? null : null
    if (!identity) { res.status(401).json({ error: 'Mewlink에 로그인한 연결에서 연결하세요' }); return }
    const session = context!.current()
    if (!session) { res.status(401).json({ error: '기존 이메일 계정으로 로그인한 뒤 연결하세요' }); return }
    if (session.authenticationMethod === 'mewlink' || !session.user.hash || session.user.mustChangePassword) {
      res.status(403).json({ error: '기존 이메일 계정으로 로그인한 뒤 연결하세요' }); return
    }
    const connect = () => linkMewlinkToAccount(identity, session.email, req.body?.previousAccountId)
    const link = context!.updateAccountAccess ? context!.updateAccountAccess(connect) : connect()
    res.json({ ok: true, link })
  }))
  if (cookies) {
    const registration = () => { try { return readRemoteRegistration() } catch { return null } }
    const linkedIssuer = () => {
      const { owner, links } = readOwnerMewlinkState()
      return owner && links.length === 1 ? links[0].identity.issuer : null
    }
    const sessionMeta = (req: express.Request) => ({
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
      authenticationMethod: 'mewlink' as const,
    })

    router.get('/direct', (req, res) => {
      const available = !remoteContext(req) && Boolean(registration() || linkedIssuer())
      res.json({ available })
    })
    router.post('/direct', (req, res) => {
      const origin = req.headers.origin
      if (remoteContext(req)) { res.status(404).json({ error: 'Mewlink 로그인을 사용할 수 없습니다' }); return }
      if (typeof origin !== 'string' || !origin) { res.status(403).json({ error: '허용되지 않은 Origin입니다' }); return }
      const current = registration()
      if (current) {
        const { state, url } = startMewlinkDirectLogin(current, origin)
        cookies.write(req, res, MEWLINK_LOGIN_COOKIE, state, MEWLINK_LOGIN_TTL_MS / 1000, DIRECT_COOKIE_PATH)
        res.json({ url })
        return
      }
      const issuer = linkedIssuer()
      if (!issuer) { res.status(404).json({ error: 'Mewlink에 연결된 계정이 없습니다' }); return }
      const { state, url } = startMewlinkOwnerLogin(issuer, origin, 'login')
      cookies.write(req, res, MEWLINK_LOGIN_COOKIE, state, MEWLINK_OWNER_LOGIN_TTL_MS / 1000, DIRECT_COOKIE_PATH)
      res.json({ url })
    })
    router.post('/direct/complete', (req, res, next) => {
      const state = cookies.read(req, MEWLINK_LOGIN_COOKIE)
      cookies.write(req, res, MEWLINK_LOGIN_COOKIE, '', 0, DIRECT_COOKIE_PATH)
      if (remoteContext(req)) { res.status(404).json({ error: 'Mewlink 로그인을 사용할 수 없습니다' }); return }
      const current = registration()
      if (current) {
        void finishMewlinkDirectLogin(current, req.body?.token, state, req.headers.origin).then(identity => {
          adoptRegisteredMewlinkIdentity(identity, current)
          const session = resolveMewlinkSession(identity)
          if (!session) { res.status(403).json({ error: '이 Mewlink 계정은 mew 소유자 계정에 연결되지 않았습니다' }); return }
          cookies.setSession(req, res, createSession(session.email, session.user, session.credentialId, sessionMeta(req)))
          res.json({ ok: true })
        }).catch(error => {
          if (error instanceof MewlinkAccessError) res.status(error.status).json({ error: error.message })
          else next(error)
        })
        return
      }
      const issuer = linkedIssuer()
      if (!issuer) { res.status(404).json({ error: 'Mewlink에 연결된 계정이 없습니다' }); return }
      void finishMewlinkOwnerLogin(issuer, req.body?.token, state, req.headers.origin, 'login').then(({ identity }) => {
        const session = resolveMewlinkSession(identity)
        if (!session) { res.status(403).json({ error: '이 Mewlink 계정은 mew 소유자 계정에 연결되지 않았습니다' }); return }
        cookies.setSession(req, res, createSession(session.email, session.user, session.credentialId, sessionMeta(req)))
        res.json({ ok: true })
      }).catch(error => {
        if (error instanceof MewlinkAccessError) res.status(error.status).json({ error: error.message })
        else next(error)
      })
    })

    router.post('/setup', (req, res) => {
      if (remoteContext(req)) { res.status(403).json({ error: 'Open the local installer setup page to create the administrator.' }); return }
      const origin = req.headers.origin
      if (typeof origin !== 'string' || !origin) { res.status(403).json({ error: '허용되지 않은 Origin입니다' }); return }
      const setupToken = typeof req.body?.token === 'string' ? req.body.token.trim() : ''
      try {
        verifyFirstOwnerSetupToken(setupToken)
        const { state, url } = startMewlinkOwnerLogin(configuredMewlinkOrigin(), origin, 'setup', setupToken)
        cookies.write(req, res, MEWLINK_SETUP_COOKIE, state, MEWLINK_OWNER_LOGIN_TTL_MS / 1000, SETUP_COOKIE_PATH)
        res.json({ url })
      } catch (error) {
        if (error instanceof FirstOwnerSetupError) { res.status(error.status).json({ error: error.message }); return }
        throw error
      }
    })

    router.post('/setup/complete', (req, res, next) => {
      const state = cookies.read(req, MEWLINK_SETUP_COOKIE)
      cookies.write(req, res, MEWLINK_SETUP_COOKIE, '', 0, SETUP_COOKIE_PATH)
      if (remoteContext(req)) { res.status(403).json({ error: 'Open the local installer setup page to create the administrator.' }); return }
      void finishMewlinkOwnerLogin(configuredMewlinkOrigin(), req.body?.token, state, req.headers.origin, 'setup').then(async ({ identity, setupToken }) => {
        const { email, credentialId, workspace } = createFirstOwnerWithMewlink({ token: setupToken, identity })
        const sessionToken = createSession(email, getUser(email), credentialId, sessionMeta(req))
        cookies.setSession(req, res, sessionToken)
        if (workspace && cookies.prepareFirstOwnerWorkspace) {
          try { await cookies.prepareFirstOwnerWorkspace(email, workspace) }
          catch { console.warn('[mew] First administrator created; initial workspace settings could not be saved.') }
        }
        const status = cookies.authStatus ? cookies.authStatus(req, getSession(sessionToken)) : { ok: true, email }
        res.status(201).json(status)
      }).catch(error => {
        if (error instanceof MewlinkAccessError || error instanceof FirstOwnerSetupError) {
          res.status(error.status).json({ error: error.message })
        } else if (error instanceof AccountStorageBusyError) {
          res.status(409).json({ error: error.message })
        } else {
          next(error)
        }
      })
    })
  }
  return router
}

export function createMewlinkAdminRouter() {
  const router = express.Router()
  router.use(requireRole('owner'), express.json({ limit: '2kb' }))
  router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next() })
  router.get('/', routeErrors((_req, res) => { res.json(listMewlinkAccess()) }))
  router.delete('/links/:id', routeErrors((req, res) => { unlinkMewlinkIdentity(String(req.params.id)); res.json({ ok: true }) }))
  return router
}
