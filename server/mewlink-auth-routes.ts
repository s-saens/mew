import express from 'express'
import { remoteContext } from './remote-access-context.ts'
import { requireRole } from './reqAuth.ts'
import {
  MewlinkAccessError, getMewlinkAccessStatus,
  listMewlinkAccess, unlinkMewlinkIdentity, resolveMewlinkSession,
  linkMewlinkToAccount, adoptRegisteredMewlinkIdentity,
} from './mewlink-identities.ts'
import { createSession } from './auth.ts'
import { readRemoteRegistration } from './remote-access-state.ts'
import { finishMewlinkDirectLogin, MEWLINK_LOGIN_COOKIE, MEWLINK_LOGIN_TTL_MS, startMewlinkDirectLogin } from './mewlink-direct-login.ts'

/** Cookie handling stays with the auth router that owns the session cookie. */
export interface DirectLoginCookies {
  read(req: express.Request, name: string): string | undefined
  write(req: express.Request, res: express.Response, name: string, value: string, maxAgeSeconds: number, path: string): void
  setSession(req: express.Request, res: express.Response, token: string): void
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
    router.get('/direct', (req, res) => { res.json({ available: !remoteContext(req) && !!registration() }) })
    router.post('/direct', (req, res) => {
      const current = registration(), origin = req.headers.origin
      if (remoteContext(req) || !current) { res.status(404).json({ error: 'Mewlink에 등록된 기기가 아닙니다' }); return }
      if (typeof origin !== 'string' || !origin) { res.status(403).json({ error: '허용되지 않은 Origin입니다' }); return }
      const { state, url } = startMewlinkDirectLogin(current, origin)
      cookies.write(req, res, MEWLINK_LOGIN_COOKIE, state, MEWLINK_LOGIN_TTL_MS / 1000, DIRECT_COOKIE_PATH)
      res.json({ url })
    })
    router.post('/direct/complete', (req, res, next) => {
      const current = registration()
      cookies.write(req, res, MEWLINK_LOGIN_COOKIE, '', 0, DIRECT_COOKIE_PATH)
      if (remoteContext(req) || !current) { res.status(404).json({ error: 'Mewlink에 등록된 기기가 아닙니다' }); return }
      void finishMewlinkDirectLogin(current, req.body?.token, cookies.read(req, MEWLINK_LOGIN_COOKIE), req.headers.origin).then(identity => {
        adoptRegisteredMewlinkIdentity(identity, current)
        const session = resolveMewlinkSession(identity)
        if (!session) { res.status(403).json({ error: '이 Mewlink 계정은 mew 소유자 계정에 연결되지 않았습니다' }); return }
        cookies.setSession(req, res, createSession(session.email, session.user, session.credentialId))
        res.json({ ok: true })
      }).catch(error => {
        if (error instanceof MewlinkAccessError) res.status(error.status).json({ error: error.message })
        else next(error)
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
