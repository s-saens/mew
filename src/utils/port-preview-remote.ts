import { uiText } from '@mew/ui/i18n-core'
import { PORT_PREVIEW_API, localAppTarget, previewRemotePath } from '../../shared/port-preview.ts'
import { REMOTE_LIMITS } from '../../shared/remote-access.ts'
import { mewFetch, openMewSocket } from './remote-transport.ts'

export type RemoteAppPreview = { url: string; domain: string }

/** Only a scoped token and canonical app path may cross from a preview into the transport. */
export function appPreviewRequestPath(token: string, path: unknown): string | null {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || /[\\\s#]/.test(path)) return null
  const endpoint = path === '/__mew_preview_cookies' ? 'cookies' : 'raw' + path
  const result = `${PORT_PREVIEW_API}/${token}/${endpoint}`
  return previewRemotePath(result) ? result : null
}

type PreviewFetch = { method: string; headers?: [string, string][]; body?: ArrayBuffer }

function forwardFetch(path: string, value: PreviewFetch, port: MessagePort, signal: AbortSignal) {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  let reading = false
  const controller = new AbortController()
  const close = () => { controller.abort(); void reader?.cancel().catch(() => {}); port.close(); signal.removeEventListener('abort', close) }
  signal.addEventListener('abort', close, { once: true })
  port.onmessage = ({ data }) => {
    if (data?.type === 'cancel') { close(); return }
    if (data?.type !== 'pull' || !reader || reading) return
    reading = true
    void reader.read().then(chunk => {
      if (chunk.done) { port.postMessage({ type: 'end' }); close() }
      else { const bytes = chunk.value.slice().buffer; port.postMessage({ type: 'chunk', bytes }, [bytes]) }
    }).catch(() => { port.postMessage({ type: 'error' }); close() }).finally(() => { reading = false })
  }
  void (async () => {
    if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].includes(value.method) ||
      (value.body !== undefined && (!(value.body instanceof ArrayBuffer) || value.body.byteLength > REMOTE_LIMITS.body))) throw new Error('Invalid request')
    const response = await mewFetch(path, {
      method: value.method, headers: value.headers, body: value.body, redirect: 'manual', signal: controller.signal,
    })
    reader = response.body?.getReader()
    port.postMessage({ type: 'response', status: response.status, headers: [...response.headers] })
    if (!reader) { port.postMessage({ type: 'end' }); close() }
  })().catch(() => { port.postMessage({ type: 'error' }); close() })
}

function forwardSocket(token: string, path: string, protocols: string[], port: MessagePort, signal: AbortSignal) {
  try {
    if (!Array.isArray(protocols)) throw new Error('Invalid protocols')
    const query = new URLSearchParams({ token, path, protocols: protocols.join(',') })
    const socket = openMewSocket(`${PORT_PREVIEW_API}/ws?${query}`, protocols)
    const close = () => socket.close()
    signal.addEventListener('abort', close, { once: true })
    socket.binaryType = 'arraybuffer'
    socket.onopen = () => port.postMessage({ type: 'open', protocol: socket.protocol })
    socket.onmessage = event => port.postMessage({ type: 'message', data: event.data }, event.data instanceof ArrayBuffer ? [event.data] : [])
    socket.onerror = () => port.postMessage({ type: 'error' })
    socket.onclose = event => {
      port.postMessage({ type: 'close', code: event.code }); port.close()
      signal.removeEventListener('abort', close)
    }
    port.onmessage = ({ data }) => {
      if (data?.type === 'close') socket.close()
      else if (data?.type === 'message' && (typeof data.data === 'string' || data.data instanceof ArrayBuffer) && socket.readyState === WebSocket.OPEN) socket.send(data.data)
    }
  } catch { port.postMessage({ type: 'error' }); port.postMessage({ type: 'close', code: 1006 }); port.close() }
}

export async function mountRemoteAppPreview(frame: HTMLIFrameElement, preview: RemoteAppPreview, signal: AbortSignal) {
  const target = localAppTarget(preview.url)
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i.test(preview.domain)) throw new Error(uiText('Mewlink 앱 미리보기 주소가 설정되지 않았습니다.'))
  signal.throwIfAborted()
  // Keep the create response even if the view unmounts so its new session can be released.
  const response = await mewFetch(PORT_PREVIEW_API + '/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: target.href }) })
  if (!response.ok) throw new Error((await response.text()).trim().slice(0, 200) || uiText('미리보기를 열지 못했습니다.'))
  const { token } = await response.json() as { token: string }
  if (typeof token !== 'string' || !appPreviewRequestPath(token, '/')) throw new Error(uiText('미리보기를 열지 못했습니다.'))
  const origin = `https://${crypto.randomUUID().replaceAll('-', '')}.${preview.domain}`
  const bridge = new MessageChannel(), lifetime = new AbortController()
  const close = () => {
    if (lifetime.signal.aborted) return
    lifetime.abort()
    signal.removeEventListener('abort', close)
    bridge.port1.close(); bridge.port2.close()
    if (frame.src === origin + '/__mew_preview_launch') frame.removeAttribute('src')
    void mewFetch(PORT_PREVIEW_API + '/session', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }),
    }).catch(() => {})
  }
  if (signal.aborted) { close(); return }
  signal.addEventListener('abort', close, { once: true })
  bridge.port1.onmessage = event => {
    const value = event.data, port = event.ports[0]
    if (value?.type === 'closed') { close(); return }
    if (!port || lifetime.signal.aborted) return
    const path = appPreviewRequestPath(token, value?.path)
    if (!path) { port.postMessage({ type: 'error' }); port.close(); return }
    if (value.type === 'fetch') forwardFetch(path, value, port, lifetime.signal)
    else if (value.type === 'socket') forwardSocket(token, value.path, value.protocols, port, lifetime.signal)
    else { port.postMessage({ type: 'error' }); port.close() }
  }
  try {
    await new Promise<void>((resolve, reject) => {
      let transferred = false
      const finish = (error?: Error) => {
        clearTimeout(timer)
        window.removeEventListener('message', ready)
        lifetime.signal.removeEventListener('abort', aborted)
        if (error) reject(error); else resolve()
      }
      const aborted = () => finish(new Error(uiText('서버 연결이 종료됐습니다. 다시 연결해 주세요.')))
      const ready = (event: MessageEvent) => {
        if (event.source !== frame.contentWindow || event.origin !== origin) return
        if (event.data?.type === 'mew-preview-ready' && !transferred) {
          transferred = true
          frame.contentWindow!.postMessage({ type: 'mew-preview-init', path: target.pathname + target.search + target.hash, origin: target.origin }, origin, [bridge.port2])
        } else if (event.data?.type === 'mew-preview-initialized' && transferred) finish()
        else if (event.data?.type === 'mew-preview-failed') finish(new Error(uiText('미리보기를 열지 못했습니다.')))
      }
      const timer = setTimeout(() => finish(new Error(uiText('연결 시간이 초과되었습니다. 다시 연결하세요.'))), 15000)
      window.addEventListener('message', ready)
      lifetime.signal.addEventListener('abort', aborted, { once: true })
      frame.src = origin + '/__mew_preview_launch'
    })
  } catch (error) { close(); throw error }
}
