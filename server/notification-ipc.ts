import path from 'node:path'
import type { AgentNoticeTarget, BackgroundNoticeKind, NoticeLevel } from '../shared/notifications.ts'
import { DATA_DIR } from './dataDir.ts'
import { connectPrivateIpc, createPrivateIpcServer, ipcEndpoint, listenPrivateIpc, removeIpcEndpoint } from './platform/ipc.ts'

export type NotificationIpcMessage =
  | { type: 'landing_ready'; account: string; cwd: string }
  | {
    type: 'agent_notice'
    account: string
    key: string
    kind: BackgroundNoticeKind
    level: NoticeLevel
    source: string
    target?: AgentNoticeTarget
    answer?: string
  }
  | {
    type: 'agent_notice_resolve'
    account: string
    key: string
  }

const MAX_IPC_LINE_BYTES = 64 * 1024

export function notificationIpcPaths(dataDir = DATA_DIR) {
  const dir = path.join(dataDir, 'notifications')
  return { dir, endpoint: ipcEndpoint(path.join(dir, 'events.sock')) }
}

/** Private local IPC server inside the main Mew process receiving detached agent-host events. */
export function startNotificationIpc(
  onMessage: (message: NotificationIpcMessage) => void | Promise<void>,
  dataDir = DATA_DIR,
): { ready: Promise<void>; close: () => void } {
  const { dir, endpoint } = notificationIpcPaths(dataDir)
  let closed = false
  const server = createPrivateIpcServer(endpoint, dir, socket => {
    let buffer = ''
    socket.setEncoding('utf8')
    socket.setTimeout(5_000, () => socket.destroy())
    socket.on('error', () => {})
    socket.on('data', chunk => {
      buffer += chunk
      if (Buffer.byteLength(buffer) > MAX_IPC_LINE_BYTES) { socket.destroy(); return }
      while (true) {
        const newline = buffer.indexOf('\n')
        if (newline < 0) break
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        if (!line) continue
        try {
          const parsed = JSON.parse(line) as Partial<NotificationIpcMessage>
          if (!parsed || typeof parsed !== 'object' || typeof parsed.account !== 'string' || !parsed.account) continue
          if (parsed.type === 'landing_ready' && typeof parsed.cwd === 'string' && path.isAbsolute(parsed.cwd)) {
            void Promise.resolve(onMessage(parsed as NotificationIpcMessage)).catch(err => console.error('[mew:landing]', err))
          } else if (parsed.type === 'agent_notice' && typeof parsed.key === 'string' && typeof parsed.kind === 'string' && typeof parsed.level === 'string' && typeof parsed.source === 'string') {
            void Promise.resolve(onMessage(parsed as NotificationIpcMessage)).catch(err => {
              console.error('[mew:notifications-ipc] Handler failed:', err)
            })
          } else if (parsed.type === 'agent_notice_resolve' && typeof parsed.key === 'string') {
            void Promise.resolve(onMessage(parsed as NotificationIpcMessage)).catch(err => {
              console.error('[mew:notifications-ipc] Resolve failed:', err)
            })
          }
        } catch { /* Ignore malformed line from local peer. */ }
      }
    })
  })
  server.unref()
  const ready = listenPrivateIpc(server, endpoint).catch(err => {
    if (!closed) console.error('[mew:notifications-ipc] Failed to listen:', err)
  })
  const close = () => {
    if (closed) return
    closed = true
    server.close()
    removeIpcEndpoint(endpoint)
  }
  return { ready, close }
}

/** Fire-and-forget notification emission from a detached agent host to the main Mew server. */
export async function emitNotificationIpc(message: NotificationIpcMessage, dataDir = DATA_DIR): Promise<boolean> {
  const { dir, endpoint } = notificationIpcPaths(dataDir)
  const attempt = async () => {
    const socket = await connectPrivateIpc(endpoint, dir)
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { socket.destroy(); reject(new Error('IPC timeout')) }, 3_000)
      timer.unref?.()
      socket.once('error', err => { clearTimeout(timer); reject(err) })
      socket.end(`${JSON.stringify(message)}\n`, () => { clearTimeout(timer); resolve() })
    })
  }
  try {
    await attempt()
    return true
  } catch {
    // Brief single retry handles a rolling server restart without holding the agent host open.
    await new Promise(resolve => { const t = setTimeout(resolve, 400); t.unref?.() })
    try { await attempt(); return true } catch { return false }
  }
}
