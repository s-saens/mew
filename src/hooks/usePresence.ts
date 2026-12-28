import { useSharedWorkspacePresence } from '../workspace/workspace-presence'
import { useWorkspaceView } from '../workspace/workspace-view-context'
import { useWorkspaceApi } from '../api/workspace-api-context'
import { openMewSocket } from '../utils/remote-transport.ts'
import { writeBrowserStorage } from '@mew/ui/browser-storage'
import { useEffect, useRef, useState } from 'react'

import { identityColor } from '../utils/collabColor'
import type { ActiveMewSessions } from '../../shared/active-sessions'
import { SESSION_ACTIVITY_INTERVAL_MS } from '../../shared/active-sessions'

// 서버는 경로 문자열 단위로만 세므로 프로젝트를 접두어로 붙여 프로젝트끼리 섞이지 않게 한다
function qualify(project: string, path: string | null): string | null {
  return path ? `${project}:${path}` : null
}

// 서버 presence 소켓 연결 관리.
// - 지금 포커스 중인 문서 경로(focusedPath) 하나와 내 커서 색(authEmail 기반, useCollab과 동일 규칙)을
//   서버에 알린다 — 열어만 둔 탭은 세지 않는다.
// - 서버가 보내는 participants(경로별 포커스 세션들의 색상 목록)와 tree(파일시스템 변경 — watcher)
//   메시지를 받는다.
export function usePresence(
  project: string,
  focusedPath: string | null,
  authEmail: string | null,
  onTreeChange: (signal?: { project?: string; version?: number; parents?: string[] }) => void,
  onWorkspaceChange?: (initialProject?: string) => void,
  workspaceLabel: string | null = null,
  runningAgents = 0,
  workspacePath?: string | null,
): { participants: Record<string, string[]>; activeSessions: ActiveMewSessions | null } {
  const api = useWorkspaceApi()
  const { forgetSavedProject } = api
  const view = useWorkspaceView()
  const shared = useSharedWorkspacePresence({ scope: api.scope, workspacePath, active: view?.active ?? true,
    focus: { path: qualify(project, focusedPath), project, workspaceLabel, color: identityColor(authEmail), runningAgents },
    tree: onTreeChange, workspace: onWorkspaceChange,
  })
  const enabled = shared.connection === null
  const [participants, setParticipants] = useState<Record<string, string[]>>({})
  const [activeSessions, setActiveSessions] = useState<ActiveMewSessions | null>(null)
  const wsRef = useRef<WebSocket | null>(null)
  const focusedPathRef = useRef<string | null>(null)
  // 연결 이펙트를 재실행하지 않고도 항상 최신 값을 쓰기 위한 ref들
  const onTreeChangeRef = useRef(onTreeChange)
  onTreeChangeRef.current = onTreeChange
  const onWorkspaceChangeRef = useRef(onWorkspaceChange)
  onWorkspaceChangeRef.current = onWorkspaceChange
  const colorRef = useRef(identityColor(authEmail))
  colorRef.current = identityColor(authEmail)
  // 프로젝트를 옮기면 접두어가 달라진다 — 소켓은 그대로 두고 보낼/거를 접두어만 바꾼다
  const projectRef = useRef(project)
  projectRef.current = project
  const workspaceLabelRef = useRef(workspaceLabel)
  workspaceLabelRef.current = workspaceLabel
  const runningAgentsRef = useRef(runningAgents)
  runningAgentsRef.current = runningAgents

  const focusMessage = () => JSON.stringify({
    type: 'focus', path: qualify(projectRef.current, focusedPathRef.current),
    project: projectRef.current, workspaceLabel: workspaceLabelRef.current,
    color: colorRef.current, visible: document.visibilityState !== 'hidden',
    runningAgents: runningAgentsRef.current,
  })

  useEffect(() => {
    focusedPathRef.current = focusedPath
    const ws = wsRef.current
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(focusMessage())
    }
    // focusMessage reads the latest values from refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, focusedPath, workspaceLabel, authEmail, runningAgents])

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    let ws: WebSocket | null = null
    let retryTimer: ReturnType<typeof setTimeout> | null = null

    function connect() {
      if (cancelled) return
      const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      ws = openMewSocket(`${protocol}//${location.host}/api/presence`)
      wsRef.current = ws
      ws.onopen = () => {
        window.dispatchEvent(new Event('mew:permissions-changed'))
        ws?.send(focusMessage())
      }
      ws.onmessage = (event) => {
        if (cancelled || typeof event.data !== 'string') return
        try {
          const msg = JSON.parse(event.data) as { type?: string; participants?: Record<string, string[]>; activeSessions?: ActiveMewSessions; project?: string; version?: number; parents?: string[]; workspacePath?: string; runId?: string }
          if (msg.type === 'participants' && msg.participants) {
            setActiveSessions(msg.activeSessions ?? null)
            // 내 프로젝트 것만 남기고 접두어를 벗겨 UI가 기존처럼 rel 경로로 쓰게 한다
            const prefix = `${projectRef.current}:`
            const mine: Record<string, string[]> = {}
            for (const [key, colors] of Object.entries(msg.participants)) {
              if (key.startsWith(prefix)) mine[key.slice(prefix.length)] = colors
            }
            setParticipants(mine)
          } else if (msg.type === 'theme') {
            window.dispatchEvent(new Event('mew:theme-changed'))
          } else if (msg.type === 'antigravity-instructions') {
            window.dispatchEvent(new Event('mew:antigravity-instructions-changed'))
          } else if (msg.type === 'layout-presets') {
            window.dispatchEvent(new Event('mew:layout-presets-changed'))
          } else if (msg.type === 'desktop-layout') {
            window.dispatchEvent(new Event('mew:desktop-layout-changed'))
          } else if (msg.type === 'projects-deleted') {
            window.dispatchEvent(new Event('mew:projects-deleted'))
          } else if (msg.type === 'editor-tabs' || msg.type === 'agent-tabs') {
            if (typeof msg.workspacePath === 'string') window.dispatchEvent(new CustomEvent(`mew:${msg.type}-changed`, { detail: { workspacePath: msg.workspacePath } }))
          } else if (msg.type === 'agent-teams') {
            window.dispatchEvent(new CustomEvent('mew:agent-teams-changed', { detail: { workspacePath: msg.workspacePath, runId: msg.runId } }))
          } else if (msg.type === 'permissions') {
            window.dispatchEvent(new Event('mew:permissions-changed'))
            onTreeChangeRef.current()
          } else if (msg.type === 'tree') onTreeChangeRef.current({ project: msg.project, version: msg.version, parents: msg.parents })
          // 댓글이 바뀌었다는 **내용 없는 신호** — 받은 쪽이 REST로 다시 읽는다(신호는 게스트에게도
          // 가므로 경로·본문을 싣지 않는다). 창은 소켓을 따로 열지 않고 window 이벤트로 받는다
          else if (msg.type === 'comments') {
            window.dispatchEvent(new CustomEvent('mew:signal', { detail: { type: msg.type } }))
          }
          // 루트 프로젝트가 바뀌었다. App이 루트별 탭·본문 캐시를 갈아끼우고 트리만 다시 읽는다.
          else if (msg.type === 'workspace') {
            if (msg.project) writeBrowserStorage('mew:project', msg.project)
            else forgetSavedProject()
            onWorkspaceChangeRef.current?.(msg.project)
          }
        } catch {
          // 잘못된 메시지는 무시
        }
      }
      ws.onclose = () => {
        if (!cancelled) {
          setActiveSessions(null)
          setParticipants({})
          retryTimer = setTimeout(() => { retryTimer = null; connect() }, 3000)
        }
      }
    }
    const sendActivity = () => { if (ws?.readyState === WebSocket.OPEN) ws.send(focusMessage()) }
    let wasHidden = document.visibilityState === 'hidden'
    const refreshSession = () => {
      // A disconnected socket performs this reconciliation when it reconnects.
      if (ws?.readyState !== WebSocket.OPEN) return
      window.dispatchEvent(new Event('mew:permissions-changed'))
      onWorkspaceChangeRef.current?.()
    }
    const onVisibility = () => {
      sendActivity()
      const hidden = document.visibilityState === 'hidden'
      if (wasHidden && !hidden) refreshSession()
      wasHidden = hidden
    }
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) refreshSession() }
    const reconnectAfterRemoteRecovery = () => {
      if (cancelled || retryTimer === null || ws?.readyState !== WebSocket.CLOSED) return
      clearTimeout(retryTimer)
      retryTimer = null
      connect()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pageshow', onPageShow)
    window.addEventListener('mew:remote-reconnected', reconnectAfterRemoteRecovery)
    const activityTimer = setInterval(sendActivity, SESSION_ACTIVITY_INTERVAL_MS)
    connect()

    return () => {
      cancelled = true
      if (retryTimer) clearTimeout(retryTimer)
      clearInterval(activityTimer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pageshow', onPageShow)
      window.removeEventListener('mew:remote-reconnected', reconnectAfterRemoteRecovery)
      ws?.close()
    }
    // focusMessage only reads refs; reconnect only when the identity changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authEmail, enabled])

  return shared.connection ? shared.state : { participants, activeSessions }
}
