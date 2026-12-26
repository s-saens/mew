import { useId, useState } from 'react'
import { Check, Clock, EditPencil, OpenNewWindow, Plus, SendDiagonal, Trash, WarningTriangle, Xmark } from 'iconoir-react'
import { HoverTipLayer, SelectField } from '@mew/ui'
import { useWorkspaceApi } from '../api/workspace-api-context'
import { useI18n, type TranslationKey } from '../i18n'
import {
  BACKGROUND_NOTICE_KINDS,
  detectWebhookFormat,
  type BackgroundNoticeKind,
  type NotificationConfigResponse,
  type WebhookFormat,
  type WebhookHeaderSummary,
  type WebhookSummary,
} from '../../shared/notifications'

const FORMAT_LABEL_KEY: Record<WebhookFormat, TranslationKey> = {
  auto: 'mewcat.webhookFormatAuto',
  discord: 'mewcat.webhookFormatDiscord',
  slack: 'mewcat.webhookFormatSlack',
  telegram: 'mewcat.webhookFormatTelegram',
  ntfy: 'mewcat.webhookFormatNtfy',
  'google-chat': 'mewcat.webhookFormatGoogleChat',
  generic: 'mewcat.webhookFormatGeneric',
}

const FORMAT_PLACEHOLDER: Record<WebhookFormat, string> = {
  auto: 'https://discord.com/api/webhooks/…',
  discord: 'https://discord.com/api/webhooks/…',
  slack: 'https://hooks.slack.com/services/…',
  telegram: 'https://api.telegram.org/bot<TOKEN>/sendMessage',
  ntfy: 'https://ntfy.sh/my-mew-alerts',
  'google-chat': 'https://chat.googleapis.com/v1/spaces/…/messages?key=…',
  generic: 'https://example.com/webhooks/mew',
}

interface DraftHeaderRow {
  key: string
  name: string
  value: string
}

interface WebhookDraft {
  id: string | null
  name: string
  format: WebhookFormat
  url: string
  chatId: string
  secret: string
  clearSecret: boolean
  hasExistingSecret: boolean
  secretMask?: string
  urlPreview?: string
  existingHeaders: WebhookHeaderSummary[]
  removedHeaders: string[]
  newHeaders: DraftHeaderRow[]
  events: BackgroundNoticeKind[]
  enabled: boolean
  onlyWhenAway: boolean
}

function emptyWebhookDraft(): WebhookDraft {
  return {
    id: null,
    name: '',
    format: 'auto',
    url: '',
    chatId: '',
    secret: '',
    clearSecret: false,
    hasExistingSecret: false,
    existingHeaders: [],
    removedHeaders: [],
    newHeaders: [],
    events: [...BACKGROUND_NOTICE_KINDS],
    enabled: true,
    onlyWhenAway: false,
  }
}

function draftFromWebhook(hook: WebhookSummary): WebhookDraft {
  return {
    id: hook.id,
    name: hook.name,
    format: hook.format,
    url: '',
    chatId: hook.chatId ?? '',
    secret: '',
    clearSecret: false,
    hasExistingSecret: hook.hasSecret,
    secretMask: hook.secretMask,
    urlPreview: hook.urlPreview,
    existingHeaders: [...(hook.headers ?? [])],
    removedHeaders: [],
    newHeaders: [],
    events: [...hook.events],
    enabled: hook.enabled,
    onlyWhenAway: hook.onlyWhenAway,
  }
}

function formatDeliveryTime(at: number, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(at))
  } catch {
    return new Date(at).toLocaleTimeString()
  }
}

interface WebhookSettingsProps {
  config: NotificationConfigResponse
  portalContainer?: HTMLElement | null
  reload: () => Promise<void>
  onAwayChange: (enabled: boolean) => void
  eventLabels: Record<BackgroundNoticeKind | 'test', TranslationKey>
}

export function WebhookSettings({ config, portalContainer, reload, onAwayChange, eventLabels }: WebhookSettingsProps) {
  const {
    createNotificationWebhook,
    updateNotificationWebhook,
    deleteNotificationWebhook,
    testNotificationWebhook,
  } = useWorkspaceApi()
  const { locale, t } = useI18n()
  const formId = useId()
  const [webhookBusy, setWebhookBusy] = useState(false)
  const [webhookFeedback, setWebhookFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [draft, setDraft] = useState<WebhookDraft | null>(null)
  const [historyWebhookId, setHistoryWebhookId] = useState<string | null>(null)

  const saveWebhookDraft = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!draft) return
    setWebhookBusy(true)
    setWebhookFeedback(null)
    try {
      const headers: Record<string, string> = {}
      for (const row of draft.newHeaders) {
        const name = row.name.trim()
        const value = row.value.trim()
        if (name && value) headers[name] = value
      }
      const payload = {
        name: draft.name,
        format: draft.format,
        enabled: draft.enabled,
        onlyWhenAway: draft.onlyWhenAway,
        events: draft.events,
        ...(draft.url.trim() ? { url: draft.url.trim() } : {}),
        ...(draft.chatId.trim() ? { chatId: draft.chatId.trim() } : {}),
        ...(draft.secret.trim() ? { secret: draft.secret.trim() } : {}),
        ...(draft.clearSecret ? { clearSecret: true } : {}),
        ...(Object.keys(headers).length ? { headers } : {}),
        ...(draft.removedHeaders.length ? { removeHeaders: draft.removedHeaders } : {}),
      }
      if (draft.id) await updateNotificationWebhook(draft.id, payload)
      else await createNotificationWebhook(payload)
      setDraft(null)
      await reload()
    } catch (err) {
      setWebhookFeedback({ kind: 'error', text: err instanceof Error ? err.message : t('mewcat.webhookTestFail') })
    } finally {
      setWebhookBusy(false)
    }
  }

  const toggleWebhookEnabled = async (hook: WebhookSummary) => {
    setWebhookBusy(true)
    setWebhookFeedback(null)
    try {
      await updateNotificationWebhook(hook.id, { enabled: !hook.enabled })
      await reload()
    } catch (err) {
      setWebhookFeedback({ kind: 'error', text: err instanceof Error ? err.message : t('mewcat.webhookTestFail') })
    } finally {
      setWebhookBusy(false)
    }
  }

  const handleDeleteWebhook = async (id: string) => {
    setWebhookBusy(true)
    setWebhookFeedback(null)
    try {
      await deleteNotificationWebhook(id)
      if (draft?.id === id) setDraft(null)
      if (historyWebhookId === id) setHistoryWebhookId(null)
      await reload()
    } catch (err) {
      setWebhookFeedback({ kind: 'error', text: err instanceof Error ? err.message : t('mewcat.webhookTestFail') })
    } finally {
      setWebhookBusy(false)
    }
  }

  const handleTestWebhook = async (id: string) => {
    setWebhookBusy(true)
    setWebhookFeedback(null)
    try {
      const status = await testNotificationWebhook(id)
      setWebhookFeedback(status.ok
        ? { kind: 'ok', text: status.statusCode ? `${t('mewcat.webhookTestOk')} (${status.statusCode})` : t('mewcat.webhookTestOk') }
        : { kind: 'error', text: status.error ? `${t('mewcat.webhookTestFail')} (${status.error})` : t('mewcat.webhookTestFail') })
      await reload()
    } catch (err) {
      setWebhookFeedback({ kind: 'error', text: err instanceof Error ? err.message : t('mewcat.webhookTestFail') })
    } finally {
      setWebhookBusy(false)
    }
  }

  const formatOptions = (['auto', 'discord', 'slack', 'telegram', 'ntfy', 'google-chat', 'generic'] as const).map(value => ({
    value,
    label: t(FORMAT_LABEL_KEY[value]),
  }))

  const effectiveDraftFormat: WebhookFormat = draft
    ? (draft.format === 'auto' && draft.url.trim() ? detectWebhookFormat(draft.url.trim()) : draft.format)
    : 'auto'

  const showTelegramChatId = !!draft && (
    draft.format === 'telegram'
    || (draft.format === 'auto' && ((draft.url && detectWebhookFormat(draft.url) === 'telegram') || !!draft.chatId))
  )

  return (
    <section aria-label={t('mewcat.webhooksHeading')} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <h3 className="mr-auto text-sm font-medium text-ink-bright">{t('mewcat.webhooksHeading')}</h3>
        <a
          href={`./guides/webhooks-${locale}.html`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-8 items-center gap-1 rounded px-1.5 text-xs text-link hover:bg-surface-raised"
        >
          {t('mewcat.webhookGuideTitle')}
          <OpenNewWindow width={13} height={13} aria-hidden="true" />
        </a>
        {!draft && (
          <button
            type="button"
            disabled={webhookBusy}
            onClick={() => { setWebhookFeedback(null); setDraft(emptyWebhookDraft()) }}
            className="inline-flex min-h-8 items-center gap-1 rounded border border-edge px-2.5 text-xs text-ink hover:bg-surface-raised disabled:opacity-50"
          >
            <Plus width={14} height={14} aria-hidden="true" />
            <span>{t('mewcat.webhookAdd')}</span>
          </button>
        )}
      </div>

      {config.webhooks.length > 0 && (
        <label className="flex min-h-9 cursor-pointer items-center justify-between gap-4 py-1 text-sm text-ink">
          <span>{t('mewcat.webhookOnlyWhenAway')}</span>
          <input
            type="checkbox"
            className="h-4 w-4 shrink-0 accent-accent"
            checked={config.settings.webhookOnlyWhenAway}
            onChange={event => onAwayChange(event.target.checked)}
          />
        </label>
      )}

      {config.webhooks.length === 0 && !draft ? (
        <p className="text-xs text-ink-muted">{t('mewcat.webhookEmpty')}</p>
      ) : config.webhooks.length > 0 && (
        <HoverTipLayer className="contents">
          <ul className="divide-y divide-edge rounded border border-edge">
            {config.webhooks.map(hook => {
              const historyOpen = historyWebhookId === hook.id
              return (
                <li key={hook.id} className="px-2.5 py-2 text-xs">
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      className="h-4 w-4 shrink-0 accent-accent"
                      aria-label={`${t('mewcat.webhookEnabled')}: ${hook.name}`}
                      checked={hook.enabled}
                      disabled={webhookBusy}
                      onChange={() => void toggleWebhookEnabled(hook)}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`truncate font-medium ${hook.enabled ? 'text-ink' : 'text-ink-muted'}`}>{hook.name}</span>
                        <span className="shrink-0 rounded border border-edge px-1 py-0.25 text-[10px] text-ink-secondary">
                          {t(FORMAT_LABEL_KEY[hook.resolvedFormat])}
                        </span>
                        {hook.onlyWhenAway && (
                          <span className="shrink-0 rounded border border-edge px-1 py-0.25 text-[10px] text-ink-secondary">
                            {t('mewcat.webhookAwayBadge')}
                          </span>
                        )}
                        {hook.lastStatus && (
                          <span
                            className={`inline-flex shrink-0 items-center ${hook.lastStatus.ok ? 'text-success' : 'text-danger'}`}
                            data-tip={hook.lastStatus.ok
                              ? `${t('mewcat.webhookTestOk')}${hook.lastStatus.statusCode ? ` (${hook.lastStatus.statusCode})` : ''}`
                              : hook.lastStatus.error ?? t('mewcat.webhookTestFail')}
                          >
                            {hook.lastStatus.ok ? <Check width={12} height={12} aria-hidden="true" /> : <WarningTriangle width={12} height={12} aria-hidden="true" />}
                          </span>
                        )}
                      </div>
                      <div className="truncate font-mono text-[11px] text-ink-secondary">{hook.urlPreview}</div>
                    </div>
                    <button
                      type="button"
                      aria-expanded={historyOpen}
                      aria-label={`${t('mewcat.webhookHistory')}: ${hook.name}`}
                      data-tip={t('mewcat.webhookHistory')}
                      onClick={() => setHistoryWebhookId(current => current === hook.id ? null : hook.id)}
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded hover:bg-surface-raised hover:text-ink ${historyOpen ? 'bg-surface-raised text-ink' : 'text-ink-secondary'}`}
                    >
                      <Clock width={14} height={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={webhookBusy}
                      aria-label={`${t('mewcat.webhookTest')}: ${hook.name}`}
                      data-tip={t('mewcat.webhookTest')}
                      onClick={() => void handleTestWebhook(hook.id)}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised hover:text-ink disabled:opacity-40"
                    >
                      <SendDiagonal width={14} height={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={webhookBusy}
                      aria-label={`${t('mewcat.webhookEdit')}: ${hook.name}`}
                      data-tip={t('mewcat.webhookEdit')}
                      onClick={() => { setWebhookFeedback(null); setDraft(draftFromWebhook(hook)) }}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised hover:text-ink disabled:opacity-40"
                    >
                      <EditPencil width={14} height={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={webhookBusy}
                      aria-label={`${t('mewcat.webhookDelete')}: ${hook.name}`}
                      data-tip={t('mewcat.webhookDelete')}
                      onClick={() => void handleDeleteWebhook(hook.id)}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised hover:text-danger disabled:opacity-40"
                    >
                      <Trash width={14} height={14} aria-hidden="true" />
                    </button>
                  </div>

                  {historyOpen && (
                    <div className="mt-2 rounded border border-edge bg-surface p-2">
                      <div className="mb-1 text-[11px] font-medium text-ink-secondary">{t('mewcat.webhookHistory')}</div>
                      {(!hook.recentDeliveries || hook.recentDeliveries.length === 0) ? (
                        <p className="text-[11px] text-ink-muted">{t('mewcat.webhookHistoryEmpty')}</p>
                      ) : (
                        <ul className="divide-y divide-edge text-[11px]">
                          {hook.recentDeliveries.map(entry => (
                            <li key={entry.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 py-1">
                              <span className={`font-mono font-medium ${entry.ok ? 'text-success' : 'text-danger'}`}>
                                {entry.statusCode ?? (entry.ok ? 'OK' : 'ERR')}
                              </span>
                              <span className="text-ink">{t(eventLabels[entry.event])}</span>
                              {entry.durationMs !== undefined && <span className="font-mono text-ink-muted">{entry.durationMs}ms</span>}
                              {entry.attempts && entry.attempts > 1 && <span className="text-ink-muted">{entry.attempts}{t('mewcat.webhookAttempts')}</span>}
                              <span className="ml-auto text-ink-muted">{formatDeliveryTime(entry.at, locale)}</span>
                              {entry.error && <span className="w-full break-all text-danger">{entry.error}</span>}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </HoverTipLayer>
      )}

      {draft && (
        <form onSubmit={e => void saveWebhookDraft(e)} className="flex flex-col gap-2.5 rounded border border-edge bg-surface p-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <label htmlFor={`${formId}-format`} className="text-xs font-medium text-ink-secondary">{t('mewcat.webhookFormat')}</label>
              <SelectField
                id={`${formId}-format`}
                compact
                portalContainer={portalContainer}
                label={t('mewcat.webhookFormat')}
                value={draft.format}
                options={formatOptions}
                onChange={value => setDraft(current => current ? { ...current, format: value as WebhookFormat } : current)}
              />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor={`${formId}-name`} className="text-xs font-medium text-ink-secondary">{t('mewcat.webhookName')}</label>
              <input
                id={`${formId}-name`}
                type="text"
                value={draft.name}
                maxLength={80}
                placeholder={t('mewcat.webhookNamePlaceholder')}
                onChange={event => setDraft(current => current ? { ...current, name: event.target.value } : current)}
                className="h-8 rounded border border-edge-strong bg-surface-deep px-2.5 text-xs text-ink outline-none placeholder:text-ink-faint"
              />
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={`${formId}-url`} className="text-xs font-medium text-ink-secondary">{t('mewcat.webhookUrl')}</label>
            <input
              id={`${formId}-url`}
              type="url"
              required={!draft.id}
              spellCheck={false}
              value={draft.url}
              placeholder={draft.id ? (draft.urlPreview ? `${t('mewcat.webhookUrlKeepPlaceholder')} (${draft.urlPreview})` : t('mewcat.webhookUrlKeepPlaceholder')) : FORMAT_PLACEHOLDER[effectiveDraftFormat]}
              onChange={event => setDraft(current => current ? { ...current, url: event.target.value } : current)}
              className="h-8 rounded border border-edge-strong bg-surface-deep px-2.5 font-mono text-xs text-ink outline-none placeholder:font-sans placeholder:text-ink-faint"
            />
          </div>

          {showTelegramChatId && (
            <div className="flex flex-col gap-1">
              <label htmlFor={`${formId}-chat`} className="text-xs font-medium text-ink-secondary">{t('mewcat.webhookChatId')}</label>
              <input
                id={`${formId}-chat`}
                type="text"
                required
                spellCheck={false}
                value={draft.chatId}
                placeholder={t('mewcat.webhookChatIdPlaceholder')}
                onChange={event => setDraft(current => current ? { ...current, chatId: event.target.value } : current)}
                className="h-8 rounded border border-edge-strong bg-surface-deep px-2.5 font-mono text-xs text-ink outline-none placeholder:font-sans placeholder:text-ink-faint"
              />
            </div>
          )}

          <div className="flex flex-col gap-1">
            <label htmlFor={`${formId}-secret`} className="text-xs font-medium text-ink-secondary">{t('mewcat.webhookSecret')}</label>
            <input
              id={`${formId}-secret`}
              type="password"
              autoComplete="new-password"
              value={draft.secret}
              disabled={draft.clearSecret}
              placeholder={draft.hasExistingSecret ? `${t('mewcat.webhookSecretKeepPlaceholder')}${draft.secretMask ? ` (${draft.secretMask})` : ''}` : t('mewcat.webhookSecretPlaceholder')}
              onChange={event => setDraft(current => current ? { ...current, secret: event.target.value } : current)}
              className="h-8 rounded border border-edge-strong bg-surface-deep px-2.5 text-xs text-ink outline-none placeholder:text-ink-faint disabled:opacity-50"
            />
            {draft.hasExistingSecret && (
              <label className="mt-0.5 inline-flex cursor-pointer items-center gap-1.5 text-xs text-ink-secondary">
                <input
                  type="checkbox"
                  className="h-3.5 w-3.5 accent-accent"
                  checked={draft.clearSecret}
                  onChange={event => setDraft(current => current ? { ...current, clearSecret: event.target.checked, ...(event.target.checked ? { secret: '' } : {}) } : current)}
                />
                <span>{t('mewcat.webhookClearSecret')}</span>
              </label>
            )}
          </div>

          {/* Custom HTTP headers */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-ink-secondary">{t('mewcat.webhookHeaders')}</span>
              {draft.existingHeaders.filter(item => !draft.removedHeaders.includes(item.name)).length + draft.newHeaders.length < 10 && (
                <button
                  type="button"
                  onClick={() => setDraft(current => current ? { ...current, newHeaders: [...current.newHeaders, { key: `${Date.now()}-${current.newHeaders.length}`, name: '', value: '' }] } : current)}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-accent hover:bg-surface-raised"
                >
                  <Plus width={12} height={12} aria-hidden="true" />
                  <span>{t('mewcat.webhookHeaderAdd')}</span>
                </button>
              )}
            </div>
            {draft.existingHeaders.filter(item => !draft.removedHeaders.includes(item.name)).map(header => (
              <div key={header.name} className="flex items-center gap-1.5 rounded border border-edge bg-surface-deep px-2 py-1 text-xs">
                <span className="truncate font-mono text-ink">{header.name}</span>
                <span className="truncate font-mono text-ink-muted">{header.valueMask}</span>
                <button
                  type="button"
                  aria-label={`${t('mewcat.webhookHeaderRemove')}: ${header.name}`}
                  onClick={() => setDraft(current => current ? { ...current, removedHeaders: [...current.removedHeaders, header.name] } : current)}
                  className="ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised hover:text-danger"
                >
                  <Xmark width={12} height={12} aria-hidden="true" />
                </button>
              </div>
            ))}
            {draft.newHeaders.map(row => (
              <div key={row.key} className="flex items-center gap-1.5">
                <input
                  type="text"
                  spellCheck={false}
                  value={row.name}
                  aria-label={t('mewcat.webhookHeaderNamePlaceholder')}
                  placeholder={t('mewcat.webhookHeaderNamePlaceholder')}
                  onChange={event => setDraft(current => current ? { ...current, newHeaders: current.newHeaders.map(item => item.key === row.key ? { ...item, name: event.target.value } : item) } : current)}
                  className="h-8 min-w-0 flex-1 rounded border border-edge-strong bg-surface-deep px-2 font-mono text-xs text-ink outline-none placeholder:font-sans placeholder:text-ink-faint"
                />
                <input
                  type="password"
                  autoComplete="new-password"
                  value={row.value}
                  aria-label={t('mewcat.webhookHeaderValuePlaceholder')}
                  placeholder={t('mewcat.webhookHeaderValuePlaceholder')}
                  onChange={event => setDraft(current => current ? { ...current, newHeaders: current.newHeaders.map(item => item.key === row.key ? { ...item, value: event.target.value } : item) } : current)}
                  className="h-8 min-w-0 flex-1 rounded border border-edge-strong bg-surface-deep px-2 text-xs text-ink outline-none placeholder:text-ink-faint"
                />
                <button
                  type="button"
                  aria-label={t('mewcat.webhookHeaderRemove')}
                  onClick={() => setDraft(current => current ? { ...current, newHeaders: current.newHeaders.filter(item => item.key !== row.key) } : current)}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised hover:text-danger"
                >
                  <Xmark width={12} height={12} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="text-xs font-medium text-ink-secondary">{t('mewcat.webhookEvents')}</span>
            {BACKGROUND_NOTICE_KINDS.map(kind => (
              <label key={kind} className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-ink">
                <input
                  type="checkbox"
                  className="h-3.5 w-3.5 accent-accent"
                  checked={draft.events.includes(kind)}
                  onChange={() => setDraft(current => {
                    if (!current) return current
                    const next = current.events.includes(kind)
                      ? current.events.filter(item => item !== kind)
                      : BACKGROUND_NOTICE_KINDS.filter(item => item === kind || current.events.includes(item))
                    return { ...current, events: next }
                  })}
                />
                <span>{t(eventLabels[kind])}</span>
              </label>
            ))}
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-ink">
            <input
              type="checkbox"
              className="h-3.5 w-3.5 accent-accent"
              checked={draft.onlyWhenAway}
              onChange={event => setDraft(current => current ? { ...current, onlyWhenAway: event.target.checked } : current)}
            />
            <span>{t('mewcat.webhookItemOnlyWhenAway')}</span>
          </label>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={webhookBusy}
              onClick={() => setDraft(null)}
              className="min-h-8 rounded border border-edge px-2.5 text-xs text-ink-secondary hover:bg-surface-raised disabled:opacity-50"
            >
              {t('mewcat.webhookCancel')}
            </button>
            <button
              type="submit"
              disabled={webhookBusy || draft.events.length === 0 || (!draft.id && !draft.url.trim())}
              className="min-h-8 rounded bg-accent px-3 text-xs font-medium text-ink-on-accent hover:bg-accent-strong disabled:opacity-50"
            >
              {t('mewcat.webhookSave')}
            </button>
          </div>
        </form>
      )}

      {webhookFeedback && (
        <p role={webhookFeedback.kind === 'error' ? 'alert' : 'status'} className={`text-xs ${webhookFeedback.kind === 'error' ? 'text-danger' : 'text-success'}`}>
          {webhookFeedback.text}
        </p>
      )}
    </section>
  )
}
