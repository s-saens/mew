import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import http, { type IncomingHttpHeaders, type IncomingMessage, type OutgoingHttpHeaders } from 'node:http'
import https from 'node:https'
import { pipeline } from 'node:stream/promises'
import type { Request, Response } from 'express'
import { localAppTarget, PORT_PREVIEW_ENTRY, previewEntryPath } from '../../shared/port-preview.ts'
import { isSecureRequest } from '../authRoutes.ts'
import { appHostOrigin, appPort } from './address.ts'
import { pathOnOrigin, PreviewError, previewAlive, requirePreview, shareAppHostSession, type PreviewSession } from './session.ts'

// An app on its own origin runs exactly as served. Mew authenticates and relays
// it, without the frame, source rewriting and storage shims of the /p:PORT fallback.

interface Ticket { session: PreviewSession; target: URL; home: string; expires: number }
const tickets = new Map<string, Ticket>()

/** Carry an authorized launch from the Mew origin to the app's origin. */
export function appHostEntry(req: Request, opened: PreviewSession, target: URL): string | null {
  const origin = appHostOrigin(appPort(target))
  if (!origin) {
    if (process.env.MEW_PREVIEW_ORIGIN?.trim()) throw new PreviewError(500, 'MEW_PREVIEW_ORIGIN 설정이 잘못되었습니다. 예: https://p{port}.example.com')
    return null
  }
  const now = Date.now()
  for (const [key, ticket] of tickets) if (ticket.expires <= now) tickets.delete(key)
  const key = randomBytes(32).toString('base64url')
  const home = (isSecureRequest(req) ? 'https://' : 'http://') + req.headers.host
  tickets.set(key, { session: shareAppHostSession(opened), target, home, expires: now + 60_000 })
  return origin + PORT_PREVIEW_ENTRY + '?ticket=' + key + target.hash
}

// __Host- keeps other apps on sibling hosts from replacing the cookie.
const cookieName = (origin: string) => origin.startsWith('https:') ? '__Host-mew_preview' : 'mew_preview'
const ownCookie = /^(?:__Host-)?mew_preview=/

function cookies(req: IncomingMessage) {
  const all = req.headers.cookie?.split(/;\s*/) ?? []
  const own = all.find(part => ownCookie.test(part))
  const [token, home, app] = own ? own.slice(own.indexOf('=') + 1).split('~') : []
  return { token, home, app, forwarded: all.filter(part => !ownCookie.test(part)).join('; ') }
}

export const appHostToken = (req: IncomingMessage) => cookies(req).token

/** Headers as the app would receive them if the browser had opened localhost. */
export function appHostHeaders(req: IncomingMessage, session: PreviewSession): IncomingHttpHeaders {
  const headers: IncomingHttpHeaders = {}
  for (const [name, value] of Object.entries(req.headers)) {
    // Connection fields, and the identity a tunnel or proxy adds for its own host.
    if (!/^(?:connection|keep-alive|te|trailer|upgrade|expect|cookie|forwarded|cdn-loop|true-client-ip|x-real-ip|(?:proxy|cf|x-forwarded|x-mew|tailscale)-.*)$/.test(name)) headers[name] = value
  }
  const origin = appHostOrigin(appPort(new URL(session.origin)))!
  const { forwarded } = cookies(req)
  headers.host = new URL(session.origin).host
  if (forwarded) headers.cookie = forwarded
  // Keep foreign origins visible so that the app's own cross-site checks still work.
  if (headers.origin === origin) headers.origin = session.origin
  if (headers.referer?.startsWith(origin + '/')) headers.referer = session.origin + headers.referer.slice(origin.length)
  return headers
}

function responseHeaders(source: IncomingHttpHeaders, session: PreviewSession, target: URL, origin: string): OutgoingHttpHeaders {
  const headers: OutgoingHttpHeaders = {}
  for (const [name, value] of Object.entries(source)) {
    // Clear-Site-Data reaches cookies of the whole site, including the Mew login.
    if (!/^(?:connection|keep-alive|transfer-encoding|trailer|upgrade|clear-site-data|proxy-.*)$/.test(name)) headers[name] = value
  }
  // Apps must not set cookies for the parent domain that Mew may share.
  const set = source['set-cookie']?.filter(cookie => !ownCookie.test(cookie)).map(cookie => cookie.replace(/;\s*domain=[^;]*/gi, ''))
  if (set) headers['set-cookie'] = set
  // A shared cache in front of Mew would serve app files without checking the login.
  const cache = source['cache-control']?.split(',').map(part => part.trim()).filter(part => part && !/^(?:public|private|s-maxage=.*)$/i.test(part))
  headers['cache-control'] = ['private', ...(cache ?? ['no-cache'])].join(', ')
  if (source.location && URL.canParse(source.location, target.href)) {
    const next = new URL(source.location, target)
    if (next.origin === session.origin) headers.location = origin + next.pathname + next.search + next.hash
  }
  return headers
}

async function relay(req: Request, res: Response, session: PreviewSession, origin: string) {
  const target = pathOnOrigin(session, req.url)
  const controller = new AbortController()
  const abort = () => controller.abort()
  const { signal } = controller
  res.once('close', abort)
  const timer = setInterval(() => { if (!previewAlive(session)) abort() }, 1000)
  timer.unref()
  try {
    const upstream = (target.protocol === 'https:' ? https : http).request(target, { method: req.method, headers: appHostHeaders(req, session), signal })
    const responded = once(upstream, 'response') as Promise<[IncomingMessage]>
    upstream.on('error', () => {})
    req.pipe(upstream)
    const [reply] = await responded
    res.writeHead(reply.statusCode!, responseHeaders(reply.headers, session, target, origin))
    res.flushHeaders()
    await pipeline(reply, res, { signal })
  } finally {
    clearInterval(timer)
    res.off('close', abort)
    abort()
  }
}

/** Return an expired tab to Mew, which signs the owner in and comes straight back. */
function returnHome(req: Request, res: Response, port: number): boolean {
  const { home, app } = cookies(req)
  const page = req.method === 'GET' && req.headers.accept?.includes('text/html') && (req.headers['sec-fetch-dest'] ?? 'document') === 'document'
  if (!page || !home || !app) return false
  try {
    const mew = new URL(decodeURIComponent(home)), target = localAppTarget(decodeURIComponent(app) + req.url)
    if (!/^https?:$/.test(mew.protocol) || appPort(target) !== port) return false
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).redirect(302, mew.origin + previewEntryPath(target.href))
    return true
  } catch { return false }
}

export async function serveAppHost(req: Request, res: Response, port: number) {
  // The workspace's own policies do not apply to a page on another origin.
  for (const name of res.getHeaderNames()) res.removeHeader(name)
  const origin = appHostOrigin(port)!
  const entry = new URL(req.url, origin)
  const key = entry.pathname === PORT_PREVIEW_ENTRY ? entry.searchParams.get('ticket') : null
  if (key !== null) {
    const ticket = tickets.get(key)
    if (!ticket || ticket.expires <= Date.now() || appPort(ticket.target) !== port) throw new PreviewError(403, '앱 열기 링크가 만료되었습니다. Mew에서 다시 열어 주세요.')
    tickets.delete(key)
    requirePreview(req, ticket.session.token, false)
    const value = [ticket.session.token, encodeURIComponent(ticket.home), encodeURIComponent(ticket.session.origin)].join('~')
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
    res.append('Set-Cookie', `${cookieName(origin)}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=34560000${origin.startsWith('https:') ? '; Secure' : ''}`)
    res.redirect(302, origin + ticket.target.pathname + ticket.target.search)
    return
  }
  let session: PreviewSession
  try { session = requirePreview(req, cookies(req).token, false) } catch (error) {
    if (returnHome(req, res, port)) return
    throw error
  }
  await relay(req, res, session, origin)
}
