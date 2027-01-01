import './config.ts'
import { acquireInstanceLock } from './instance-lock.ts'
import { createRemoteAgent } from './remote-access-agent.ts'
import { watchSocketAccess } from './access-socket.ts' // 반드시 첫 줄 — 다른 모듈이 상수를 계산하기 전에 설정 파일을 읽어야 한다
import { webSocketOriginAllowed } from './websocket-origin.ts'
import express from 'express'
import { attachPortPreviewWebSocket, createPortPreviewMiddleware } from './port-preview.ts'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { createApiApp } from './api.ts'
import { createAuthRouter, checkOrigin } from './authRoutes.ts'
import { attachAuthContext, resolveAuth, authorizeTmux, authorizeCollab, authorizeFeature, authorizeDatabase } from './reqAuth.ts'
import { attachTmuxWebSocket } from '@mew/tmux-term/server'
import { WORKSPACE_ROOT } from './paths.ts'
import { attachPresenceWebSocket } from './presence.ts'
import { attachLiveWebSocket } from './live-socket.ts'
import { createLiveSource } from './live-sources.ts'
import { LIVE_WS_PATH } from '../shared/live-updates.ts'
import { PORT_PREVIEW_API, PORT_PREVIEW_WS_PREFIX } from '../shared/port-preview.ts'
import { attachCollabWebSocket } from './collab.ts'
import { attachCollabAgents } from './collabAgent.ts'
import { attachDbWebSocket } from './db/socket.ts'
import { attachAgentWebSocket, AGENT_WS_PATH } from './agentWs.ts'
import { attachDictationWebSocket } from './dictation.ts'
import { DICTATION_WS_PATH } from '../shared/dictation.ts'
import { disposeAllSessions, reapOrphanAgents } from './agentAcp.ts'
import { startAgentScheduledPrompts } from './agentScheduledPrompts.ts'
import { startNotificationIpc } from './notification-ipc.ts'
import { notificationService } from './notifications.ts'
import { startWorktreeAutoLand } from './worktree-auto-land.ts'
import { migrateScheduledTerminals } from './schedules.ts'
import { purgeForbiddenAgentEnv } from './agentSettings.ts'
import { watchDocsTree } from './watcher.ts'
import { refreshWindowsScheduledTask } from './platform/windows/scheduler.ts'
import { DATA_DIR } from './dataDir.ts'
import { workspaceSearchPolicy } from './search-indexing.ts'
import { sendDirectUiHtml } from './direct-ui.ts'
import { appRoute, parsePublicPagePath } from '../shared/app-route.ts'
import { publicPageInfo } from './public-pages.ts'
import { hideErrorDetails, securityHeaders } from './security-headers.ts'
import { uiStaticAssets } from './ui-static-assets.ts'

// 프로덕션 서버 — `npm run build` 후 `npm run serve`.
// dev(HMR)는 vite가 4999에서 따로 담당하며(server/plugin.ts) 동일한 인증 체계를 공유한다.

// 크래시 가드 — 이 서버엔 supervisor가 없어서 한 번 프로세스가 죽으면 재기동이 안 되고, 그러면
// 사용자는 재접속해도 "failed to fetch"만 본다. 에이전트 SDK 쿼리 한 건의 미처리 거부/예외가
// 서버 전체를 끌어내리지 않도록 최상단에서 잡아 로그만 남기고 계속 돈다. (라우트별 try/catch가
// 정상 경로를 이미 처리하므로, 여기 걸리는 건 비동기 경계를 넘어 새어나온 예외뿐이다.)
acquireInstanceLock()

process.on('unhandledRejection', (reason) => {
  console.error('[mew] unhandledRejection (무시하고 계속):', reason)
})
process.on('uncaughtException', (err) => {
  console.error('[mew] uncaughtException (무시하고 계속):', err)
})

// 이 프로세스가 직접 소유한 일회성 세션만 정리한다. 에이전트 탭은 별도 감독 프로세스가
// 소유하므로 mew 종료·재시작과 함께 접지 않는다. 신호 처리 뒤에는 직접 나가야 한다.
let closeNotificationIpc: (() => void) | null = null
export function shutdownServer() {
  closeNotificationIpc?.()
  closeNotificationIpc = null
  disposeAllSessions()
  process.exit(0)
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.once(signal, shutdownServer)
}

const here = path.dirname(fileURLToPath(import.meta.url))
const DIST = path.resolve(here, '../dist')
const INDEX_HTML = path.join(DIST, 'index.html')
if (!fs.existsSync(INDEX_HTML)) {
  console.error('dist/index.html이 없습니다 — 먼저 `npm run build`를 실행하세요')
  process.exit(1)
}

const PORT = Number(process.env.MEW_TEAM_PORT ?? 5000)

function publicPageExists(address: string): boolean {
  const page = parsePublicPagePath(address)
  try { return !!page && !!publicPageInfo(page.key, page.path) } catch { return false }
}

function addStaticAndSpaFallback(app: express.Express) {
  // vite가 해시를 붙이는 /assets는 영구 캐시, 그 외(index.html 등)는 항상 재검증
  app.use('/assets', uiStaticAssets(path.join(DIST, 'assets')))
  app.use(express.static(DIST, { index: false }))
  app.use(async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(404).end()
      return
    }
    res.setHeader('Cache-Control', 'no-cache')
    const route = appRoute(req.path)
    if (route === 'not-found' || route === 'page' && !publicPageExists(req.path)) res.status(404)
    await sendDirectUiHtml(res, INDEX_HTML)
  })
}

/** tmux·presence·collab이 처리하지 않은 업그레이드 요청이 매달려 있지 않도록 끊는다 (vite와 달리 HMR이 없다) */
function destroyUnknownUpgrades(server: http.Server, knownPaths: string[]) {
  server.on('upgrade', (req: IncomingMessage, socket: Duplex) => {
    const url = new URL(req.url ?? '', 'http://localhost')
    if (!knownPaths.some((path) => path.endsWith('/') ? url.pathname.startsWith(path) : url.pathname === path)) socket.destroy()
  })
}

const app = express()
export const server = http.createServer(app)
export const remoteAgent = createRemoteAgent(server)
app.disable('x-powered-by')
hideErrorDetails(app)
app.use(workspaceSearchPolicy)
app.use(securityHeaders)
app.use(createPortPreviewMiddleware())
app.use(checkOrigin)
app.use('/api/auth', createAuthRouter())
app.use('/api/remote-access', attachAuthContext, remoteAgent.router)
app.use('/api', attachAuthContext, createApiApp())
addStaticAndSpaFallback(app)

attachTmuxWebSocket(server, { cwd: WORKSPACE_ROOT, authorize: authorizeTmux, originAllowed: webSocketOriginAllowed, onConnection: (ws, req) => watchSocketAccess(ws, req, authorizeTmux) })
attachPresenceWebSocket(server, { getAuth: resolveAuth })
attachLiveWebSocket(server, createLiveSource)
attachCollabWebSocket(server, { authorize: authorizeCollab })
attachDbWebSocket(server, { authorize: authorizeFeature('database'), authorizeProject: authorizeDatabase })
attachAgentWebSocket(server, { authorize: authorizeFeature('agent') })
attachDictationWebSocket(server, { authorize: authorizeFeature('agent') })
attachPortPreviewWebSocket(server)
destroyUnknownUpgrades(server, [
  PORT_PREVIEW_WS_PREFIX + '/',
  PORT_PREVIEW_API + '/ws',
  '/api/tmux/ws',
  '/api/presence',
  LIVE_WS_PATH,
  '/api/collab',
  '/api/db/ws',
  AGENT_WS_PATH,
  DICTATION_WS_PATH,
])

// 공개 경계 전환 전의 OAuth bearer token은 다음 spawn에 절대 넘기지 않고 파일에서도 지운다.
if (purgeForbiddenAgentEnv()) console.warn('[mew] 저장된 공급자 OAuth token을 제거했습니다')

// 지난 실행이 SIGKILL로 끊겼다면 그때 남은 에이전트 자식이 아직 램을 물고 있다
reapOrphanAgents()
const worktreeAutoLand = startWorktreeAutoLand()
closeNotificationIpc = startNotificationIpc(message => {
  if (message.type === 'landing_ready') return worktreeAutoLand.onAgentNotice(message.cwd)
  if (message.type === 'agent_notice') {
    worktreeAutoLand.onAgentNotice(message.target?.cwd)
    return notificationService.dispatchAgentNotice(message.account, {
      key: message.key,
      kind: message.kind,
      level: message.level,
      source: message.source,
      target: message.target,
      answer: message.answer,
    }).then(() => undefined)
  }
  notificationService.resolveInboxByKey(message.account, message.key)
}).close
startAgentScheduledPrompts()
void migrateScheduledTerminals().catch(error => console.error('[mew:schedules] Terminal migration failed:', error)).then(async () => {
  if (process.platform === 'win32') await refreshWindowsScheduledTask(DATA_DIR).catch(() => console.error('[mew] Windows 예약 작업 경로를 갱신하지 못했습니다. 예약 설정을 다시 저장하세요.'))
})

// AI가 터미널에서 직접 고친 파일을 열려 있는 협업 방에 'agent' 협업자로 실시간 주입한다
attachCollabAgents()
watchDocsTree()

// 공개 기본값은 loopback이다. LAN 직접 공개가 정말 필요할 때만 MEW_BIND를 명시한다.
const BIND = process.env.MEW_BIND || '127.0.0.1'

server.listen(PORT, BIND, () => {
  console.log(`[mew] 서버: http://${BIND}:${PORT} (미로그인 = 게스트)`)
})
