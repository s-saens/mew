import { createHash, randomBytes } from 'node:crypto'
import { verifyRemoteToken } from '../shared/remote-access-crypto.ts'
import { parseMewlinkIdentity, type MewlinkIdentity } from '../shared/mewlink-identity.ts'
import { MewlinkAccessError } from './mewlink-identities.ts'
import type { RemoteRegistration } from './remote-access-state.ts'

export const MEWLINK_LOGIN_COOKIE = 'mew_mewlink_login'
export const MEWLINK_LOGIN_TTL_MS = 10 * 60_000
const MAX_PENDING = 256
const pending = new Map<string, number>()
const stateHash = (state: string) => createHash('sha256').update(state).digest('base64url')

/** The returned state is kept only in this browser's HttpOnly cookie and in the central request. */
export function startMewlinkDirectLogin(registration: RemoteRegistration, returnOrigin: string, now = Date.now()) {
  for (const [key, expires] of pending) if (expires <= now) pending.delete(key)
  // ponytail: unauthenticated starts evict the oldest beyond 256; per-client limits if this becomes a nuisance.
  while (pending.size >= MAX_PENDING) pending.delete(pending.keys().next().value!)
  const state = randomBytes(32).toString('base64url')
  pending.set(stateHash(state), now + MEWLINK_LOGIN_TTL_MS)
  const query = new URLSearchParams({ state, return: returnOrigin, issuer: registration.origin })
  return { state, url: `${registration.origin}/login/${encodeURIComponent(registration.instance)}?${query}` }
}

/** Accepts one central assertion for a pending state started by this browser at the same origin. */
export async function finishMewlinkDirectLogin(registration: RemoteRegistration, token: unknown, state: unknown, origin: unknown): Promise<MewlinkIdentity> {
  const expired = () => new MewlinkAccessError(400, '로그인 요청이 만료됐습니다. 다시 시도하세요.')
  if (typeof state !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(state)) throw expired()
  const key = stateHash(state), expires = pending.get(key)
  pending.delete(key)
  if (!expires || expires <= Date.now()) throw expired()
  const invalid = new MewlinkAccessError(401, 'Mewlink 로그인을 확인하지 못했습니다. 다시 시도하세요.')
  const claims = await verifyRemoteToken(token as string, registration.centralKey, registration.origin, 'mew-direct-login').catch(() => { throw invalid })
  const identity = parseMewlinkIdentity(claims.identity, registration.origin)
  if (!identity || claims.sub !== identity.subject || claims.instance !== registration.instance || claims.state !== state || typeof origin !== 'string' || claims.returnOrigin !== origin) throw invalid
  return identity
}
