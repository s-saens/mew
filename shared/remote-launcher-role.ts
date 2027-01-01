import { portPreviewShortcut } from './port-preview.ts'

export type RemoteLauncherRole = 'connect' | 'app' | 'dashboard'

export const REMOTE_LAUNCHER_PAGES: Readonly<Record<RemoteLauncherRole, string>> = Object.freeze({
  connect: '/connect.html',
  app: '/app.html',
  dashboard: '/dashboard.html',
})

export function remoteLauncherRole(pathname: string): RemoteLauncherRole {
  if (pathname.startsWith('/launch/')) return 'app'
  const parts = pathname.split('/').filter(Boolean).map(decodeURIComponent)
  const devicePath = /^\/[^/]+\/[^/]+(\/.*)$/.exec(pathname)?.[1]
  const preview = (parts.length === 3 && parts[2] === '__mew_app')
    || (devicePath !== undefined && portPreviewShortcut(devicePath) !== null)
  const share = parts.length === 5 && parts[2] === 'share' && /^[fd]$/.test(parts[3]) && /^[A-Za-z0-9_-]{43}$/.test(parts[4])
  return !['register', 'login'].includes(parts[0]) && (parts.length === 2 || preview || share) ? 'connect' : 'dashboard'
}
