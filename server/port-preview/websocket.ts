import type { IncomingMessage, Server } from 'node:http'
import type { Http2SecureServer } from 'node:http2'
import type { Duplex } from 'node:stream'
import { WebSocket, WebSocketServer } from 'ws'
import { watchSocketAccess } from '../access-socket.ts'
import { PORT_PREVIEW_API, PORT_PREVIEW_WS_PREFIX } from '../../shared/port-preview.ts'
import { appHostPort } from './address.ts'
import { appHostHeaders, appHostToken } from './app-host.ts'
import { pathOnOrigin, PreviewError, previewAlive, registerPreviewListener, requirePreview } from './session.ts'

function reject(socket: Duplex, status: number) {
  if (!socket.destroyed && !socket.writableEnded) socket.end('HTTP/1.1 ' + status + ' Preview unavailable\r\nConnection: close\r\n\r\n')
}

function pair(source: WebSocket, destination: WebSocket, active: () => boolean) {
  source.on('message', (data, isBinary) => {
    if (destination.readyState !== WebSocket.OPEN) return
    if (!active()) { source.terminate(); return }
    if (destination.bufferedAmount > 1024 * 1024) { source.close(1013); return }
    destination.send(data, { binary: isBinary })
  })
  source.once('error', () => destination.terminate())
  source.once('close', (code, reason) => {
    if (destination.readyState !== WebSocket.OPEN) return
    if (code === 1005 || code === 1006 || code === 1015) destination.terminate()
    else destination.close(code, reason)
  })
}

export function attachPortPreviewWebSocket(server: Server | Http2SecureServer) {
  registerPreviewListener(server)
  const selected = new WeakMap<IncomingMessage, string>()
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024, handleProtocols: (_offered, req) => selected.get(req) || false })

  // Other socket handlers select requests by path alone. Move an app host's
  // sockets under the preview path first, so the app can use any path it likes.
  server.prependListener('upgrade', (req: IncomingMessage) => {
    if (appHostPort(req) === null) return
    const token = appHostToken(req)
    req.url = PORT_PREVIEW_WS_PREFIX + '/' + (token && /^v1\.[\w-]+$/.test(token) ? token : 'none') + req.url
  })

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const address = new URL(req.url ?? '/', 'http://mew.invalid')
    const remote = address.pathname === PORT_PREVIEW_API + '/ws'
    if (!remote && !address.pathname.startsWith(PORT_PREVIEW_WS_PREFIX + '/')) return
    void (async () => {
      const [, token, path] = /^\/__mew_port_preview_ws\/([^/]+)(\/.*)?$/.exec(address.pathname) ?? []
      const session = requirePreview(req, remote ? address.searchParams.get('token') : token, remote)
      const target = pathOnOrigin(session, remote ? address.searchParams.get('path') || '/' : (path ?? '/') + address.search)
      const app = session.appHost ? appHostHeaders(req, session) : null
      const origin = app ? app.origin : session.origin
      const cookie = app ? app.cookie : await session.cookies.getCookieString(target.href)
      if (socket.destroyed || !previewAlive(session)) { reject(socket, 403); return }
      target.protocol = target.protocol === 'https:' ? 'wss:' : 'ws:'
      const protocols = req.headers['sec-websocket-protocol']?.split(',').map(value => value.trim())
      const upstream = new WebSocket(target, protocols, {
        headers: { ...(origin ? { Origin: origin } : {}), ...(cookie ? { Cookie: cookie } : {}) },
        handshakeTimeout: 10_000, maxPayload: 16 * 1024 * 1024,
      })
      let upgraded = false
      socket.once('close', () => { if (!upgraded) upstream.terminate() })
      upstream.once('error', () => { if (!upgraded) reject(socket, 502) })
      upstream.once('close', () => { if (!upgraded) reject(socket, 502) })
      upstream.once('open', () => {
        if (socket.destroyed || !previewAlive(session)) { upstream.terminate(); reject(socket, 403); return }
        selected.set(req, upstream.protocol)
        wss.handleUpgrade(req, socket, head, client => {
          upgraded = true
          const active = () => previewAlive(session)
          pair(client, upstream, active)
          pair(upstream, client, active)
          watchSocketAccess(client, req, active)
        })
      })
    })().catch(error => reject(socket, error instanceof PreviewError ? error.status : 400))
  })
  server.once('close', () => wss.close())
}
