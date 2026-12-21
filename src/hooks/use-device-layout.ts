import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createDeviceLayoutSession, readStoredDesktopLayout } from '../utils/device-layout'
import { desktopLayoutFingerprint, normalizeDesktopLayout, type DesktopLayoutState } from '../../shared/layout-presets'
import { fetchAccountDesktopLayout, saveAccountDesktopLayout } from '../api/layout-sync'
import { createAccountStateSync } from '../utils/layout-sync'

export type DesktopLayoutTransport = {
  read: () => Promise<DesktopLayoutState | null>
  write: (state: DesktopLayoutState, initialize: boolean) => Promise<DesktopLayoutState>
}

export type DeviceLayoutSyncOptions = {
  sync?: boolean
  transport?: DesktopLayoutTransport
  debounceMs?: number
  onRemoteApply?: (state: DesktopLayoutState) => void
}

const defaultDesktopTransport: DesktopLayoutTransport = {
  read: () => fetchAccountDesktopLayout(),
  write: (state, initialize) => saveAccountDesktopLayout(state, initialize),
}

/** A retained workspace accepts incoming geometry before it can persist that presentation. */
export function useDeviceLayout(
  account: string,
  workspace: string | null,
  compact: boolean,
  desktop: boolean,
  options?: DeviceLayoutSyncOptions,
) {
  const sessions = useMemo(() => ({ single: createDeviceLayoutSession(account), panel: createDeviceLayoutSession(account, 'project-panel') }), [account])
  const session = compact ? sessions.panel : sessions.single
  const scopeKey = workspace ? JSON.stringify([account, compact ? 'project-panel' : desktop ? 'desktop' : 'mobile', workspace]) : null
  const [restoredScope, setRestoredScope] = useState<string | null>(null)
  const restored = scopeKey !== null && scopeKey === restoredScope
  const syncEnabled = Boolean(options?.sync && desktop && !compact && account && account !== 'guest')
  const transportRef = useRef<DesktopLayoutTransport>(options?.transport ?? defaultDesktopTransport)
  transportRef.current = options?.transport ?? defaultDesktopTransport
  const onRemoteApplyRef = useRef(options?.onRemoteApply)
  onRemoteApplyRef.current = options?.onRemoteApply
  const debounceMs = options?.debounceMs ?? 400
  const syncRef = useRef<ReturnType<typeof createAccountStateSync<DesktopLayoutState>> | null>(null)
  const lastFingerprintRef = useRef<string | null>(null)
  const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingStateRef = useRef<DesktopLayoutState | null>(null)

  const clearPending = useCallback(() => {
    if (pendingTimerRef.current !== null) {
      clearTimeout(pendingTimerRef.current)
      pendingTimerRef.current = null
    }
    pendingStateRef.current = null
  }, [])

  useEffect(() => {
    if (!syncEnabled) {
      clearPending()
      syncRef.current = null
      return
    }
    const stored = readStoredDesktopLayout(account)
    lastFingerprintRef.current = stored ? desktopLayoutFingerprint(stored) : null
    const controller = createAccountStateSync<DesktopLayoutState>(stored ?? undefined, {
      read: () => transportRef.current.read(),
      write: (state, initialize) => transportRef.current.write(state, initialize),
      equals: (a, b) => desktopLayoutFingerprint(a ?? null) === desktopLayoutFingerprint(b),
      apply: remote => {
        const normalized = normalizeDesktopLayout(remote)
        // A read can finish before the debounced edit reaches the sync controller.
        if (!normalized || pendingStateRef.current) return
        lastFingerprintRef.current = desktopLayoutFingerprint(normalized)
        sessions.single.applyRemoteDesktop(normalized)
        onRemoteApplyRef.current?.(normalized)
      },
      onError: () => { /* Preserve local geometry and retry on the next change, focus, or reconnect. */ },
    })
    syncRef.current = controller
    const refresh = () => controller.refresh()
    const onVisible = () => { if (document.visibilityState !== 'hidden') refresh() }
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) refresh() }
    refresh()
    window.addEventListener('mew:desktop-layout-changed', refresh)
    window.addEventListener('mew:permissions-changed', refresh)
    window.addEventListener('online', refresh)
    window.addEventListener('pageshow', onPageShow)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearPending()
      if (syncRef.current === controller) syncRef.current = null
      controller.dispose()
      window.removeEventListener('mew:desktop-layout-changed', refresh)
      window.removeEventListener('mew:permissions-changed', refresh)
      window.removeEventListener('online', refresh)
      window.removeEventListener('pageshow', onPageShow)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [syncEnabled, account, sessions, clearPending])

  const restore = useCallback((state: Record<string, unknown>) => {
    if (!workspace) return state
    const next = session.restore(workspace, state, desktop)
    if (desktop && !compact) {
      const normalized = normalizeDesktopLayout(next)
      if (normalized) lastFingerprintRef.current = desktopLayoutFingerprint(normalized)
    }
    setRestoredScope(scopeKey)
    return next
  }, [session, workspace, desktop, compact, scopeKey])

  const save = useCallback((state: Record<string, unknown>) => {
    if (!workspace || !restored) return false
    session.save(workspace, state, desktop)
    if (syncEnabled && syncRef.current) {
      const normalized = normalizeDesktopLayout(state)
      if (normalized) {
        const fingerprint = desktopLayoutFingerprint(normalized)
        if (fingerprint !== lastFingerprintRef.current) {
          lastFingerprintRef.current = fingerprint
          pendingStateRef.current = normalized
          if (pendingTimerRef.current !== null) clearTimeout(pendingTimerRef.current)
          if (debounceMs <= 0) {
            pendingTimerRef.current = null
            pendingStateRef.current = null
            syncRef.current.save(normalized)
          } else {
            pendingTimerRef.current = setTimeout(() => {
              pendingTimerRef.current = null
              const queued = pendingStateRef.current
              pendingStateRef.current = null
              if (queued) syncRef.current?.save(queued)
            }, debounceMs)
          }
        }
      }
    }
    return true
  }, [session, workspace, desktop, restored, syncEnabled, debounceMs])

  return { session, scopeKey, restored, restore, save }
}
