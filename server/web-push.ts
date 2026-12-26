import crypto from 'node:crypto'
import net from 'node:net'
import fs from 'node:fs'
import path from 'node:path'
import { readJsonFile, writeFileAtomic } from './dataDir.ts'

export interface VapidKeys {
  publicKey: string
  privateKey: string
  subject: string
}

export interface WebPushSubscription {
  endpoint: string
  keys: {
    p256dh: string
    auth: string
  }
}

export interface WebPushSendResult {
  ok: boolean
  statusCode?: number
  expired?: boolean
  error?: string
}

export class WebPushValidationError extends Error {
  readonly status = 400
}

const DEFAULT_VAPID_SUBJECT = 'mailto:notifications@mew.run'
const MAX_ENDPOINT_LENGTH = 2048
const MAX_PAYLOAD_BYTES = 3800
const PUSH_TIMEOUT_MS = 10_000
const RECORD_SIZE = 4096

function base64UrlEncode(value: Buffer | Uint8Array): string {
  return Buffer.from(value).toString('base64url')
}

function base64UrlDecode(value: string): Buffer {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new WebPushValidationError('Invalid base64url value')
  return Buffer.from(value, 'base64url')
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true
  const ipVersion = net.isIP(host)
  if (ipVersion === 4) {
    const parts = host.split('.').map(Number)
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true
    if (parts[0] === 169 && parts[1] === 254) return true
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true
    if (parts[0] === 192 && parts[1] === 168) return true
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true
    return false
  }
  if (ipVersion === 6) {
    return host === '::1' || host === '::' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:') || host.startsWith('::ffff:127.') || host.startsWith('::ffff:10.') || host.startsWith('::ffff:192.168.')
  }
  return false
}

export function generateVapidKeys(subject = DEFAULT_VAPID_SUBJECT): VapidKeys {
  const ecdh = crypto.createECDH('prime256v1')
  ecdh.generateKeys()
  return {
    publicKey: base64UrlEncode(ecdh.getPublicKey()),
    privateKey: base64UrlEncode(ecdh.getPrivateKey()),
    subject,
  }
}

function validVapidKeys(value: unknown): value is VapidKeys {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Partial<VapidKeys>
  if (typeof record.publicKey !== 'string' || typeof record.privateKey !== 'string' || typeof record.subject !== 'string') return false
  try {
    const pub = base64UrlDecode(record.publicKey)
    const priv = base64UrlDecode(record.privateKey)
    return pub.length === 65 && pub[0] === 0x04 && priv.length === 32 && /^(?:mailto:|https:\/\/)/.test(record.subject)
  } catch {
    return false
  }
}

export function ensureVapidKeys(filePath: string): VapidKeys {
  const existing = readJsonFile<unknown>(filePath)
  if (validVapidKeys(existing)) return existing
  const generated = generateVapidKeys()
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 })
  writeFileAtomic(filePath, `${JSON.stringify(generated, null, 2)}\n`, 0o600)
  return generated
}

export function validatePushSubscriptionInput(
  input: unknown,
  options: { allowPrivateEndpoint?: boolean } = {},
): WebPushSubscription {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new WebPushValidationError('푸시 구독 정보가 올바르지 않습니다')
  }
  const record = input as { endpoint?: unknown; keys?: unknown }
  if (typeof record.endpoint !== 'string' || !record.endpoint.trim() || record.endpoint.length > MAX_ENDPOINT_LENGTH) {
    throw new WebPushValidationError('푸시 엔드포인트 URL이 올바르지 않습니다')
  }
  let parsed: URL
  try {
    parsed = new URL(record.endpoint.trim())
  } catch {
    throw new WebPushValidationError('푸시 엔드포인트 URL이 올바르지 않습니다')
  }
  if (parsed.protocol !== 'https:' && !(options.allowPrivateEndpoint && parsed.protocol === 'http:')) {
    throw new WebPushValidationError('푸시 엔드포인트는 HTTPS여야 합니다')
  }
  if (parsed.username || parsed.password) {
    throw new WebPushValidationError('푸시 엔드포인트에 자격 증명을 포함할 수 없습니다')
  }
  if (!options.allowPrivateEndpoint && isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new WebPushValidationError('허용되지 않은 푸시 엔드포인트 호스트입니다')
  }
  if (!record.keys || typeof record.keys !== 'object' || Array.isArray(record.keys)) {
    throw new WebPushValidationError('푸시 암호화 키가 필요합니다')
  }
  const keys = record.keys as { p256dh?: unknown; auth?: unknown }
  if (typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') {
    throw new WebPushValidationError('푸시 암호화 키가 올바르지 않습니다')
  }
  const p256dh = base64UrlDecode(keys.p256dh)
  const auth = base64UrlDecode(keys.auth)
  if (p256dh.length !== 65 || p256dh[0] !== 0x04) {
    throw new WebPushValidationError('p256dh 키 형식이 올바르지 않습니다')
  }
  if (auth.length !== 16) {
    throw new WebPushValidationError('auth 키 형식이 올바르지 않습니다')
  }
  // Confirm p256dh is a valid point on P-256.
  try {
    const check = crypto.createECDH('prime256v1')
    check.generateKeys()
    check.computeSecret(p256dh)
  } catch {
    throw new WebPushValidationError('p256dh 공개 키가 유효한 P-256 점이 아닙니다')
  }
  return {
    endpoint: parsed.toString(),
    keys: { p256dh: base64UrlEncode(p256dh), auth: base64UrlEncode(auth) },
  }
}

function vapidPrivateKeyObject(keys: VapidKeys): crypto.KeyObject {
  const pub = base64UrlDecode(keys.publicKey)
  const priv = base64UrlDecode(keys.privateKey)
  return crypto.createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: base64UrlEncode(pub.subarray(1, 33)),
      y: base64UrlEncode(pub.subarray(33, 65)),
      d: base64UrlEncode(priv),
    },
    format: 'jwk',
  })
}

/** RFC 8292 VAPID Authorization header using ES256 (IEEE P1363 raw 64-byte signature). */
export function createVapidAuthorizationHeader(
  endpoint: string,
  keys: VapidKeys,
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  const aud = new URL(endpoint).origin
  const header = base64UrlEncode(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const claims = base64UrlEncode(Buffer.from(JSON.stringify({
    aud,
    exp: nowSeconds + 12 * 3600,
    sub: keys.subject || DEFAULT_VAPID_SUBJECT,
  })))
  const signingInput = `${header}.${claims}`
  const signature = crypto.sign('sha256', Buffer.from(signingInput), {
    key: vapidPrivateKeyObject(keys),
    dsaEncoding: 'ieee-p1363',
  })
  const jwt = `${signingInput}.${base64UrlEncode(signature)}`
  return `vapid t=${jwt}, k=${keys.publicKey}`
}

/** RFC 8291 + RFC 8188 aes128gcm Web Push payload encryption. */
export function encryptWebPushPayload(
  plaintext: Buffer | string,
  keys: WebPushSubscription['keys'],
  overrides: { salt?: Buffer; ephemeralPrivateKey?: Buffer; recordSize?: number } = {},
): Buffer {
  const message = typeof plaintext === 'string' ? Buffer.from(plaintext, 'utf8') : Buffer.from(plaintext)
  if (message.length > MAX_PAYLOAD_BYTES) {
    throw new WebPushValidationError('푸시 페이로드가 최대 크기를 초과했습니다')
  }
  const uaPublic = base64UrlDecode(keys.p256dh)
  const authSecret = base64UrlDecode(keys.auth)
  const ecdh = crypto.createECDH('prime256v1')
  if (overrides.ephemeralPrivateKey) ecdh.setPrivateKey(overrides.ephemeralPrivateKey)
  else ecdh.generateKeys()
  const asPublic = ecdh.getPublicKey()
  const sharedSecret = ecdh.computeSecret(uaPublic)
  const salt = overrides.salt ?? crypto.randomBytes(16)
  const recordSize = overrides.recordSize ?? RECORD_SIZE

  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'utf8'), uaPublic, asPublic])
  const ikm = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, authSecret, keyInfo, 32))
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16))
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12))

  // RFC 8188 single final record: plaintext || 0x02 delimiter.
  const padded = Buffer.concat([message, Buffer.from([0x02])])
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce)
  const ciphertext = Buffer.concat([cipher.update(padded), cipher.final(), cipher.getAuthTag()])

  const header = Buffer.alloc(16 + 4 + 1 + asPublic.length)
  salt.copy(header, 0)
  header.writeUInt32BE(recordSize, 16)
  header.writeUInt8(asPublic.length, 20)
  asPublic.copy(header, 21)
  return Buffer.concat([header, ciphertext])
}

export async function sendWebPush(
  subscription: WebPushSubscription,
  payload: Record<string, unknown>,
  vapidKeys: VapidKeys,
  options: {
    ttl?: number
    urgency?: 'very-low' | 'low' | 'normal' | 'high'
    topic?: string
    fetchImpl?: typeof fetch
    timeoutMs?: number
  } = {},
): Promise<WebPushSendResult> {
  const fetchImpl = options.fetchImpl ?? fetch
  const body = encryptWebPushPayload(JSON.stringify(payload), subscription.keys)
  const headers: Record<string, string> = {
    'Content-Type': 'application/octet-stream',
    'Content-Encoding': 'aes128gcm',
    'Content-Length': String(body.length),
    TTL: String(options.ttl ?? 86_400),
    Urgency: options.urgency ?? 'normal',
    Authorization: createVapidAuthorizationHeader(subscription.endpoint, vapidKeys),
  }
  if (options.topic && /^[A-Za-z0-9_-]{1,32}$/.test(options.topic)) headers.Topic = options.topic

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? PUSH_TIMEOUT_MS)
  timer.unref?.()
  try {
    const response = await fetchImpl(subscription.endpoint, {
      method: 'POST',
      headers,
      body: new Uint8Array(body),
      redirect: 'error',
      signal: controller.signal,
    })
    if (response.status >= 200 && response.status < 300) {
      return { ok: true, statusCode: response.status }
    }
    const expired = response.status === 404 || response.status === 410
    let detail = ''
    try { detail = (await response.text()).trim().slice(0, 200) } catch { /* ignore body read error */ }
    return {
      ok: false,
      statusCode: response.status,
      expired,
      error: detail ? `HTTP ${response.status}: ${detail}` : `HTTP ${response.status}`,
    }
  } catch (err) {
    const message = err instanceof Error && err.name === 'AbortError'
      ? 'Request timed out'
      : err instanceof Error ? err.message : 'Push delivery failed'
    return { ok: false, error: message }
  } finally {
    clearTimeout(timer)
  }
}
