import { scopedBrowserStorage, remoteStorageName } from '@mew/ui/browser-storage-scope'
import { useSyncExternalStore } from 'react'
import type { NoticeInput } from './mewcat-notification-rules.ts'
import type { ServerNotificationItem } from '../../shared/notifications.ts'
import { getBrowserNotificationPermission } from './browser-notifications.ts'

export type NotificationPreferences = { visual: boolean; mewcat: boolean; desktop: boolean; sound: boolean; resources: boolean; autoOpenApproval: boolean }
export type MewcatNotice = NoticeInput & { id: number; createdAt: number }
export type ActiveAgentView = { tabId: string; cwd: string }
export const NOTIFICATION_KEY = 'mew:notification-preferences'
const defaults: NotificationPreferences = { visual: true, mewcat: true, desktop: false, sound: false, resources: true, autoOpenApproval: true }
export function parseNotificationPreferences(raw: string | null): NotificationPreferences {
  try {
    const value = JSON.parse(raw ?? '{}')
    return Object.fromEntries(Object.entries(defaults).map(([key, fallback]) => [key, typeof value?.[key] === 'boolean' ? value[key] : fallback])) as NotificationPreferences
  } catch { return { ...defaults } }
}
let preferences = { ...defaults }
let notificationScope = remoteStorageName(NOTIFICATION_KEY)
try { preferences = parseNotificationPreferences(scopedBrowserStorage().getItem(NOTIFICATION_KEY)) } catch { /* restricted storage */ }
const dismissedUpdateKey = 'mew:dismissed-update-versions'
const dismissedUpdates = new Set<string>()
try {
  const saved: unknown = JSON.parse(scopedBrowserStorage().getItem(dismissedUpdateKey) ?? '[]')
  if (Array.isArray(saved)) for (const version of saved) if (typeof version === 'string') dismissedUpdates.add(version)
} catch { /* session-only dismissal */ }
let notices: MewcatNotice[] = []
let sequence = 0
const recent = new Map<string, number>()
const listeners = new Set<() => void>()
const deliveries = new Set<(notice: MewcatNotice) => void>()
let activeAgentView: ActiveAgentView | null = null
let dismissSyncHandler: ((action: { type: 'one'; serverId: string } | { type: 'all' }) => void) | null = null

function ensureNotificationScope() {
  const scope = remoteStorageName(NOTIFICATION_KEY)
  if (scope === notificationScope) return
  notificationScope = scope
  preferences = { ...defaults }; dismissedUpdates.clear(); notices = []; recent.clear()
  try {
    const storage = scopedBrowserStorage()
    preferences = parseNotificationPreferences(storage.getItem(NOTIFICATION_KEY))
    const saved: unknown = JSON.parse(storage.getItem(dismissedUpdateKey) ?? '[]')
    if (Array.isArray(saved)) for (const version of saved) if (typeof version === 'string') dismissedUpdates.add(version)
  } catch { /* restricted storage */ }
}
const emit = () => listeners.forEach(listener => listener())
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export function getNotificationPreferences() { ensureNotificationScope(); return preferences }
export function getMewcatNotices() { ensureNotificationScope(); return notices }
export const useMewcatNotices = () => useSyncExternalStore(subscribe, getMewcatNotices)
export const useNotificationPreferences = () => useSyncExternalStore(subscribe, getNotificationPreferences)
export function setNotificationPreferences(patch: Partial<NotificationPreferences>) {
  ensureNotificationScope()
  preferences = { ...preferences, ...patch }
  try { scopedBrowserStorage().setItem(NOTIFICATION_KEY, JSON.stringify(preferences)) } catch { /* session settings still work */ }
  emit()
}

export function setActiveAgentView(view: ActiveAgentView | null) {
  activeAgentView = view
}

export function clearActiveAgentView(view: ActiveAgentView) {
  if (activeAgentView === view) activeAgentView = null
}

export function isWatchingAgentTarget(target?: NoticeInput['target']): boolean {
  if (!activeAgentView || !target || typeof target !== 'object') return false
  return activeAgentView.tabId === target.tabId
    && activeAgentView.cwd === target.cwd
    && typeof document !== 'undefined'
    && document.visibilityState === 'visible'
    && document.hasFocus()
}

export function setNotificationDismissSync(handler: typeof dismissSyncHandler) {
  dismissSyncHandler = handler
  return () => { if (dismissSyncHandler === handler) dismissSyncHandler = null }
}

/** Merge persisted server inbox items without re-triggering toasts or sounds for older alerts. */
export function hydrateServerNotices(items: readonly ServerNotificationItem[]) {
  ensureNotificationScope()
  const serverIds = new Set(items.map(item => item.id))
  const byKey = new Map(notices.map(item => [item.key, item]))
  const keptLocal = notices.filter(item => !item.serverId || serverIds.has(item.serverId))
  const next: MewcatNotice[] = [...keptLocal]
  for (const item of items) {
    const existing = next.find(entry => entry.serverId === item.id || entry.key === item.key)
    if (existing) {
      if (!existing.serverId) existing.serverId = item.id
      existing.summary ??= item.summary
      continue
    }
    const previous = byKey.get(item.key)
    next.push({
      id: previous?.id ?? ++sequence,
      createdAt: item.createdAt,
      serverId: item.id,
      key: item.key,
      kind: item.kind,
      level: item.level,
      source: item.source,
      ...(item.summary ? { summary: item.summary } : {}),
      ...(item.target ? { target: item.target } : {}),
    })
  }
  notices = next.slice(-50)
  emit()
}

export function publishMewcatNotice(input: NoticeInput) {
  ensureNotificationScope()
  if (input.kind === 'updates' && input.updateVersions?.length && input.updateVersions.every(version => dismissedUpdates.has(version))) return
  const now = Date.now()
  // Repeated errors / duplicate sockets must not flood the queue or audio output.
  if (now - (recent.get(input.key) ?? -Infinity) < 30_000) {
    if (input.serverId) {
      const existing = notices.find(item => item.key === input.key)
      if (existing && !existing.serverId) {
        notices = notices.map(item => item.key === input.key ? { ...item, serverId: input.serverId, summary: item.summary ?? input.summary } : item)
        emit()
      }
    }
    return
  }
  recent.delete(input.key)
  recent.set(input.key, now)
  if (recent.size > 256) recent.delete(recent.keys().next().value!)
  const notice = { ...input, id: ++sequence, createdAt: now }
  notices = [...notices.filter(item => item.key !== input.key), notice].slice(-30)
  emit()
  deliveries.forEach(deliver => deliver(notice))
}
export function dismissMewcatNotice(id: number, options: { syncServer?: boolean } = {}) {
  ensureNotificationScope()
  const notice = notices.find(item => item.id === id)
  if (notice?.kind === 'updates') {
    for (const version of notice.updateVersions ?? []) dismissedUpdates.add(version)
    try { scopedBrowserStorage().setItem(dismissedUpdateKey, JSON.stringify([...dismissedUpdates].slice(-512))) } catch { /* session-only dismissal */ }
  }
  if (options.syncServer !== false && notice?.serverId) dismissSyncHandler?.({ type: 'one', serverId: notice.serverId })
  notices = notices.filter(item => item.id !== id)
  emit()
}
export function resolveMewcatNotice(key: string) { notices = notices.filter(notice => notice.key !== key); emit() }
export function clearMewcatNotices(options: { syncServer?: boolean } = {}) {
  const hadServer = notices.some(item => !!item.serverId)
  for (const notice of [...notices]) dismissMewcatNotice(notice.id, { syncServer: false })
  if (options.syncServer !== false && hadServer) dismissSyncHandler?.({ type: 'all' })
}
export function onMewcatNotice(deliver: (notice: MewcatNotice) => void) { deliveries.add(deliver); return () => { deliveries.delete(deliver) } }
export const OPEN_NOTICE_EVENT = 'mew:open-notification'
export function focusMewcatNotice(notice: MewcatNotice) {
  window.dispatchEvent(new CustomEvent(OPEN_NOTICE_EVENT, { detail: notice }))
}
export function openMewcatNotice(notice: MewcatNotice) {
  focusMewcatNotice(notice)
  if (notice.kind !== 'permission') dismissMewcatNotice(notice.id)
}

let audio: AudioContext | null = null
let lastSound = 0
export async function unlockNotificationAudio(): Promise<boolean> {
  try {
    audio ??= new AudioContext()
    if (audio.state !== 'running') await audio.resume()
    return audio.state === 'running'
  } catch { return false }
}
export function playNotificationSound(level: NoticeInput['level'], force = false): boolean {
  if (!audio || audio.state !== 'running') return false
  if (!force && Date.now() - lastSound < 3000) return true
  try {
    lastSound = Date.now()
    const start = audio.currentTime
    const oscillator = audio.createOscillator()
    const gain = audio.createGain()
    oscillator.type = 'sine'
    oscillator.frequency.setValueAtTime(level === 'success' ? 660 : 440, start)
    oscillator.frequency.setValueAtTime(level === 'success' ? 880 : 330, start + 0.12)
    gain.gain.setValueAtTime(0, start)
    gain.gain.linearRampToValueAtTime(0.09, start + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.35)
    oscillator.connect(gain).connect(audio.destination)
    oscillator.onended = () => { oscillator.disconnect(); gain.disconnect() }
    oscillator.start(start)
    oscillator.stop(start + 0.36)
    return true
  } catch { return false }
}
export const desktopNotificationPermission = getBrowserNotificationPermission
