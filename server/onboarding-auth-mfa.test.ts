import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { remoteKeyPair, signRemoteToken } from '../shared/remote-access-crypto.ts'

function hotp(secretBase32: string, step: number): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  const bytes = Buffer.alloc(20)
  let value = 0
  let bits = 0
  let pos = 0
  for (const ch of secretBase32) {
    value = (value << 5) | alphabet.indexOf(ch)
    bits += 5
    if (bits >= 8) {
      bits -= 8
      bytes[pos++] = (value >>> bits) & 255
    }
  }
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const digest = crypto.createHmac('sha1', bytes).update(counter).digest()
  const offset = digest[digest.length - 1] & 0x0f
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

async function withTempDataDir(fn: (dir: string) => Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-onboarding-test-'))
  const previous = process.env.MEW_DATA_DIR
  process.env.MEW_DATA_DIR = dir
  try {
    await fn(dir)
  } finally {
    if (previous === undefined) delete process.env.MEW_DATA_DIR
    else process.env.MEW_DATA_DIR = previous
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

test('onboarding auth: non-email login IDs, setup token verify, 2FA, and session device management', async () => {
  await withTempDataDir(async () => {
    const auth = await import(`./auth.ts?t=${Date.now()}`)
    const setup = await import(`./first-owner-setup.ts?t=${Date.now()}`)
    const mfa = await import(`./mfa.ts?t=${Date.now()}`)

    // Login ID validation accepts both emails and simple usernames
    assert.equal(auth.isValidLoginId('owner@example.com'), true)
    assert.equal(auth.isValidLoginId('alice'), true)
    assert.equal(auth.isValidLoginId('saens_01.dev-2'), true)
    assert.equal(auth.isValidLoginId('ab'), false)
    assert.equal(auth.isValidLoginId('bad user'), false)
    assert.equal(auth.isValidLoginId('bad/id'), false)
    assert.equal(auth.isValidLoginId('bad@domain'), false)

    // Setup token verification
    const prepared = setup.prepareFirstOwnerSetup()
    assert.equal(prepared.setupRequired, true)
    assert.ok(prepared.token)
    assert.throws(() => setup.verifyFirstOwnerSetupToken('wrong-token'), /invalid or expired/)
    setup.verifyFirstOwnerSetupToken(prepared.token)

    // Create initial owner with non-email login ID
    const created = setup.createFirstOwner({ token: prepared.token, email: 'Saens', password: 'correct horse battery staple' })
    assert.equal(created.email, 'saens')
    const owner = auth.getUser('saens')
    assert.ok(owner)
    assert.equal(owner.role, 'owner')
    assert.equal(owner.contactEmail, undefined)

    // Subsequent token checks fail closed
    assert.throws(() => setup.verifyFirstOwnerSetupToken(prepared.token), /already closed/)

    // TOTP enrollment, verification, replay protection, and single-use recovery codes
    const enrolled = await mfa.startTotpEnrollment('saens', 'saens')
    assert.match(enrolled.qr, /^data:image\/svg\+xml;base64,/)
    const currentStep = Math.floor(Date.now() / 30_000)
    const codeNow = hotp(enrolled.secret, currentStep)
    assert.equal(mfa.finishTotpEnrollment('saens', enrolled.challengeId, '000000'), null)
    const finished = mfa.finishTotpEnrollment('saens', enrolled.challengeId, codeNow)
    assert.ok(finished)
    assert.equal(finished.recoveryCodes.length, 10)
    assert.equal(mfa.isTotpEnabled('saens'), true)

    // Login challenge rejects replayed step, accepts next step
    const challenge1 = mfa.createMfaLoginChallenge('saens')
    assert.equal(mfa.consumeMfaLoginChallenge(challenge1, codeNow), null)
    const nextCode = hotp(enrolled.secret, currentStep + 1)
    const verified1 = mfa.consumeMfaLoginChallenge(challenge1, nextCode)
    assert.deepEqual(verified1, { accountId: 'saens', usedRecoveryCode: false })

    // Recovery code works exactly once
    const recovery = finished.recoveryCodes[0]
    const challenge2 = mfa.createMfaLoginChallenge('saens')
    const verified2 = mfa.consumeMfaLoginChallenge(challenge2, recovery)
    assert.deepEqual(verified2, { accountId: 'saens', usedRecoveryCode: true })
    const challenge3 = mfa.createMfaLoginChallenge('saens')
    assert.equal(mfa.consumeMfaLoginChallenge(challenge3, recovery), null)
    assert.equal(mfa.getMfaStatus('saens').recoveryCodeCount, 9)

    // Regenerate and disable
    const regenerated = mfa.regenerateRecoveryCodes('saens')
    assert.ok(regenerated)
    assert.equal(regenerated.length, 10)
    assert.equal(mfa.disableTotp('saens'), true)
    assert.equal(mfa.isTotpEnabled('saens'), false)

    // Signed-in devices listing and revocation
    const chromeMac = auth.createSession('saens', owner, undefined, {
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      authenticationMethod: 'password',
    })
    const safariPhone = auth.createSession('saens', owner, undefined, {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1',
      authenticationMethod: 'password',
    })
    const firefoxLinux = auth.createSession('saens', owner, undefined, {
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0',
      authenticationMethod: 'password',
    })

    const sessions = auth.listAccountSessions('saens', chromeMac) as Array<{ id: string; current: boolean; deviceLabel: string }>
    assert.equal(sessions.length, 3)
    assert.equal(sessions[0].current, true)
    assert.equal(sessions[0].deviceLabel, 'Chrome · macOS')
    assert.ok(sessions.some(s => s.deviceLabel === 'Safari · iPhone'))
    assert.ok(sessions.some(s => s.deviceLabel === 'Firefox · Linux'))
    assert.ok(!sessions.some(s => s.id === chromeMac))

    // Revoke single device
    const phoneSession = sessions.find(s => s.deviceLabel === 'Safari · iPhone')!
    assert.deepEqual(auth.revokeSessionById('saens', phoneSession.id, chromeMac), { revoked: true, current: false })
    assert.equal(auth.getSession(safariPhone), null)

    // Revoke all other devices
    assert.equal(auth.revokeOtherSessions('saens', chromeMac), 1)
    assert.equal(auth.getSession(firefoxLinux), null)
    assert.ok(auth.getSession(chromeMac))
  })
})

test('mewlink owner setup: creates passwordless owner from verified central assertion', async () => {
  await withTempDataDir(async () => {
    const auth = await import(`./auth.ts?m=${Date.now()}`)
    const setup = await import(`./first-owner-setup.ts?m=${Date.now()}`)
    const ownerLogin = await import(`./mewlink-owner-login.ts?m=${Date.now()}`)

    const central = 'https://link.example.test'
    const returnOrigin = 'http://127.0.0.1:5000'
    const keys = await remoteKeyPair()
    const identity = {
      issuer: central,
      subject: 'user_abc12345678901234567890',
      provider: 'github',
      username: 'saens',
      displayName: 'Saens',
    }
    const prepared = setup.prepareFirstOwnerSetup()
    assert.ok(prepared.token)
    const started = ownerLogin.startMewlinkOwnerLogin(central, returnOrigin, 'setup', prepared.token)
    assert.ok(started.url.startsWith(`${central}/login/local?`))

    const token = await signRemoteToken(keys.privateKey, central, 'mew-owner-login', identity.subject, {
      state: started.state,
      returnOrigin,
      identity,
      purpose: 'setup',
    }, 60_000)

    const fakeFetch: typeof fetch = async () => new Response(JSON.stringify(keys.publicKey), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
    ownerLogin.clearMewlinkOwnerLoginCache()

    const finished = await ownerLogin.finishMewlinkOwnerLogin(central, token, started.state, returnOrigin, 'setup', fakeFetch)
    assert.equal(finished.setupToken, prepared.token)
    assert.equal(finished.identity.username, 'saens')

    // Replay is rejected
    await assert.rejects(
      ownerLogin.finishMewlinkOwnerLogin(central, token, started.state, returnOrigin, 'setup', fakeFetch),
      /만료/,
    )

    const created = setup.createFirstOwnerWithMewlink({ token: finished.setupToken, identity: finished.identity })
    assert.equal(created.email, 'saens')
    const owner = auth.getUser('saens')
    assert.ok(owner)
    assert.equal(owner.hasPassword, false)
    assert.equal(owner.role, 'owner')
    const mewlinkState = auth.readOwnerMewlinkState()
    assert.equal(mewlinkState.links.length, 1)
    assert.equal(mewlinkState.links[0].id, created.credentialId)
  })
})
