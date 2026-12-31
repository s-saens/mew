import { useWorkspaceApi } from '../api/workspace-api-context'
import { useEffect, useRef } from 'react'

import { useI18n } from '../i18n'
import { createResourceNoticeTracker } from '../utils/mewcat-notification-rules'
import { createNotificationDelivery } from '../utils/browser-notifications'
import {
  getCurrentPushSubscription,
  getWebPushSupport,
  hashPushEndpoint,
  isLocalPushHandling,
  isWebPushOptedOut,
  onPushNotificationClick,
  onPushSubscriptionChange,
  setLocalPushStatus,
  subscribeCurrentBrowserPush,
  syncAppBadge,
  warmNotificationWorker,
} from '../utils/web-push-client'
import type { ServerNotificationItem } from '../../shared/notifications'
import {
  clearMewcatNotices,
  desktopNotificationPermission,
  focusMewcatNotice,
  getMewcatNotices,
  getNotificationPreferences,
  hydrateServerNotices,
  isWatchingAgentTarget,
  onMewcatNotice,
  openMewcatNotice,
  playNotificationSound,
  publishMewcatNotice,
  resolveMewcatNotice,
  setNotificationDismissSync,
  unlockNotificationAudio,
  useMewcatNotices,
  useNotificationPreferences,
} from '../utils/mewcat-notifications'

function consumeNoticeDeepLink(): string | null {
  try {
    const url = new URL(window.location.href)
    const id = url.searchParams.get('notice')?.trim()
    if (!id) return null
    url.searchParams.delete('notice')
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
    return id
  } catch {
    return null
  }
}

/** Mounted independently of the cat skin and settings dialog. */
export function useMewcatNotifications(canMonitorResources: boolean, identity: string | null) {
  const {
    fetchSystemStats,
    fetchNotificationConfig,
    fetchNotificationInbox,
    dismissNotificationInboxItem,
    clearNotificationInbox,
    saveNotificationSettings,
    subscribeWebPush,
  } = useWorkspaceApi()
  const preferences = useNotificationPreferences()
  const notices = useMewcatNotices()
  const { locale, t } = useI18n()
  const current = useRef(t)
  current.current = t

  // Mirror unread count onto installed mobile/desktop PWA icon badges when supported.
  useEffect(() => {
    syncAppBadge(preferences.visual ? notices.length : 0)
  }, [notices.length, preferences.visual])

  useEffect(() => {
    clearMewcatNotices({ syncServer: false })
    setLocalPushStatus(false)
    const desktop = new Map<string, Parameters<typeof openMewcatNotice>[0]>()
    const deliveryId = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`
    const delivery = createNotificationDelivery(id => {
      const notice = desktop.get(id)
      if (!notice) return
      window.focus()
      openMewcatNotice(notice)
      delivery.close(id)
      desktop.delete(id)
    })
    const unsubscribe = onMewcatNotice(notice => {
      const t = current.current
      const preferences = getNotificationPreferences()
      const away = document.visibilityState === 'hidden' || !document.hasFocus()
      if (notice.kind === 'permission' && preferences.autoOpenApproval) focusMewcatNotice(notice)
      if (preferences.sound) playNotificationSound(notice.level)
      if (!preferences.desktop || !away || desktopNotificationPermission() !== 'granted') return
      // Avoid double desktop OS alerts when server Web Push already delivers this notice to this browser.
      if (notice.serverId && isLocalPushHandling(notice.kind)) return
      const id = `${deliveryId}:${notice.id}`
      if (desktop.size >= 30) desktop.delete(desktop.keys().next().value!)
      desktop.set(id, notice)
      // Only a generic localized title and opaque click ID leave this app context.
      void delivery.show(`mew · ${notice.kind === 'test' ? t('mewcat.testBody') : t(`mewcat.${notice.kind}`)}`, id)
        .then(shown => { if (!shown) desktop.delete(id) })
        .catch(() => { desktop.delete(id) })
    })
    return () => { unsubscribe(); desktop.clear(); delivery.dispose() }
  }, [identity])

  // Sync persisted server inbox, live server notifications, cross-device dismissals, Web Push status, and push clicks.
  useEffect(() => {
    if (!identity) return
    let disposed = false
    const pendingDeepLink = consumeNoticeDeepLink()

    const stopDismissSync = setNotificationDismissSync(action => {
      if (action.type === 'one') void dismissNotificationInboxItem(action.serverId).catch(() => {})
      else void clearNotificationInbox().catch(() => {})
    })

    const syncPushState = async () => {
      if (getWebPushSupport() !== 'supported') {
        setLocalPushStatus(false)
        return
      }
      await warmNotificationWorker()
      if (disposed) return
      try {
        const [config, currentSub] = await Promise.all([
          fetchNotificationConfig(),
          getCurrentPushSubscription(),
        ])
        if (disposed) return
        if (currentSub) {
          const hash = await hashPushEndpoint(currentSub.endpoint)
          if (disposed) return
          const registered = config.subscriptions.some(item => item.endpointHash === hash)
          if (!registered && !isWebPushOptedOut() && desktopNotificationPermission() === 'granted' && config.vapidPublicKey) {
            await subscribeWebPush(currentSub).catch(() => {})
            setLocalPushStatus(config.settings.pushEnabled, config.settings.pushEvents)
          } else {
            setLocalPushStatus(registered && config.settings.pushEnabled, config.settings.pushEvents)
          }
          return
        }
        // If the user already allowed desktop notifications on this browser and did not opt out,
        // automatically enroll closed-tab Web Push so closing the tab still delivers desktop alerts.
        if (desktopNotificationPermission() === 'granted' && getNotificationPreferences().desktop && !isWebPushOptedOut() && config.vapidPublicKey) {
          const sub = await subscribeCurrentBrowserPush(config.vapidPublicKey)
          if (disposed) return
          await subscribeWebPush(sub)
          setLocalPushStatus(config.settings.pushEnabled, config.settings.pushEvents)
          return
        }
        setLocalPushStatus(false)
      } catch {
        setLocalPushStatus(false)
      }
    }

    const openByServerId = async (serverId: string) => {
      let matched = getMewcatNotices().find(item => item.serverId === serverId)
      if (!matched) {
        try {
          const { items } = await fetchNotificationInbox()
          if (disposed) return
          hydrateServerNotices(items)
          matched = getMewcatNotices().find(item => item.serverId === serverId)
        } catch { return }
      }
      if (matched) openMewcatNotice(matched)
    }

    const syncInbox = async () => {
      try {
        const { items } = await fetchNotificationInbox()
        if (disposed) return
        hydrateServerNotices(items)
      } catch { /* Isolated tests or offline state may not serve /api/notifications/inbox. */ }
    }

    void syncInbox().then(() => {
      if (!disposed && pendingDeepLink) void openByServerId(pendingDeepLink)
    })
    void syncPushState()

    const onServerNotice = (event: Event) => {
      const item = (event as CustomEvent<ServerNotificationItem>).detail
      if (!item || typeof item.id !== 'string' || typeof item.key !== 'string') return
      if (item.kind === 'complete' && isWatchingAgentTarget(item.target)) {
        void dismissNotificationInboxItem(item.id).catch(() => {})
        return
      }
      publishMewcatNotice({
        key: item.key,
        kind: item.kind,
        level: item.level,
        source: item.source,
        serverId: item.id,
        ...(item.summary ? { summary: item.summary } : {}),
        ...(item.target ? { target: item.target } : {}),
      })
    }

    const onServerResolved = (event: Event) => {
      const key = (event as CustomEvent<{ key?: unknown }>).detail?.key
      if (typeof key === 'string' && key) resolveMewcatNotice(key)
    }

    const onSynced = () => { void syncInbox(); void syncPushState() }
    const onVisibility = () => { if (document.visibilityState === 'visible') void syncInbox() }
    const stopPushClick = onPushNotificationClick(serverId => {
      window.focus()
      void openByServerId(serverId)
    })
    const stopPushChange = onPushSubscriptionChange(() => { void syncPushState() })

    window.addEventListener('mew:server-notification', onServerNotice)
    window.addEventListener('mew:server-notification-resolved', onServerResolved)
    window.addEventListener('mew:server-notifications-synced', onSynced)
    window.addEventListener('mew:remote-reconnected', onSynced)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      disposed = true
      stopDismissSync()
      stopPushClick()
      stopPushChange()
      window.removeEventListener('mew:server-notification', onServerNotice)
      window.removeEventListener('mew:server-notification-resolved', onServerResolved)
      window.removeEventListener('mew:server-notifications-synced', onSynced)
      window.removeEventListener('mew:remote-reconnected', onSynced)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [identity, fetchNotificationConfig, fetchNotificationInbox, dismissNotificationInboxItem, clearNotificationInbox, subscribeWebPush])

  // Keep server-generated push and webhook language aligned with the user's UI language.
  useEffect(() => {
    if (!identity) return
    void saveNotificationSettings({ locale }).catch(() => {})
  }, [identity, locale, saveNotificationSettings])

  useEffect(() => {
    if (!preferences.sound) return
    const unlock = () => { void unlockNotificationAudio() }
    window.addEventListener('pointerdown', unlock)
    window.addEventListener('keydown', unlock)
    return () => { window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock) }
  }, [preferences.sound])

  useEffect(() => {
    if (!canMonitorResources || !preferences.resources) return
    let disposed = false
    let timer: number | undefined
    const controller = new AbortController()
    const sample = createResourceNoticeTracker()
    const poll = async () => {
      try {
        const stats = await fetchSystemStats(AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]), { processes: false })
        if (!disposed) sample(stats).forEach(publishMewcatNotice)
      } catch { sample(null) }
      if (!disposed) timer = window.setTimeout(poll, 15_000)
    }
    void poll()
    return () => { disposed = true; clearTimeout(timer); controller.abort() }
  }, [canMonitorResources, preferences.resources, identity, fetchSystemStats])
}
