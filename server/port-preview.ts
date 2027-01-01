import { randomBytes } from 'node:crypto'
import express from 'express'
import type { NextFunction, Request, Response } from 'express'
import { isDirectPreviewEntry, PORT_PREVIEW_ENTRY, PORT_PREVIEW_PREFIX, portPreviewShortcut } from '../shared/port-preview.ts'
import { directResponseHeaders, frameCors, proxyAppHttp } from './port-preview/http.ts'
import { checkOrigin } from './authRoutes.ts'
import { closeDirectPreview, closePreview, consumePreviewHandoff, createPreviewHandoff, openPreview, openShortcut, pathOnOrigin, previewBase, PreviewError, PreviewLoginRequired, requirePreview, type PreviewSession } from './port-preview/session.ts'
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

const html = (value: string) => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')

/** The /p:PORT prefix of the app page that sent this request. */
function referringShortcut(req: Request): string | null {
  const referer = req.headers.referer
  if (!referer || !URL.canParse(referer)) return null
  const url = new URL(referer)
  return url.host === req.headers.host && portPreviewShortcut(url.pathname) ? url.pathname.split('/')[1] : null
}

/** Mounted before the ordinary Origin check: the isolated app frame has an opaque origin. */
export function createPortPreviewMiddleware(): express.Router {
  const app = express.Router()
  const shortcutPath = /^\/p:.*$/
  // Addresses that an app builds at run time, such as url(/logo.svg) in an inline
  // style, miss the rewriting and lose the prefix. Send them back to that app.
  app.use((req, res, next) => {
    const app = /^\/(?:p:|__mew_)/.test(req.url) ? null : referringShortcut(req)
    if (app) res.set('Cache-Control', 'no-store').redirect(307, '/' + app + req.url)
    else next()
  })
  // The app runs on the Mew origin with the owner's authority, like a page Mew itself serves.
  app.all(shortcutPath, checkOrigin, async (req: Request, res: Response) => {
    // A link on another site could aim an app's own flaw at Mew. Make the owner confirm
    // it before signing in, because the reload after sign-in no longer shows its source.
    if (!['none', 'same-origin', undefined].includes(req.headers['sec-fetch-site'] as string | undefined)) {
      const host = html('localhost:' + req.path.split('/')[1].slice(2))
      res.set({ 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'" }).status(403).type('html')
        .send('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>' + host + '</title>'
          + '<p>다른 사이트의 링크가 ' + host + ' 앱을 열려고 합니다. 이 앱은 Mew를 조작할 수 있으므로 믿을 수 있는 링크일 때만 여세요.</p><p><a href="' + html(req.url) + '">앱 열기</a></p>')
      return
    }
    // A worker would outlive this app on a port that another app may use next.
    if (req.headers['service-worker']) { res.sendStatus(403); return }
    const { session, target } = openShortcut(req, portPreviewShortcut(req.url))
    if (!req.path.slice(1).includes('/')) {
      res.set('Cache-Control', 'no-store').redirect(302, previewBase(session) + target.pathname + target.search)
      return
    }
    await proxyAppHttp(req, res, session, target, false)
  })
  app.get(PORT_PREVIEW_ENTRY, (req: Request, res: Response) => {
    if (req.method !== 'GET') { res.sendStatus(405); return }
    const { session, target } = req.query.handoff !== undefined
      ? consumePreviewHandoff(req, req.query.handoff)
      : openPreview(req, req.query.url)
    const url = html(pathWithToken(session, target))
    const nonce = randomBytes(16).toString('base64')
    res.set('Content-Security-Policy', `default-src 'none'; frame-src 'self'; connect-src 'self'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'`)
    res.set('Cache-Control', 'private, no-store').set('Referrer-Policy', 'no-referrer')
    res.type('html').send('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
      target.host + '</title><style>html,body,iframe{margin:0;border:0;width:100%;height:100%;display:block}body{overflow:hidden}</style></head><body>' +
      '<iframe title="' + target.host + '" sandbox="allow-scripts allow-forms allow-modals allow-downloads" referrerpolicy="no-referrer" ' +
      'src="' + url + '"></iframe>' +
      `<script nonce="${nonce}">
      addEventListener('pagehide', event => {
        if (!event.persisted) fetch('${PORT_PREVIEW_PREFIX}/control/${session.token}', {method: 'DELETE', keepalive: true}).catch(() => {})
      })</script></body></html>`)
  })
  app.use([PORT_PREVIEW_ENTRY, shortcutPath], (error: unknown, req: Request, res: Response, next: NextFunction) => {
    // Let the normal SPA handle sign-in at the original URL. API and resource
    // requests must keep their error responses, as must permission failures.
    if (error instanceof PreviewLoginRequired && isDirectPreviewEntry(req.baseUrl + req.path) && req.headers.accept?.includes('text/html')) {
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
    res.set('Cache-Control', 'no-store').json({ token: session.token, port: Number(target.port || (target.protocol === 'https:' ? 443 : 80)), url: pathWithToken(session, target) })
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
