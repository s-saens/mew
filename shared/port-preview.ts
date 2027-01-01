export const PORT_PREVIEW_ENTRY = '/__mew_app'
export const PORT_PREVIEW_PREFIX = '/__mew_port_preview'
export const PORT_PREVIEW_WS_PREFIX = '/__mew_port_preview_ws'
export const PORT_PREVIEW_API = '/api/port-preview'

/** A typed shortcut selects only the port. Keep the app path and query intact. */
export function portPreviewShortcut(path: string): string | null {
  const match = /^\/p:([1-9]\d{0,4})(\/(?!\/)[^?#\\\s]*)?(\?[^#\\\s]*)?$/.exec(path)
  if (!match || Number(match[1]) > 65535) return null
  return 'http://localhost:' + match[1] + (match[2] ?? '/') + (match[3] ?? '')
}

/** Direct browser entries can fall through to the workspace login screen. */
export function isDirectPreviewEntry(pathname: string): boolean {
  return pathname === PORT_PREVIEW_ENTRY || pathname === PORT_PREVIEW_ENTRY + '/' || portPreviewShortcut(pathname) !== null
}

/** A preview represents one HTTP origin on the Mew host. */
export function localAppTarget(raw: unknown): URL {
  if (typeof raw !== 'string' || raw.length > 8192 || /[\\\s]/.test(raw)) throw new Error('잘못된 로컬 앱 주소입니다')
  const url = new URL(raw)
  const loopback = url.hostname === 'localhost' || url.hostname === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(url.hostname)
  if (!loopback || !['http:', 'https:'].includes(url.protocol) || !/^https?:\/\/[^/?#@]+(?:[/?#]|$)/i.test(raw)
    || url.username || url.password || url.port === '0') throw new Error('호스트의 로컬 HTTP(S) 앱만 열 수 있습니다')
  return url
}

export function previewEntryPath(raw: string): string {
  return PORT_PREVIEW_ENTRY + '?' + new URLSearchParams({ url: localAppTarget(raw).href })
}

export function previewRemotePath(path: unknown, socket = false): path is string {
  if (typeof path !== 'string' || path.length > 8192 || /[\\\r\n#]/.test(path)) return false
  const pathname = path.split('?')[0]
  if (!pathname.startsWith(PORT_PREVIEW_API + '/') || /%(?:00|0d|0a|2f|5c)/i.test(pathname)) return false
  const parsed = new URL(path, 'https://mew.invalid')
  if (parsed.origin !== 'https://mew.invalid' || parsed.pathname !== pathname) return false
  return socket ? pathname === PORT_PREVIEW_API + '/ws' : /^\/api\/port-preview\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\/(?:raw\/.*|cookies)$/.test(pathname)
}
