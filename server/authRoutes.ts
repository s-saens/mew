import { remoteContext, remoteSession } from './remote-access-context.ts'
import { capabilitiesFor, accessRevision } from './access-policy.ts'
import { createMewlinkAuthRouter } from './mewlink-auth-routes.ts'
import { createFirstOwner, firstOwnerSetupRequired, FirstOwnerSetupError, verifyFirstOwnerSetupToken } from './first-owner-setup.ts'
import { AccountStorageBusyError } from './account-storage.ts'
import {
  consumeMfaLoginChallenge,
  createMfaLoginChallenge,
  disableTotp,
  finishTotpEnrollment,
  getMfaStatus,
  isTotpEnabled,
  mfaLoginAccount,
  regenerateRecoveryCodes,
  startTotpEnrollment,
  verifyTotpOrRecovery,
} from './mfa.ts'
import { MEWLINK_PUBLIC_ORIGIN } from './remote-access-address.ts'
import express from 'express'
import type { IncomingMessage } from 'node:http'
import {
  clearLoginFailures,
  createSession,
  destroySession,
  getSession,
  getUser,
  hashPassword,
  isLoginBlocked,
  isValidLoginId,
  listAccountSessions,
  normalizeEmail,
  registerLoginFailure,
  revokeOtherSessions,
  revokeSessionById,
  SESSION_TTL_MS,
  updateOwner,
  userProfile,
  validateAvatarDataUrl,
  validateDisplayName,
  validateNewPassword,
  validateRemoteDeviceLabel,
  verifyAgainstDummy,
  verifyPassword,
  type AuthenticatedSession,
} from './auth.ts'

const COOKIE_NAME = 'mew_session'

// ---------- 요청 파싱 헬퍼 ----------

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (!header) return out
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq < 0) continue
    // Any visitor can send a broken escape. Skip that cookie instead of failing the request.
    try { out[part.slice(0, eq).trim()] = decodeURIComponent(part.slice(eq + 1).trim()) } catch { /* Mew did not write it. */ }
  }
  return out
}

export function sessionTokenFromRequest(req: IncomingMessage): string | null {
  const remote = remoteContext(req)
  if (remote) return remote.sessionToken?.() ?? null
  return parseCookies(req.headers.cookie)[COOKIE_NAME] ?? null
}

/** HTTP 라우트·WS 업그레이드 공용 — 쿠키의 세션 토큰을 검증한다 */
export function sessionFromRequest(req: IncomingMessage): AuthenticatedSession | null {
  const remote = remoteSession(req)
  return remote === undefined ? getSession(sessionTokenFromRequest(req), undefined, { touch: true }) : remote
}

const LOOPBACK_ADDRS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

function clientIp(req: express.Request): string {
  const remote = remoteContext(req)
  if (remote) return remote.clientIp ?? 'mew-p2p'
  // cloudflared는 항상 localhost로 접속하므로, 소켓 주소가 loopback일 때만 헤더를 신뢰한다.
  // 그렇지 않으면 tailnet에서 직접 접속한 클라이언트가 이 헤더를 위조해 IP 레이트리밋을 우회할 수 있다.
  if (LOOPBACK_ADDRS.has(req.socket.remoteAddress ?? '')) {
    const cf = req.headers['cf-connecting-ip']
    if (typeof cf === 'string' && cf) return cf
    const xff = req.headers['x-forwarded-for']
    if (typeof xff === 'string' && xff) return xff.split(',')[0].trim()
  }
  return req.socket.remoteAddress ?? 'unknown'
}

function isSecureRequest(req: express.Request): boolean {
  return req.secure || req.headers['x-forwarded-proto'] === 'https'
}

function setSessionCookie(req: express.Request, res: express.Response, token: string) {
  const remote = remoteContext(req)
  if (remote?.setSessionToken) {
    remote.setSessionToken(token)
    res.setHeader('x-mew-session', token)
    return
  }
  const attrs = [
    `${COOKIE_NAME}=${token}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ]
  // 터널(https) 경유면 Secure — tailnet의 평문 http 직접 접속에서는 붙이면 쿠키가 저장되지 않는다
  if (isSecureRequest(req)) attrs.push('Secure')
  res.append('Set-Cookie', attrs.join('; '))
}

function clearSessionCookie(req: express.Request, res: express.Response) {
  const remote = remoteContext(req)
  if (remote?.setSessionToken) {
    remote.setSessionToken(null)
    res.setHeader('x-mew-session', '')
    return
  }
  const attrs = [`${COOKIE_NAME}=`, 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=0']
  if (isSecureRequest(req)) attrs.push('Secure')
  res.setHeader('Set-Cookie', attrs.join('; '))
}

// ---------- 미들웨어 ----------

/**
 * CSRF 방어: 브라우저는 크로스 사이트 요청에 반드시 Origin을 붙이므로, Origin이 있는데
 * Host와 다르면 차단한다. (세션 쿠키가 SameSite=Lax라 1차 방어는 이미 되고, 이건 심층 방어)
 */
export function checkOrigin(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next()
    return
  }
  const origin = req.headers.origin
  if (origin) {
    let originHost: string
    try {
      originHost = new URL(origin).host
    } catch {
      res.status(403).json({ error: '잘못된 Origin입니다' })
      return
    }
    if (originHost !== req.headers.host) {
      res.status(403).json({ error: '허용되지 않은 Origin입니다' })
      return
    }
  }
  next()
}

// ---------- 라우터 ----------

export function createAuthRouter({ prepareFirstOwnerWorkspace = async (email: string, workspace: string) => {
  const { writeActiveWorkspace } = await import('./userUiState.ts')
  writeActiveWorkspace(email, workspace)
} }: { prepareFirstOwnerWorkspace?: (email: string, workspace: string) => void | Promise<void> } = {}) {
  const router = express.Router()
  // 프로필 사진은 data URL로 계정 레코드에 저장한다. 512KiB 원본 + base64 여유만 허용한다.
  router.use(express.json({ limit: '750kb' }))
  router.use('/mewlink', createMewlinkAuthRouter({
    read: (req, name) => parseCookies(req.headers.cookie)[name],
    write: (req, res, name, value, maxAge, path) => {
      const attrs = [`${name}=${value}`, 'HttpOnly', 'SameSite=Lax', `Path=${path}`, `Max-Age=${maxAge}`]
      if (isSecureRequest(req)) attrs.push('Secure')
      res.append('Set-Cookie', attrs.join('; '))
    },
    setSession: setSessionCookie,
    authStatus: (req, session) => authStatus(req, session),
    prepareFirstOwnerWorkspace,
  }))

  router.post('/setup/verify', (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    if (remoteContext(req)) { res.status(403).json({ error: 'Open the local installer setup page to create the administrator.' }); return }
    const ip = clientIp(req), key = 'first-owner:verify'
    if (isLoginBlocked(ip, key)) { res.status(429).json({ error: 'Too many setup attempts. Try again in 15 minutes.' }); return }
    try {
      verifyFirstOwnerSetupToken(req.body?.token)
      clearLoginFailures(ip, key)
      res.json({ ok: true })
    } catch (error) {
      if (error instanceof FirstOwnerSetupError) {
        if (error.status === 403) registerLoginFailure(ip, key)
        res.status(error.status).json({ error: error.message }); return
      }
      throw error
    }
  })

  router.post('/setup', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    if (remoteContext(req)) { res.status(403).json({ error: 'Open the local installer setup link to create the administrator.' }); return }
    const ip = clientIp(req), key = `first-owner:${normalizeEmail(req.body?.email)}`
    if (isLoginBlocked(ip, key)) { res.status(429).json({ error: 'Too many setup attempts. Try again in 15 minutes.' }); return }
    try {
      const { email, workspace } = createFirstOwner(req.body ?? {})
      clearLoginFailures(ip, key)
      const token = createSession(email, getUser(email), undefined, {
        userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
        authenticationMethod: 'password',
      })
      setSessionCookie(req, res, token)
      if (workspace) {
        try { await prepareFirstOwnerWorkspace(email, workspace) }
        catch { console.warn('[mew] First administrator created; initial workspace settings could not be saved.') }
      }
      res.status(201).json(authStatus(req, getSession(token)))
    } catch (error) {
      if (error instanceof FirstOwnerSetupError) {
        if (error.status === 403) registerLoginFailure(ip, key)
        res.status(error.status).json({ error: error.message }); return
      }
      if (error instanceof AccountStorageBusyError) { res.status(409).json({ error: error.message }); return }
      throw error
    }
  })

  router.post('/login', (req, res) => {
    const { email: rawEmail, password } = (req.body ?? {}) as { email?: unknown; password?: unknown }
    const email = normalizeEmail(rawEmail)
    if (!isValidLoginId(email) || typeof password !== 'string' || !password || password.length > 1024) {
      res.status(400).json({ error: '아이디(또는 이메일)와 비밀번호를 입력하세요' })
      return
    }
    const ip = clientIp(req)
    if (isLoginBlocked(ip, email)) {
      res.status(429).json({ error: '로그인 시도가 너무 많습니다 — 15분 후 다시 시도하세요' })
      return
    }
    const user = getUser(email)
    if (!user || !user.hash) {
      verifyAgainstDummy(password)
      registerLoginFailure(ip, email)
      res.status(401).json({ error: '아이디 또는 비밀번호가 올바르지 않습니다' })
      return
    }
    if (!verifyPassword(password, user.hash)) {
      registerLoginFailure(ip, email)
      res.status(401).json({ error: '아이디 또는 비밀번호가 올바르지 않습니다' })
      return
    }
    clearLoginFailures(ip, email)
    if (isTotpEnabled(email)) {
      res.setHeader('Cache-Control', 'no-store')
      res.json({ ok: true, mfaRequired: true, mfaToken: createMfaLoginChallenge(email) })
      return
    }
    const token = createSession(email, user, undefined, {
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
      authenticationMethod: 'password',
    })
    setSessionCookie(req, res, token)
    res.json({ ok: true, email, role: user.role, mustChangePassword: user.mustChangePassword })
  })

  router.post('/login/mfa', (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    const { mfaToken, code } = (req.body ?? {}) as { mfaToken?: unknown; code?: unknown }
    // Unknown tokens count against their sender only. A shared counter would let anyone block the owner.
    const ip = clientIp(req), account = mfaLoginAccount(mfaToken), key = account ? `mfa:${account}` : `mfa-unknown:${ip}`
    if (isLoginBlocked(ip, key)) {
      res.status(429).json({ error: '인증 시도가 너무 많습니다 — 15분 후 다시 시도하세요' })
      return
    }
    const verified = consumeMfaLoginChallenge(mfaToken, code)
    if (!verified) {
      registerLoginFailure(ip, key)
      res.status(401).json({ error: '인증 코드가 올바르지 않거나 만료되었습니다' })
      return
    }
    const user = getUser(verified.accountId)
    if (!user) {
      res.status(401).json({ error: '계정을 찾을 수 없습니다' })
      return
    }
    clearLoginFailures(ip, key)
    const token = createSession(verified.accountId, user, undefined, {
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
      authenticationMethod: 'password',
    })
    setSessionCookie(req, res, token)
    res.json({
      ok: true,
      email: verified.accountId,
      role: user.role,
      mustChangePassword: user.mustChangePassword,
      usedRecoveryCode: verified.usedRecoveryCode,
    })
  })

  router.post('/logout', (req, res) => {
    destroySession(sessionTokenFromRequest(req))
    clearSessionCookie(req, res)
    res.json({ ok: true })
  })

  router.post('/remote-device', async (req, res) => {
    const remote = remoteContext(req)
    if (!remote?.trustDevice || !(remote.alive?.() ?? true)) {
      res.status(403).json({ error: 'Mewlink로 연결한 브라우저에서만 신뢰를 설정할 수 있습니다' })
      return
    }
    const session = remote.current()
    if (!session) { res.status(401).json({ error: '로그인이 필요합니다' }); return }
    if (session.user.mustChangePassword) { res.status(403).json({ error: '임시 비밀번호를 먼저 변경해야 합니다', code: 'must-change-password' }); return }
    const label = validateRemoteDeviceLabel(req.body?.label)
    if (!label) { res.status(400).json({ error: '기기 이름은 제어문자 없이 1~120자로 입력하세요' }); return }
    const token = await remote.trustDevice(label)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('x-mew-session', token)
    res.json({ ok: true })
  })

  router.get('/me', (req, res) => {
    const session = sessionFromRequest(req)
    if (!session && remoteContext(req)?.setSessionToken) res.setHeader('x-mew-session', '')
    res.setHeader('Cache-Control', 'no-store')
    res.json(authStatus(req, session))
  })

  function authStatus(req: express.Request, session: AuthenticatedSession | null) {
    const profile = session ? userProfile(session.email, session.user) : null
    const capabilities = capabilitiesFor({ role: session?.user.role ?? 'guest', email: session?.email ?? null, mustChangePassword: session?.user.mustChangePassword ?? false })
    if (remoteSession(req) !== undefined) {
      if (!session) for (const feature of Object.keys(capabilities) as (keyof typeof capabilities)[]) capabilities[feature] = false
    }
    return {
      authenticated: session !== null,
      setupRequired: !session && !remoteContext(req) && firstOwnerSetupRequired(),
      accountId: session?.email ?? null,
      email: session?.email ?? null,
      role: session ? session.user.role : 'guest',
      mustChangePassword: session?.user.mustChangePassword ?? false,
      displayName: profile?.displayName ?? null,
      avatarDataUrl: profile?.avatarDataUrl ?? null,
      hasPassword: !!session?.user.hash,
      mfaEnabled: session?.user.hash ? isTotpEnabled(session.email) : false,
      authenticationMethod: session ? session.authenticationMethod ?? 'password' : null,
      trustedDevice: !!session?.trustedDevice,
      ...(session?.trustedDevice ? { deviceId: session.trustedDevice.id } : {}),
      accessRevision: accessRevision(),
      capabilities,
    }
  }

  router.put('/profile', (req, res) => {
    const session = sessionFromRequest(req)
    if (!session) {
      res.status(401).json({ error: '로그인이 필요합니다' })
      return
    }
    if (session.user.mustChangePassword) {
      res.status(403).json({ error: '임시 비밀번호를 먼저 변경해야 합니다', code: 'must-change-password' })
      return
    }
    const { displayName, avatarDataUrl } = (req.body ?? {}) as { displayName?: unknown; avatarDataUrl?: unknown }
    const name = validateDisplayName(displayName)
    const avatar = validateAvatarDataUrl(avatarDataUrl)
    if (!name) {
      res.status(400).json({ error: '표시 이름은 1~50자로 입력하세요' })
      return
    }
    if (avatar === undefined) {
      res.status(400).json({ error: '프로필 사진은 512KB 이하의 JPG, PNG, WebP 또는 GIF만 사용할 수 있습니다' })
      return
    }
    const stored = getUser(session.email)
    if (!stored) {
      res.status(401).json({ error: '로그인이 필요합니다' })
      return
    }
    const next = { ...stored, displayName: name }
    if (avatar === null) delete next.avatarDataUrl
    else next.avatarDataUrl = avatar
    if (!updateOwner(session.email, stored, next)) {
      res.status(409).json({ error: '계정이 변경되었습니다. 다시 로그인하세요.' }); return
    }
    res.json({ ok: true, profile: userProfile(session.email, next) })
  })

  router.post('/change-password', (req, res) => {
    const session = sessionFromRequest(req)
    if (!session) {
      res.status(401).json({ error: '로그인이 필요합니다' })
      return
    }
    const { currentPassword, newPassword } = (req.body ?? {}) as { currentPassword?: unknown; newPassword?: unknown }
    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
      res.status(400).json({ error: '현재 비밀번호와 새 비밀번호를 입력하세요' })
      return
    }
    if (!verifyPassword(currentPassword, session.user.hash)) {
      res.status(403).json({ error: '현재 비밀번호가 올바르지 않습니다' })
      return
    }
    const policyError = validateNewPassword(newPassword, session.email)
    if (policyError) {
      res.status(400).json({ error: policyError })
      return
    }
    if (newPassword === currentPassword) {
      res.status(400).json({ error: '현재 비밀번호와 다른 비밀번호를 사용하세요' })
      return
    }
    // passwordChangedAt으로 다른 기기의 기존 세션을 전부 무효화하고, 이 기기는 새 토큰으로 교체
    const next = {
      ...session.user, hash: hashPassword(newPassword), mustChangePassword: false,
      passwordChangedAt: Math.max(Date.now(), session.user.passwordChangedAt + 1),
    }
    if (!updateOwner(session.email, session.user, next)) {
      res.status(409).json({ error: '계정이 변경되었습니다. 다시 로그인하세요.' }); return
    }
    destroySession(sessionTokenFromRequest(req))
    const token = createSession(session.email, next, undefined, {
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
      authenticationMethod: 'password',
    })
    setSessionCookie(req, res, token)
    res.json({ ok: true })
  })

  // ---------- 2단계 인증 (TOTP + 복구 코드) ----------

  function verifyOwnerProof(session: AuthenticatedSession, password: unknown, code: unknown): boolean {
    if (typeof password === 'string' && password && session.user.hash) {
      return verifyPassword(password, session.user.hash)
    }
    if (code !== undefined) return verifyTotpOrRecovery(session.email, code) !== null
    return false
  }

  router.get('/mfa', (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    const session = sessionFromRequest(req)
    if (!session) { res.status(401).json({ error: '로그인이 필요합니다' }); return }
    if (!session.user.hash) {
      res.json({
        managedBy: 'mewlink',
        settingsUrl: `${MEWLINK_PUBLIC_ORIGIN}/account#two-factor`,
        enabled: false,
        hasRecoveryCodes: false,
        recoveryCodeCount: 0,
      })
      return
    }
    res.json({ managedBy: 'local', ...getMfaStatus(session.email) })
  })

  router.post('/mfa/totp/start', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    const session = sessionFromRequest(req)
    if (!session) { res.status(401).json({ error: '로그인이 필요합니다' }); return }
    if (!session.user.hash) { res.status(400).json({ error: 'Mewlink 계정은 Mewlink에서 2단계 인증을 설정하세요' }); return }
    if (session.user.mustChangePassword) { res.status(403).json({ error: '임시 비밀번호를 먼저 변경해야 합니다', code: 'must-change-password' }); return }
    if (isTotpEnabled(session.email)) { res.status(409).json({ error: '2단계 인증이 이미 등록되어 있습니다' }); return }
    const setup = await startTotpEnrollment(session.email, session.user.displayName?.trim() || session.email)
    res.json(setup)
  })

  router.post('/mfa/totp/finish', (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    const session = sessionFromRequest(req)
    if (!session) { res.status(401).json({ error: '로그인이 필요합니다' }); return }
    if (!session.user.hash) { res.status(400).json({ error: 'Mewlink 계정은 Mewlink에서 2단계 인증을 설정하세요' }); return }
    const { challengeId, code } = (req.body ?? {}) as { challengeId?: unknown; code?: unknown }
    if (typeof challengeId !== 'string' || !challengeId) { res.status(400).json({ error: '등록 요청을 다시 시작하세요' }); return }
    const result = finishTotpEnrollment(session.email, challengeId, code)
    if (!result) { res.status(400).json({ error: '6자리 인증 코드가 올바르지 않거나 만료되었습니다' }); return }
    res.json({ ok: true, recoveryCodes: result.recoveryCodes })
  })

  router.post('/mfa/recovery/regenerate', (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    const session = sessionFromRequest(req)
    if (!session) { res.status(401).json({ error: '로그인이 필요합니다' }); return }
    if (!session.user.hash) { res.status(400).json({ error: 'Mewlink 계정은 Mewlink에서 2단계 인증을 설정하세요' }); return }
    if (!isTotpEnabled(session.email)) { res.status(409).json({ error: '2단계 인증이 등록되어 있지 않습니다' }); return }
    const { password, code } = (req.body ?? {}) as { password?: unknown; code?: unknown }
    if (!verifyOwnerProof(session, password, code)) {
      res.status(403).json({ error: '비밀번호 또는 인증 코드가 올바르지 않습니다' }); return
    }
    const recoveryCodes = regenerateRecoveryCodes(session.email)
    if (!recoveryCodes) { res.status(409).json({ error: '2단계 인증이 등록되어 있지 않습니다' }); return }
    res.json({ ok: true, recoveryCodes })
  })

  router.delete('/mfa/totp', (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    const session = sessionFromRequest(req)
    if (!session) { res.status(401).json({ error: '로그인이 필요합니다' }); return }
    if (!session.user.hash) { res.status(400).json({ error: 'Mewlink 계정은 Mewlink에서 2단계 인증을 설정하세요' }); return }
    if (!isTotpEnabled(session.email)) { res.status(404).json({ error: '2단계 인증이 등록되어 있지 않습니다' }); return }
    const { password, code } = (req.body ?? {}) as { password?: unknown; code?: unknown }
    if (!verifyOwnerProof(session, password, code)) {
      res.status(403).json({ error: '비밀번호 또는 인증 코드가 올바르지 않습니다' }); return
    }
    disableTotp(session.email)
    res.json({ ok: true })
  })

  // ---------- 로그인된 기기 (세션 목록 및 해제) ----------

  router.get('/sessions', (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    const session = sessionFromRequest(req)
    if (!session) { res.status(401).json({ error: '로그인이 필요합니다' }); return }
    const sessions = listAccountSessions(session.email, sessionTokenFromRequest(req))
    res.json({ sessions })
  })

  router.post('/sessions/revoke-others', (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    const session = sessionFromRequest(req)
    if (!session) { res.status(401).json({ error: '로그인이 필요합니다' }); return }
    const revoked = revokeOtherSessions(session.email, sessionTokenFromRequest(req))
    res.json({ ok: true, revoked })
  })

  router.delete('/sessions/:id', (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    const session = sessionFromRequest(req)
    if (!session) { res.status(401).json({ error: '로그인이 필요합니다' }); return }
    const id = String(req.params.id ?? '')
    if (!/^[a-f0-9]{32}$/.test(id)) { res.status(400).json({ error: '올바르지 않은 세션 ID입니다' }); return }
    const result = revokeSessionById(session.email, id, sessionTokenFromRequest(req))
    if (!result.revoked) { res.status(404).json({ error: '세션을 찾을 수 없습니다' }); return }
    if (result.current) clearSessionCookie(req, res)
    res.json({ ok: true, loggedOutCurrent: result.current })
  })

  return router
}
