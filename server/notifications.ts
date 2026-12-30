import crypto from 'node:crypto'
import { readAgentTabs } from './userUiState.ts'
import { agentPushText } from './agent-push-text.ts'
import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR, readJsonRecord, writeFileAtomic } from './dataDir.ts'
import { normalizeEmail } from './auth.ts'
import { maskSecret } from './agentSettings.ts'
import { broadcastAccount, hasActiveAccountSession } from './presence.ts'
import {
  DEFAULT_NOTIFICATION_DELIVERY_SETTINGS,
  isNotificationLocale,
  isWebhookFormat,
  maskWebhookUrl,
  normalizeNoticeEvents,
  resolveWebhookFormat,
  serverNotificationMessage,
  type AgentNoticeTarget,
  type BackgroundNoticeKind,
  type HostDesktopTestResult,
  type NoticeLevel,
  type NotificationConfigResponse,
  type NotificationDeliverySettings,
  type PushSubscriptionSummary,
  type PushTestResult,
  type ServerNotificationItem,
  type WebhookDeliveryRecord,
  type WebhookDeliveryStatus,
  type WebhookInput,
  type WebhookSummary,
  type WebhookTestResult,
} from '../shared/notifications.ts'
import {
  ensureVapidKeys,
  sendWebPush,
  validatePushSubscriptionInput,
  type VapidKeys,
  type WebPushSubscription,
} from './web-push.ts'
import {
  deliverWebhook,
  normalizeTelegramChatId,
  normalizeWebhookHeaders,
  normalizeWebhookName,
  normalizeWebhookSecret,
  validateWebhookUrl,
  WebhookValidationError,
  type StoredWebhook,
} from './webhook-delivery.ts'
import {
  detectHostDesktopSupport,
  sendHostDesktopNotification,
  type HostDesktopNotifyInput,
  type HostDesktopSupport,
} from './desktop-notify.ts'

export class NotificationError extends Error {
  readonly status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}

interface StoredPushSubscription extends WebPushSubscription {
  id: string
  label: string
  createdAt: number
  lastSuccessAt?: number
  lastError?: string
}

interface AccountNotificationState {
  settings: NotificationDeliverySettings
  subscriptions: StoredPushSubscription[]
  webhooks: StoredWebhook[]
  inbox: ServerNotificationItem[]
}

export interface AgentNoticeDispatchInput {
  /** Ephemeral Web Push context. Never copy into the inbox or webhook payload. */
  answer?: string
  key: string
  kind: BackgroundNoticeKind
  level: NoticeLevel
  source: string
  target?: AgentNoticeTarget
}

export interface NotificationServiceOptions {
  dir?: string
  fetchImpl?: typeof fetch
  allowPrivatePushEndpoint?: boolean
  isAccountActive?: (email: string) => boolean
  broadcast?: (email: string, msg: object) => void
  webhookRetryBaseDelayMs?: number
  hostDesktopSupport?: () => HostDesktopSupport
  sendHostDesktop?: (input: HostDesktopNotifyInput) => Promise<HostDesktopTestResult>
}

const MAX_SUBSCRIPTIONS = 20
const MAX_WEBHOOKS = 20
const MAX_INBOX = 50
const MAX_DELIVERY_HISTORY = 10
const DEDUP_WINDOW_MS = 30_000
const MAX_LABEL_LENGTH = 80

function defaultAccountState(): AccountNotificationState {
  return {
    settings: { ...DEFAULT_NOTIFICATION_DELIVERY_SETTINGS, pushEvents: [...DEFAULT_NOTIFICATION_DELIVERY_SETTINGS.pushEvents] },
    subscriptions: [],
    webhooks: [],
    inbox: [],
  }
}

function normalizeSettings(raw: unknown, fallback = DEFAULT_NOTIFICATION_DELIVERY_SETTINGS): NotificationDeliverySettings {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
  return {
    pushEnabled: typeof input.pushEnabled === 'boolean' ? input.pushEnabled : fallback.pushEnabled,
    pushOnlyWhenAway: typeof input.pushOnlyWhenAway === 'boolean' ? input.pushOnlyWhenAway : fallback.pushOnlyWhenAway,
    pushShowPreview: typeof input.pushShowPreview === 'boolean' ? input.pushShowPreview : fallback.pushShowPreview,
    pushShowSource: typeof input.pushShowSource === 'boolean' ? input.pushShowSource : fallback.pushShowSource,
    pushEvents: input.pushEvents !== undefined ? normalizeNoticeEvents(input.pushEvents, fallback.pushEvents) : [...fallback.pushEvents],
    webhookOnlyWhenAway: typeof input.webhookOnlyWhenAway === 'boolean' ? input.webhookOnlyWhenAway : fallback.webhookOnlyWhenAway,
    hostDesktopEnabled: typeof input.hostDesktopEnabled === 'boolean' ? input.hostDesktopEnabled : fallback.hostDesktopEnabled,
    hostDesktopOnlyWhenAway: typeof input.hostDesktopOnlyWhenAway === 'boolean' ? input.hostDesktopOnlyWhenAway : fallback.hostDesktopOnlyWhenAway,
    locale: isNotificationLocale(input.locale) ? input.locale : fallback.locale,
  }
}

function deviceLabelFromUserAgent(userAgent = ''): string {
  const browser = /Edg(?:e|A|iOS)?\//.test(userAgent) ? 'Edge'
    : /Firefox\/|FxiOS\//.test(userAgent) ? 'Firefox'
      : /Chrome\/|CriOS\//.test(userAgent) ? 'Chrome'
        : /Safari\//.test(userAgent) ? 'Safari' : ''
  const device = /iPad/.test(userAgent) ? 'iPad'
    : /iPhone/.test(userAgent) ? 'iPhone'
      : /Android/.test(userAgent) ? 'Android'
        : /Windows/.test(userAgent) ? 'Windows'
          : /Macintosh|Mac OS X/.test(userAgent) ? 'Mac'
            : /Linux/.test(userAgent) ? 'Linux' : ''
  return [device, browser].filter(Boolean).join(' · ') || 'Browser'
}

export function hashPushEndpoint(endpoint: string): string {
  return crypto.createHash('sha256').update(endpoint).digest('hex')
}

function summarizeSubscription(sub: StoredPushSubscription): PushSubscriptionSummary {
  let endpointHost = ''
  try { endpointHost = new URL(sub.endpoint).host } catch { /* ignore */ }
  return {
    id: sub.id,
    label: sub.label,
    endpointHost,
    endpointHash: hashPushEndpoint(sub.endpoint),
    createdAt: sub.createdAt,
    ...(sub.lastSuccessAt !== undefined ? { lastSuccessAt: sub.lastSuccessAt } : {}),
    ...(sub.lastError ? { lastError: sub.lastError } : {}),
  }
}

function summarizeWebhook(hook: StoredWebhook): WebhookSummary {
  const resolvedFormat = resolveWebhookFormat(hook.format, hook.url)
  const headers = Object.entries(hook.headers ?? {}).map(([name, value]) => ({
    name,
    valueMask: maskSecret(value),
  }))
  return {
    id: hook.id,
    name: hook.name,
    format: hook.format,
    resolvedFormat,
    urlPreview: maskWebhookUrl(hook.url),
    enabled: hook.enabled,
    onlyWhenAway: hook.onlyWhenAway === true,
    events: [...hook.events],
    ...(hook.chatId ? { chatId: hook.chatId } : {}),
    hasSecret: !!hook.secret,
    ...(hook.secret ? { secretMask: maskSecret(hook.secret) } : {}),
    headers,
    createdAt: hook.createdAt,
    updatedAt: hook.updatedAt,
    ...(hook.lastStatus ? { lastStatus: hook.lastStatus } : {}),
    recentDeliveries: (hook.recentDeliveries ?? []).slice(0, MAX_DELIVERY_HISTORY),
  }
}

function normalizeLabel(raw: unknown, userAgent?: string): string {
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/\s+/g, ' ').trim()
    if (cleaned) return cleaned.slice(0, MAX_LABEL_LENGTH)
  }
  return deviceLabelFromUserAgent(userAgent)
}

function recordWebhookDelivery(hook: StoredWebhook, event: BackgroundNoticeKind | 'test', status: WebhookDeliveryStatus) {
  hook.lastStatus = status
  const entry: WebhookDeliveryRecord = {
    id: crypto.randomUUID(),
    event,
    ...status,
  }
  hook.recentDeliveries = [entry, ...(hook.recentDeliveries ?? [])].slice(0, MAX_DELIVERY_HISTORY)
}

export class NotificationService {
  readonly #dir: string
  readonly #stateFile: string
  readonly #vapidFile: string
  readonly #fetchImpl: typeof fetch
  readonly #allowPrivatePushEndpoint: boolean
  readonly #isAccountActive: (email: string) => boolean
  readonly #broadcast: (email: string, msg: object) => void
  readonly #webhookRetryBaseDelayMs: number
  readonly #hostDesktopSupport: () => HostDesktopSupport
  readonly #sendHostDesktop: (input: HostDesktopNotifyInput) => Promise<HostDesktopTestResult>
  #vapidCache: VapidKeys | null = null
  readonly #recentKeys = new Map<string, number>()

  constructor(options: NotificationServiceOptions = {}) {
    this.#dir = options.dir ?? path.join(DATA_DIR, 'notifications')
    this.#stateFile = path.join(this.#dir, 'state.json')
    this.#vapidFile = path.join(this.#dir, 'vapid.json')
    this.#fetchImpl = options.fetchImpl ?? fetch
    this.#allowPrivatePushEndpoint = options.allowPrivatePushEndpoint === true
    this.#isAccountActive = options.isAccountActive ?? hasActiveAccountSession
    this.#broadcast = options.broadcast ?? broadcastAccount
    this.#webhookRetryBaseDelayMs = options.webhookRetryBaseDelayMs ?? 1_500
    this.#hostDesktopSupport = options.hostDesktopSupport ?? (() => detectHostDesktopSupport())
    this.#sendHostDesktop = options.sendHostDesktop ?? (input => sendHostDesktopNotification(input))
  }

  vapidKeys(): VapidKeys {
    if (!this.#vapidCache) this.#vapidCache = ensureVapidKeys(this.#vapidFile)
    return this.#vapidCache
  }

  #readAll(): Record<string, AccountNotificationState> {
    const raw = readJsonRecord<Partial<AccountNotificationState>>(this.#stateFile) ?? {}
    const result: Record<string, AccountNotificationState> = {}
    for (const [email, entry] of Object.entries(raw)) {
      if (!entry || typeof entry !== 'object') continue
      result[email] = {
        settings: normalizeSettings(entry.settings),
        subscriptions: Array.isArray(entry.subscriptions) ? entry.subscriptions : [],
        webhooks: Array.isArray(entry.webhooks) ? entry.webhooks : [],
        inbox: Array.isArray(entry.inbox) ? entry.inbox.slice(-MAX_INBOX) : [],
      }
    }
    return result
  }

  #writeAll(state: Record<string, AccountNotificationState>) {
    fs.mkdirSync(this.#dir, { recursive: true, mode: 0o700 })
    writeFileAtomic(this.#stateFile, `${JSON.stringify(state, null, 2)}\n`, 0o600)
  }

  #account(all: Record<string, AccountNotificationState>, email: string): AccountNotificationState {
    const key = normalizeEmail(email)
    return all[key] ?? defaultAccountState()
  }

  #updateAccount<T>(email: string, mutate: (state: AccountNotificationState) => T): T {
    const all = this.#readAll()
    const key = normalizeEmail(email)
    const state = this.#account(all, key)
    const value = mutate(state)
    all[key] = state
    this.#writeAll(all)
    return value
  }

  getConfig(email: string, canManageWebhooks: boolean): NotificationConfigResponse {
    const state = this.#account(this.#readAll(), email)
    const desktop = canManageWebhooks ? this.#hostDesktopSupport() : { supported: false, platform: null }
    return {
      vapidPublicKey: this.vapidKeys().publicKey,
      settings: state.settings,
      subscriptions: state.subscriptions.map(summarizeSubscription),
      webhooks: canManageWebhooks ? state.webhooks.map(summarizeWebhook) : [],
      canManageWebhooks,
      hostDesktopSupported: desktop.supported,
      hostDesktopPlatform: desktop.platform,
    }
  }

  updateSettings(email: string, patch: unknown): NotificationDeliverySettings {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new NotificationError('알림 설정 형식이 올바르지 않습니다')
    }
    const next = this.#updateAccount(email, state => {
      state.settings = normalizeSettings(patch, state.settings)
      return state.settings
    })
    this.#broadcast(email, { type: 'notifications-synced' })
    return next
  }

  subscribePush(email: string, input: unknown, userAgent?: string): PushSubscriptionSummary {
    const record = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {}
    const validated = validatePushSubscriptionInput(record.subscription ?? record, {
      allowPrivateEndpoint: this.#allowPrivatePushEndpoint,
    })
    const label = normalizeLabel(record.label, userAgent)
    const saved = this.#updateAccount(email, state => {
      const existing = state.subscriptions.find(item => item.endpoint === validated.endpoint)
      if (existing) {
        existing.keys = validated.keys
        existing.label = label
        delete existing.lastError
        return existing
      }
      if (state.subscriptions.length >= MAX_SUBSCRIPTIONS) {
        throw new NotificationError(`푸시 기기는 최대 ${MAX_SUBSCRIPTIONS}대까지 등록할 수 있습니다`)
      }
      const created: StoredPushSubscription = {
        id: crypto.randomUUID(),
        endpoint: validated.endpoint,
        keys: validated.keys,
        label,
        createdAt: Date.now(),
      }
      state.subscriptions.push(created)
      return created
    })
    return summarizeSubscription(saved)
  }

  unsubscribePush(email: string, identifier: { id?: string; endpoint?: string }): boolean {
    return this.#updateAccount(email, state => {
      const before = state.subscriptions.length
      state.subscriptions = state.subscriptions.filter(item =>
        (identifier.id ? item.id !== identifier.id : true)
        && (identifier.endpoint ? item.endpoint !== identifier.endpoint : true),
      )
      return state.subscriptions.length !== before
    })
  }

  createWebhook(email: string, raw: WebhookInput): WebhookSummary {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new WebhookValidationError('웹훅 설정 형식이 올바르지 않습니다')
    }
    const url = validateWebhookUrl(raw.url)
    const format = raw.format === undefined ? 'auto' : raw.format
    if (!isWebhookFormat(format)) throw new WebhookValidationError('지원하지 않는 웹훅 형식입니다')
    const resolved = resolveWebhookFormat(format, url)
    const chatId = normalizeTelegramChatId(raw.chatId, resolved === 'telegram')
    const secret = normalizeWebhookSecret(raw.secret)
    const headers = normalizeWebhookHeaders(raw.headers)
    const name = normalizeWebhookName(raw.name, url, resolved)
    const events = normalizeNoticeEvents(raw.events)
    if (events.length === 0) throw new WebhookValidationError('최소 하나 이상의 알림 이벤트를 선택하세요')
    const now = Date.now()
    const created = this.#updateAccount(email, state => {
      if (state.webhooks.length >= MAX_WEBHOOKS) {
        throw new WebhookValidationError(`웹훅은 최대 ${MAX_WEBHOOKS}개까지 등록할 수 있습니다`)
      }
      const hook: StoredWebhook = {
        id: crypto.randomUUID(),
        name,
        url,
        format,
        enabled: raw.enabled !== false,
        onlyWhenAway: raw.onlyWhenAway === true,
        events,
        ...(chatId ? { chatId } : {}),
        ...(secret ? { secret } : {}),
        ...(headers ? { headers } : {}),
        createdAt: now,
        updatedAt: now,
        recentDeliveries: [],
      }
      state.webhooks.push(hook)
      return hook
    })
    return summarizeWebhook(created)
  }

  updateWebhook(email: string, id: string, raw: WebhookInput): WebhookSummary {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new WebhookValidationError('웹훅 설정 형식이 올바르지 않습니다')
    }
    const updated = this.#updateAccount(email, state => {
      const hook = state.webhooks.find(item => item.id === id)
      if (!hook) throw new NotificationError('웹훅을 찾을 수 없습니다', 404)
      const nextUrl = raw.url !== undefined && raw.url.trim() !== '' ? validateWebhookUrl(raw.url) : hook.url
      const nextFormat = raw.format === undefined ? hook.format : raw.format
      if (!isWebhookFormat(nextFormat)) throw new WebhookValidationError('지원하지 않는 웹훅 형식입니다')
      const resolved = resolveWebhookFormat(nextFormat, nextUrl)
      const nextChatId = raw.chatId !== undefined
        ? normalizeTelegramChatId(raw.chatId, resolved === 'telegram')
        : normalizeTelegramChatId(hook.chatId, resolved === 'telegram')
      const nextSecret = raw.clearSecret === true
        ? undefined
        : raw.secret !== undefined && raw.secret.trim() !== ''
          ? normalizeWebhookSecret(raw.secret)
          : hook.secret
      const addedHeaders = normalizeWebhookHeaders(raw.headers)
      const mergedHeaders: Record<string, string> = { ...(hook.headers ?? {}) }
      if (Array.isArray(raw.removeHeaders)) {
        const removals = new Set(raw.removeHeaders.filter((item): item is string => typeof item === 'string').map(item => item.toLowerCase()))
        for (const existingKey of Object.keys(mergedHeaders)) {
          if (removals.has(existingKey.toLowerCase())) delete mergedHeaders[existingKey]
        }
      }
      if (addedHeaders) {
        for (const [k, v] of Object.entries(addedHeaders)) {
          for (const existingKey of Object.keys(mergedHeaders)) {
            if (existingKey.toLowerCase() === k.toLowerCase()) delete mergedHeaders[existingKey]
          }
          mergedHeaders[k] = v
        }
      }
      const normalizedHeaders = normalizeWebhookHeaders(mergedHeaders)
      const nextName = raw.name !== undefined ? normalizeWebhookName(raw.name, nextUrl, resolved) : hook.name
      const nextEvents = raw.events !== undefined ? normalizeNoticeEvents(raw.events) : hook.events
      if (nextEvents.length === 0) throw new WebhookValidationError('최소 하나 이상의 알림 이벤트를 선택하세요')
      hook.url = nextUrl
      hook.format = nextFormat
      hook.name = nextName
      hook.enabled = typeof raw.enabled === 'boolean' ? raw.enabled : hook.enabled
      hook.onlyWhenAway = typeof raw.onlyWhenAway === 'boolean' ? raw.onlyWhenAway : hook.onlyWhenAway === true
      hook.events = nextEvents
      if (nextChatId) hook.chatId = nextChatId
      else delete hook.chatId
      if (nextSecret) hook.secret = nextSecret
      else delete hook.secret
      if (normalizedHeaders) hook.headers = normalizedHeaders
      else delete hook.headers
      hook.updatedAt = Date.now()
      return hook
    })
    return summarizeWebhook(updated)
  }

  deleteWebhook(email: string, id: string): boolean {
    return this.#updateAccount(email, state => {
      const before = state.webhooks.length
      state.webhooks = state.webhooks.filter(item => item.id !== id)
      return state.webhooks.length !== before
    })
  }

  listInbox(email: string): ServerNotificationItem[] {
    return this.#account(this.#readAll(), email).inbox
  }

  dismissInboxItem(email: string, id: string): boolean {
    const changed = this.#updateAccount(email, state => {
      const before = state.inbox.length
      state.inbox = state.inbox.filter(item => item.id !== id)
      return state.inbox.length !== before
    })
    if (changed) this.#broadcast(email, { type: 'notifications-synced' })
    return changed
  }

  clearInbox(email: string): number {
    const cleared = this.#updateAccount(email, state => {
      const count = state.inbox.length
      state.inbox = []
      return count
    })
    if (cleared > 0) this.#broadcast(email, { type: 'notifications-synced' })
    return cleared
  }

  resolveInboxByKey(email: string, key: string): boolean {
    const removed = this.#updateAccount(email, state => {
      const before = state.inbox.length
      state.inbox = state.inbox.filter(item => item.key !== key)
      return state.inbox.length !== before
    })
    if (removed) this.#broadcast(email, { type: 'notification-resolved', key })
    return removed
  }

  async #deliverPushBatch(
    email: string,
    subscriptions: StoredPushSubscription[],
    notice: ServerNotificationItem,
    settings: NotificationDeliverySettings,
    badgeCount: number,
    answer?: string,
  ): Promise<PushTestResult> {
    if (!subscriptions.length) return { sent: 0, failed: 0, removed: 0, results: [] }
    const vapid = this.vapidKeys()
    const target = notice.target
    const tab = settings.pushShowSource && target
      ? readAgentTabs(email, target.workspacePath || target.cwd)?.tabs.find(item => item.id === target.tabId)
      : undefined
    const payload = {
      id: notice.id,
      kind: notice.kind,
      tag: notice.id,
      badgeCount,
      url: notice.kind === 'test' ? '/' : `/?notice=${encodeURIComponent(notice.id)}`,
      ...agentPushText(notice, settings, tab, answer),
    }
    const urgency = notice.level === 'danger' || notice.kind === 'permission' ? 'high' : 'normal'
    const outcomes = await Promise.all(subscriptions.map(async sub => {
      const result = await sendWebPush(sub, payload, vapid, {
        urgency,
        fetchImpl: this.#fetchImpl,
      })
      return { sub, result }
    }))

    const expiredIds = new Set<string>()
    let sent = 0
    let failed = 0
    const results: PushTestResult['results'] = []
    for (const { sub, result } of outcomes) {
      if (result.ok) sent++
      else failed++
      if (result.expired) expiredIds.add(sub.id)
      results.push({
        id: sub.id,
        label: sub.label,
        ok: result.ok,
        ...(result.statusCode !== undefined ? { statusCode: result.statusCode } : {}),
        ...(result.error ? { error: result.error } : {}),
      })
    }

    const now = Date.now()
    this.#updateAccount(email, state => {
      state.subscriptions = state.subscriptions
        .filter(item => !expiredIds.has(item.id))
        .map(item => {
          const outcome = outcomes.find(entry => entry.sub.id === item.id)
          if (!outcome) return item
          if (outcome.result.ok) {
            const next = { ...item, lastSuccessAt: now }
            delete next.lastError
            return next
          }
          return { ...item, lastError: outcome.result.error ?? 'Delivery failed' }
        })
    })
    return { sent, failed, removed: expiredIds.size, results }
  }

  async sendTestPush(email: string, subscriptionId?: string): Promise<PushTestResult> {
    const state = this.#account(this.#readAll(), email)
    const targets = subscriptionId
      ? state.subscriptions.filter(item => item.id === subscriptionId)
      : state.subscriptions
    if (!targets.length) {
      throw new NotificationError('등록된 푸시 기기가 없습니다', 404)
    }
    const notice: ServerNotificationItem = {
      id: `test-${crypto.randomUUID()}`,
      key: `test:${Date.now()}`,
      kind: 'test',
      level: 'success',
      source: 'Mew',
      createdAt: Date.now(),
    }
    return this.#deliverPushBatch(email, targets, notice, state.settings, state.inbox.length)
  }

  async sendTestWebhook(email: string, webhookId: string): Promise<WebhookTestResult> {
    const state = this.#account(this.#readAll(), email)
    const hook = state.webhooks.find(item => item.id === webhookId)
    if (!hook) throw new NotificationError('웹훅을 찾을 수 없습니다', 404)
    const notice: ServerNotificationItem = {
      id: `test-${crypto.randomUUID()}`,
      key: `test:${Date.now()}`,
      kind: 'test',
      level: 'success',
      source: 'Mew',
      createdAt: Date.now(),
    }
    // Single attempt on explicit test so users get immediate diagnostic feedback.
    const status = await deliverWebhook(hook, notice, state.settings.locale, {
      fetchImpl: this.#fetchImpl,
      maxAttempts: 1,
    })
    this.#updateAccount(email, current => {
      const target = current.webhooks.find(item => item.id === webhookId)
      if (target) recordWebhookDelivery(target, 'test', status)
    })
    return status
  }

  async sendTestHostDesktop(email: string): Promise<HostDesktopTestResult> {
    const state = this.#account(this.#readAll(), email)
    const message = serverNotificationMessage(state.settings.locale, 'test')
    return this.#sendHostDesktop({ title: 'mew', body: message, level: 'success' })
  }

  async dispatchAgentNotice(email: string, input: AgentNoticeDispatchInput): Promise<ServerNotificationItem | null> {
    const account = normalizeEmail(email)
    const now = Date.now()
    const dedupKey = `${account}\0${input.key}`
    if (now - (this.#recentKeys.get(dedupKey) ?? -Infinity) < DEDUP_WINDOW_MS) return null
    this.#recentKeys.delete(dedupKey)
    this.#recentKeys.set(dedupKey, now)
    if (this.#recentKeys.size > 512) this.#recentKeys.delete(this.#recentKeys.keys().next().value!)

    const notice: ServerNotificationItem = {
      id: crypto.randomUUID(),
      key: input.key,
      kind: input.kind,
      level: input.level,
      source: input.source,
      ...(input.target ? { target: input.target } : {}),
      createdAt: now,
    }

    const snapshot = this.#updateAccount(account, state => {
      state.inbox = [...state.inbox.filter(item => item.key !== notice.key), notice].slice(-MAX_INBOX)
      return {
        settings: state.settings,
        inboxCount: state.inbox.length,
        subscriptions: [...state.subscriptions],
        webhooks: state.webhooks.filter(hook => hook.enabled && hook.events.includes(input.kind)),
      }
    })

    this.#broadcast(account, { type: 'notification', notice })

    const away = !this.#isAccountActive(account)
    const tasks: Promise<unknown>[] = []

    if (snapshot.settings.pushEnabled
      && snapshot.settings.pushEvents.includes(input.kind)
      && snapshot.subscriptions.length > 0
      && (!snapshot.settings.pushOnlyWhenAway || away)) {
      tasks.push(this.#deliverPushBatch(account, snapshot.subscriptions, notice, snapshot.settings, snapshot.inboxCount, input.answer).catch(err => {
        console.error('[mew:notifications] Web Push delivery failed:', err)
      }))
    }

    if (snapshot.settings.hostDesktopEnabled
      && (!snapshot.settings.hostDesktopOnlyWhenAway || away)
      && this.#hostDesktopSupport().supported) {
      const title = snapshot.settings.pushShowSource && notice.source ? `mew · ${notice.source}` : 'mew'
      const body = serverNotificationMessage(snapshot.settings.locale, notice.kind)
      tasks.push(this.#sendHostDesktop({ title, body, level: notice.level }).catch(err => {
        console.error('[mew:notifications] Host desktop notification failed:', err)
      }))
    }

    const eligibleWebhooks = snapshot.webhooks.filter(hook => !(snapshot.settings.webhookOnlyWhenAway || hook.onlyWhenAway) || away)
    if (eligibleWebhooks.length > 0) {
      tasks.push(Promise.all(eligibleWebhooks.map(async hook => {
        const status = await deliverWebhook(hook, notice, snapshot.settings.locale, {
          fetchImpl: this.#fetchImpl,
          retryBaseDelayMs: this.#webhookRetryBaseDelayMs,
        })
        return { id: hook.id, status }
      })).then(results => {
        this.#updateAccount(account, current => {
          for (const { id, status } of results) {
            const target = current.webhooks.find(item => item.id === id)
            if (target) recordWebhookDelivery(target, input.kind, status)
          }
        })
      }).catch(err => {
        console.error('[mew:notifications] Webhook delivery failed:', err)
      }))
    }

    if (tasks.length) await Promise.all(tasks)
    return notice
  }
}

export const notificationService = new NotificationService()
