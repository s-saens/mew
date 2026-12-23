import { createHash, randomBytes } from 'node:crypto'
import type { JWK } from 'jose'
import { verifyRemoteToken } from '../shared/remote-access-crypto.ts'
import { parseMewlinkIdentity, type MewlinkIdentity } from '../shared/mewlink-identity.ts'
import { MewlinkAccessError } from './mewlink-identities.ts'
import { MEWLINK_PUBLIC_ORIGIN } from './remote-access-address.ts'

export const MEWLINK_SETUP_COOKIE = 'mew_mewlink_setup'
export const MEWLINK_OWNER_LOGIN_TTL_MS = 10 * 60_000
const KEY_CACHE_TTL_MS = 5 * 60_000
const MAX_PENDING = 256

export type MewlinkOwnerLoginPurpose = 'setup' | 'login'

interface PendingOwnerLogin {
  expiresAt: number
  purpose: MewlinkOwnerLoginPurpose
  setupToken?: string
}

const pending = new Map<string, PendingOwnerLogin>()
const keyCache = new Map<string, { key: JWK; fetchedAt: number }>()
const stateHash = (state: string) => createHash('sha256').update(state).digest('base64url')

export function configuredMewlinkOrigin(): string {
  const raw = (process.env.MEWLINK_ORIGIN ?? '').trim() || MEWLINK_PUBLIC_ORIGIN
  const parsed = new URL(raw)
  const localHttp = parsed.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)
  if (parsed.protocol !== 'https:' && !localHttp) throw new Error('Invalid Mewlink origin')
  return parsed.origin
}

async function fetchCentralKey(origin: string, fetchImpl: typeof fetch = fetch): Promise<JWK> {
  const cached = keyCache.get(origin)
  if (cached && Date.now() - cached.fetchedAt < KEY_CACHE_TTL_MS) return cached.key
  const response = await fetchImpl(`${origin}/central/key`, { signal: AbortSignal.timeout(5000) })
  if (!response.ok) throw new MewlinkAccessError(502, 'Mewlink 공개키를 확인하지 못했습니다.')
  const key = (await response.json()) as JWK
  if (!key || key.kty !== 'OKP' || key.crv !== 'Ed25519' || 'd' in key) {
    throw new MewlinkAccessError(502, 'Mewlink 공개키 형식이 올바르지 않습니다.')
  }
  keyCache.set(origin, { key, fetchedAt: Date.now() })
  return key
}

export function clearMewlinkOwnerLoginCache() {
  keyCache.clear()
}

export function startMewlinkOwnerLogin(
  origin: string,
  returnOrigin: string,
  purpose: MewlinkOwnerLoginPurpose,
  setupToken?: string,
  now = Date.now(),
): { state: string; url: string } {
  for (const [key, entry] of pending) if (entry.expiresAt <= now) pending.delete(key)
  while (pending.size >= MAX_PENDING) pending.delete(pending.keys().next().value!)
  const state = randomBytes(32).toString('base64url')
  pending.set(stateHash(state), {
    expiresAt: now + MEWLINK_OWNER_LOGIN_TTL_MS,
    purpose,
    ...(setupToken ? { setupToken } : {}),
  })
  const query = new URLSearchParams({ state, return: returnOrigin, issuer: origin, purpose })
  return { state, url: `${origin}/login/local?${query}` }
}

export async function finishMewlinkOwnerLogin(
  origin: string,
  token: unknown,
  state: unknown,
  returnOrigin: unknown,
  purpose: MewlinkOwnerLoginPurpose,
  fetchImpl: typeof fetch = fetch,
): Promise<{ identity: MewlinkIdentity; setupToken?: string }> {
  const expired = () => new MewlinkAccessError(400, '로그인 요청이 만료됐습니다. 다시 시도하세요.')
  if (typeof state !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(state)) throw expired()
  const key = stateHash(state)
  const record = pending.get(key)
  pending.delete(key)
  if (!record || record.expiresAt <= Date.now() || record.purpose !== purpose) throw expired()
  const invalid = new MewlinkAccessError(401, 'Mewlink 로그인을 확인하지 못했습니다. 다시 시도하세요.')
  const centralKey = await fetchCentralKey(origin, fetchImpl)
  const claims = await verifyRemoteToken(token as string, centralKey, origin, 'mew-owner-login').catch(() => { throw invalid })
  const identity = parseMewlinkIdentity(claims.identity, origin)
  if (
    !identity
    || claims.sub !== identity.subject
    || claims.state !== state
    || claims.purpose !== purpose
    || typeof returnOrigin !== 'string'
    || claims.returnOrigin !== returnOrigin
  ) throw invalid
  return { identity, setupToken: record.setupToken }
}
