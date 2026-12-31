export const BACKGROUND_NOTICE_KINDS = ['complete', 'permission', 'error', 'stopped'] as const
export type BackgroundNoticeKind = typeof BACKGROUND_NOTICE_KINDS[number]
export type NoticeKind = BackgroundNoticeKind | 'cpu' | 'memory' | 'gpu' | 'temperature' | 'test' | 'updates'
export type NoticeLevel = 'success' | 'warning' | 'danger'
export type NotificationLocale = 'ko' | 'en' | 'ja' | 'zh-CN'
export const WEBHOOK_FORMATS = ['auto', 'discord', 'slack', 'telegram', 'ntfy', 'google-chat', 'generic'] as const
export type WebhookFormat = typeof WEBHOOK_FORMATS[number]
export type ResolvedWebhookFormat = Exclude<WebhookFormat, 'auto'>

export interface AgentNoticeTarget {
  tabId: string
  cwd: string
  workspacePath?: string
  runtime?: string
}

export type NoticeTarget = AgentNoticeTarget | 'system' | 'updates'

export interface ServerNotificationItem {
  id: string
  key: string
  kind: BackgroundNoticeKind | 'test'
  level: NoticeLevel
  source: string
  /** First sentence of the finished reply. Only for the account's own Mew screens and Web Push. */
  summary?: string
  target?: AgentNoticeTarget
  createdAt: number
}

/** The workspace path keeps the project name for agents running in a worktree. */
export function noticeProject(target: AgentNoticeTarget): string {
  const root = target.workspacePath || target.cwd
  return root.split(/[\\/]/).filter(Boolean).at(-1) ?? root
}

export interface NotificationDeliverySettings {
  pushEnabled: boolean
  pushOnlyWhenAway: boolean
  pushShowSource: boolean
  pushShowPreview: boolean
  pushEvents: BackgroundNoticeKind[]
  webhookOnlyWhenAway: boolean
  hostDesktopEnabled: boolean
  hostDesktopOnlyWhenAway: boolean
  locale: NotificationLocale
}

export const DEFAULT_NOTIFICATION_DELIVERY_SETTINGS: NotificationDeliverySettings = {
  pushEnabled: true,
  pushOnlyWhenAway: true,
  pushShowSource: true,
  pushShowPreview: true,
  pushEvents: [...BACKGROUND_NOTICE_KINDS],
  webhookOnlyWhenAway: false,
  hostDesktopEnabled: false,
  hostDesktopOnlyWhenAway: true,
  locale: 'ko',
}

export interface PushSubscriptionSummary {
  id: string
  label: string
  endpointHost: string
  endpointHash: string
  createdAt: number
  lastSuccessAt?: number
  lastError?: string
}

export interface WebhookDeliveryStatus {
  ok: boolean
  statusCode?: number
  error?: string
  at: number
  durationMs?: number
  attempts?: number
}

export interface WebhookDeliveryRecord extends WebhookDeliveryStatus {
  id: string
  event: BackgroundNoticeKind | 'test'
}

export interface WebhookHeaderSummary {
  name: string
  valueMask: string
}

export interface WebhookSummary {
  id: string
  name: string
  format: WebhookFormat
  resolvedFormat: ResolvedWebhookFormat
  urlPreview: string
  enabled: boolean
  onlyWhenAway: boolean
  events: BackgroundNoticeKind[]
  chatId?: string
  hasSecret: boolean
  secretMask?: string
  headers: WebhookHeaderSummary[]
  createdAt: number
  updatedAt: number
  lastStatus?: WebhookDeliveryStatus
  recentDeliveries: WebhookDeliveryRecord[]
}

export interface WebhookInput {
  name?: string
  url?: string
  format?: WebhookFormat
  enabled?: boolean
  onlyWhenAway?: boolean
  events?: BackgroundNoticeKind[]
  chatId?: string
  secret?: string
  clearSecret?: boolean
  headers?: Record<string, string>
  removeHeaders?: string[]
}

export interface NotificationConfigResponse {
  vapidPublicKey: string
  settings: NotificationDeliverySettings
  subscriptions: PushSubscriptionSummary[]
  webhooks: WebhookSummary[]
  canManageWebhooks: boolean
  hostDesktopSupported: boolean
  hostDesktopPlatform: string | null
}

export interface PushTestResult {
  sent: number
  failed: number
  removed: number
  results: Array<{ id: string; label: string; ok: boolean; statusCode?: number; error?: string }>
}

export interface WebhookTestResult extends WebhookDeliveryStatus {}

export interface HostDesktopTestResult {
  ok: boolean
  error?: string
}

const VALID_LOCALES = new Set<string>(['ko', 'en', 'ja', 'zh-CN'])
const VALID_EVENTS = new Set<string>(BACKGROUND_NOTICE_KINDS)
const VALID_FORMATS = new Set<string>(WEBHOOK_FORMATS)

export function isNotificationLocale(value: unknown): value is NotificationLocale {
  return typeof value === 'string' && VALID_LOCALES.has(value)
}

export function isBackgroundNoticeKind(value: unknown): value is BackgroundNoticeKind {
  return typeof value === 'string' && VALID_EVENTS.has(value)
}

export function isWebhookFormat(value: unknown): value is WebhookFormat {
  return typeof value === 'string' && VALID_FORMATS.has(value)
}

export function normalizeNoticeEvents(input: unknown, fallback: readonly BackgroundNoticeKind[] = BACKGROUND_NOTICE_KINDS): BackgroundNoticeKind[] {
  if (!Array.isArray(input)) return [...fallback]
  const seen = new Set<BackgroundNoticeKind>()
  for (const item of input) {
    if (isBackgroundNoticeKind(item)) seen.add(item)
  }
  return BACKGROUND_NOTICE_KINDS.filter(kind => seen.has(kind))
}

export function detectWebhookFormat(rawUrl: string): ResolvedWebhookFormat {
  let parsed: URL
  try { parsed = new URL(rawUrl) } catch { return 'generic' }
  const host = parsed.hostname.toLowerCase()
  const pathname = parsed.pathname.toLowerCase()
  if ((host === 'discord.com' || host.endsWith('.discord.com') || host === 'discordapp.com' || host.endsWith('.discordapp.com'))
    && pathname.includes('/api/webhooks/')) {
    return 'discord'
  }
  if (host === 'hooks.slack.com' || (host.endsWith('.slack.com') && pathname.startsWith('/services/'))) {
    return 'slack'
  }
  if (host === 'api.telegram.org' && /^\/bot[^/]+\/sendmessage\/?$/i.test(parsed.pathname)) {
    return 'telegram'
  }
  if (host === 'chat.googleapis.com' && pathname.includes('/messages')) {
    return 'google-chat'
  }
  if (host === 'ntfy.sh' || host.startsWith('ntfy.')) {
    return 'ntfy'
  }
  return 'generic'
}

export function resolveWebhookFormat(format: WebhookFormat, url: string): ResolvedWebhookFormat {
  return format === 'auto' ? detectWebhookFormat(url) : format
}

export function maskWebhookUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl)
    const tail = parsed.pathname.replace(/\/+$/, '')
    const suffix = tail.length > 6 ? `…${tail.slice(-4)}` : tail ? '/****' : ''
    return `${parsed.origin}${suffix}`
  } catch {
    return '****'
  }
}

const SERVER_NOTICE_COPY: Record<NotificationLocale, Record<BackgroundNoticeKind | 'test', string>> = {
  ko: {
    complete: '대기 중인 에이전트 작업을 모두 마쳤어요',
    permission: '에이전트가 승인을 기다려요',
    error: '에이전트에서 오류가 발생했어요',
    stopped: '에이전트가 작업을 끝내기 전에 멈췄어요',
    test: 'Mew 백그라운드 알림 테스트입니다.',
  },
  en: {
    complete: 'All queued agent work is complete',
    permission: 'The agent needs your approval',
    error: 'The agent encountered an error',
    stopped: 'The agent stopped before completing its work',
    test: 'This is a Mew background notification test.',
  },
  ja: {
    complete: '待機中のエージェント作業がすべて完了しました',
    permission: 'エージェントが承認を待っています',
    error: 'エージェントでエラーが発生しました',
    stopped: 'エージェントが完了前に停止しました',
    test: 'Mew バックグラウンド通知のテストです。',
  },
  'zh-CN': {
    complete: '排队的智能体任务已全部完成',
    permission: '智能体正在等待审批',
    error: '智能体发生错误',
    stopped: '智能体在完成任务前停止了',
    test: '这是 Mew 后台通知测试。',
  },
}

export function serverNotificationMessage(locale: NotificationLocale, kind: BackgroundNoticeKind | 'test'): string {
  return SERVER_NOTICE_COPY[locale]?.[kind] ?? SERVER_NOTICE_COPY.en[kind]
}
