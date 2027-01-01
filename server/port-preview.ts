import { randomBytes } from 'node:crypto'
import express from 'express'
import type { NextFunction, Request, Response } from 'express'
import { isDirectPreviewEntry, PORT_PREVIEW_ENTRY, PORT_PREVIEW_PREFIX, portPreviewShortcut } from '../shared/port-preview.ts'
import { appHostPort, appPort } from './port-preview/address.ts'
import { appHostEntry, serveAppHost } from './port-preview/app-host.ts'
import { directResponseHeaders, frameCors, proxyAppHttp } from './port-preview/http.ts'
import { closeDirectPreview, closePreview, consumePreviewHandoff, createPreviewHandoff, openPreview, pathOnOrigin, PreviewError, PreviewLoginRequired, requirePreview, type PreviewSession } from './port-preview/session.ts'
export { attachPortPreviewWebSocket } from './port-preview/websocket.ts'

function previewError(error: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (res.destroyed) return
  if (res.headersSent) { res.destroy(); return }
  const status = error instanceof PreviewError ? error.status : 502
  res.set('Cache-Control', 'no-store').status(status).type('text').send(
    error instanceof PreviewError ? error.message : '호스트의 앱에 연결할 수 없습니다. 앱이 실행 중인지 확인해 주세요.',
  )
}

const pathWithToken = (session: PreviewSession, target: URL) => PORT_PREVIEW_PREFIX + '/' + session.token + target.pathname + target.search + target.hash

/** Mounted before the ordinary Origin check: the isolated app frame has an opaque origin. */
export function createPortPreviewMiddleware(): express.Router {
  const app = express.Router()
  const shortcutPath = /^\/p:.*$/
  app.use(async (req: Request, res: Response, next: NextFunction) => {
    const port = appHostPort(req)
    if (port === null) next()
    else await serveAppHost(req, res, port)
  }, previewError)
  app.get([PORT_PREVIEW_ENTRY, shortcutPath], (req: Request, res: Response) => {
    if (req.method !== 'GET') { res.sendStatus(405); return }
    const shortcut = shortcutPath.test(req.path)
    const { session, target } = !shortcut && req.query.handoff !== undefined
      ? consumePreviewHandoff(req, req.query.handoff)
      : openPreview(req, shortcut ? portPreviewShortcut(req.url) : req.query.url)
    const hosted = appHostEntry(req, session, target)
    if (hosted) {
      res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).redirect(302, hosted)
      return
    }
    const url = pathWithToken(session, target).replaceAll('&', '&amp;').replaceAll('"', '&quot;')
    const nonce = randomBytes(16).toString('base64')
    res.set('Content-Security-Policy', `default-src 'none'; frame-src 'self'; connect-src 'self'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'`)
    res.set('Cache-Control', 'private, no-store').set('Referrer-Policy', 'no-referrer')
    res.type('html').send('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
      target.host + '</title><style>html,body,iframe{margin:0;border:0;width:100%;height:100%;display:block}body{overflow:hidden}</style></head><body>' +
      '<iframe title="' + target.host + '" sandbox="allow-scripts allow-forms allow-modals allow-downloads" referrerpolicy="no-referrer" ' +
      (shortcut ? 'data-src' : 'src') + '="' + url + '"></iframe>' +
      `<script nonce="${nonce}">
      const frame = document.querySelector('iframe')
      if (frame.dataset.src) frame.src = frame.dataset.src + location.hash
      addEventListener('pagehide', event => {
        if (!event.persisted) fetch('${PORT_PREVIEW_PREFIX}/control/${session.token}', {method: 'DELETE', keepalive: true}).catch(() => {})
      })</script></body></html>`)
  }, (error: unknown, req: Request, res: Response, next: NextFunction) => {
    // Let the normal SPA handle sign-in at the original URL. API and resource
    // requests must keep their error responses, as must permission failures.
    if (error instanceof PreviewLoginRequired && isDirectPreviewEntry(req.path) && req.headers.accept?.includes('text/html')) {
      res.set('Referrer-Policy', 'no-referrer')
      next()
    } else next(error)
  })
  app.options(PORT_PREVIEW_PREFIX + '/{*resource}', (req, res, next) => {
    if (!req.headers['access-control-request-method']) { next(); return }
    frameCors(req, res); res.sendStatus(204)
  })
  app.delete(PORT_PREVIEW_PREFIX + '/control/:token', (req, res) => {
    closeDirectPreview(req, req.params.token); res.sendStatus(204)
  })
  app.post(PORT_PREVIEW_PREFIX + '/control/:token', express.text({ type: '*/*', limit: '64kb' }), async (req, res) => {
    const session = requirePreview(req, req.params.token, false)
    directResponseHeaders(req, res)
    let change: Record<string, unknown>
    try { change = JSON.parse(req.body) } catch { throw new PreviewError(400, '잘못된 저장 요청입니다.') }
    if (!change || typeof change.url !== 'string') throw new PreviewError(400, '잘못된 저장 요청입니다.')
    const url = new URL(change.url)
    if (url.origin !== session.origin) throw new PreviewError(403, '다른 앱의 저장소를 바꿀 수 없습니다.')
    if (change.kind === 'cookie' && typeof change.cookie === 'string' && change.cookie.length <= 4096) {
      await session.cookies.setCookie(change.cookie, url.href, { http: false, ignoreError: true })
    } else if (change.kind === 'session' || change.kind === 'local') {
      const storage = session.storage[change.kind]
      if (change.op === 'clear') storage.clear()
      else if (typeof change.key !== 'string' || change.key.length > 1024) throw new PreviewError(400, '잘못된 저장 키입니다.')
      else if (change.op === 'remove') storage.delete(change.key)
      else if (change.op === 'set' && typeof change.value === 'string') {
        const next = new Map(storage).set(change.key, change.value)
        if (Buffer.byteLength(JSON.stringify([...next])) > 1024 * 1024) throw new PreviewError(413, '앱 저장 공간이 가득 찼습니다.')
        session.storage[change.kind] = next
      } else throw new PreviewError(400, '잘못된 저장 요청입니다.')
    } else throw new PreviewError(400, '잘못된 저장 요청입니다.')
    res.sendStatus(204)
  })
  app.use(PORT_PREVIEW_PREFIX + '/:token', async (req, res) => {
    const session = requirePreview(req, req.params.token, false)
    await proxyAppHttp(req, res, session, pathOnOrigin(session, req.url), false)
  })
  app.use([PORT_PREVIEW_ENTRY, PORT_PREVIEW_PREFIX, shortcutPath], previewError)
  return app
}

/** The verified remote dispatcher supplies the account and a capability scoped to this app. */
export function createPortPreviewRoutes(): express.Router {
  const app = express.Router()
  app.post('/session', express.json({ limit: '16kb' }), (req, res) => {
    if (req.body?.handoff === true) {
      const key = createPreviewHandoff(req, req.body.url)
      res.set('Cache-Control', 'no-store').json({ handoff: PORT_PREVIEW_ENTRY + '?handoff=' + key })
      return
    }
    const { session, target } = openPreview(req, req.body?.url)
    res.set('Cache-Control', 'no-store').json({ token: session.token, port: appPort(target), url: pathWithToken(session, target) })
  })
  app.delete('/session', express.json({ limit: '4kb' }), (req, res) => {
    closePreview(req, req.body?.token); res.sendStatus(204)
  })
  app.all('/:token/cookies', express.json({ limit: '8kb' }), async (req, res) => {
    const session = requirePreview(req, req.params.token, true)
    if (req.method === 'POST') {
      if (typeof req.body?.cookie !== 'string' || req.body.cookie.length > 4096) throw new PreviewError(400, '잘못된 쿠키입니다.')
      await session.cookies.setCookie(req.body.cookie, session.origin, { http: false, ignoreError: true })
    } else if (req.method !== 'GET') { res.sendStatus(405); return }
    const cookies = await session.cookies.getCookies(session.origin, { http: false })
    res.set('Cache-Control', 'no-store').json(Object.fromEntries(cookies.map(cookie => [cookie.key, cookie.value])))
  })
  // Mount before the API-wide JSON middleware to forward all body types byte-for-byte.
  app.use('/:token/raw', async (req, res) => {
    const session = requirePreview(req, req.params.token, true)
    await proxyAppHttp(req, res, session, pathOnOrigin(session, req.url), true)
  })
  app.use(previewError)
  return app
}
