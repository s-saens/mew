import crypto from 'node:crypto'
import path from 'node:path'
import {
  resolveWebhookFormat,
  serverNotificationMessage,
  type BackgroundNoticeKind,
  type NotificationLocale,
  type ResolvedWebhookFormat,
  type ServerNotificationItem,
  type WebhookDeliveryRecord,
  type WebhookDeliveryStatus,
  type WebhookFormat,
} from '../shared/notifications.ts'

export class WebhookValidationError extends Error {
  readonly status = 400
}

export interface StoredWebhook {
  id: string
  name: string
  url: string
  format: WebhookFormat
  enabled: boolean
  onlyWhenAway?: boolean
  events: BackgroundNoticeKind[]
  chatId?: string
  secret?: string
  headers?: Record<string, string>
  createdAt: number
  updatedAt: number
  lastStatus?: WebhookDeliveryStatus
  recentDeliveries?: WebhookDeliveryRecord[]
}

const MAX_URL_LENGTH = 2048
const MAX_NAME_LENGTH = 80
const MAX_SECRET_LENGTH = 512
const MAX_CHAT_ID_LENGTH = 128
const MAX_CUSTOM_HEADERS = 10
const MAX_HEADER_NAME_LENGTH = 64
const MAX_HEADER_VALUE_LENGTH = 1024
const WEBHOOK_TIMEOUT_MS = 10_000
const MAX_RETRY_ATTEMPTS = 3
const MAX_RETRY_AFTER_MS = 10_000
const HEADER_NAME_RE = /^[A-Za-z0-9-]+$/
const FORBIDDEN_HEADERS = new Set([
  'host',
  'content-length',
  'connection',
  'transfer-encoding',
  'keep-alive',
  'upgrade',
  'proxy-authorization',
  'x-mew-signature-256',
  'x-mew-event',
  'x-mew-delivery',
])

export function validateWebhookUrl(raw: unknown): string {
  if (typeof raw !== 'string') throw new WebhookValidationError('웹훅 URL을 입력하세요')
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || /[\r\n\0]/.test(trimmed)) {
    throw new WebhookValidationError('웹훅 URL 형식이 올바르지 않습니다')
  }
  let parsed: URL
  try { parsed = new URL(trimmed) } catch { throw new WebhookValidationError('웹훅 URL 형식이 올바르지 않습니다') }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new WebhookValidationError('웹훅 URL은 http:// 또는 https://여야 합니다')
  }
  return parsed.toString()
}

export function normalizeWebhookName(raw: unknown, url: string, format: ResolvedWebhookFormat): string {
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/\s+/g, ' ').trim()
    if (cleaned.length > MAX_NAME_LENGTH) throw new WebhookValidationError(`웹훅 이름은 최대 ${MAX_NAME_LENGTH}자입니다`)
    if (cleaned) return cleaned
  }
  const labels: Record<ResolvedWebhookFormat, string> = {
    discord: 'Discord',
    slack: 'Slack',
    telegram: 'Telegram',
    ntfy: 'ntfy',
    'google-chat': 'Google Chat',
    generic: 'Webhook',
  }
  try {
    const host = new URL(url).hostname
    return format === 'generic' ? host.slice(0, MAX_NAME_LENGTH) : `${labels[format]} (${host})`.slice(0, MAX_NAME_LENGTH)
  } catch {
    return labels[format]
  }
}

export function normalizeWebhookSecret(raw: unknown): string | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined
  if (typeof raw !== 'string') throw new WebhookValidationError('웹훅 시크릿 형식이 올바르지 않습니다')
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  if (trimmed.length > MAX_SECRET_LENGTH || /[\r\n\0]/.test(trimmed)) {
    throw new WebhookValidationError('웹훅 시크릿 값이 올바르지 않습니다')
  }
  return trimmed
}

export function normalizeWebhookHeaders(raw: unknown): Record<string, string> | undefined {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new WebhookValidationError('커스텀 헤더 형식이 올바르지 않습니다')
  }
  const entries = Object.entries(raw as Record<string, unknown>)
  if (entries.length > MAX_CUSTOM_HEADERS) {
    throw new WebhookValidationError(`커스텀 헤더는 최대 ${MAX_CUSTOM_HEADERS}개까지 설정할 수 있습니다`)
  }
  const headers: Record<string, string> = {}
  const seenLower = new Map<string, string>()
  for (const [rawName, rawValue] of entries) {
    const name = rawName.trim()
    if (!name || name.length > MAX_HEADER_NAME_LENGTH || !HEADER_NAME_RE.test(name)) {
      throw new WebhookValidationError(`허용되지 않은 헤더 이름입니다: ${name}`)
    }
    const lower = name.toLowerCase()
    if (FORBIDDEN_HEADERS.has(lower)) {
      throw new WebhookValidationError(`예약된 헤더는 덮어쓸 수 없습니다: ${name}`)
    }
    if (typeof rawValue !== 'string') {
      throw new WebhookValidationError(`${name} 헤더 값은 문자열이어야 합니다`)
    }
    const value = rawValue.trim()
    if (!value) continue
    if (value.length > MAX_HEADER_VALUE_LENGTH || /[\r\n\0]/.test(value)) {
      throw new WebhookValidationError(`${name} 헤더 값이 올바르지 않습니다`)
    }
    const previousKey = seenLower.get(lower)
    if (previousKey) delete headers[previousKey]
    seenLower.set(lower, name)
    headers[name] = value
  }
  return Object.keys(headers).length ? headers : undefined
}

export function normalizeTelegramChatId(raw: unknown, required: boolean): string | undefined {
  if (raw === undefined || raw === null || raw === '') {
    if (required) throw new WebhookValidationError('Telegram 웹훅은 Chat ID가 필요합니다')
    return undefined
  }
  if (typeof raw !== 'string') throw new WebhookValidationError('Chat ID 형식이 올바르지 않습니다')
  const trimmed = raw.trim()
  if (!trimmed) {
    if (required) throw new WebhookValidationError('Telegram 웹훅은 Chat ID가 필요합니다')
    return undefined
  }
  if (trimmed.length > MAX_CHAT_ID_LENGTH || /[\r\n\0\s]/.test(trimmed)) {
    throw new WebhookValidationError('Chat ID 형식이 올바르지 않습니다')
  }
  return trimmed
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** RFC 2047 UTF-8 Base64 header encoding when a header contains non-ASCII characters. */
function encodeHeaderValue(value: string): string {
  const clean = value.replace(/[\r\n]+/g, ' ').trim()
  return /^[\x20-\x7e]*$/.test(clean) ? clean : `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`
}

export interface FormattedWebhookRequest {
  headers: Record<string, string>
  body: string
}

export function formatWebhookRequest(
  webhook: Pick<StoredWebhook, 'url' | 'format' | 'chatId' | 'secret' | 'headers'>,
  notice: ServerNotificationItem,
  locale: NotificationLocale,
): FormattedWebhookRequest {
  const resolved = resolveWebhookFormat(webhook.format, webhook.url)
  const message = serverNotificationMessage(locale, notice.kind)
  const title = notice.source ? `mew · ${notice.source}` : 'mew'
  const isoTime = new Date(notice.createdAt).toISOString()
  const customHeaders = webhook.headers ?? {}

  if (resolved === 'discord') {
    const color = notice.level === 'danger' ? 0xef4444 : notice.level === 'warning' ? 0xf59e0b : 0x22c55e
    return {
      headers: { ...customHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        embeds: [{
          title,
          description: message,
          color,
          timestamp: isoTime,
        }],
      }),
    }
  }

  if (resolved === 'slack') {
    const color = notice.level === 'danger' ? '#ef4444' : notice.level === 'warning' ? '#f59e0b' : '#22c55e'
    return {
      headers: { ...customHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: `${title} — ${message}`,
        attachments: [{
          color,
          title,
          text: message,
          ts: Math.floor(notice.createdAt / 1000),
        }],
      }),
    }
  }

  if (resolved === 'google-chat') {
    return {
      headers: { ...customHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: `*${title}*\n${message}`,
      }),
    }
  }

  if (resolved === 'telegram') {
    const text = `<b>${escapeHtml(title)}</b>\n${escapeHtml(message)}`
    return {
      headers: { ...customHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: webhook.chatId ?? '',
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
    }
  }

  if (resolved === 'ntfy') {
    const priority = notice.level === 'danger' || notice.kind === 'permission' ? 'high' : 'default'
    const tags = notice.level === 'danger' ? 'x' : notice.level === 'warning' ? 'warning' : 'white_check_mark'
    const headers: Record<string, string> = {
      ...customHeaders,
      'Content-Type': 'text/plain; charset=utf-8',
      Title: encodeHeaderValue(title),
      Priority: priority,
      Tags: tags,
    }
    if (webhook.secret) headers.Authorization = `Bearer ${webhook.secret}`
    return { headers, body: message }
  }

  // Generic JSON payload (never exposes raw filesystem paths).
  const payload = {
    id: notice.id,
    event: notice.kind,
    level: notice.level,
    title,
    message,
    source: notice.source,
    timestamp: isoTime,
    ...(notice.target ? {
      target: {
        ...(notice.target.runtime ? { runtime: notice.target.runtime } : {}),
        project: path.basename(notice.target.cwd) || notice.target.cwd,
      },
    } : {}),
  }
  const body = JSON.stringify(payload)
  const headers: Record<string, string> = {
    ...customHeaders,
    'Content-Type': 'application/json',
    'X-Mew-Event': notice.kind,
    'X-Mew-Delivery': notice.id,
  }
  if (webhook.secret) {
    const signature = crypto.createHmac('sha256', webhook.secret).update(body, 'utf8').digest('hex')
    headers['X-Mew-Signature-256'] = `sha256=${signature}`
  }
  return { headers, body }
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 408 || status >= 500
}

function retryDelayMs(attempt: number, retryAfterHeader: string | null, baseDelayMs: number): number {
  if (retryAfterHeader) {
    const seconds = Number(retryAfterHeader.trim())
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(Math.round(seconds * 1000), MAX_RETRY_AFTER_MS)
    }
  }
  return Math.min(baseDelayMs * Math.pow(3, attempt - 1), MAX_RETRY_AFTER_MS)
}

export async function deliverWebhook(
  webhook: Pick<StoredWebhook, 'url' | 'format' | 'chatId' | 'secret' | 'headers'>,
  notice: ServerNotificationItem,
  locale: NotificationLocale,
  options: {
    fetchImpl?: typeof fetch
    timeoutMs?: number
    maxAttempts?: number
    retryBaseDelayMs?: number
  } = {},
): Promise<WebhookDeliveryStatus> {
  const fetchImpl = options.fetchImpl ?? fetch
  const formatted = formatWebhookRequest(webhook, notice, locale)
  const maxAttempts = Math.max(1, Math.min(options.maxAttempts ?? MAX_RETRY_ATTEMPTS, 5))
  const baseDelayMs = options.retryBaseDelayMs ?? 1_500
  const startedAt = Date.now()

  let lastStatus: WebhookDeliveryStatus = { ok: false, error: 'Webhook delivery failed', at: startedAt, durationMs: 0, attempts: 0 }

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? WEBHOOK_TIMEOUT_MS)
    timer.unref?.()
    try {
      const response = await fetchImpl(webhook.url, {
        method: 'POST',
        headers: { 'User-Agent': 'mew-notifications/1', ...formatted.headers },
        body: formatted.body,
        redirect: 'follow',
        signal: controller.signal,
      })
      const finishedAt = Date.now()
      const durationMs = Math.max(0, finishedAt - startedAt)
      // Providers can echo the submitted URL or headers. Keep only status and timing in the history.
      void response.body?.cancel().catch(() => {})
      if (response.ok) {
        return { ok: true, statusCode: response.status, at: finishedAt, durationMs, attempts: attempt }
      }
      lastStatus = {
        ok: false,
        statusCode: response.status,
        error: `HTTP ${response.status}`,
        at: finishedAt,
        durationMs,
        attempts: attempt,
      }
      if (attempt < maxAttempts && isRetryableStatus(response.status)) {
        const waitMs = retryDelayMs(attempt, response.headers?.get?.('retry-after') ?? null, baseDelayMs)
        await new Promise<void>(resolve => { const t = setTimeout(resolve, waitMs); t.unref?.() })
        continue
      }
      return lastStatus
    } catch (err) {
      const finishedAt = Date.now()
      const durationMs = Math.max(0, finishedAt - startedAt)
      const message = err instanceof Error && err.name === 'AbortError'
        ? 'Request timed out'
        : 'Webhook delivery failed'
      lastStatus = { ok: false, error: message, at: finishedAt, durationMs, attempts: attempt }
      if (attempt < maxAttempts) {
        const waitMs = retryDelayMs(attempt, null, baseDelayMs)
        await new Promise<void>(resolve => { const t = setTimeout(resolve, waitMs); t.unref?.() })
        continue
      }
      return lastStatus
    } finally {
      clearTimeout(timer)
    }
  }
  return lastStatus
}
