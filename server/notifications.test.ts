import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import http from 'node:http'
import { NotificationService, hashPushEndpoint } from './notifications.ts'
import { createNotificationsRouter } from './notification-routes.ts'
import { emitNotificationIpc, startNotificationIpc, type NotificationIpcMessage } from './notification-ipc.ts'
import { deliverWebhook, formatWebhookRequest, normalizeWebhookHeaders, WebhookValidationError } from './webhook-delivery.ts'
import { detectHostDesktopSupport, sendHostDesktopNotification } from './desktop-notify.ts'

function fakePushKeys() {
  const ecdh = crypto.createECDH('prime256v1')
  ecdh.generateKeys()
  return {
    p256dh: ecdh.getPublicKey().toString('base64url'),
    auth: crypto.randomBytes(16).toString('base64url'),
  }
}

test('NotificationService manages Web Push subscriptions, prunes 410 Gone, and enforces away rules', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-notif-'))
  try {
    let active = false
    const broadcasts: Array<{ email: string; msg: object }> = []
    const requests: Array<{ url: string; headers: Record<string, string>; body: unknown }> = []
    const responses = new Map<string, () => Response>()

    const service = new NotificationService({
      dir,
      isAccountActive: () => active,
      broadcast: (email, msg) => broadcasts.push({ email, msg }),
      fetchImpl: async (url, init) => {
        const target = String(url)
        requests.push({
          url: target,
          headers: (init?.headers ?? {}) as Record<string, string>,
          body: init?.body,
        })
        return responses.get(target)?.() ?? new Response('', { status: 201 })
      },
    })

    const ep1 = 'https://fcm.googleapis.com/fcm/send/device-1'
    const ep2 = 'https://web.push.apple.com/device-2'
    const sub1 = service.subscribePush('owner@example.test', { subscription: { endpoint: ep1, keys: fakePushKeys() } }, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1')
    const sub2 = service.subscribePush('owner@example.test', { subscription: { endpoint: ep2, keys: fakePushKeys() }, label: 'Mac Safari' })
    assert.equal(sub1.label, 'iPhone · Safari')
    assert.equal(sub1.endpointHash, hashPushEndpoint(ep1))
    assert.equal(sub2.label, 'Mac Safari')

    // While user is actively focused and pushOnlyWhenAway=true (default), push is suppressed while inbox + broadcast still happen.
    active = true
    const first = await service.dispatchAgentNotice('owner@example.test', {
      key: '/work:tab1:complete:b1',
      answer: '알림을 고쳤습니다. private rest',
      kind: 'complete',
      level: 'success',
      source: 'Codex · mew',
      target: { tabId: 'tab1', cwd: '/work', workspacePath: '/work', runtime: 'codex' },
    })
    assert.ok(first)
    assert.equal(service.listInbox('owner@example.test')[0].summary, '알림을 고쳤습니다.')
    assert.equal((broadcasts[0].msg as { notice: { summary?: string } }).notice.summary, '알림을 고쳤습니다.')
    assert.equal(JSON.stringify([first, service.listInbox('owner@example.test'), broadcasts]).includes('private rest'), false)
    assert.equal(service.getConfig('owner@example.test', true).settings.pushShowPreview, true)
    assert.equal(service.listInbox('owner@example.test').length, 1)
    assert.equal(broadcasts.length, 1)
    assert.equal(requests.length, 0)
    assert.equal(service.updateSettings('owner@example.test', { pushShowPreview: false }).pushShowPreview, false)

    // When away, both devices receive push; 410 Gone prunes ep2 automatically.
    active = false
    responses.set(ep2, () => new Response('gone', { status: 410 }))
    const second = await service.dispatchAgentNotice('owner@example.test', {
      key: '/work:tab1:permission:p1',
      answer: 'previous reply',
      kind: 'permission',
      level: 'warning',
      source: 'Codex · mew',
      target: { tabId: 'tab1', cwd: '/work', workspacePath: '/work', runtime: 'codex' },
    })
    assert.ok(second)
    assert.equal(second.summary, undefined, 'only completed turns carry reply text')
    assert.equal(requests.length, 2)
    const config = service.getConfig('owner@example.test', true)
    assert.equal(config.subscriptions.length, 1)
    assert.equal(config.subscriptions[0].id, sub1.id)
    assert.ok(config.subscriptions[0].lastSuccessAt)

    // Permission resolution clears the inbox item and broadcasts resolution.
    assert.equal(service.resolveInboxByKey('owner@example.test', '/work:tab1:permission:p1'), true)
    assert.equal(service.listInbox('owner@example.test').length, 1)
    assert.equal((broadcasts.at(-1)?.msg as { type: string } | undefined)?.type, 'notification-resolved')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('Webhook formatting supports Discord, Slack, Telegram, ntfy, and signed Generic JSON without leaking paths', () => {
  const notice = {
    id: 'n-1',
    key: '/secret/home/mew:tab:complete:1',
    kind: 'complete' as const,
    level: 'success' as const,
    source: 'Antigravity · mew-ide',
    target: { tabId: 'tab', cwd: '/secret/home/mew-ide', workspacePath: '/secret/home/mew-ide', runtime: 'antigravity' },
    createdAt: Date.parse('2026-12-26T08:00:00Z'),
    summary: 'private summary',
  }

  const discord = formatWebhookRequest({ url: 'https://discord.com/api/webhooks/1/tok', format: 'auto' }, notice, 'ko')
  const discordJson = JSON.parse(discord.body)
  for (const format of ['discord', 'slack', 'telegram', 'ntfy', 'google-chat', 'generic'] as const) {
    const sent = formatWebhookRequest({ url: 'https://example.test/hook', format, chatId: '1' }, notice, 'ko')
    assert.ok(!JSON.stringify(sent).includes('private summary'), `${format} must not carry reply text`)
  }
  assert.equal(discordJson.embeds[0].title, 'mew · Antigravity · mew-ide')
  assert.match(discordJson.embeds[0].description, /마쳤어요/)

  const slack = formatWebhookRequest({ url: 'https://hooks.slack.com/services/T/B/X', format: 'auto' }, notice, 'en')
  const slackJson = JSON.parse(slack.body)
  assert.match(slackJson.text, /All queued agent work is complete/)

  const telegram = formatWebhookRequest({ url: 'https://api.telegram.org/bot123:abc/sendMessage', format: 'auto', chatId: '-100123' }, notice, 'en')
  const telegramJson = JSON.parse(telegram.body)
  assert.equal(telegramJson.chat_id, '-100123')
  assert.equal(telegramJson.parse_mode, 'HTML')

  const ntfy = formatWebhookRequest({ url: 'https://ntfy.sh/mew-topic', format: 'auto', secret: 'tk_test' }, notice, 'ko')
  assert.equal(ntfy.headers.Authorization, 'Bearer tk_test')
  assert.match(ntfy.headers.Title, /^=\?UTF-8\?B\?/)
  assert.match(ntfy.body, /마쳤어요/)

  const gchat = formatWebhookRequest({ url: 'https://chat.googleapis.com/v1/spaces/AAA/messages?key=k', format: 'auto' }, notice, 'en')
  assert.match(JSON.parse(gchat.body).text, /\*mew · Antigravity · mew-ide\*/)

  const generic = formatWebhookRequest({ url: 'https://example.test/hook', format: 'generic', secret: 'my-secret', headers: { 'X-API-Key': 'k_live' } }, notice, 'en')
  const genericJson = JSON.parse(generic.body)
  assert.equal(genericJson.event, 'complete')
  assert.equal(genericJson.target.project, 'mew-ide')
  assert.equal(generic.headers['X-API-Key'], 'k_live')
  assert.ok(!generic.body.includes('/secret/home/'), 'absolute filesystem paths must not leak to external webhooks')
  const expectedSig = `sha256=${crypto.createHmac('sha256', 'my-secret').update(generic.body, 'utf8').digest('hex')}`
  assert.equal(generic.headers['X-Mew-Signature-256'], expectedSig)
})

test('Webhook delivery retries transient 429/5xx responses and skips retries on permanent 400 errors', async () => {
  const notice = { id: 'n-retry', key: 'k', kind: 'complete' as const, level: 'success' as const, source: 'Codex · app', createdAt: Date.now() }
  let attempts = 0
  const retried = await deliverWebhook({ url: 'https://example.test/hook', format: 'generic' }, notice, 'en', {
    retryBaseDelayMs: 1,
    fetchImpl: async () => {
      attempts++
      if (attempts === 1) return new Response('rate limited', { status: 429, headers: { 'Retry-After': '0' } })
      if (attempts === 2) return new Response('bad gateway', { status: 502 })
      return new Response(null, { status: 204 })
    },
  })
  assert.equal(retried.ok, true)
  assert.equal(retried.statusCode, 204)
  assert.equal(retried.attempts, 3)

  let badAttempts = 0
  const permanent = await deliverWebhook({ url: 'https://example.test/hook', format: 'generic' }, notice, 'en', {
    retryBaseDelayMs: 1,
    fetchImpl: async () => { badAttempts++; return new Response('bad request', { status: 400 }) },
  })
  assert.equal(permanent.ok, false)
  assert.equal(permanent.statusCode, 400)
  assert.equal(permanent.error, 'HTTP 400', 'provider response bodies must stay out of delivery history')
  const failed = await deliverWebhook({ url: 'https://example.test/hook', format: 'generic' }, notice, 'en', {
    maxAttempts: 1,
    fetchImpl: async () => { throw new Error('request to https://example.test/private-token failed') },
  })
  assert.equal(failed.error, 'Webhook delivery failed')
  assert.equal(badAttempts, 1)

  assert.throws(() => normalizeWebhookHeaders({ Host: 'evil.test' }), WebhookValidationError)
  assert.throws(() => normalizeWebhookHeaders({ 'X-Mew-Signature-256': 'fake' }), WebhookValidationError)
  assert.throws(() => normalizeWebhookHeaders({ 'X-Bad': 'line1\r\nline2' }), WebhookValidationError)
})

test('NotificationService tracks webhook custom headers, per-webhook away filter, recent deliveries, and host desktop alerts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-notif-ext-'))
  try {
    let active = true
    const desktopCalls: Array<{ title: string; body: string }> = []
    const sentHooks: Array<{ url: string; headers: Record<string, string> }> = []
    const service = new NotificationService({
      dir,
      webhookRetryBaseDelayMs: 1,
      isAccountActive: () => active,
      broadcast: () => {},
      hostDesktopSupport: () => ({ supported: true, platform: 'macOS', command: '/usr/bin/osascript' }),
      sendHostDesktop: async input => { desktopCalls.push({ title: input.title, body: input.body }); return { ok: true } },
      fetchImpl: async (url, init) => {
        sentHooks.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string> })
        return new Response(null, { status: 204 })
      },
    })

    const alwaysHook = service.createWebhook('owner@example.test', {
      name: 'Always Log',
      url: 'https://example.test/always',
      format: 'generic',
      onlyWhenAway: false,
      headers: { 'X-API-Key': 'secret-key-9999' },
      events: ['complete'],
    })
    assert.deepEqual(alwaysHook.headers, [{ name: 'X-API-Key', valueMask: '****9999' }])

    const awayHook = service.createWebhook('owner@example.test', {
      name: 'Phone ntfy',
      url: 'https://ntfy.sh/mew-phone',
      format: 'auto',
      onlyWhenAway: true,
      events: ['complete'],
    })
    assert.equal(awayHook.onlyWhenAway, true)

    service.updateSettings('owner@example.test', { hostDesktopEnabled: true, hostDesktopOnlyWhenAway: true })

    // While active: alwaysHook fires, awayHook and hostDesktop wait.
    await service.dispatchAgentNotice('owner@example.test', { key: 'k1', kind: 'complete', level: 'success', source: 'Claude · mew' })
    assert.equal(sentHooks.length, 1)
    assert.equal(sentHooks[0].url, 'https://example.test/always')
    assert.equal(sentHooks[0].headers['X-API-Key'], 'secret-key-9999')
    assert.equal(desktopCalls.length, 0)

    // When away: both webhooks and host desktop alert fire, and recentDeliveries records the attempt.
    active = false
    await service.dispatchAgentNotice('owner@example.test', { key: 'k2', kind: 'complete', level: 'success', source: 'Claude · mew' })
    assert.equal(sentHooks.length, 3)
    assert.equal(desktopCalls.length, 1)
    assert.equal(desktopCalls[0].title, 'mew · Claude · mew')

    const cfg = service.getConfig('owner@example.test', true)
    assert.equal(cfg.hostDesktopSupported, true)
    assert.equal(cfg.hostDesktopPlatform, 'macOS')
    const alwaysSummary = cfg.webhooks.find(item => item.id === alwaysHook.id)!
    assert.equal(alwaysSummary.recentDeliveries.length, 2)
    assert.equal(alwaysSummary.recentDeliveries[0].statusCode, 204)
    assert.equal(alwaysSummary.recentDeliveries[0].event, 'complete')

    // Removing header via removeHeaders works cleanly.
    const removedHeader = service.updateWebhook('owner@example.test', alwaysHook.id, { removeHeaders: ['x-api-key'] })
    assert.deepEqual(removedHeader.headers, [])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('Host desktop notification helper checks display availability and passes arguments safely without shell interpolation', async () => {
  assert.equal(detectHostDesktopSupport({ platform: 'linux', env: { PATH: '/usr/bin' }, exists: () => true }).supported, false)
  assert.equal(detectHostDesktopSupport({ platform: 'linux', env: { PATH: '/usr/bin', DISPLAY: ':0' }, exists: file => file === '/usr/bin/notify-send' }).supported, true)

  const calls: Array<{ file: string; args: string[]; env?: NodeJS.ProcessEnv }> = []
  const macRes = await sendHostDesktopNotification(
    { title: 'mew · "quoted" $(whoami)', body: 'Line1\nLine2' },
    {
      platform: 'darwin',
      env: {},
      exists: file => file === '/usr/bin/osascript',
      execFileImpl: (file, args, opts, cb) => { calls.push({ file, args, env: opts.env }); cb(null) },
    },
  )
  assert.equal(macRes.ok, true)
  assert.equal(calls[0].file, '/usr/bin/osascript')
  assert.equal(calls[0].args[2], '--')
  assert.equal(calls[0].args[3], 'mew · "quoted" $(whoami)')
  assert.equal(calls[0].args[4], 'Line1 Line2')
})

test('NotificationService webhook CRUD masks URLs/secrets, preserves them on partial edits, and delivers tests', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-hooks-'))
  try {
    const delivered: Array<{ url: string; headers: Record<string, string>; body: string }> = []
    const service = new NotificationService({
      dir,
      isAccountActive: () => true,
      broadcast: () => {},
      fetchImpl: async (url, init) => {
        delivered.push({
          url: String(url),
          headers: (init?.headers ?? {}) as Record<string, string>,
          body: String(init?.body ?? ''),
        })
        return new Response('ok', { status: 200 })
      },
    })

    const created = service.createWebhook('owner@example.test', {
      name: 'Team Discord',
      url: 'https://discord.com/api/webhooks/123456/super-secret-token-9876',
      format: 'auto',
      secret: 'hmac-secret-1234',
      events: ['complete', 'error'],
    })
    assert.equal(created.resolvedFormat, 'discord')
    assert.ok(!created.urlPreview.includes('super-secret-token'))
    assert.equal(created.secretMask, '****1234')

    // Partial update without url/secret preserves both stored values.
    const updated = service.updateWebhook('owner@example.test', created.id, { name: 'Renamed Discord' })
    assert.equal(updated.name, 'Renamed Discord')
    assert.equal(updated.hasSecret, true)

    const testResult = await service.sendTestWebhook('owner@example.test', created.id)
    assert.equal(testResult.ok, true)
    assert.equal(testResult.statusCode, 200)
    assert.equal(delivered[0].url, 'https://discord.com/api/webhooks/123456/super-secret-token-9876')

    // Dispatch with webhookOnlyWhenAway=false delivers even while active, filtering by selected events.
    await service.dispatchAgentNotice('owner@example.test', {
      key: '/w:t:permission:1',
      kind: 'permission',
      level: 'warning',
      source: 'Claude · app',
    })
    assert.equal(delivered.length, 1, 'permission event was excluded from webhook filter')

    await service.dispatchAgentNotice('owner@example.test', {
      key: '/w:t:complete:1',
      kind: 'complete',
      level: 'success',
      source: 'Claude · app',
    })
    assert.equal(delivered.length, 2)

    // Clear secret explicitly.
    const cleared = service.updateWebhook('owner@example.test', created.id, { clearSecret: true })
    assert.equal(cleared.hasSecret, false)
    assert.equal(service.deleteWebhook('owner@example.test', created.id), true)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('Notification routes enforce authentication and owner-only webhook management', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-notif-routes-'))
  const service = new NotificationService({ dir, isAccountActive: () => false, broadcast: () => {} })
  let currentAuth = { email: null as string | null, role: 'guest' as 'guest' | 'member' | 'owner', mustChangePassword: false }
  const app = express()
  app.use(express.json())
  app.use((req, _res, next) => {
    ;(req as express.Request & { auth?: unknown }).auth = {
      ...currentAuth,
      email: currentAuth.email,
    }
    next()
  })
  app.use('/api/notifications', createNotificationsRouter((res, err) => {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) })
  }, service))

  const server = http.createServer(app)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as { port: number }
  const base = `http://127.0.0.1:${address.port}`
  try {
    // Guest rejected
    assert.equal((await fetch(`${base}/api/notifications/config`)).status, 403)

    // Non-owner authenticated user can read config (without webhooks) but cannot create webhooks
    currentAuth = { email: 'member@example.test', role: 'member', mustChangePassword: false }
    const memberConfig = await (await fetch(`${base}/api/notifications/config`)).json() as { canManageWebhooks: boolean; webhooks: unknown[] }
    assert.equal(memberConfig.canManageWebhooks, false)
    assert.deepEqual(memberConfig.webhooks, [])
    const memberPost = await fetch(`${base}/api/notifications/webhooks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.test/hook' }),
    })
    assert.equal(memberPost.status, 403)

    // Owner can create webhooks
    currentAuth = { email: 'owner@example.test', role: 'owner', mustChangePassword: false }
    const ownerPost = await fetch(`${base}/api/notifications/webhooks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.test/hook', name: 'Ops' }),
    })
    assert.equal(ownerPost.status, 200)
    const created = await ownerPost.json() as { webhook: { id: string; name: string } }
    assert.equal(created.webhook.name, 'Ops')
  } finally {
    server.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('Notification IPC delivers detached agent host events to the main server handler', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-notif-ipc-'))
  const received: NotificationIpcMessage[] = []
  let resolveDone!: () => void
  const done = new Promise<void>(resolve => { resolveDone = resolve })
  const ipc = startNotificationIpc(message => {
    received.push(message)
    if (received.length === 2) resolveDone()
  }, dir)
  try {
    await ipc.ready
    assert.equal(await emitNotificationIpc({
      type: 'agent_notice',
      account: 'owner@example.test',
      key: '/proj:tab:complete:b1',
      kind: 'complete',
      level: 'success',
      source: 'Claude · proj',
      target: { tabId: 'tab', cwd: '/proj', workspacePath: '/proj', runtime: 'claude' },
    }, dir), true)
    assert.equal(await emitNotificationIpc({
      type: 'agent_notice_resolve',
      account: 'owner@example.test',
      key: '/proj:tab:permission:p1',
    }, dir), true)
    await done
    assert.equal(received[0].type, 'agent_notice')
    assert.equal(received[1].type, 'agent_notice_resolve')
  } finally {
    ipc.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
