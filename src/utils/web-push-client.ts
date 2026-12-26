import { scopedBrowserStorage } from '@mew/ui/browser-storage-scope'
import { browserNotificationPermission } from '../../shared/browser-notifications.ts'
import type { BackgroundNoticeKind, NoticeKind } from '../../shared/notifications.ts'
import { getNativeBridge } from '../runtime/native-bridge.ts'
import { isHostedBrowserNotifications, requestBrowserNotificationPermissionForApp } from './browser-notifications.ts'

export type WebPushSupport = 'supported' | 'install-required' | 'hosted-unsupported' | 'native' | 'unsupported'
export type ClientDeviceGuideKind = 'ios-safari-tab' | 'ios-pwa' | 'android' | 'macos-safari' | 'macos-browser' | 'desktop'

export interface BrowserPushSubscriptionPayload {
  endpoint: string
  keys: {
    p256dh: string
    auth: string
  }
}

const WORKER_SCRIPT = '/notification-worker.js'
const WORKER_SCOPE = '/__mew_notifications__/'
const ACTIVATION_TIMEOUT_MS = 10_000
const OPT_OUT_KEY = 'mew:web-push-opted-out'

let localPushActive = false
let localPushEvents = new Set<BackgroundNoticeKind>()

export function setLocalPushStatus(active: boolean, events: readonly BackgroundNoticeKind[] = []) {
  localPushActive = active
  localPushEvents = new Set(events)
}

/** Whether server Web Push already delivers OS notifications for this event kind on this browser. */
export function isLocalPushHandling(kind: NoticeKind): boolean {
  return localPushActive && localPushEvents.has(kind as BackgroundNoticeKind)
}

export function isWebPushOptedOut(): boolean {
  try { return scopedBrowserStorage().getItem(OPT_OUT_KEY) === '1' } catch { return false }
}

export function setWebPushOptedOut(optedOut: boolean) {
  try {
    if (optedOut) scopedBrowserStorage().setItem(OPT_OUT_KEY, '1')
    else scopedBrowserStorage().removeItem(OPT_OUT_KEY)
  } catch { /* restricted storage */ }
}

export function getWebPushSupport(): WebPushSupport {
  if (getNativeBridge()) return 'native'
  if (isHostedBrowserNotifications()) return 'hosted-unsupported'
  if (typeof window === 'undefined' || !window.isSecureContext) return 'unsupported'
  if (browserNotificationPermission() === 'install-required') return 'install-required'
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return 'unsupported'
  return 'supported'
}

export function detectClientDeviceGuide(): ClientDeviceGuideKind {
  if (typeof navigator === 'undefined') return 'desktop'
  const ua = navigator.userAgent ?? ''
  const isIos = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1)
  if (isIos) {
    const standalone = Boolean((navigator as Navigator & { standalone?: boolean }).standalone)
      || ['standalone', 'fullscreen', 'minimal-ui'].some(mode => window.matchMedia?.(`(display-mode: ${mode})`).matches)
    return standalone ? 'ios-pwa' : 'ios-safari-tab'
  }
  if (/Android/i.test(ua)) return 'android'
  if (/Macintosh|Mac OS X/i.test(ua)) {
    const isSafari = /Safari\//.test(ua) && !/Chrome\/|Chromium\/|Edg\/|Firefox\/|OPR\//.test(ua)
    return isSafari ? 'macos-safari' : 'macos-browser'
  }
  return 'desktop'
}

export async function hashPushEndpoint(endpoint: string): Promise<string> {
  const bytes = new TextEncoder().encode(endpoint)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function base64UrlToUint8Array(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4)
  const binary = atob(padded)
  const buffer = new ArrayBuffer(binary.length)
  const bytes = new Uint8Array(buffer)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export function uint8ArrayToBase64Url(value: ArrayBuffer | Uint8Array): string {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function ensureActiveNotificationWorker(): Promise<ServiceWorkerRegistration> {
  if (!('serviceWorker' in navigator)) throw new Error('Service Worker unavailable')
  const registration = await navigator.serviceWorker.register(WORKER_SCRIPT, { scope: WORKER_SCOPE })
  if (registration.active?.state === 'activated') return registration
  const worker = registration.installing ?? registration.waiting ?? registration.active
  if (!worker) throw new Error('Notification worker unavailable')
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      worker.removeEventListener('statechange', onChange)
      reject(new Error('Notification worker activation timed out'))
    }, ACTIVATION_TIMEOUT_MS)
    const onChange = () => {
      if (worker.state === 'activated') {
        clearTimeout(timer)
        worker.removeEventListener('statechange', onChange)
        resolve()
      } else if (worker.state === 'redundant') {
        clearTimeout(timer)
        worker.removeEventListener('statechange', onChange)
        reject(new Error('Notification worker became redundant'))
      }
    }
    worker.addEventListener('statechange', onChange)
    onChange()
  })
  return registration
}

/** Pre-register the narrow notification worker so iOS Safari pushManager.subscribe() stays inside the click gesture. */
export async function warmNotificationWorker(): Promise<ServiceWorkerRegistration | null> {
  if (getWebPushSupport() !== 'supported') return null
  try {
    return await ensureActiveNotificationWorker()
  } catch {
    return null
  }
}

function serializeSubscription(sub: PushSubscription): BrowserPushSubscriptionPayload {
  const json = sub.toJSON()
  const p256dh = json.keys?.p256dh
  const auth = json.keys?.auth
  if (!sub.endpoint || !p256dh || !auth) throw new Error('Incomplete push subscription keys')
  return { endpoint: sub.endpoint, keys: { p256dh, auth } }
}

export async function getCurrentPushSubscription(): Promise<BrowserPushSubscriptionPayload | null> {
  if (getWebPushSupport() !== 'supported') return null
  try {
    const registration = await navigator.serviceWorker.getRegistration(WORKER_SCOPE)
    if (!registration?.pushManager) return null
    const sub = await registration.pushManager.getSubscription()
    return sub ? serializeSubscription(sub) : null
  } catch {
    return null
  }
}

/** Request browser permission synchronously within the click gesture, then subscribe via PushManager. */
export async function subscribeCurrentBrowserPush(vapidPublicKey: string): Promise<BrowserPushSubscriptionPayload> {
  const support = getWebPushSupport()
  if (support !== 'supported') throw new Error(`Web Push unavailable (${support})`)
  const currentPermission = browserNotificationPermission()
  const permission = currentPermission === 'default'
    ? await requestBrowserNotificationPermissionForApp()
    : currentPermission
  if (permission !== 'granted') throw new Error('Notification permission not granted')

  const registration = (await navigator.serviceWorker.getRegistration(WORKER_SCOPE))?.active
    ? (await navigator.serviceWorker.getRegistration(WORKER_SCOPE))!
    : await ensureActiveNotificationWorker()
  const applicationServerKey = base64UrlToUint8Array(vapidPublicKey)
  const existing = await registration.pushManager.getSubscription()
  if (existing) {
    const existingKey = existing.options?.applicationServerKey
    if (existingKey && uint8ArrayToBase64Url(existingKey) === vapidPublicKey) {
      setWebPushOptedOut(false)
      return serializeSubscription(existing)
    }
    try { await existing.unsubscribe() } catch { /* re-subscribe below */ }
  }
  const created = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey,
  })
  setWebPushOptedOut(false)
  return serializeSubscription(created)
}

export async function unsubscribeCurrentBrowserPush(): Promise<string | null> {
  if (getWebPushSupport() !== 'supported') return null
  try {
    const registration = await navigator.serviceWorker.getRegistration(WORKER_SCOPE)
    const existing = await registration?.pushManager?.getSubscription()
    if (!existing) return null
    const endpoint = existing.endpoint
    await existing.unsubscribe()
    return endpoint
  } catch {
    return null
  }
}

export function onPushNotificationClick(listener: (serverId: string) => void): () => void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return () => {}
  const handler = (event: MessageEvent) => {
    if (event.origin && event.origin !== window.location.origin) return
    const data = event.data as { type?: unknown; id?: unknown } | null
    if (data?.type === 'mew-push-click' && typeof data.id === 'string' && data.id) {
      listener(data.id)
    }
  }
  navigator.serviceWorker.addEventListener('message', handler)
  return () => navigator.serviceWorker.removeEventListener('message', handler)
}

export function onPushSubscriptionChange(listener: () => void): () => void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return () => {}
  const handler = (event: MessageEvent) => {
    if (event.origin && event.origin !== window.location.origin) return
    const data = event.data as { type?: unknown } | null
    if (data?.type === 'mew-push-subscription-changed') listener()
  }
  navigator.serviceWorker.addEventListener('message', handler)
  return () => navigator.serviceWorker.removeEventListener('message', handler)
}

export function syncAppBadge(count: number) {
  const nav = navigator as Navigator & {
    setAppBadge?: (contents?: number) => Promise<void>
    clearAppBadge?: () => Promise<void>
  }
  try {
    if (count > 0 && typeof nav.setAppBadge === 'function') void nav.setAppBadge(count).catch(() => {})
    else if (count <= 0 && typeof nav.clearAppBadge === 'function') void nav.clearAppBadge().catch(() => {})
  } catch { /* App Badging is optional. */ }
}
