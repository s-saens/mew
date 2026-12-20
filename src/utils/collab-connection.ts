import { getAppRuntime, type CollaborationSession } from '../runtime/app-runtime.ts'
import type { WorkspaceScope } from '../../shared/workspace-scope.ts'
import * as Y from 'yjs'
import * as encoding from 'lib0/encoding'
import * as decoding from 'lib0/decoding'
import { messageYjsSyncStep1, messageYjsSyncStep2, messageYjsUpdate, readSyncMessage, writeSyncStep1, writeUpdate } from 'y-protocols/sync'
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness'
import { isMemoProject } from '../../shared/shared-memo.ts'
import { loadYrs, type Yrs } from '../runtime/yrs.ts'
import { YrsReplica } from './yrs-replica.ts'
import { guestName, identityColor } from './collabColor'

const MESSAGE_SYNC = 0
const MESSAGE_AWARENESS = 1
const MESSAGE_META = 2
const META_ROOM_EPOCH = 0
const META_SEED_DONE = 1
const RETRY_MIN_MS = 300
const RETRY_MAX_MS = 3000
const SYNC_TIMEOUT_MS = 10_000

export type Collab = CollaborationSession

export interface CollabConnectionOptions {
  source?: boolean
  project: string
  path: string
  authEmail: string | null
  scope?: WorkspaceScope
  openSocket: (url: string) => WebSocket
}

/** Own one document session independently of the currently selected React tab. */
export function connectCollab(
  options: CollabConnectionOptions,
  onChange: (collab: Collab) => void,
): () => void {
  const { project, path, authEmail, scope } = options
  const provider = getAppRuntime().collaboration
  if (provider) {
    let closed = false
    const connection = provider.open({ project, path, authEmail, ...scope }, session => {
      if (!closed) onChange(session)
    })
    return () => { closed = true; connection.close() }
  }

  const engine = isMemoProject(project) ? undefined : loadYrs()
  if (!engine) return openConnection(options, onChange)
  let closed = false
  let stop: (() => void) | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  function start(loading: Promise<Yrs>) {
    void loading.then(api => {
      if (!closed) stop = openConnection(options, onChange, api)
    }, error => {
      if (closed) return
      console.error('Could not load Yrs', error)
      retry = setTimeout(() => start(loadYrs()!), RETRY_MAX_MS)
    })
  }
  start(engine)
  return () => { closed = true; clearTimeout(retry); stop?.() }
}

function openConnection(
  { project, path, authEmail, openSocket, source = false }: CollabConnectionOptions,
  onChange: (collab: Collab) => void,
  api?: Yrs,
) {
  let cancelled = false
  let ws: WebSocket | null = null
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let syncTimer: ReturnType<typeof setTimeout> | null = null
  // 순간 끊김(랩탑 깨어남·와이파이 전환)은 곧바로 다시 붙는 게 맞다 — 3초를 그냥 기다리면 그동안 내
  // 편집이 방에 안 올라간다. 반면 서버가 죽었거나 인증이 막힌 경우엔 300ms 재시도가 두들기는 셈이라
  // 붙을 때까지 두 배씩 늘린다. 문서 동기화까지 성공하면 다시 300ms로 되돌린다.
  let retryDelay = RETRY_MIN_MS
  // 서버에서 온 메시지를 적용할 때 이 값을 origin으로 넘겨, 되돌려 보내지 않게 걸러낸다
  const remoteOrigin = {}
  const user = { name: authEmail ? authEmail.split('@')[0] : guestName(), color: identityColor(authEmail) }

  let ydoc = new Y.Doc()
  let awareness = new Awareness(ydoc)
  let synced = false
  let connected = false
  let knownLineage: string | null = null
  let serverSupportsMeta = false
  let socketReady = false
  let socketNeedsSeed = false
  let seedCompleted = false
  let needsAwarenessAnnounce = false
  const retiredCleanups = new Set<() => void>()

  function send(buf: Uint8Array<ArrayBuffer>) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(buf)
  }

  function sendSeedDone() {
    if (!serverSupportsMeta || !socketNeedsSeed || !ws || ws.readyState !== WebSocket.OPEN) return
    socketNeedsSeed = false
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, MESSAGE_META)
    encoding.writeVarUint(encoder, META_SEED_DONE)
    send(encoding.toUint8Array(encoder))
  }

  function announceLocalAwareness() {
    const localState = awareness.getLocalState()
    if (localState === null) return
    const awarenessEncoder = encoding.createEncoder()
    encoding.writeVarUint(awarenessEncoder, MESSAGE_AWARENESS)
    encoding.writeVarUint8Array(awarenessEncoder, encodeAwarenessUpdate(awareness, [awareness.clientID]))
    send(encoding.toUint8Array(awarenessEncoder))
  }

  const markSeeded = () => {
    seedCompleted = true
    sendSeedDone()
  }

  const emit = () => onChange({ ydoc, awareness, synced, connected, markSeeded, source: replica?.source, needsSeed: socketNeedsSeed })

  function broadcast(update: Uint8Array) {
    if (!socketReady) return
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, MESSAGE_SYNC)
    writeUpdate(encoder, update)
    send(encoding.toUint8Array(encoder))
  }

  let replica = api && new YrsReplica(api, source, broadcast)
  const onDocumentUpdate = (update: Uint8Array, origin: unknown) => {
    if (origin === remoteOrigin || source) return
    if (replica) replica.local(update)
    else broadcast(update)
  }

  const onAwarenessUpdate = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    if (origin === remoteOrigin) return
    const changed = added.concat(updated, removed)
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, MESSAGE_AWARENESS)
    encoding.writeVarUint8Array(encoder, encodeAwarenessUpdate(awareness, changed))
    send(encoding.toUint8Array(encoder))
  }

  function attachDoc(nextDoc: Y.Doc, nextAwareness: Awareness) {
    nextAwareness.setLocalStateField('user', user)
    nextDoc.on('update', onDocumentUpdate)
    nextAwareness.on('update', onAwarenessUpdate)
  }

  /**
   * Reconnecting to a freshly recreated room whose CRDT lineage differs from ours would merge
   * two independent sets of CRDT IDs and duplicate the document body. Swap to a fresh Y.Doc
   * before processing the new room's sync frames.
   */
  function resetDocument(nextLineage: string) {
    const oldReplica = replica
    const oldDoc = ydoc
    const oldAwareness = awareness
    oldAwareness.setLocalState(null)
    oldDoc.off('update', onDocumentUpdate)
    oldAwareness.off('update', onAwarenessUpdate)

    // Defer destruction until after React/Tiptap/CodeMirror rebind to the replacement Y.Doc.
    let done = false
    const destroyRetired = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      retiredCleanups.delete(destroyRetired)
      oldAwareness.destroy()
      oldDoc.destroy()
      oldReplica?.destroy()
    }
    const timer = setTimeout(destroyRetired, 0)
    retiredCleanups.add(destroyRetired)

    replica = api && new YrsReplica(api, source, broadcast)
    ydoc = new Y.Doc()
    awareness = new Awareness(ydoc)
    attachDoc(ydoc, awareness)
    knownLineage = nextLineage
    seedCompleted = false
    synced = false
    connected = false
    needsAwarenessAnnounce = true
  }

  attachDoc(ydoc, awareness)
  emit()

  function clearSyncTimer() {
    if (syncTimer !== null) clearTimeout(syncTimer)
    syncTimer = null
  }
  function armSyncTimer(socket: WebSocket) {
    clearSyncTimer()
    syncTimer = setTimeout(() => reconnect(socket), SYNC_TIMEOUT_MS)
  }

  function reconnect(socket: WebSocket) {
    if (cancelled || ws !== socket) return
    clearSyncTimer()
    // A stalled transport may never emit close. Retire it before scheduling the retry,
    // and ignore late events so they cannot affect the replacement connection.
    ws = null
    socket.onopen = socket.onmessage = socket.onclose = null
    socket.close()
    connected = false
    socketReady = false
    socketNeedsSeed = false
    emit()
    removeAwarenessStates(awareness, [...awareness.getStates().keys()].filter(id => id !== awareness.clientID), remoteOrigin)
    retryTimer = setTimeout(connect, retryDelay)
    retryDelay = Math.min(retryDelay * 2, RETRY_MAX_MS)
  }

  function connect() {
    if (cancelled) return
    retryTimer = null
    socketReady = false
    socketNeedsSeed = false
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const roomKey = `${project}:${path}`
    const query = knownLineage !== null
      ? `room=${encodeURIComponent(roomKey)}&lineage=${encodeURIComponent(knownLineage)}`
      : `room=${encodeURIComponent(roomKey)}`
    const socket = openSocket(`${protocol}//${location.host}/api/collab?${query}${source ? '&format=source-v1' : ''}`)
    ws = socket
    socket.binaryType = 'arraybuffer'
    // Bound both the WebSocket handshake and the first document response.
    armSyncTimer(socket)

    socket.onopen = () => {
      if (cancelled || ws !== socket) return
      const syncEncoder = encoding.createEncoder()
      encoding.writeVarUint(syncEncoder, MESSAGE_SYNC)
      // Source rooms receive the server's proactive step2. Do not request
      // a duplicate full-file frame or send state before format confirmation.
      if (replica) {
        encoding.writeVarUint(syncEncoder, messageYjsSyncStep1)
        encoding.writeVarUint8Array(syncEncoder, replica.vector())
      } else writeSyncStep1(syncEncoder, ydoc)
      if (!source) send(encoding.toUint8Array(syncEncoder))

      // 재연결 시 서버 쪽 방이 (마지막 클라이언트가 나가서) 새로 생겼을 수 있으니 내 상태를 다시 알린다
      announceLocalAwareness()
    }

    socket.onmessage = (event) => {
      if (cancelled || ws !== socket) return
      const decoder = decoding.createDecoder(new Uint8Array(event.data as ArrayBuffer))
      const messageType = decoding.readVarUint(decoder)
      switch (messageType) {
        case MESSAGE_META: {
          const metaType = decoding.readVarUint(decoder)
          if (metaType === META_ROOM_EPOCH) {
            const serverLineage = decoding.readVarString(decoder)
            const needsSeed = decoding.hasContent(decoder) && decoding.readVarUint(decoder) !== 0
            if (source && (!decoding.hasContent(decoder) || decoding.readVarUint(decoder) !== 1)) {
              reconnect(socket)
              return
            }
            if (serverLineage) {
              serverSupportsMeta = true
              if (knownLineage !== null && knownLineage !== serverLineage) {
                resetDocument(serverLineage)
              } else {
                knownLineage = serverLineage
              }
              socketNeedsSeed = needsSeed
              socketReady = true
            }
          }
          break
        }
        case MESSAGE_SYNC: {
          if (source && !socketReady) return
          socketReady = true
          const encoder = encoding.createEncoder()
          encoding.writeVarUint(encoder, MESSAGE_SYNC)
          let syncMessageType: number
          if (replica) {
            syncMessageType = decoding.readVarUint(decoder)
            const bytes = decoding.readVarUint8Array(decoder)
            if (syncMessageType === messageYjsSyncStep1) {
              encoding.writeVarUint(encoder, messageYjsSyncStep2)
              encoding.writeVarUint8Array(encoder, replica.diff(bytes))
            } else if (syncMessageType === messageYjsSyncStep2 || syncMessageType === messageYjsUpdate) {
              replica.receive(bytes)
              if (!source) Y.applyUpdate(ydoc, bytes, remoteOrigin)
            } else return
          } else syncMessageType = readSyncMessage(decoder, encoder, ydoc, remoteOrigin)
          if (encoding.length(encoder) > 1) send(encoding.toUint8Array(encoder))
          // syncStep1은 상대의 상태 벡터 "요청"일 뿐 문서 내용을 담지 않는다 — 서버가 접속 즉시
          // 보내는 이 메시지를 sync 완료로 착각하면, 아직 비어 있는 로컬 ydoc을 "빈 문서"로 오판해
          // 실제 원격 내용(뒤이어 오는 syncStep2)과 로컬 콘텐츠를 이중으로 시딩해버린다.
          if (syncMessageType !== messageYjsSyncStep1 && !connected) {
            clearSyncTimer()
            retryDelay = RETRY_MIN_MS
            synced = true
            connected = true
            if (needsAwarenessAnnounce) {
              needsAwarenessAnnounce = false
              announceLocalAwareness()
            }
            if (socketNeedsSeed && seedCompleted) sendSeedDone()
            emit()
          }
          break
        }
        case MESSAGE_AWARENESS: {
          applyAwarenessUpdate(awareness, decoding.readVarUint8Array(decoder), remoteOrigin)
          break
        }
      }
    }

    socket.onclose = () => reconnect(socket)
  }
  const reconnectAfterRemoteRecovery = () => {
    if (cancelled) return
    if (ws !== null) {
      if (syncTimer !== null && ws.readyState <= WebSocket.OPEN) armSyncTimer(ws)
      return
    }
    if (retryTimer === null) return
    clearTimeout(retryTimer)
    retryTimer = null
    connect()
  }
  window.addEventListener('mew:remote-reconnected', reconnectAfterRemoteRecovery)
  connect()

  return () => {
    cancelled = true
    if (retryTimer) clearTimeout(retryTimer)
    clearSyncTimer()
    window.removeEventListener('mew:remote-reconnected', reconnectAfterRemoteRecovery)
    awareness.setLocalState(null)
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = null
      ws.close()
    }
    ydoc.off('update', onDocumentUpdate)
    awareness.off('update', onAwarenessUpdate)
    for (const destroyRetired of Array.from(retiredCleanups)) destroyRetired()
    awareness.destroy()
    ydoc.destroy()
    replica?.destroy()
  }
}
