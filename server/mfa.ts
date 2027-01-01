import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import QRCode from 'qrcode'
import { DATA_DIR, readJsonFile, writeFileAtomic } from './dataDir.ts'

const MFA_FILE = path.join(DATA_DIR, 'owner-mfa.json')
const MFA_KEY_FILE = path.join(DATA_DIR, 'mfa.key')
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const TOTP_SECRET = /^[A-Z2-7]{32}$/
const TOTP_PERIOD_SECONDS = 30
const ISSUER = 'Mew'
const ENROLL_TTL_MS = 10 * 60_000
const LOGIN_CHALLENGE_TTL_MS = 5 * 60_000
const MAX_CHALLENGES = 256
const MAX_LOGIN_ATTEMPTS = 5

interface StoredTotp {
  secret: string
  lastStep: number
  enabledAt: number
}

interface StoredAccountMfa {
  totp?: StoredTotp
  recoveryHashes: string[]
  updatedAt: number
}

interface MfaStoreFile {
  version: 1
  accounts: Record<string, StoredAccountMfa>
}

export interface MfaStatus {
  enabled: boolean
  hasRecoveryCodes: boolean
  recoveryCodeCount: number
}

interface PendingEnrollment {
  accountId: string
  secret: string
  expiresAt: number
}

interface PendingLoginChallenge {
  accountId: string
  attempts: number
  expiresAt: number
}

const pendingEnrollments = new Map<string, PendingEnrollment>()
const pendingLoginChallenges = new Map<string, PendingLoginChallenge>()

function randomBase32(bytes: number): string {
  let value = 0
  let bits = 0
  let output = ''
  for (const byte of crypto.randomBytes(bytes)) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      output += BASE32[(value >>> bits) & 31]
    }
  }
  return bits ? output + BASE32[(value << (5 - bits)) & 31] : output
}

function decodeBase32(secret: string): Buffer {
  if (!TOTP_SECRET.test(secret)) throw new Error('Invalid TOTP secret')
  const bytes = Buffer.alloc(20)
  let value = 0
  let bits = 0
  let position = 0
  for (const char of secret) {
    value = (value << 5) | BASE32.indexOf(char)
    bits += 5
    if (bits >= 8) {
      bits -= 8
      bytes[position++] = (value >>> bits) & 255
    }
  }
  return bytes
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex')
}

function getOrCreateStorageKey(): Buffer {
  try {
    const existing = fs.readFileSync(MFA_KEY_FILE)
    if (existing.length === 32) return existing
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const key = crypto.randomBytes(32)
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 })
  const temp = `${MFA_KEY_FILE}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(temp, key, { mode: 0o600 })
  fs.renameSync(temp, MFA_KEY_FILE)
  return key
}

function encryptSecret(accountId: string, secret: string): string {
  if (!TOTP_SECRET.test(secret)) throw new Error('Invalid TOTP secret')
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', getOrCreateStorageKey(), iv)
  cipher.setAAD(Buffer.from(accountId, 'utf8'))
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`
}

function decryptSecret(accountId: string, stored: string): string {
  const parts = stored.split('.')
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('Invalid encrypted TOTP secret')
  const iv = Buffer.from(parts[1], 'base64url')
  const tag = Buffer.from(parts[2], 'base64url')
  const ciphertext = Buffer.from(parts[3], 'base64url')
  const decipher = crypto.createDecipheriv('aes-256-gcm', getOrCreateStorageKey(), iv)
  decipher.setAAD(Buffer.from(accountId, 'utf8'))
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
}

function readStore(): MfaStoreFile {
  const data = readJsonFile<MfaStoreFile>(MFA_FILE)
  if (!data || data.version !== 1 || !data.accounts || typeof data.accounts !== 'object') {
    return { version: 1, accounts: {} }
  }
  return data
}

function writeStore(data: MfaStoreFile): void {
  writeFileAtomic(MFA_FILE, JSON.stringify(data, null, 2) + '\n')
}

function hotpCode(key: Buffer, step: number): string {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const digest = crypto.createHmac('sha1', key).update(counter).digest()
  const offset = digest[digest.length - 1] & 0x0f
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

export function verifyTotpCode(secret: string, code: unknown, lastStep: number, now = Date.now()): number | null {
  if (typeof code !== 'string') return null
  const normalized = code.replace(/\s+/g, '')
  if (!/^\d{6}$/.test(normalized)) return null
  const key = decodeBase32(secret)
  const currentStep = Math.floor(now / (TOTP_PERIOD_SECONDS * 1000))
  const presented = Buffer.from(normalized, 'utf8')
  for (let step = currentStep + 1; step >= Math.max(currentStep - 1, lastStep + 1, 0); step--) {
    const expected = Buffer.from(hotpCode(key, step), 'utf8')
    if (crypto.timingSafeEqual(expected, presented)) return step
  }
  return null
}

function generateRecoveryCodes(): string[] {
  return Array.from({ length: 10 }, () => randomBase32(10).match(/.{4}/g)!.join('-'))
}

function hashRecoveryCode(code: unknown): string | null {
  if (typeof code !== 'string' || code.length > 64 || !/^[A-Za-z2-7 \t\r\n-]+$/.test(code)) return null
  const normalized = code.replace(/[ \t\r\n-]/g, '').toUpperCase()
  return /^[A-Z2-7]{16}$/.test(normalized) ? sha256Hex(normalized) : null
}

function pruneMap<T extends { expiresAt: number }>(map: Map<string, T>, now = Date.now()) {
  for (const [key, entry] of map) {
    if (entry.expiresAt <= now) map.delete(key)
  }
  while (map.size >= MAX_CHALLENGES) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
    else break
  }
}

export function isTotpEnabled(accountId: string): boolean {
  const entry = readStore().accounts[accountId]
  return Boolean(entry?.totp?.secret)
}

export function getMfaStatus(accountId: string): MfaStatus {
  const entry = readStore().accounts[accountId]
  const enabled = Boolean(entry?.totp?.secret)
  const recoveryCodeCount = enabled ? entry?.recoveryHashes?.length ?? 0 : 0
  return { enabled, hasRecoveryCodes: recoveryCodeCount > 0, recoveryCodeCount }
}

export async function startTotpEnrollment(accountId: string, label = accountId): Promise<{ challengeId: string; secret: string; uri: string; qr: string }> {
  const secret = randomBase32(20)
  const cleanLabel = encodeURIComponent(label.slice(0, 100).replaceAll(':', ' '))
  const uri = `otpauth://totp/${ISSUER}:${cleanLabel}?${new URLSearchParams({
    secret,
    issuer: ISSUER,
    algorithm: 'SHA1',
    digits: '6',
    period: String(TOTP_PERIOD_SECONDS),
  })}`
  const svg = await QRCode.toString(uri, { type: 'svg', width: 220, margin: 1 })
  const qr = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`
  pruneMap(pendingEnrollments)
  const challengeId = crypto.randomBytes(24).toString('base64url')
  pendingEnrollments.set(challengeId, { accountId, secret, expiresAt: Date.now() + ENROLL_TTL_MS })
  return { challengeId, secret, uri, qr }
}

export function finishTotpEnrollment(accountId: string, challengeId: string, code: unknown): { recoveryCodes: string[] } | null {
  const pending = pendingEnrollments.get(challengeId)
  if (!pending || pending.accountId !== accountId || pending.expiresAt <= Date.now()) {
    pendingEnrollments.delete(challengeId)
    return null
  }
  const step = verifyTotpCode(pending.secret, code, -1)
  if (step === null) return null
  pendingEnrollments.delete(challengeId)
  const recoveryCodes = generateRecoveryCodes()
  const store = readStore()
  store.accounts[accountId] = {
    totp: {
      secret: encryptSecret(accountId, pending.secret),
      lastStep: step,
      enabledAt: Date.now(),
    },
    recoveryHashes: recoveryCodes.map(item => hashRecoveryCode(item)!),
    updatedAt: Date.now(),
  }
  writeStore(store)
  return { recoveryCodes }
}

export function createMfaLoginChallenge(accountId: string): string {
  pruneMap(pendingLoginChallenges)
  const token = crypto.randomBytes(32).toString('base64url')
  pendingLoginChallenges.set(sha256Hex(token), { accountId, attempts: 0, expiresAt: Date.now() + LOGIN_CHALLENGE_TTL_MS })
  return token
}

/** The account that started this sign-in with its password, or null for an unknown or expired token. */
export function mfaLoginAccount(mfaToken: unknown): string | null {
  const challenge = typeof mfaToken === 'string' && mfaToken.length <= 256 ? pendingLoginChallenges.get(sha256Hex(mfaToken)) : undefined
  return challenge && challenge.expiresAt > Date.now() ? challenge.accountId : null
}

export function verifyTotpOrRecovery(accountId: string, code: unknown): { ok: true; usedRecoveryCode: boolean } | null {
  const store = readStore()
  const entry = store.accounts[accountId]
  if (!entry?.totp?.secret) return null
  const secret = decryptSecret(accountId, entry.totp.secret)
  const step = verifyTotpCode(secret, code, entry.totp.lastStep)
  if (step !== null) {
    entry.totp.lastStep = step
    entry.updatedAt = Date.now()
    writeStore(store)
    return { ok: true, usedRecoveryCode: false }
  }
  const recoveryHash = hashRecoveryCode(code)
  if (recoveryHash) {
    const index = entry.recoveryHashes.findIndex(item => item === recoveryHash)
    if (index >= 0) {
      entry.recoveryHashes.splice(index, 1)
      entry.updatedAt = Date.now()
      writeStore(store)
      return { ok: true, usedRecoveryCode: true }
    }
  }
  return null
}

export function consumeMfaLoginChallenge(mfaToken: unknown, code: unknown): { accountId: string; usedRecoveryCode: boolean } | null {
  if (typeof mfaToken !== 'string' || !mfaToken || mfaToken.length > 256) return null
  const hash = sha256Hex(mfaToken)
  const challenge = pendingLoginChallenges.get(hash)
  if (!challenge || challenge.expiresAt <= Date.now()) {
    pendingLoginChallenges.delete(hash)
    return null
  }
  const verified = verifyTotpOrRecovery(challenge.accountId, code)
  if (!verified) {
    challenge.attempts += 1
    if (challenge.attempts >= MAX_LOGIN_ATTEMPTS) pendingLoginChallenges.delete(hash)
    return null
  }
  pendingLoginChallenges.delete(hash)
  return { accountId: challenge.accountId, usedRecoveryCode: verified.usedRecoveryCode }
}

export function regenerateRecoveryCodes(accountId: string): string[] | null {
  const store = readStore()
  const entry = store.accounts[accountId]
  if (!entry?.totp?.secret) return null
  const recoveryCodes = generateRecoveryCodes()
  entry.recoveryHashes = recoveryCodes.map(item => hashRecoveryCode(item)!)
  entry.updatedAt = Date.now()
  writeStore(store)
  return recoveryCodes
}

export function disableTotp(accountId: string): boolean {
  const store = readStore()
  if (!store.accounts[accountId]) return false
  delete store.accounts[accountId]
  writeStore(store)
  return true
}
