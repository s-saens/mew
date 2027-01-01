import { fork, type ChildProcess } from 'node:child_process'
import type { IncomingMessage, Server } from 'node:http'
import type { Http2SecureServer } from 'node:http2'
import type { Duplex } from 'node:stream'
import { isDeepStrictEqual } from 'node:util'
import { WebSocketServer, type WebSocket } from 'ws'
import { DICTATION_WS_PATH, isDictationLanguage, type DictationErrorCode, type DictationMessage, type DictationRequest, type SpokenLanguage } from '../shared/dictation.ts'
import { watchSocketAccess } from './access-socket.ts'
import { dictationRuntimeInstalled, dictationSetup, type DictationPlan, type DictationSetup } from './dictation-setup.ts'
import type { DictationWorkerMessage, DictationWorkerRequest } from './dictation-worker.ts'
import { withWorkspaceUpgrade } from './reqAuth.ts'
import { webSocketOriginAllowed } from './websocket-origin.ts'

/** Recordings take turns in one process. Three kept up on a desktop CPU, a fourth fell seconds behind. */
const MAX_STREAMS = 3
/** The loaded models hold about 2 GB; dictation comes in bursts. */
const WORKER_IDLE_MS = 5 * 60_000
/** A recording client sends audio every 50 ms, so silence this long means it is gone. */
const CLIENT_IDLE_MS = 30_000

type Session = { onMessage(message: DictationMessage): void; onDone(): void; onFail(): void }

export function attachDictationWebSocket(server: Server | Http2SecureServer, {
  authorize,
  setup = dictationSetup,
  workerUrl = new URL('./dictation-worker.ts', import.meta.url),
}: {
  authorize?: (req: IncomingMessage) => boolean
  setup?: DictationSetup
  workerUrl?: URL
} = {}) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 })
  const sessions = new Map<number, Session>()
  let worker: ChildProcess | null = null, idleTimer: NodeJS.Timeout | undefined, sequence = 0
  let plan: DictationPlan | null = null

  function post(message: DictationWorkerRequest) {
    if (!worker) {
      const { args, env, gpu } = plan = setup.plan()
      // The model paths are the only input; the child needs none of the server's credentials.
      const child = fork(workerUrl, args, {
        stdio: ['ignore', 'ignore', 'pipe', 'ipc'], serialization: 'advanced', execArgv: [],
        env: { PATH: process.env.PATH, ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}), ...env },
      })
      worker = child
      child.stderr!.on('data', (chunk: Buffer) => {
        process.stderr.write(chunk)
        // sherpa-onnx goes on without the GPU and only says so here.
        if (gpu && /fallback to cpu/i.test(chunk.toString())) setup.reportGpuFailure()
      })
      child.on('message', (event: DictationWorkerMessage) => {
        const session = sessions.get(event.id)
        if (event.type === 'text') session?.onMessage({ type: 'text', text: event.text })
        else if (event.type === 'revise') session?.onMessage({ type: 'revise', before: event.before, after: event.after })
        else { sessions.delete(event.id); session?.onDone(); release() }
      })
      const ended = () => {
        if (worker !== child) return
        worker = null
        if (gpu) setup.reportGpuFailure()
        clearTimeout(idleTimer)
        const failed = [...sessions.values()]
        sessions.clear()
        for (const session of failed) session.onFail()
      }
      child.on('error', ended)
      child.on('exit', ended)
    }
    // A child that died before its exit event is reported through `ended`.
    worker.send(message, () => {})
  }

  function stopWorker() {
    // Detach first: a dictation starting before the exit event needs a new process.
    const child = worker
    worker = null
    child?.kill()
  }

  function release() {
    clearTimeout(idleTimer)
    if (!sessions.size) idleTimer = setTimeout(stopWorker, WORKER_IDLE_MS).unref()
  }

  wss.on('connection', (ws: WebSocket) => {
    let id = 0, started = false
    const send = (message: DictationMessage) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message)) }
    const fail = (code: DictationErrorCode) => { send({ type: 'error', code }); ws.close() }
    const idle = setTimeout(() => ws.terminate(), CLIENT_IDLE_MS).unref()

    async function start(sampleRate: number, { language, detect = false }: SpokenLanguage) {
      if (!dictationRuntimeInstalled()) { fail('unsupported'); return }
      if (!setup.ready()) {
        clearTimeout(idle)
        send({ type: 'download', percent: 0 })
        try { await setup.installLive(percent => send({ type: 'download', percent })) }
        catch (error) {
          console.error('[mew:dictation] Model download failed:', error)
          fail('download')
          return
        }
        // Minutes have passed. The microphone is already off, so the user starts again.
        send({ type: 'installed' })
        ws.close()
        return
      }
      // Dictation works without the rest, so it arrives in the background.
      setup.installMissing()
      if (sessions.size >= MAX_STREAMS) { fail('busy'); return }
      // Changed settings and finished downloads take effect once nobody else is recording.
      if (!sessions.size && !isDeepStrictEqual(plan, setup.plan())) stopWorker()
      id = ++sequence
      clearTimeout(idleTimer)
      sessions.set(id, {
        onMessage: send,
        onDone: () => { id = 0; send({ type: 'done' }); ws.close() },
        onFail: () => { id = 0; fail('failed') },
      })
      post({ type: 'start', id, sampleRate, language, detect })
    }

    ws.on('error', () => ws.close())
    ws.on('close', () => {
      clearTimeout(idle)
      if (!id) return
      sessions.delete(id)
      post({ type: 'cancel', id })
      release()
    })
    ws.on('message', (raw: Buffer, binary: boolean) => {
      if (id || !started) idle.refresh()
      if (binary) {
        if (id && raw.length % 2 === 0) post({ type: 'audio', id, pcm: raw })
        return
      }
      let message: DictationRequest
      try { message = JSON.parse(raw.toString()) } catch { ws.close(1008, 'invalid message'); return }
      if (message?.type === 'start' && !started && Number.isInteger(message.sampleRate) && message.sampleRate >= 8000 && message.sampleRate <= 192_000 && isDictationLanguage(message.language)) {
        started = true
        void start(message.sampleRate, { language: message.language, detect: message.detect === true })
      } else if (message?.type === 'stop' && id) post({ type: 'stop', id })
      else ws.close(1008, 'invalid message')
    })
  })

  server.on('upgrade', withWorkspaceUpgrade((req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (!webSocketOriginAllowed(req)) { socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); socket.destroy(); return }
    if (authorize && !authorize(req)) { socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); socket.destroy(); return }
    wss.handleUpgrade(req, socket, head, ws => {
      watchSocketAccess(ws, req, authorize)
      wss.emit('connection', ws, req)
    })
  }, DICTATION_WS_PATH))
  server.once('close', () => {
    clearTimeout(idleTimer)
    for (const ws of wss.clients) ws.terminate()
    wss.close()
    worker?.kill()
  })
}
