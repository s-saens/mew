import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR, DataFileError, readJsonFile, writeFileAtomic } from './dataDir.ts'
import type { MewlinkAccessRequest, MewlinkIdentityLink } from '../shared/mewlink-identity.ts'
import { gitConnections } from './git-connections.ts'
import { removeReleaseProviderAccount } from './release-providers.ts'
import { gitProviders } from './git-providers.ts'
import { hasExistingInstallationData, readOwnerSetupState, sealOwnerSetup, withAccountStorageLock } from './account-storage.ts'

// Local owner authentication. Legacy account records stay in place for offline recovery.
// - 비밀번호: scrypt (Node 내장, per-user salt, 타이밍 안전 비교)
// - 세션: 서버측 저장 — 파일에는 토큰의 sha256만 남겨 파일이 유출돼도 세션 위조가 불가능하다
const USERS_FILE = path.join(DATA_DIR, 'users.json')
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json')

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000
export const TRUSTED_DEVICE_TTL_MS = 90 * 24 * 60 * 60 * 1000
const TRUSTED_DEVICE_RENEW_INTERVAL_MS = 24 * 60 * 60 * 1000

// scrypt 파라미터 (OWASP 권장 수준). 해시 문자열에 함께 기록하므로 나중에 올려도 기존 해시는 검증된다.
const SCRYPT_N = 32768
const SCRYPT_R = 8
const SCRYPT_P = 1
const SCRYPT_KEYLEN = 64
const SCRYPT_MAXMEM = 128 * 1024 * 1024

export const PASSWORD_MIN_LENGTH = 10
export const PASSWORD_MAX_LENGTH = 256

export const ACCOUNT_ROLES = ['owner', 'manager', 'member'] as const
export type AccountRole = (typeof ACCOUNT_ROLES)[number]

export function isAccountRole(v: unknown): v is AccountRole {
  return typeof v === 'string' && (ACCOUNT_ROLES as readonly string[]).includes(v)
}

export interface UserRecord {
  /** Stable local account key. Legacy accounts retain their email key for existing settings and ACLs. */
  id?: string
  hasPassword?: boolean
  contactEmail?: string
  hash: string
  /** owner: 역할 부여·계정 추가 포함 전권. manager: 터미널·에이전트 포함 전권(계정 관리 제외). member: 터미널·에이전트만 불가 */
  role: AccountRole
  mustChangePassword: boolean
  createdAt: number
  /** 이 시각 이전에 만든 세션은 전부 무효 — CLI reset·비밀번호 변경의 크로스 프로세스 세션 폐기 수단 */
  passwordChangedAt: number
  /** 화면에 쓰는 이름. 없으면 이메일의 @ 앞부분을 쓴다(기존 계정 호환). */
  displayName?: string
  /** 설정 화면에서 검증한 안전한 래스터 이미지 data URL. */
  avatarDataUrl?: string
}

export interface UserProfile {
  email: string
  displayName: string
  avatarDataUrl: string | null
}

/** role 필드가 없는 구버전 레코드(마이그레이션 이전 users.json)는 member로 취급한다 */
function normalizeRecord(record: UserRecord): UserRecord {
  return isAccountRole(record.role) ? record : { ...record, role: 'member' }
}

interface LegacyUsersFile {
  version: 1
  users: Record<string, UserRecord>
}

export interface LocalAccountRecord {
  id: string
  role: AccountRole
  createdAt: number
  displayName?: string
  avatarDataUrl?: string
  contactEmail?: string
}

interface PasswordCredential {
  email: string
  hash: string
  mustChangePassword: boolean
  passwordChangedAt: number
}

export interface StoredMewlinkRequest extends MewlinkAccessRequest {
  expiresAt: number
  decidedAt?: number
}

/** Profile, credentials, and approved identities share one atomic transaction boundary. */
export interface AccountDirectory {
  version: 2
  ownerId?: string
  accounts: Record<string, LocalAccountRecord>
  passwordCredentials: Record<string, PasswordCredential>
  mewlinkIdentities: Record<string, MewlinkIdentityLink>
  mewlinkRequests: Record<string, StoredMewlinkRequest>
}

const SESSION_LAST_ACTIVE_UPDATE_MS = 5 * 60 * 1000

interface SessionRecord {
  /** Safe public ID for session listing and targeted revocation (never the token hash). */
  id?: string
  email: string
  createdAt: number
  lastActiveAt?: number
  expiresAt: number
  userAgent?: string
  authenticationMethod?: 'password' | 'mewlink'
  accountCreatedAt?: number
  passwordChangedAt?: number
  /** A direct Mewlink sign-in stays valid only while this exact binding remains the owner's single binding. */
  credentialId?: string
  trustedDevice?: {
    id: string
    label: string
    authenticationMethod: 'password' | 'mewlink'
    passwordChangedAt: number
    credentialId?: string
  }
}

export interface SessionDeviceSummary {
  id: string
  current: boolean
  deviceLabel: string
  browser: string
  os: string
  authenticationMethod: 'password' | 'mewlink'
  trustedDevice: boolean
  createdAt: number
  lastActiveAt: number
  expiresAt: number
}

// ---------- 파일 유틸 ----------

// ---------- 비밀번호 ----------

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16)
  const key = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM,
  })
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64')}$${key.toString('base64')}`
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false
  const [, nStr, rStr, pStr, saltB64, keyB64] = parts
  const salt = Buffer.from(saltB64, 'base64')
  const expected = Buffer.from(keyB64, 'base64')
  try {
    const actual = crypto.scryptSync(password, salt, expected.length, {
      N: Number(nStr),
      r: Number(rStr),
      p: Number(pStr),
      maxmem: SCRYPT_MAXMEM,
    })
    return crypto.timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}

// 존재하지 않는 이메일에도 같은 비용의 scrypt를 돌려 사용자 존재 여부를 응답 시간으로 노출하지 않는다
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex'))

export function verifyAgainstDummy(password: string) {
  verifyPassword(password, DUMMY_HASH)
}

/** 비밀번호 정책 위반이면 사용자에게 보여줄 메시지를, 통과하면 null을 반환 */
export function validateNewPassword(password: string, email: string): string | null {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH) {
    return `비밀번호는 ${PASSWORD_MIN_LENGTH}자 이상이어야 합니다`
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return `비밀번호는 ${PASSWORD_MAX_LENGTH}자 이하여야 합니다`
  }
  if (password.toLowerCase() === email.toLowerCase()) {
    return '아이디 또는 이메일과 같은 비밀번호는 쓸 수 없습니다'
  }
  return null
}

/** 임시 비밀번호 — 헷갈리는 문자(0/O, 1/l/I)를 뺀 알파벳으로 생성 */
export function generateTempPassword(): string {
  const alphabet = 'abcdefghijkmnpqrstuvwxyzACDEFGHJKLMNPQRSTUVWXYZ23456789'
  let out = ''
  for (let i = 0; i < 16; i++) out += alphabet[crypto.randomInt(alphabet.length)]
  return out
}

export function normalizeEmail(email: unknown): string {
  return String(email ?? '').trim().toLowerCase()
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254
}

/** Accepts either an email address or a simple login ID (3-64 chars: a-z, 0-9, ., _, -). */
export function isValidLoginId(value: string): boolean {
  return isValidEmail(value) || /^[a-z0-9][a-z0-9._-]{2,63}$/.test(value)
}

// ---------- 사용자 저장소 ----------
// CLI(별도 프로세스)가 파일을 고치는 즉시 서버에도 반영돼야 하므로 mtime이 바뀌면 다시 읽는다.

let usersCache: AccountDirectory | null = null
let usersCacheStamp = ''

function emptyAccountDirectory(): AccountDirectory {
  return { version: 2, accounts: {}, passwordCredentials: {}, mewlinkIdentities: {}, mewlinkRequests: {} }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function migrateUsers(value: unknown): AccountDirectory {
  const invalid = () => { throw new DataFileError('계정 상태 파일 형식이 올바르지 않습니다: users.json') }
  if (!isRecord(value)) return invalid()
  if (value.version === 2) {
    if (![value.accounts, value.passwordCredentials, value.mewlinkIdentities, value.mewlinkRequests].every(isRecord)) return invalid()
    const parsed = value as unknown as AccountDirectory
    for (const [id, account] of Object.entries(parsed.accounts)) {
      if (!isRecord(account) || account.id !== id || !id || id !== normalizeEmail(id)
        || !isAccountRole(account.role) || !Number.isFinite(account.createdAt) || account.createdAt < 0) return invalid()
    }
    if (parsed.ownerId !== undefined && (typeof parsed.ownerId !== 'string'
      || !Object.hasOwn(parsed.accounts, parsed.ownerId) || parsed.accounts[parsed.ownerId].role !== 'owner')) return invalid()
    for (const credential of Object.values(parsed.passwordCredentials)) {
      if (!isRecord(credential) || typeof credential.email !== 'string' || typeof credential.hash !== 'string'
        || typeof credential.mustChangePassword !== 'boolean' || !Number.isFinite(credential.passwordChangedAt)
        || credential.passwordChangedAt < 0) return invalid()
    }
    if (!Object.values(parsed.mewlinkIdentities).every(isRecord) || !Object.values(parsed.mewlinkRequests).every(isRecord)) return invalid()
    return parsed
  }
  if (value.version !== 1 || !isRecord(value.users)) return invalid()
  const parsed = value as unknown as LegacyUsersFile
  const directory = emptyAccountDirectory()
  for (const [email, raw] of Object.entries(parsed.users)) {
    if (!isRecord(raw) || typeof raw.hash !== 'string' || !Number.isFinite(raw.createdAt)) return invalid()
    const record = normalizeRecord(raw), id = normalizeEmail(email)
    directory.accounts[id] = accountProfile(id, record)
    directory.passwordCredentials[id] = {
      email: id, hash: record.hash, mustChangePassword: record.mustChangePassword,
      passwordChangedAt: record.passwordChangedAt,
    }
  }
  return directory
}

function loadUsers(): AccountDirectory {
  let stamp: string
  try {
    const stat = fs.statSync(USERS_FILE)
    stamp = `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}`
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    usersCache = null
    return emptyAccountDirectory()
  }
  if (usersCache && stamp === usersCacheStamp) return usersCache
  const loaded = migrateUsers(readJsonFile<unknown>(USERS_FILE))
  if (Object.keys(loaded.accounts).length) sealOwnerSetup()
  usersCache = loaded
  usersCacheStamp = stamp
  return usersCache
}

function saveUsers(data: AccountDirectory) {
  if (Object.keys(data.accounts).length) sealOwnerSetup()
  writeFileAtomic(USERS_FILE, JSON.stringify(data, null, 2) + '\n')
  usersCache = null
}

export function readAccountDirectory(): AccountDirectory {
  return structuredClone(loadUsers())
}

/** Mutations are synchronous and save once; failed approvals cannot leave orphan accounts. */
export function mutateAccountDirectory<T>(update: (directory: AccountDirectory) => T): T {
  return withAccountStorageLock(() => {
    usersCache = null
    const data = readAccountDirectory()
    const result = update(data)
    saveUsers(data)
    return result
  })
}

function accountProfile(id: string, record: UserRecord): LocalAccountRecord {
  return {
    id, role: isAccountRole(record.role) ? record.role : 'member', createdAt: record.createdAt,
    ...(record.displayName !== undefined ? { displayName: record.displayName } : {}),
    ...(record.avatarDataUrl !== undefined ? { avatarDataUrl: record.avatarDataUrl } : {}),
    ...(record.contactEmail !== undefined ? { contactEmail: record.contactEmail } : isValidEmail(id) ? { contactEmail: id } : {}),
  }
}

/** Never choose among legacy administrators on behalf of the installation operator. */
export function activeOwnerId(directory: AccountDirectory): string | null {
  if (directory.ownerId !== undefined) return directory.ownerId
  const owners = Object.values(directory.accounts).filter(account => account.role === 'owner')
  return owners.length === 1 ? owners[0].id : null
}

export function getUser(accountId: string): UserRecord | null {
  const data = loadUsers(), id = normalizeEmail(accountId)
  return activeOwnerId(data) === id ? userRecord(data, id) : null
}

function userRecord(data: AccountDirectory, id: string): UserRecord {
  const profile = data.accounts[id], credential = Object.hasOwn(data.passwordCredentials, id) ? data.passwordCredentials[id] : undefined
  return {
    ...profile, role: isAccountRole(profile.role) ? profile.role : 'member',
    hasPassword: !!credential?.hash, hash: credential?.hash ?? '',
    mustChangePassword: credential?.mustChangePassword ?? false,
    passwordChangedAt: credential?.passwordChangedAt ?? 0,
  }
}

function fallbackDisplayName(email: string): string {
  return email.split('@')[0] || email
}

/** 비밀번호 해시·역할을 빼고 협업 화면에 내보내도 되는 사용자 정보만 만든다. */
export function userProfile(email: string, record: UserRecord): UserProfile {
  return {
    email,
    displayName: record.displayName?.trim() || fallbackDisplayName(email),
    avatarDataUrl: record.avatarDataUrl ?? null,
  }
}

export function validateDisplayName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const name = value.trim()
  const hasControl = Array.from(name).some((char) => {
    const code = char.codePointAt(0) ?? 0
    return code <= 0x1f || code === 0x7f
  })
  if (!name || name.length > 50 || hasControl) return null
  return name
}

const AVATAR_DATA_URL = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/
const MAX_AVATAR_BYTES = 512 * 1024

/** SVG는 data URL 안에서도 스크립트 표면이 되므로 정지 래스터 포맷만 받는다. */
export function validateAvatarDataUrl(value: unknown): string | null | undefined {
  if (value === null) return null
  if (typeof value !== 'string') return undefined
  const matched = AVATAR_DATA_URL.exec(value)
  if (!matched) return undefined
  try {
    return Buffer.from(matched[2], 'base64').length <= MAX_AVATAR_BYTES ? value : undefined
  } catch {
    return undefined
  }
}

export function listUsers(): { email: string; record: UserRecord }[] {
  const data = loadUsers(), email = activeOwnerId(data)
  return email ? [{ email, record: userRecord(data, email) }] : []
}

export function ownerMewlinkLinks(data: AccountDirectory, owner: string): MewlinkIdentityLink[] {
  return Object.values(data.mewlinkIdentities).filter(link => link.accountId === owner)
}

/** Pin the account and its bindings to the same directory revision for this authentication check. */
export function readOwnerMewlinkState() {
  const data = loadUsers(), email = activeOwnerId(data)
  if (!email) return { owner: null, links: [] }
  return { owner: { email, record: userRecord(data, email) }, links: structuredClone(ownerMewlinkLinks(data, email)) }
}

export function createInitialOwner(accountId: string, record: UserRecord): void {
  mutateAccountDirectory(data => {
    const state = readOwnerSetupState()
    if (Object.keys(data.accounts).length || state?.state === 'closed' || (!state && hasExistingInstallationData()) || record.role !== 'owner') {
      throw new Error('Owner setup is closed. Use the local users CLI for recovery.')
    }
    writeUser(data, normalizeEmail(accountId), record)
  })
}

/** Restore an ownerless legacy installation locally, leaving its previous accounts inactive. */
export function recoverMissingOwner(accountId?: string): { email: string; password: string } {
  return mutateAccountDirectory(data => {
    if (Object.values(data.accounts).some(account => account.role === 'owner')) throw new Error('This installation already has an owner.')
    let email: string
    if (Object.keys(data.accounts).length) {
      email = normalizeEmail(accountId)
      if (!isValidEmail(email) || Object.hasOwn(data.accounts, email)) throw new Error('Choose a new email to keep archived accounts separate.')
    } else {
      if (readOwnerSetupState()?.state !== 'closed') throw new Error('Use first-owner setup on a fresh installation.')
      if (accountId !== undefined) throw new Error('Run recover-owner without an email to generate a new login for the missing account directory.')
      email = `recovery-${crypto.randomUUID()}@mew.invalid`
    }
    const password = generateTempPassword(), now = Date.now()
    writeUser(data, email, { role: 'owner', hash: hashPassword(password), createdAt: now, passwordChangedAt: now, mustChangePassword: true })
    data.ownerId = email
    return { email, password }
  })
}

export function updateOwner(accountId: string, previous: UserRecord, record: UserRecord): boolean {
  return mutateAccountDirectory(data => {
    const id = normalizeEmail(accountId)
    if (activeOwnerId(data) !== id || record.role !== 'owner') return false
    const profile = data.accounts[id], password = data.passwordCredentials[id]
    if (profile.createdAt !== previous.createdAt || profile.displayName !== previous.displayName
      || profile.avatarDataUrl !== previous.avatarDataUrl || previous.hash !== (password?.hash ?? '')
      || previous.passwordChangedAt !== (password?.passwordChangedAt ?? 0)) return false
    writeUser(data, id, record)
    return true
  })
}

function writeUser(data: AccountDirectory, id: string, record: UserRecord) {
  const previous = Object.hasOwn(data.passwordCredentials, id) ? data.passwordCredentials[id] : undefined
  data.accounts[id] = accountProfile(id, record)
  if (record.hash || previous) data.passwordCredentials[id] = {
    email: previous?.email ?? record.contactEmail ?? id,
    hash: record.hash, mustChangePassword: record.mustChangePassword,
    passwordChangedAt: record.passwordChangedAt,
  }
}

export function upsertUser(accountId: string, record: UserRecord) {
  return mutateAccountDirectory(data => writeUser(data, normalizeEmail(accountId), record))
}

/** The host operator can disambiguate existing owners without moving or deleting anyone's data. */
export function selectInstallationOwner(accountId: string): void {
  mutateAccountDirectory(data => {
    const id = normalizeEmail(accountId)
    if (!Object.hasOwn(data.accounts, id) || data.accounts[id].role !== 'owner') throw new Error('Select an existing owner account.')
    const active = activeOwnerId(data)
    if (active === id) return
    if (active) throw new Error('This installation already has an owner.')
    data.ownerId = id
  })
}

/** Revoke stored sessions and integration credentials, including after an atomic account merge. */
export function revokeAccountCredentials(accountId: string): void {
  const key = normalizeEmail(accountId)
  for (const provider of gitProviders) gitConnections.remove(key, provider.id, provider.host)
  removeReleaseProviderAccount(key)
  revokeUserSessions(key)
}

/** Revoke browser tokens without deleting independent Git or Mewlink credentials. */
export function revokeUserSessions(accountId: string): void {
  const key = normalizeEmail(accountId)
  ensureSessionsLoaded()
  let sessionsChanged = false
  for (const [hash, session] of sessions) {
    if (session.email === key) { sessions.delete(hash); sessionsChanged = true }
  }
  if (sessionsChanged) persistSessions()
}

export function removeUser(accountId: string): boolean {
  const key = normalizeEmail(accountId)
  if (!Object.hasOwn(loadUsers().accounts, key)) return false
  revokeAccountCredentials(key)
  fs.rmSync(path.join(DATA_DIR, 'agent-accounts', crypto.createHash('sha256').update(key).digest('hex'), 'mcp'), { recursive: true, force: true })
  return mutateAccountDirectory(data => {
    delete data.accounts[key]
    delete data.passwordCredentials[key]
    for (const [id, link] of Object.entries(data.mewlinkIdentities)) if (link.accountId === key) delete data.mewlinkIdentities[id]
    for (const [id, request] of Object.entries(data.mewlinkRequests)) if (request.accountId === key) delete data.mewlinkRequests[id]
    return true
  })
}

// ---------- 세션 저장소 ----------

const sessions = new Map<string, SessionRecord>()
let sessionsLoaded = false

function tokenHash(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex')
}

function ensureSessionsLoaded() {
  if (sessionsLoaded) return
  sessionsLoaded = true
  let migrated = false
  try {
    const parsed = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf-8')) as Record<string, SessionRecord>
    const now = Date.now()
    for (const [hash, rec] of Object.entries(parsed)) {
      if (rec.expiresAt > now) {
        if (!rec.id) { rec.id = crypto.randomBytes(16).toString('hex'); migrated = true }
        if (!rec.lastActiveAt) { rec.lastActiveAt = rec.createdAt; migrated = true }
        sessions.set(hash, rec)
      }
    }
    if (migrated) persistSessions()
  } catch {
    // 파일이 없거나 깨졌으면 빈 상태에서 시작 — 로그인만 다시 하면 된다
  }
}

function persistSessions() {
  ensureSessionsLoaded()
  writeFileAtomic(SESSIONS_FILE, JSON.stringify(Object.fromEntries(sessions), null, 2) + '\n')
}

function sanitizeUserAgent(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim().slice(0, 300)
  return trimmed || undefined
}

export function parseSessionDevice(userAgent?: string, trustedLabel?: string): { deviceLabel: string; browser: string; os: string } {
  if (trustedLabel) return { deviceLabel: trustedLabel, browser: 'Mewlink', os: 'Remote' }
  const ua = userAgent ?? ''
  if (!ua) return { deviceLabel: 'Unknown device', browser: 'Browser', os: '' }
  const browser = /Edg\//.test(ua) ? 'Edge'
    : /OPR\/|Opera/.test(ua) ? 'Opera'
    : /CriOS\/|Chrome\//.test(ua) ? 'Chrome'
    : /FxiOS\/|Firefox\//.test(ua) ? 'Firefox'
    : /Safari\//.test(ua) && !/Chrome\//.test(ua) ? 'Safari'
    : /curl\//i.test(ua) ? 'curl'
    : 'Browser'
  const os = /iPhone/.test(ua) ? 'iPhone'
    : /iPad/.test(ua) ? 'iPad'
    : /Android/.test(ua) ? 'Android'
    : /Mac OS X|Macintosh/.test(ua) ? 'macOS'
    : /Windows/.test(ua) ? 'Windows'
    : /CrOS/.test(ua) ? 'ChromeOS'
    : /Linux/.test(ua) ? 'Linux'
    : ''
  return { deviceLabel: os ? `${browser} · ${os}` : browser, browser, os }
}

export interface SessionMeta {
  userAgent?: string
  authenticationMethod?: 'password' | 'mewlink'
}

/** 로그인 성공 시 호출 — 원본 토큰은 이 반환값으로 한 번만 노출된다 */
export function createSession(email: string, user = getUser(email), credentialId?: string, meta?: SessionMeta): string {
  ensureSessionsLoaded()
  const token = crypto.randomBytes(32).toString('base64url')
  const now = Date.now()
  const userAgent = sanitizeUserAgent(meta?.userAgent)
  const authenticationMethod = meta?.authenticationMethod ?? (credentialId ? 'mewlink' : 'password')
  sessions.set(tokenHash(token), {
    id: crypto.randomBytes(16).toString('hex'),
    email: normalizeEmail(email),
    accountCreatedAt: user?.createdAt ?? -1, passwordChangedAt: user?.passwordChangedAt ?? -1,
    createdAt: now,
    lastActiveAt: now,
    expiresAt: now + SESSION_TTL_MS,
    authenticationMethod,
    ...(userAgent ? { userAgent } : {}),
    ...(credentialId ? { credentialId } : {}),
  })
  persistSessions()
  return token
}

export interface AuthenticatedSession {
  email: string
  user: UserRecord
  authenticationMethod?: 'password' | 'mewlink'
  /** Pins a remote session to the exact owner-approved binding, including its revocation. */
  credentialId?: string
  trustedDevice?: { id: string; label: string }
}

export function validateRemoteDeviceLabel(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const label = value.trim()
  const hasControl = Array.from(label).some(character => {
    const code = character.codePointAt(0) ?? 0
    return code <= 0x1f || (code >= 0x7f && code <= 0x9f)
  })
  return label && label.length <= 120 && !hasControl ? label : null
}

/** A trusted token is usable only after the transport has proved possession of this browser key. */
export function createTrustedDeviceSession(session: AuthenticatedSession, browserKey: string, label: string, previousToken: string | null = null): string {
  if (!/^[A-Za-z0-9_-]{43}$/.test(browserKey) || !validateRemoteDeviceLabel(label) || session.user.mustChangePassword) throw new Error('invalid-trusted-device')
  if (session.authenticationMethod === 'mewlink' && !session.credentialId) throw new Error('invalid-trusted-identity')
  ensureSessionsLoaded()
  const token = crypto.randomBytes(32).toString('base64url'), now = Date.now()
  sessions.set(tokenHash(token), {
    id: crypto.randomBytes(16).toString('hex'),
    email: session.email, createdAt: now, lastActiveAt: now, expiresAt: now + TRUSTED_DEVICE_TTL_MS,
    accountCreatedAt: session.user.createdAt, passwordChangedAt: session.user.passwordChangedAt,
    authenticationMethod: session.authenticationMethod ?? 'password',
    trustedDevice: {
      id: browserKey, label: validateRemoteDeviceLabel(label)!,
      authenticationMethod: session.authenticationMethod ?? 'password',
      passwordChangedAt: session.user.passwordChangedAt,
      ...(session.credentialId ? { credentialId: session.credentialId } : {}),
    },
  })
  if (previousToken) sessions.delete(tokenHash(previousToken))
  persistSessions()
  return token
}

/** 토큰 검증 — 만료·사용자 삭제·비밀번호 변경(passwordChangedAt) 시 모두 무효 처리 */
export function getSession(token: string | null, browserKey?: string, options?: { touch?: boolean }): AuthenticatedSession | null {
  if (!token) return null
  ensureSessionsLoaded()
  const hash = tokenHash(token)
  const rec = sessions.get(hash)
  if (!rec) return null
  if (rec.trustedDevice && rec.trustedDevice.id !== browserKey) return null
  const now = Date.now()
  if (rec.expiresAt <= now) {
    sessions.delete(hash)
    persistSessions()
    return null
  }
  const user = getUser(rec.email)
  if (!user || (rec.accountCreatedAt !== undefined && rec.accountCreatedAt !== user.createdAt)
    || (rec.passwordChangedAt !== undefined ? rec.passwordChangedAt !== user.passwordChangedAt : rec.createdAt < user.passwordChangedAt)
    || (rec.trustedDevice && rec.trustedDevice.passwordChangedAt !== user.passwordChangedAt)) {
    sessions.delete(hash)
    persistSessions()
    return null
  }
  const touchNeeded = options?.touch && now - (rec.lastActiveAt ?? 0) >= SESSION_LAST_ACTIVE_UPDATE_MS
  const device = rec.trustedDevice
  const credentialId = device ? device.authenticationMethod === 'mewlink' ? device.credentialId ?? '' : undefined : rec.credentialId
  if (credentialId !== undefined) {
    const data = loadUsers()
    const link = credentialId && Object.hasOwn(data.mewlinkIdentities, credentialId) ? data.mewlinkIdentities[credentialId] : null
    if (!link || link.accountId !== rec.email || ownerMewlinkLinks(data, rec.email).length !== 1) {
      sessions.delete(hash)
      persistSessions()
      return null
    }
    if (touchNeeded) rec.lastActiveAt = now
    if (device) renewTrustedSession(rec)
    else if (touchNeeded) persistSessions()
    return { email: rec.email, user: { ...user, mustChangePassword: false }, authenticationMethod: 'mewlink', credentialId, ...(device ? { trustedDevice: { id: device.id, label: device.label } } : {}) }
  }
  if (touchNeeded) rec.lastActiveAt = now
  if (device) renewTrustedSession(rec)
  else if (touchNeeded) persistSessions()
  return { email: rec.email, user, authenticationMethod: 'password', ...(device ? { trustedDevice: { id: device.id, label: device.label } } : {}) }
}

function isValidSessionRecord(rec: SessionRecord, user: UserRecord, data: AccountDirectory, now: number): boolean {
  if (rec.expiresAt <= now) return false
  if ((rec.accountCreatedAt !== undefined && rec.accountCreatedAt !== user.createdAt)
    || (rec.passwordChangedAt !== undefined ? rec.passwordChangedAt !== user.passwordChangedAt : rec.createdAt < user.passwordChangedAt)
    || (rec.trustedDevice && rec.trustedDevice.passwordChangedAt !== user.passwordChangedAt)) return false
  const credentialId = rec.trustedDevice
    ? rec.trustedDevice.authenticationMethod === 'mewlink' ? rec.trustedDevice.credentialId ?? '' : undefined
    : rec.credentialId
  if (credentialId !== undefined) {
    const link = credentialId && Object.hasOwn(data.mewlinkIdentities, credentialId) ? data.mewlinkIdentities[credentialId] : null
    if (!link || link.accountId !== rec.email || ownerMewlinkLinks(data, rec.email).length !== 1) return false
  }
  return true
}

export function listAccountSessions(accountId: string, currentToken: string | null): SessionDeviceSummary[] {
  ensureSessionsLoaded()
  const key = normalizeEmail(accountId)
  const currentHash = currentToken ? tokenHash(currentToken) : null
  const user = getUser(key)
  if (!user) return []
  const data = loadUsers()
  const now = Date.now()
  let changed = false
  const list: SessionDeviceSummary[] = []
  for (const [hash, rec] of sessions) {
    if (rec.email !== key) continue
    if (!isValidSessionRecord(rec, user, data, now)) {
      sessions.delete(hash)
      changed = true
      continue
    }
    if (!rec.id) { rec.id = crypto.randomBytes(16).toString('hex'); changed = true }
    const device = parseSessionDevice(rec.userAgent, rec.trustedDevice?.label)
    const authenticationMethod = rec.trustedDevice?.authenticationMethod ?? rec.authenticationMethod ?? (rec.credentialId ? 'mewlink' : 'password')
    list.push({
      id: rec.id,
      current: currentHash !== null && hash === currentHash,
      ...device,
      authenticationMethod,
      trustedDevice: Boolean(rec.trustedDevice),
      createdAt: rec.createdAt,
      lastActiveAt: rec.lastActiveAt ?? rec.createdAt,
      expiresAt: rec.expiresAt,
    })
  }
  if (changed) persistSessions()
  list.sort((a, b) => Number(b.current) - Number(a.current) || b.lastActiveAt - a.lastActiveAt)
  return list
}

export function revokeSessionById(accountId: string, sessionId: string, currentToken: string | null): { revoked: boolean; current: boolean } {
  ensureSessionsLoaded()
  const key = normalizeEmail(accountId)
  const currentHash = currentToken ? tokenHash(currentToken) : null
  for (const [hash, rec] of sessions) {
    if (rec.email === key && rec.id === sessionId) {
      sessions.delete(hash)
      persistSessions()
      return { revoked: true, current: currentHash !== null && hash === currentHash }
    }
  }
  return { revoked: false, current: false }
}

export function revokeOtherSessions(accountId: string, currentToken: string | null): number {
  ensureSessionsLoaded()
  const key = normalizeEmail(accountId)
  const currentHash = currentToken ? tokenHash(currentToken) : null
  let revoked = 0
  for (const [hash, rec] of sessions) {
    if (rec.email === key && hash !== currentHash) {
      sessions.delete(hash)
      revoked++
    }
  }
  if (revoked > 0) persistSessions()
  return revoked
}

function renewTrustedSession(record: SessionRecord) {
  const now = Date.now()
  if (record.expiresAt <= now + TRUSTED_DEVICE_TTL_MS - TRUSTED_DEVICE_RENEW_INTERVAL_MS) {
    record.expiresAt = now + TRUSTED_DEVICE_TTL_MS
    persistSessions()
  }
}

/** Active connections renew at most once daily; a successful key-proven resume also resets inactivity. */
export function resumeRemoteSession(token: string, browserKey?: string): AuthenticatedSession | null {
  const session = getSession(token, browserKey)
  if (session?.trustedDevice) {
    sessions.get(tokenHash(token))!.expiresAt = Date.now() + TRUSTED_DEVICE_TTL_MS
    persistSessions()
  }
  return session
}

export function destroySession(token: string | null) {
  if (!token) return
  ensureSessionsLoaded()
  if (sessions.delete(tokenHash(token))) persistSessions()
}

// ---------- 로그인 레이트리밋 (브루트포스 방어) ----------

const RATE_WINDOW_MS = 15 * 60 * 1000
const RATE_MAX_FAILURES = 10

const loginFailures = new Map<string, { count: number; windowStart: number }>()

function pruneFailures(now: number) {
  for (const [key, rec] of loginFailures) {
    if (now - rec.windowStart > RATE_WINDOW_MS) loginFailures.delete(key)
  }
}

export function isLoginBlocked(ip: string, email: string): boolean {
  const now = Date.now()
  pruneFailures(now)
  for (const key of [`ip:${ip}`, `email:${email}`]) {
    const rec = loginFailures.get(key)
    if (rec && rec.count >= RATE_MAX_FAILURES) return true
  }
  return false
}

export function registerLoginFailure(ip: string, email: string) {
  const now = Date.now()
  for (const key of [`ip:${ip}`, `email:${email}`]) {
    const rec = loginFailures.get(key)
    if (!rec || now - rec.windowStart > RATE_WINDOW_MS) {
      loginFailures.set(key, { count: 1, windowStart: now })
    } else {
      rec.count++
    }
  }
}

export function clearLoginFailures(ip: string, email: string) {
  loginFailures.delete(`ip:${ip}`)
  loginFailures.delete(`email:${email}`)
}
