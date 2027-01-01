import { localAppTarget, portPreviewShortcut } from '../../shared/port-preview.ts'
import type { RemoteAppPreview } from './port-preview-remote.ts'
import { configurePortPreviewBaseUrl } from './port-preview-url.ts'
import { setBrowserStorageScope } from '@mew/ui/browser-storage-scope'
import { installHostedKeyboard } from '@mew/ui/virtual-keyboard'
import { DataChannelTransport, setRemoteTransport } from './remote-transport.ts'
import type { AuthStatus } from '../api/auth.ts'
import { installHostedAppInstall } from './app-install.ts'
import { installHostedBrowserNotifications } from './browser-notifications.ts'
import { parsePublicPagePath } from '../../shared/app-route.ts'

let preview: RemoteAppPreview | undefined
export const remoteAppPreview = () => preview

let appPort: MessagePort | undefined
let localEmail: string | null = null
let reloading = false

/** The launcher owns the destination and central session; installed app code requests only an action. */
export function requestMewlinkLogin() {
  if (!appPort) throw new Error('Mewlink 연결에서 로그인해 주세요.')
  appPort.postMessage({ type: 'mewlink-login' })
}

export function requestMewlinkLogout() {
  if (!appPort) return false
  appPort.postMessage({ type: 'mewlink-logout' })
  return true
}

/** A fresh frame prevents the previous account's module caches and React state from carrying over. */
export function reloadRemoteAppForIdentity(email: string | null) {
  if (!appPort || email === localEmail) return false
  if (!reloading) { reloading = true; appPort.postMessage({ type: 'mew-app-reload' }) }
  return true
}

/** Installed app code only receives a frame-bound port, never the central session or launch token. */
export async function initializeRemoteApp() {
  configurePortPreviewBaseUrl(null)
  setRemoteTransport(null)
  const token = /^\/__mew_ui\/([A-Za-z0-9_-]{20,64})\//.exec(location.pathname)?.[1]
  if (!token || parent === window) throw new Error('P2P 연결 페이지에서 mew를 다시 열어 주세요.')
  const channel = new MessageChannel()
  const context = await new Promise<{ instance: string; reconnecting?: boolean; initialAuth?: AuthStatus; authStatusPending?: boolean; previewBaseUrl?: string; previewTarget?: string; previewDomain?: string | null; sharePath?: string }>((resolve, reject) => {
    const timer = setTimeout(() => { channel.port1.close(); reject(new Error('앱 연결 시간이 초과됐습니다. 다시 연결해 주세요.')) }, 10000)
    channel.port1.onmessage = ({ data }) => {
      if (data?.type === 'mew-app-disconnected') { clearTimeout(timer); channel.port1.close(); reject(new Error('기기 연결이 종료됐습니다. 다시 연결해 주세요.')); return }
      if (data?.type !== 'mew-app-context' || typeof data.instance !== 'string') return
      clearTimeout(timer); resolve(data)
    }
    parent.postMessage({ type: 'mew-app-ready', token }, location.origin, [channel.port2])
  })
  configurePortPreviewBaseUrl(context.previewBaseUrl ?? null)
  // Launchers can pass the typed device path in sharePath. Route a port through
  // the workspace login gate before considering anonymous page navigation.
  const path = typeof context.sharePath === 'string' && context.sharePath.length <= 4096 && !/[?#\\]/.test(context.sharePath) ? context.sharePath : undefined
  const target = context.previewTarget ?? (path ? portPreviewShortcut(path) : null)
  preview = target === null ? undefined : { url: localAppTarget(target).href, domain: context.previewDomain ?? '' }
  if (!preview && path && (/^\/share\/[fd]\/[A-Za-z0-9_-]{43}$/.test(path) || parsePublicPagePath(path))) {
    const address = new URL(location.href)
    address.searchParams.set('sharePath', path)
    history.replaceState(null, '', address)
  }
  appPort = channel.port1
  const keyboard = installHostedKeyboard()
  const install = installHostedAppInstall(channel.port1)
  const notifications = installHostedBrowserNotifications(channel.port1)
  let generation = 0
  const waiting = new Set<{ resolve(): void; reject(error: Error): void }>()
  const finishWaiting = (error?: Error) => { for (const waiter of waiting) { if (error) waiter.reject(error); else waiter.resolve() }; waiting.clear() }
  const validStatus = (status: AuthStatus | undefined): status is AuthStatus => !!status && typeof status.authenticated === 'boolean' && (status.email === null || typeof status.email === 'string') && ['owner', 'manager', 'member', 'guest'].includes(status.role) && typeof status.mustChangePassword === 'boolean'
  let initialAuth = validStatus(context.initialAuth) && !context.reconnecting ? context.initialAuth : undefined
  const authentication = new Set<{ resolve(status: AuthStatus): void; reject(error: Error): void }>()
  const finishAuthentication = (status?: AuthStatus, error?: Error) => { for (const waiter of authentication) { if (error) waiter.reject(error); else if (status) waiter.resolve(status) }; authentication.clear() }
  const wire = new EventTarget() as EventTarget & { readyState: string; bufferedAmount: number; send(data: string): void; close(): void }
  wire.readyState = 'open'; wire.bufferedAmount = 0
  wire.send = data => channel.port1.postMessage(data)
  wire.close = () => { if (wire.readyState === 'closed') return; wire.readyState = 'closed'; keyboard.dispose(); install.dispose(); notifications.dispose(); const error = new Error('기기 연결이 종료됐습니다. 다시 연결해 주세요.'); finishWaiting(error); finishAuthentication(undefined, error); channel.port1.postMessage({ type: 'mew-app-close' }); channel.port1.close(); wire.dispatchEvent(new Event('close')) }
  channel.port1.onmessage = ({ data }) => {
    if (typeof data === 'string') wire.dispatchEvent(new MessageEvent('message', { data }))
    else if (data?.type === 'mew-keyboard-geometry') keyboard.update(data)
    else if (data?.type === 'mew-app-install-state' || data?.type === 'mew-app-install-result') install.update(data)
    else if (typeof data?.type === 'string' && data.type.startsWith('mew-notification-')) notifications.update(data)
    else if (data?.type === 'mew-app-reconnecting' && !transport.suspended) { generation++; initialAuth = undefined; transport.suspendForReconnect() }
    else if (data?.type === 'mew-app-auth-status') { if (validStatus(data.status)) { initialAuth = data.status; finishAuthentication(initialAuth) } else wire.close() }
    else if (data?.type === 'mew-app-reconnected' && transport.suspended) { transport.resumeAfterReconnect(); finishWaiting(); window.dispatchEvent(new Event('mew:remote-reconnected')); window.dispatchEvent(new Event('online')) }
    else if (data?.type === 'mew-app-disconnected') { wire.close(); setRemoteTransport(null) }
  }
  channel.port1.start()
  const transport = new DataChannelTransport(wire as unknown as RTCDataChannel)
  if (context.reconnecting) transport.suspendForReconnect()
  setRemoteTransport(transport)
  window.addEventListener('pagehide', () => wire.close(), { once: true })
  const authenticationRequest = new AbortController()
  const authenticationTimer = setTimeout(() => {
    const error = new Error('기기의 로그인 상태를 확인하지 못했습니다. 다시 연결해 주세요.')
    authenticationRequest.abort(error)
    finishWaiting(error)
    finishAuthentication(undefined, error)
  }, 30_000)
  try {
    if (context.authStatusPending === true && context.initialAuth !== undefined && !validStatus(context.initialAuth)) throw new Error('기기의 로그인 상태를 확인하지 못했습니다. 다시 연결해 주세요.')
    const waitForConnection = () => {
      authenticationRequest.signal.throwIfAborted()
      return transport.closed || wire.readyState !== 'open'
        ? Promise.reject(new Error('기기 연결이 종료됐습니다. 다시 연결해 주세요.'))
        : transport.suspended ? new Promise<void>((resolve, reject) => waiting.add({ resolve, reject })) : Promise.resolve()
    }
    const readInitialStatus = async () => {
      while (true) {
        await waitForConnection()
        let attempt = generation
        try {
          const response = await transport.fetch('/api/auth/me', { signal: authenticationRequest.signal })
          attempt = generation
          if (!response.ok) throw new Error('기기의 로그인 상태를 확인하지 못했습니다. 다시 연결해 주세요.')
          const status = await response.json() as AuthStatus
          if (transport.closed || wire.readyState !== 'open') throw new Error('기기 연결이 종료됐습니다. 다시 연결해 주세요.')
          if (generation === attempt && !transport.suspended) return status
        } catch (error) { if (transport.closed || wire.readyState !== 'open' || generation === attempt) throw error }
      }
    }
    const readLauncherStatus = async () => {
      while (true) {
        await waitForConnection()
        const attempt = generation
        const status = initialAuth ?? await new Promise<AuthStatus>((resolve, reject) => authentication.add({ resolve, reject }))
        if (transport.closed || wire.readyState !== 'open') throw new Error('기기 연결이 종료됐습니다. 다시 연결해 주세요.')
        if (attempt === generation && !transport.suspended) return status
      }
    }
    // The trusted launcher already verifies this connection; do not race it with a duplicate GET.
    const status = context.authStatusPending === true ? await readLauncherStatus() : initialAuth ?? await readInitialStatus()
    localEmail = status.authenticated && typeof status.email === 'string' ? status.email : null
    setBrowserStorageScope(localEmail ?? 'anonymous', context.instance)
    return status
  } catch (error) {
    const failure = authenticationRequest.signal.aborted ? authenticationRequest.signal.reason : error
    channel.port1.postMessage({ type: 'mew-app-error', error: failure instanceof Error ? failure.message : '기기의 로그인 상태를 확인하지 못했습니다.' })
    throw failure
  } finally { clearTimeout(authenticationTimer) }
}
