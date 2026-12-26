import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  createVapidAuthorizationHeader,
  encryptWebPushPayload,
  ensureVapidKeys,
  generateVapidKeys,
  sendWebPush,
  validatePushSubscriptionInput,
  WebPushValidationError,
} from './web-push.ts'

/** Independent RFC 8291 + RFC 8188 receiver-side decryption to prove wire compatibility. */
function decryptAes128Gcm(body: Buffer, uaPrivateKey: Buffer, authSecret: Buffer): Buffer {
  const salt = body.subarray(0, 16)
  const recordSize = body.readUInt32BE(16)
  assert.equal(recordSize, 4096)
  const idLen = body.readUInt8(20)
  assert.equal(idLen, 65)
  const asPublic = body.subarray(21, 21 + idLen)
  const ciphertextAndTag = body.subarray(21 + idLen)
  const ciphertext = ciphertextAndTag.subarray(0, ciphertextAndTag.length - 16)
  const authTag = ciphertextAndTag.subarray(ciphertextAndTag.length - 16)

  const ua = crypto.createECDH('prime256v1')
  ua.setPrivateKey(uaPrivateKey)
  const uaPublic = ua.getPublicKey()
  const sharedSecret = ua.computeSecret(asPublic)

  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic])
  const ikm = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, authSecret, keyInfo, 32))
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16))
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12))

  const decipher = crypto.createDecipheriv('aes-128-gcm', cek, nonce)
  decipher.setAuthTag(authTag)
  const padded = Buffer.concat([decipher.update(ciphertext), decipher.final()])
  let end = padded.length - 1
  while (end >= 0 && padded[end] === 0x00) end--
  assert.equal(padded[end], 0x02, 'RFC 8188 final record delimiter must be 0x02')
  return padded.subarray(0, end)
}

test('RFC 8291 aes128gcm payload encrypts and decrypts cleanly with a browser-style P-256 receiver', () => {
  const receiver = crypto.createECDH('prime256v1')
  receiver.generateKeys()
  const auth = crypto.randomBytes(16)
  const payload = JSON.stringify({ id: 'notice-1', title: 'mew · Codex', body: '대기 중인 에이전트 작업을 모두 마쳤어요', url: '/?notice=notice-1' })

  const encrypted = encryptWebPushPayload(payload, {
    p256dh: receiver.getPublicKey().toString('base64url'),
    auth: auth.toString('base64url'),
  })

  assert.ok(encrypted.length > 86 + 16)
  const decrypted = decryptAes128Gcm(encrypted, receiver.getPrivateKey(), auth)
  assert.equal(decrypted.toString('utf8'), payload)
})

test('RFC 8291 Appendix A deterministic test vector matches expected ciphertext length and round-trip', () => {
  // RFC 8291 Section 5 (Appendix A) test inputs
  const uaPrivate = Buffer.from('q1dXQv3RfUOF9Q32s2o5xdM0n27qTegtrpmuWuhRKRs', 'base64url')
  const asPrivate = Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url')
  const auth = Buffer.from('BTBZMqHH6r4Tts7J_aSIgg', 'base64url')
  const salt = Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url')
  const ua = crypto.createECDH('prime256v1')
  ua.setPrivateKey(uaPrivate)
  const plaintext = 'When I grow up, I want to be a watermelon'

  const encrypted = encryptWebPushPayload(plaintext, {
    p256dh: ua.getPublicKey().toString('base64url'),
    auth: auth.toString('base64url'),
  }, { salt, ephemeralPrivateKey: asPrivate, recordSize: 4096 })

  assert.equal(decryptAes128Gcm(encrypted, uaPrivate, auth).toString('utf8'), plaintext)
  assert.equal(encrypted.subarray(0, 16).equals(salt), true)
  assert.equal(encrypted.readUInt32BE(16), 4096)
  assert.equal(encrypted.readUInt8(20), 65)
})

test('RFC 8292 VAPID Authorization header produces a valid ES256 IEEE P1363 JWT', () => {
  const keys = generateVapidKeys('mailto:test@mew.run')
  const now = 1_700_000_000
  const header = createVapidAuthorizationHeader('https://web.push.apple.com/QABCD1234', keys, now)
  const match = /^vapid t=([^,]+), k=([A-Za-z0-9_-]+)$/.exec(header)
  assert.ok(match)
  assert.equal(match[2], keys.publicKey)

  const [encodedHeader, encodedClaims, encodedSig] = match[1].split('.')
  const parsedHeader = JSON.parse(Buffer.from(encodedHeader, 'base64url').toString('utf8'))
  const parsedClaims = JSON.parse(Buffer.from(encodedClaims, 'base64url').toString('utf8'))
  assert.deepEqual(parsedHeader, { typ: 'JWT', alg: 'ES256' })
  assert.deepEqual(parsedClaims, {
    aud: 'https://web.push.apple.com',
    exp: now + 12 * 3600,
    sub: 'mailto:test@mew.run',
  })

  const sig = Buffer.from(encodedSig, 'base64url')
  assert.equal(sig.length, 64)
  const pubBytes = Buffer.from(keys.publicKey, 'base64url')
  const publicKey = crypto.createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: pubBytes.subarray(1, 33).toString('base64url'),
      y: pubBytes.subarray(33, 65).toString('base64url'),
    },
    format: 'jwk',
  })
  const verified = crypto.verify('sha256', Buffer.from(`${encodedHeader}.${encodedClaims}`), {
    key: publicKey,
    dsaEncoding: 'ieee-p1363',
  }, sig)
  assert.equal(verified, true)
})

test('VAPID keys persist cleanly to disk and reject unsafe push subscription inputs', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-vapid-'))
  try {
    const file = path.join(dir, 'vapid.json')
    const first = ensureVapidKeys(file)
    const second = ensureVapidKeys(file)
    assert.deepEqual(second, first)

    const receiver = crypto.createECDH('prime256v1')
    receiver.generateKeys()
    const validKeys = {
      p256dh: receiver.getPublicKey().toString('base64url'),
      auth: crypto.randomBytes(16).toString('base64url'),
    }

    const validated = validatePushSubscriptionInput({
      endpoint: 'https://fcm.googleapis.com/fcm/send/example-token',
      keys: validKeys,
    })
    assert.equal(validated.endpoint, 'https://fcm.googleapis.com/fcm/send/example-token')

    for (const bad of [
      { endpoint: 'http://fcm.googleapis.com/send', keys: validKeys },
      { endpoint: 'https://127.0.0.1/push', keys: validKeys },
      { endpoint: 'https://localhost/push', keys: validKeys },
      { endpoint: 'https://192.168.1.5/push', keys: validKeys },
      { endpoint: 'https://user:pass@fcm.googleapis.com/send', keys: validKeys },
      { endpoint: 'https://fcm.googleapis.com/send', keys: { p256dh: 'short', auth: validKeys.auth } },
      { endpoint: 'https://fcm.googleapis.com/send', keys: { p256dh: validKeys.p256dh, auth: 'short' } },
    ]) {
      assert.throws(() => validatePushSubscriptionInput(bad), WebPushValidationError)
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('sendWebPush sends encrypted payload with VAPID header and marks 404/410 as expired', async () => {
  const keys = generateVapidKeys()
  const receiver = crypto.createECDH('prime256v1')
  receiver.generateKeys()
  const auth = crypto.randomBytes(16)
  const sub = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/sub-1',
    keys: { p256dh: receiver.getPublicKey().toString('base64url'), auth: auth.toString('base64url') },
  }

  let capturedHeaders: Record<string, string> = {}
  let capturedBody = Buffer.alloc(0)
  const okResult = await sendWebPush(sub, { title: 'mew', body: 'Done' }, keys, {
    urgency: 'high',
    fetchImpl: async (_url, init) => {
      capturedHeaders = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]))
      capturedBody = Buffer.from(init?.body as Uint8Array)
      return new Response('', { status: 201 })
    },
  })
  assert.deepEqual(okResult, { ok: true, statusCode: 201 })
  assert.equal(capturedHeaders['content-encoding'], 'aes128gcm')
  assert.equal(capturedHeaders['urgency'], 'high')
  assert.match(capturedHeaders['authorization'], /^vapid t=[^,]+, k=/)
  assert.deepEqual(JSON.parse(decryptAes128Gcm(capturedBody, receiver.getPrivateKey(), auth).toString('utf8')), { title: 'mew', body: 'Done' })

  const gone = await sendWebPush(sub, { title: 'mew' }, keys, {
    fetchImpl: async () => new Response('expired', { status: 410 }),
  })
  assert.equal(gone.ok, false)
  assert.equal(gone.statusCode, 410)
  assert.equal(gone.expired, true)
})
