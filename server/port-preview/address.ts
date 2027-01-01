import type { IncomingMessage } from 'node:http'
import { remoteContext } from '../remote-access-context.ts'

/** MEW_PREVIEW_ORIGIN gives every app port its own browser origin, e.g. https://p{port}.example.com */
function template() {
  const match = /^(https?:\/\/)([a-z0-9-]*)\{port\}([a-z0-9-]*(?:\.[a-z0-9-]+)+(?::\d{1,5})?)$/.exec(process.env.MEW_PREVIEW_ORIGIN?.trim().toLowerCase() ?? '')
  return match && { scheme: match[1], before: match[2], after: match[3] }
}

export function appPort(url: URL): number {
  return Number(url.port || (url.protocol === 'https:' ? 443 : 80))
}

export function appHostOrigin(port: number): string | null {
  const parts = template()
  return parts && parts.scheme + parts.before + port + parts.after
}

/** The app port named by a direct request's Host, or null for a request to Mew itself. */
export function appHostPort(req: IncomingMessage): number | null {
  const parts = template(), host = req.headers.host?.toLowerCase()
  if (!parts || !host?.startsWith(parts.before) || !host.endsWith(parts.after) || remoteContext(req)) return null
  const port = host.slice(parts.before.length, host.length - parts.after.length)
  return /^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535 ? Number(port) : null
}
