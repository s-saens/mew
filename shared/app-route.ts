import { isDirectPreviewEntry } from './port-preview.ts'

export function parsePublicSharePath(path: string): { type: 'f' | 'd'; id: string } | null {
  const match = /^\/share\/(f|d)\/([A-Za-z0-9_-]{43})\/?$/.exec(path)
  return match ? { type: match[1] as 'f' | 'd', id: match[2]! } : null
}

// Host-root names served by the app itself, its build output or Mewlink device routes.
const RESERVED_PAGE_SEGMENTS = new Set(['api', 'assets', 'fonts', 'licenses', 'mewcat', 'pdf-assets', 'share', 'index.html', 'register', 'central', 'auth'])

/** A first path segment that cannot be a public page address. */
export function reservedPublicPageSegment(segment: string): boolean {
  return RESERVED_PAGE_SEGMENTS.has(segment.toLowerCase()) || /^\d+$/.test(segment) || /^[._]/.test(segment)
}

/** `/{name or code}/{path inside it}` addresses a published file or folder. */
export function parsePublicPagePath(path: string): { key: string; path: string } | null {
  const parts = path.split('/').filter(Boolean)
  if (!parts.length) return null
  let decoded: string[]
  try { decoded = parts.map(decodeURIComponent) } catch { return null }
  if (decoded.some(part => !part || part === '.' || part === '..' || /[\\/\0]/.test(part)) || reservedPublicPageSegment(decoded[0]!)) return null
  return { key: decoded[0]!, path: decoded.slice(1).join('/') }
}

export function publicPageAddress(key: string, path = ''): string {
  return '/' + [key, ...path.split('/').filter(Boolean)].map(encodeURIComponent).join('/')
}

export function appRoute(path: string, basePath = '/'): 'workspace' | 'share' | 'page' | 'not-found' {
  if (path === basePath || basePath === '/' && (path === '/index.html' || isDirectPreviewEntry(path))) return 'workspace'
  if (parsePublicSharePath(path)) return 'share'
  return basePath === '/' && parsePublicPagePath(path) ? 'page' : 'not-found'
}
