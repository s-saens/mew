import { useCallback, useEffect, useState } from 'react'
import { SendDiagonal, Trash } from 'iconoir-react'
import { HoverTipLayer } from '@mew/ui'
import { useWorkspaceApi } from '../api/workspace-api-context'
import { ApiResponseError } from '../api/response'
import { useI18n, type TranslationKey } from '../i18n'
import {
  BACKGROUND_NOTICE_KINDS,
  type BackgroundNoticeKind,
  type NotificationConfigResponse,
  type NotificationDeliverySettings,
} from '../../shared/notifications'
import {
  detectClientDeviceGuide,
  getCurrentPushSubscription,
  getWebPushSupport,
  hashPushEndpoint,
  setLocalPushStatus,
  setWebPushOptedOut,
  subscribeCurrentBrowserPush,
  unsubscribeCurrentBrowserPush,
  warmNotificationWorker,
} from '../utils/web-push-client'
import { WebhookSettings } from './webhook-settings'

const EVENT_LABEL_KEY: Record<BackgroundNoticeKind | 'test', TranslationKey> = {
  complete: 'mewcat.eventComplete',
  permission: 'mewcat.eventPermission',
  error: 'mewcat.eventError',
  stopped: 'mewcat.eventStopped',
  test: 'mewcat.eventTest',
}

export function NotificationChannelsSettings({ portalContainer, pushSyncVersion }: { portalContainer?: HTMLElement | null; pushSyncVersion: number }) {
  const {
    fetchNotificationConfig,
    saveNotificationSettings,
    subscribeWebPush,
    unsubscribeWebPush,
    deleteWebPushSubscription,
    sendTestWebPush,
    sendTestHostDesktopNotification,
  } = useWorkspaceApi()
  const { t } = useI18n()
  const [config, setConfig] = useState<NotificationConfigResponse | null>(null)
  const [loadError, setLoadError] = useState<TranslationKey | null>(null)
  const [currentEndpoint, setCurrentEndpoint] = useState<string | null>(null)
  const [currentEndpointHash, setCurrentEndpointHash] = useState<string | null>(null)
  const [pushBusy, setPushBusy] = useState(false)
  const [pushFeedback, setPushFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [desktopBusy, setDesktopBusy] = useState(false)
  const [desktopFeedback, setDesktopFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const pushSupport = getWebPushSupport()
  const deviceGuide = detectClientDeviceGuide()

  const reload = useCallback(() => fetchNotificationConfig().then(next => {
    setConfig(next)
    setLoadError(null)
  }).catch(err => {
    setConfig(null)
    if (err instanceof ApiResponseError && [401, 403].includes(err.status)) return
    setLoadError(err instanceof ApiResponseError && err.status === 404
      ? 'mewcat.channelsUnavailable' : 'mewcat.channelsLoadFailed')
  }), [fetchNotificationConfig])

  useEffect(() => {
    void reload()
    void warmNotificationWorker()
  }, [reload, pushSyncVersion])

  // Webhook settings are usable even if the browser is still resolving its push subscription.
  useEffect(() => {
    if (!config?.subscriptions) return
    let alive = true
    void getCurrentPushSubscription().then(async sub => {
      const endpoint = sub?.endpoint ?? null
      const hash = endpoint ? await hashPushEndpoint(endpoint).catch(() => null) : null
      if (!alive) return
      setCurrentEndpoint(endpoint)
      setCurrentEndpointHash(hash)
    })
    return () => { alive = false }
  }, [config?.subscriptions])

  const thisDeviceRegistered = !!currentEndpointHash && !!config?.subscriptions.some(item => item.endpointHash === currentEndpointHash)
  useEffect(() => {
    if (config) setLocalPushStatus(thisDeviceRegistered && config.settings.pushEnabled, config.settings.pushEvents)
  }, [config, thisDeviceRegistered])

  if (loadError) {
    return (
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-edge pt-3">
        <p role="alert" className="text-xs text-danger">{t(loadError)}</p>
        <button type="button" onClick={() => { setLoadError(null); void reload() }} className="min-h-8 rounded border border-edge px-2.5 text-xs text-ink hover:bg-surface-raised">
          {t('project.retry')}
        </button>
      </div>
    )
  }
  if (!config) return null

  const patchSettings = async (patch: Partial<NotificationDeliverySettings>) => {
    const previous = config.settings
    setConfig(current => current ? { ...current, settings: { ...current.settings, ...patch } } : current)
    try {
      const { settings } = await saveNotificationSettings(patch)
      setConfig(current => current ? { ...current, settings } : current)
    } catch (err) {
      setConfig(current => current ? { ...current, settings: previous } : current)
      setPushFeedback({ kind: 'error', text: err instanceof Error ? err.message : t('mewcat.pushTestFailed') })
    }
  }

  const togglePushEvent = (kind: BackgroundNoticeKind) => {
    const current = config.settings.pushEvents
    const next = current.includes(kind)
      ? current.filter(item => item !== kind)
      : BACKGROUND_NOTICE_KINDS.filter(item => item === kind || current.includes(item))
    void patchSettings({ pushEvents: next })
  }

  const toggleThisDevicePush = async () => {
    setPushBusy(true)
    setPushFeedback(null)
    try {
      if (thisDeviceRegistered) {
        setWebPushOptedOut(true)
        const removedEndpoint = await unsubscribeCurrentBrowserPush()
        await unsubscribeWebPush({ endpoint: removedEndpoint ?? currentEndpoint ?? undefined })
        setCurrentEndpoint(null)
        setCurrentEndpointHash(null)
        await reload()
      } else {
        if (!config.vapidPublicKey) throw new Error(t('mewcat.pushUnsupported'))
        const sub = await subscribeCurrentBrowserPush(config.vapidPublicKey)
        await subscribeWebPush(sub)
        await reload()
      }
    } catch (err) {
      setPushFeedback({ kind: 'error', text: err instanceof Error ? err.message : t('mewcat.permissionError') })
    } finally {
      setPushBusy(false)
    }
  }

  const handleTestPush = async (subscriptionId?: string) => {
    setPushBusy(true)
    setPushFeedback(null)
    try {
      const result = await sendTestWebPush(subscriptionId)
      if (result.sent > 0 && result.failed === 0) {
        setPushFeedback({ kind: 'ok', text: t('mewcat.pushTestSent') })
      } else {
        const firstError = result.results.find(item => !item.ok)?.error
        setPushFeedback({ kind: 'error', text: firstError ? `${t('mewcat.pushTestFailed')} (${firstError})` : t('mewcat.pushTestFailed') })
      }
      await reload()
    } catch (err) {
      setPushFeedback({ kind: 'error', text: err instanceof Error ? err.message : t('mewcat.pushTestFailed') })
    } finally {
      setPushBusy(false)
    }
  }

  const handleRemoveSubscription = async (id: string, isCurrent: boolean) => {
    setPushBusy(true)
    setPushFeedback(null)
    try {
      if (isCurrent) {
        setWebPushOptedOut(true)
        await unsubscribeCurrentBrowserPush()
      }
      await deleteWebPushSubscription(id)
      await reload()
    } catch (err) {
      setPushFeedback({ kind: 'error', text: err instanceof Error ? err.message : t('mewcat.pushTestFailed') })
    } finally {
      setPushBusy(false)
    }
  }

  const handleTestHostDesktop = async () => {
    setDesktopBusy(true)
    setDesktopFeedback(null)
    try {
      const result = await sendTestHostDesktopNotification()
      setDesktopFeedback(result.ok
        ? { kind: 'ok', text: t('mewcat.hostDesktopTestOk') }
        : { kind: 'error', text: result.error ? `${t('mewcat.hostDesktopTestFail')} (${result.error})` : t('mewcat.hostDesktopTestFail') })
    } catch (err) {
      setDesktopFeedback({ kind: 'error', text: err instanceof Error ? err.message : t('mewcat.hostDesktopTestFail') })
    } finally {
      setDesktopBusy(false)
    }
  }

  const guideItems: Array<{ id: string; key: TranslationKey; active: boolean }> = [
    { id: 'ios', key: 'mewcat.pushGuideIos', active: deviceGuide === 'ios-safari-tab' || deviceGuide === 'ios-pwa' },
    { id: 'android', key: 'mewcat.pushGuideAndroid', active: deviceGuide === 'android' },
    { id: 'mac-safari', key: 'mewcat.pushGuideMacSafari', active: deviceGuide === 'macos-safari' },
    { id: 'mac-browser', key: 'mewcat.pushGuideMacBrowser', active: deviceGuide === 'macos-browser' },
    { id: 'desktop', key: 'mewcat.pushGuideDesktop', active: deviceGuide === 'desktop' },
  ]

  return (
    <div className="mt-4 flex flex-col gap-4 border-t border-edge pt-4">
      {config.canManageWebhooks && (
        <WebhookSettings
          config={config}
          portalContainer={portalContainer}
          reload={reload}
          onAwayChange={webhookOnlyWhenAway => void patchSettings({ webhookOnlyWhenAway })}
          eventLabels={EVENT_LABEL_KEY}
        />
      )}

      <section aria-label={t('mewcat.pushHeading')} className="flex flex-col gap-2 not-first:border-t not-first:border-edge not-first:pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium text-ink-bright">{t('mewcat.pushHeading')}</h3>
          {pushSupport === 'supported' && !!config.vapidPublicKey && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={pushBusy}
                onClick={() => void toggleThisDevicePush()}
                className={thisDeviceRegistered
                  ? 'min-h-8 rounded border border-edge px-2.5 text-xs text-ink hover:bg-surface-raised disabled:opacity-50'
                  : 'min-h-8 rounded bg-accent px-2.5 text-xs font-medium text-ink-on-accent hover:bg-accent-strong disabled:opacity-50'}
              >
                {thisDeviceRegistered ? t('mewcat.pushDisableDevice') : t('mewcat.pushEnableDevice')}
              </button>
              {config.subscriptions.length > 0 && (
                <button
                  type="button"
                  disabled={pushBusy}
                  onClick={() => void handleTestPush()}
                  className="min-h-8 rounded border border-edge px-2.5 text-xs text-ink hover:bg-surface-raised disabled:opacity-50"
                >
                  {t('mewcat.pushSendTest')}
                </button>
              )}
            </div>
          )}
        </div>

        {pushSupport === 'install-required' && <p className="text-xs leading-relaxed text-ink-secondary">{t('mewcat.install-required')}</p>}
        {pushSupport === 'hosted-unsupported' && <p className="text-xs leading-relaxed text-ink-secondary">{t('mewcat.pushHostedUnsupported')}</p>}
        {pushSupport === 'native' && <p className="text-xs leading-relaxed text-ink-secondary">{t('mewcat.pushNativeNote')}</p>}
        {(pushSupport === 'unsupported' || (pushSupport === 'supported' && !config.vapidPublicKey)) && (
          <p className="text-xs leading-relaxed text-ink-secondary">{t('mewcat.pushUnsupported')}</p>
        )}

        <details className="rounded border border-edge bg-surface px-2.5 py-2 text-xs text-ink-secondary">
          <summary className="cursor-pointer select-none font-medium text-ink">{t('mewcat.pushGuideSummary')}</summary>
          <ul className="mt-2 flex flex-col gap-1 leading-relaxed">
            {guideItems.map(item => (
              <li key={item.id} className={item.active ? 'font-medium text-ink' : undefined}>
                • {t(item.key)}
              </li>
            ))}
          </ul>
        </details>

        <div className="divide-y divide-edge">
          <label className="flex min-h-10 cursor-pointer items-center justify-between gap-4 py-1.5 text-sm text-ink">
            <span>{t('mewcat.pushOnlyWhenAway')}</span>
            <input
              type="checkbox"
              className="h-4 w-4 shrink-0 accent-accent"
              checked={config.settings.pushOnlyWhenAway}
              onChange={event => void patchSettings({ pushOnlyWhenAway: event.target.checked })}
            />
          </label>
          <label className="flex min-h-10 cursor-pointer items-center justify-between gap-4 py-1.5 text-sm text-ink">
            <span>{t('mewcat.pushShowSource')}</span>
            <input
              type="checkbox"
              className="h-4 w-4 shrink-0 accent-accent"
              checked={config.settings.pushShowSource}
              onChange={event => void patchSettings({ pushShowSource: event.target.checked })}
            />
          </label>
          <label className="flex min-h-10 cursor-pointer items-center justify-between gap-4 py-1.5 text-sm text-ink">
            <span>{t('mewcat.pushShowPreview')}</span>
            <input
              type="checkbox"
              className="h-4 w-4 shrink-0 accent-accent"
              checked={!!config.settings.pushShowPreview}
              onChange={event => void patchSettings({ pushShowPreview: event.target.checked })}
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-1">
          <span className="text-xs font-medium text-ink-secondary">{t('mewcat.pushEvents')}</span>
          {BACKGROUND_NOTICE_KINDS.map(kind => (
            <label key={kind} className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-ink">
              <input
                type="checkbox"
                className="h-3.5 w-3.5 accent-accent"
                checked={config.settings.pushEvents.includes(kind)}
                onChange={() => togglePushEvent(kind)}
              />
              <span>{t(EVENT_LABEL_KEY[kind])}</span>
            </label>
          ))}
        </div>

        <div className="pt-1">
          <div className="mb-1 text-xs font-medium text-ink-secondary">
            {t('mewcat.pushDevices')} ({config.subscriptions.length})
          </div>
          {config.subscriptions.length === 0 ? (
            <p className="text-xs text-ink-muted">{t('mewcat.pushNoDevices')}</p>
          ) : (
            <HoverTipLayer className="contents">
              <ul className="divide-y divide-edge rounded border border-edge">
                {config.subscriptions.map(sub => {
                  const isCurrent = !!currentEndpointHash && sub.endpointHash === currentEndpointHash
                  return (
                    <li key={sub.id} className="flex items-center gap-2 px-2.5 py-1.5 text-xs">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-medium text-ink">{sub.label}</span>
                          {isCurrent && (
                            <span className="shrink-0 rounded bg-accent/15 px-1.5 py-0.25 text-[10px] font-medium text-accent">
                              {t('mewcat.pushThisDevice')}
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[11px] text-ink-secondary">
                          {sub.endpointHost}{sub.lastError ? ` · ${sub.lastError}` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={pushBusy}
                        aria-label={`${t('mewcat.pushSendTest')}: ${sub.label}`}
                        data-tip={t('mewcat.pushSendTest')}
                        onClick={() => void handleTestPush(sub.id)}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised hover:text-ink disabled:opacity-40"
                      >
                        <SendDiagonal width={14} height={14} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        disabled={pushBusy}
                        aria-label={`${t('mewcat.pushRemoveDevice')}: ${sub.label}`}
                        data-tip={t('mewcat.pushRemoveDevice')}
                        onClick={() => void handleRemoveSubscription(sub.id, isCurrent)}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-ink-secondary hover:bg-surface-raised hover:text-danger disabled:opacity-40"
                      >
                        <Trash width={14} height={14} aria-hidden="true" />
                      </button>
                    </li>
                  )
                })}
              </ul>
            </HoverTipLayer>
          )}
        </div>

        {pushFeedback && (
          <p role={pushFeedback.kind === 'error' ? 'alert' : 'status'} className={`text-xs ${pushFeedback.kind === 'error' ? 'text-danger' : 'text-success'}`}>
            {pushFeedback.text}
          </p>
        )}
      </section>

      {/* Host Desktop Direct OS Notifications (macOS / Windows / GUI Linux) */}
      {config.canManageWebhooks && config.hostDesktopSupported && (
        <section aria-label={t('mewcat.hostDesktopHeading')} className="flex flex-col gap-2 border-t border-edge pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-medium text-ink-bright">
              {t('mewcat.hostDesktopHeading')}{config.hostDesktopPlatform ? ` · ${config.hostDesktopPlatform}` : ''}
            </h3>
            <button
              type="button"
              disabled={desktopBusy}
              onClick={() => void handleTestHostDesktop()}
              className="min-h-8 rounded border border-edge px-2.5 text-xs text-ink hover:bg-surface-raised disabled:opacity-50"
            >
              {t('mewcat.hostDesktopTest')}
            </button>
          </div>
          <div className="divide-y divide-edge">
            <label className="flex min-h-10 cursor-pointer items-center justify-between gap-4 py-1.5 text-sm text-ink">
              <span>{t('mewcat.hostDesktopEnable')}</span>
              <input
                type="checkbox"
                className="h-4 w-4 shrink-0 accent-accent"
                checked={config.settings.hostDesktopEnabled}
                onChange={event => void patchSettings({ hostDesktopEnabled: event.target.checked })}
              />
            </label>
            {config.settings.hostDesktopEnabled && (
              <label className="flex min-h-10 cursor-pointer items-center justify-between gap-4 py-1.5 text-sm text-ink">
                <span>{t('mewcat.hostDesktopOnlyWhenAway')}</span>
                <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0 accent-accent"
                  checked={config.settings.hostDesktopOnlyWhenAway}
                  onChange={event => void patchSettings({ hostDesktopOnlyWhenAway: event.target.checked })}
                />
              </label>
            )}
          </div>
          {desktopFeedback && (
            <p role={desktopFeedback.kind === 'error' ? 'alert' : 'status'} className={`text-xs ${desktopFeedback.kind === 'error' ? 'text-danger' : 'text-success'}`}>
              {desktopFeedback.text}
            </p>
          )}
        </section>
      )}
    </div>
  )
}
