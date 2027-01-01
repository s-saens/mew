import type { Request, Response as HttpResponse } from 'express'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { IncomingMessage } from 'node:http'
import { previewHeaderAllowed } from '../../shared/remote-access.ts'
import { previewDocument } from './documents.ts'
import { PreviewError, previewAlive, previewBase, type PreviewSession } from './session.ts'

const REQUEST_HEADERS = ['accept', 'accept-language', 'content-type', 'if-modified-since', 'if-unmodified-since', 'if-match', 'if-none-match', 'range', 'last-event-id', 'user-agent']
const RESPONSE_HEADERS = ['content-type', 'content-language', 'content-range', 'accept-ranges', 'content-disposition', 'last-modified']
const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024

// Direct tunnels may add identity headers (or Basic auth) of their own. Only
// explicit app headers, captured inside the isolated frame, can forward those values.
function explicitAppHeaders(req: IncomingMessage): Headers {
  const value = req.headers['x-mew-app-headers']
  if (value === undefined) return new Headers()
  try {
    if (typeof value !== 'string' || value.length > 16_384) throw new Error()
    const fields = new Headers(JSON.parse(Buffer.from(value, 'base64').toString('utf8')))
    for (const name of fields.keys()) if (!previewHeaderAllowed(name)) throw new Error()
    return fields
  } catch { throw new PreviewError(400, '잘못된 앱 요청 헤더입니다.') }
}

function appHeaders(req: IncomingMessage, session: PreviewSession, cookie: string) {
  const headers = new Headers({ 'accept-encoding': 'identity' })
  for (const name of REQUEST_HEADERS) {
    const value = req.headers[name]
    if (typeof value === 'string') headers.set(name, value)
  }
  if (session.remote) {
    // Every app-specific header on the raw route came through the restricted channel.
    for (const [name, value] of Object.entries(req.headers)) {
      if (previewHeaderAllowed(name) && name !== 'accept-encoding' && typeof value === 'string') headers.set(name, value)
    }
  } else {
    for (const [name, value] of explicitAppHeaders(req)) headers.set(name, value)
  }
  if (req.headers.origin) headers.set('origin', session.origin)
  if (req.headers.referer) headers.set('referer', session.origin + '/')
  if (cookie) headers.set('cookie', cookie)
  return headers
}

export function frameCors(req: Request, res: HttpResponse) {
  res.setHeader('Access-Control-Allow-Origin', 'null')
  res.setHeader('Access-Control-Allow-Credentials', 'true')
  res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS')
  const headers = req.headers['access-control-request-headers']
  if (headers) res.setHeader('Access-Control-Allow-Headers', headers)
}

export function directResponseHeaders(req: Request, res: HttpResponse) {
  frameCors(req, res)
  const host = req.headers.host
  const sockets = host && /^[\w.:[\]-]+$/.test(host) ? ' ws://' + host + ' wss://' + host : ''
  // Also sandbox direct navigation to a proxied resource outside the wrapper frame.
  res.setHeader('Content-Security-Policy', "sandbox allow-downloads allow-forms allow-modals allow-scripts; default-src 'self' data: blob:; form-action 'self'; base-uri 'self'; connect-src 'self'" + sockets + "; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline' data:; object-src 'none'; frame-ancestors 'self'")
  res.setHeader('X-Frame-Options', 'SAMEORIGIN')
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
}

/** An app at /p:PORT is an ordinary page. Only other sites are kept from framing it. */
function shortcutResponseHeaders(res: HttpResponse) {
  res.removeHeader('Permissions-Policy')
  res.setHeader('Content-Security-Policy', "frame-ancestors 'self'")
  res.setHeader('X-Frame-Options', 'SAMEORIGIN')
  // The path lets the host return unprefixed requests to the app.
  res.setHeader('Referrer-Policy', 'same-origin')
}

async function boundedBody(response: Response, passthrough?: { res: HttpResponse; signal: AbortSignal }) {
  const reader = Readable.fromWeb(response.body!)[Symbol.asyncIterator]()
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of reader) {
    size += part.byteLength
    parts.push(part)
    if (size > MAX_DOCUMENT_BYTES) {
      if (!passthrough) throw new PreviewError(413, '앱 문서가 너무 큽니다.')
      // Remote assets still stream unchanged when a bundle exceeds the rewrite limit.
      passthrough.res.flushHeaders()
      async function* remainingBytes() { yield* parts; yield* reader }
      await pipeline(Readable.from(remainingBytes()), passthrough.res, { signal: passthrough.signal })
      return null
    }
  }
  return Buffer.concat(parts)
}

export async function proxyAppHttp(req: Request, res: HttpResponse, session: PreviewSession, target: URL, remote: boolean) {
  const controller = new AbortController()
  const abort = () => controller.abort()
  req.once('aborted', abort)
  res.once('close', abort)
  const timer = setInterval(() => { if (!previewAlive(session)) abort() }, 1000)
  timer.unref()
  try {
    const body = ['GET', 'HEAD'].includes(req.method) ? undefined : req
    const response = await fetch(target, {
      method: req.method, headers: appHeaders(req, session, await session.cookies.getCookieString(target.href)),
      body: body as RequestInit['body'], duplex: 'half', redirect: 'manual', signal: controller.signal,
    } as RequestInit & { duplex: 'half' })
    for (const cookie of response.headers.getSetCookie()) await session.cookies.setCookie(cookie, target.href, { ignoreError: true })
    res.set('Cache-Control', 'private, no-store')
    res.set('Referrer-Policy', 'no-referrer')
    res.set('X-Content-Type-Options', 'nosniff')
    for (const name of RESPONSE_HEADERS) {
      const value = response.headers.get(name)
      if (value) res.setHeader(name, value)
    }
    if (remote) {
      // Remote bytes are served only through the scoped channel on its separate app origin.
      res.removeHeader('Content-Security-Policy')
      res.removeHeader('X-Frame-Options')
    } else if (session.shortcut) shortcutResponseHeaders(res)
    else directResponseHeaders(req, res)
    const location = response.headers.get('location')
    if (location && response.status >= 300 && response.status < 400) {
      const next = new URL(location, target)
      if (next.origin === session.origin && !next.username && !next.password) res.setHeader('Location', (remote ? '' : previewBase(session)) + next.pathname + next.search + next.hash)
      else if (session.shortcut) res.setHeader('Location', next.href)
      else throw new PreviewError(403, '다른 주소로의 프록시 리디렉션은 지원하지 않습니다.')
    }
    res.status(response.status)
    if (!response.body || req.method === 'HEAD') { res.end(); return }
    const type = response.headers.get('content-type') ?? ''
    const html = /text\/html|application\/xhtml\+xml/i.test(type)
    const asset = /text\/css|javascript|ecmascript/i.test(type)
    const streamRemoteAsset = remote && asset && (response.status === 206 || Number(response.headers.get('content-length')) > MAX_DOCUMENT_BYTES)
    if (!streamRemoteAsset && (html || asset || !remote && /xml|svg/i.test(type))) {
      if (remote && html) res.type('html')
      const bytes = await boundedBody(response, remote && asset ? { res, signal: controller.signal } : undefined)
      if (bytes) res.send(await previewDocument(bytes, type, target, session))
    } else {
      res.flushHeaders()
      await pipeline(Readable.fromWeb(response.body), res, { signal: controller.signal })
    }
  } finally {
    controller.abort()
    clearInterval(timer)
    req.off('aborted', abort); res.off('close', abort)
  }
}
