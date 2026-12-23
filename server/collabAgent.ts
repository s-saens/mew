// 디스크→방 브리지: AI(또는 다른 외부 도구)가 터미널에서 파일을 직접 고치면, 그 변경을 열려 있는
// 협업 방(Yrs)에 "agent"라는 또 한 명의 협업자가 실시간으로 편집하는 것처럼 주입한다. 사용자에겐
// 화면에 agent 커서가 뜨고 내용이 즉시 반영된다 — 사용자의 한 자씩 자동저장이 AI의 디스크 편집을
// 덮어써 무의미해지던 문제를 해결한다.
//
// 방식: 방마다 헤드리스 tiptap 에디터(클라이언트와 "정확히 같은 스키마" = @mew/editor/server)를
// **브리지 자신의 YrsDocument**(field 'default')에 매어 두고, 그 doc을 sync 프로토콜로 방과 동기화한다.
// Yrs 바인딩이 doc↔에디터를 계속 동기화하므로, 파일이 외부에서 바뀌면 그 본문을 이 에디터에
// setContent → XML의 최소 diff가 doc에 반영 → 프로토콜로 방에 올라가 모든 클라이언트로
// 브로드캐스트된다. 에이전트의 커서도 브리지 자신의 awareness에 실려 같은 경로로 방에 전달된다.
//
// **브리지는 방의 doc을 붙들지 않는다** (ADR 0035) — 방 상태가 Rust(yrs)일 수 있어서다. 브라우저
// 클라이언트와 정확히 같은 프로토콜 경로를 타고, 전송만 인프로세스 채널이다. 실제 루프백 소켓을 쓰지
// 않는 이유는 그러면 authorizeCollab(게스트 차단)을 우회할 통로를 새로 뚫어야 하기 때문이다.
//
// 메아리 차단: 앱 자동저장도 디스크에 쓰므로(api.ts), appWrites 원장으로 "우리가 쓴 것"을 걸러내
// 외부(AI) 변경만 주입한다 — 정상 타이핑이 에이전트와 서로 덮어쓰지 않게 하는 핵심.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import type { Editor } from '@tiptap/core'
import type { YrsDocument, YrsPresence } from '@mew/editor/yrs'
import type { CollabRoom, RoomConnection } from './collab.ts'
import { setRoomLifecycle } from './collab.ts'
import { SYNC_STEP1, decodeMessage, encodeAwarenessFrame, encodeSyncStep2, encodeSyncUpdate } from './syncCodec.ts'
import { consumeAppWrite } from './appWrites.ts'
import { resolveProjectPath } from './paths.ts'
import { splitFrontmatter } from '@mew/editor/frontmatter'

// 다른 협업자와 구분되는 고정 색 — 팔레트와 겹쳐도 이름('agent')으로 구별된다
const AGENT_COLOR = '#a855f7'
// 파일 이벤트가 저장 한 번에 여러 번 튀고, 쓰기가 채 끝나기 전에 읽으면 잘린 내용을 볼 수 있어
// 마지막 이벤트 뒤 잠깐 기다렸다 처리한다
const DEBOUNCE_MS = 150

interface NativeBridgeDoc {
  clientId(): number
  stateVector(): Buffer
  encodeStateAsUpdate(stateVector?: Buffer): Buffer
  applyUpdate(update: Buffer): Buffer | null
  getMarkdown(): string | null
  reconcileMarkdown(body: string, previousDiskBody?: string): { changed: boolean; supported: boolean; update?: Buffer }
  prepareEdit(beforeBody: string, nextBody: string): { ok: boolean; conflict: boolean; supported: boolean; update?: Buffer }
}

interface NativeBridgeModule {
  MarkdownBridgeDoc: new () => NativeBridgeDoc
  encodeAgentAwareness(clientId: number, clock: number, stateJson: string): Buffer
}

let nativeBridgeMod: NativeBridgeModule | null = null
let nativeBridgeAttempted = false

export function collabBridgeBackend(): 'rust' | 'tiptap' {
  if (process.env.MEW_COLLAB_BRIDGE_RUST !== '1') return 'tiptap'
  return loadNativeBridge() ? 'rust' : 'tiptap'
}

function loadNativeBridge(): NativeBridgeModule | null {
  if (nativeBridgeAttempted) return nativeBridgeMod
  nativeBridgeAttempted = true
  try {
    const req = createRequire(import.meta.url)
    nativeBridgeMod = req('../native/collab-bridge/mew-collab-bridge.node') as NativeBridgeModule
  } catch {
    nativeBridgeMod = null
  }
  return nativeBridgeMod
}

interface TiptapAgentState {
  kind: 'tiptap'
  editor: Editor
  deps: Awaited<ReturnType<typeof loadEditorDeps>>
  ydoc: YrsDocument
  awareness: YrsPresence
  connection: RoomConnection
  absPath: string
  diskBody: string | undefined
  watcher: fs.FSWatcher
  timer: NodeJS.Timeout | null
}

interface NativeAgentState {
  kind: 'rust'
  mod: NativeBridgeModule
  doc: NativeBridgeDoc
  awarenessClock: number
  connection: RoomConnection
  room: CollabRoom
  absPath: string
  diskBody: string | undefined
  watcher: fs.FSWatcher
  timer: NodeJS.Timeout | null
}

type AgentState = TiptapAgentState | NativeAgentState

const agents = new Map<string, AgentState>()

// ── happy-dom 전역 셧 ────────────────────────────────────────────────────────
// tiptap/ProseMirror는 전역 document·window를 직접 참조하므로 헤드리스로 돌리려면 DOM 셧이 필요하다.
// 첫 에이전트 방이 열릴 때 한 번만, 없는 전역만 채운다(Node가 이미 가진 navigator 등은 건드리지 않음).
let domPromise: Promise<void> | null = null
function ensureDom(): Promise<void> {
  if (!domPromise) domPromise = installDom()
  return domPromise
}
async function installDom(): Promise<void> {
  const { createCollabDom } = await import('./collab-dom.ts')
  const win = createCollabDom()
  // Browser-aware dependencies also expect self when window/document exist.
  const keys = ['window', 'self', 'document', 'DOMParser', 'Node', 'Element', 'HTMLElement', 'Text', 'DocumentFragment', 'getComputedStyle', 'MutationObserver'] as const
  const w = win as unknown as Record<string, unknown>
  for (const k of keys) {
    if (k in globalThis) continue // Node에 이미 있으면 덮지 않는다
    try {
      ;(globalThis as Record<string, unknown>)[k] = w[k]
    } catch {
      Object.defineProperty(globalThis, k, { value: w[k], configurable: true })
    }
  }
}

// ── 방 생명주기 ─────────────────────────────────────────────────────────────
function parseRoomKey(roomKey: string): { project: string; relPath: string } | null {
  roomKey = roomKey.slice(roomKey.lastIndexOf('\0') + 1)
  const idx = roomKey.indexOf(':')
  if (idx <= 0) return null
  return { project: roomKey.slice(0, idx), relPath: roomKey.slice(idx + 1) }
}

// tsconfig.node엔 DOM lib이 없다 — happy-dom 셧으로 런타임엔 존재하는 전역 document를 최소 타입으로 참조
const domGlobal = globalThis as unknown as { document: { createElement(tag: string): unknown } }

// DOM 셧 + tiptap 모듈 그래프를 한 번만 로드해 재사용한다. 이 로드가 ~170ms라서 서버가 뜬 뒤 첫 .md 방을
// 여는 사람이 그만큼을 혼자 물었다 — attachCollabAgents가 부팅 때 미리 부른다(warmEditorDeps).
let depsPromise: Promise<{
  Y: typeof import('ywasm')
  YrsDocument: typeof import('@mew/editor/yrs').YrsDocument
  Editor: typeof import('@tiptap/core').Editor
  createDocument: typeof import('@tiptap/core').createDocument
  yrsEditor: typeof import('@mew/editor/yrs-editor').yrsEditor
  serverEditorExtensions: typeof import('@mew/editor/server').serverEditorExtensions
}> | null = null
function loadEditorDeps() {
  if (!depsPromise) {
    depsPromise = (async () => {
      // happy-dom 셧을 깐 뒤에 로드해야 tiptap 초기화가 전역 DOM을 본다
      await ensureDom()
      const [Y, yrs, core, collaboration, editorPkg] = await Promise.all([
        import('ywasm'),
        import('@mew/editor/yrs'),
        import('@tiptap/core'),
        import('@mew/editor/yrs-editor'),
        import('@mew/editor/server'),
      ])
      return {
        Y,
        YrsDocument: yrs.YrsDocument,
        Editor: core.Editor,
        createDocument: core.createDocument,
        yrsEditor: collaboration.yrsEditor,
        serverEditorExtensions: editorPkg.serverEditorExtensions,
      }
    })().catch((err) => {
      // 실패를 캐시하면 이후 모든 방이 같은 에러를 물려받는다 — 다음 호출이 다시 시도하게 비운다
      depsPromise = null
      throw err
    })
  }
  return depsPromise
}

function createEditor(ydoc: YrsDocument, awareness: YrsPresence, deps: Awaited<ReturnType<typeof loadEditorDeps>>): Editor {
  const { Editor, yrsEditor, serverEditorExtensions } = deps

  awareness.setLocalState({ user: { name: 'agent', color: AGENT_COLOR } })
  return new Editor({
    element: domGlobal.document.createElement('div') as never,
    extensions: [
      ...serverEditorExtensions(),
      yrsEditor(ydoc, true),
    ],
    // 이 doc이 진실 원천 — Yrs 바인딩이 마운트 즉시 doc 내용으로 채운다. doc은 이 시점에 이미
    // 방과 동기화돼 있다(connect가 붙는 즉시 전체 상태를 받는다). content는 방이 빈 초기에만
    // 유효하지만 어차피 곧 sync로 덮이므로 빈 문자열로 둔다.
    content: '',
  })
}

// ── 방과의 프로토콜 대화 ────────────────────────────────────────────────────
// src/hooks/useCollab.ts(브라우저 클라이언트)의 수신·발신 처리와 같은 일을 한다. 전송만
// WebSocket이 아니라 인프로세스 채널이다.
const REMOTE_ORIGIN = Symbol('collab-agent-remote')

/** 브리지의 doc·awareness를 방에 붙인다. 방이 이미 닫혔으면 null. */
function joinRoom(room: CollabRoom, ydoc: YrsDocument, awareness: YrsPresence): RoomConnection | null {
  // 방은 connect() 안에서 곧바로 step1을 보낸다 — 그 시점엔 아직 connection 손잡이가 없으므로
  // 답장을 모아 두고 붙은 뒤에 흘려보낸다.
  let conn: RoomConnection | null = null
  const outbox: Uint8Array[] = []
  const send = (frame: Uint8Array) => {
    if (conn) conn.send(frame)
    else outbox.push(frame)
  }

  const connection = room.connect((frame) => {
    const message = decodeMessage(frame)
    if (!message) return
    if (message.channel === 'awareness') {
      awareness.receive(message.payload, REMOTE_ORIGIN)
      return
    }
    if (message.channel !== 'sync') return
    if (message.syncType === SYNC_STEP1) {
      send(encodeSyncStep2(ydoc.diff(message.payload)))
      return
    }
    ydoc.apply(message.payload)
  })
  if (!connection) return null
  conn = connection
  for (const frame of outbox) connection.send(frame)

  awareness.on(
    'update',
    ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      if (origin === REMOTE_ORIGIN || !added.concat(updated, removed).includes(awareness.clientID)) return
      const changed = added.concat(updated, removed)
      connection.send(encodeAwarenessFrame(awareness.encode(changed)))
    },
  )

  return connection
}

function scheduleReconcile(roomKey: string): void {
  const state = agents.get(roomKey)
  if (!state) return
  if (state.timer) clearTimeout(state.timer)
  state.timer = setTimeout(() => {
    state.timer = null
    reconcile(roomKey)
  }, DEBOUNCE_MS)
}

type MarkdownStorage = {
  getMarkdown(): string
  parser: { parse(markdown: string): string }
}

function joinRoomNative(room: CollabRoom, doc: NativeBridgeDoc): RoomConnection | null {
  let conn: RoomConnection | null = null
  const outbox: Uint8Array[] = []
  const send = (frame: Uint8Array) => {
    if (conn) conn.send(frame)
    else outbox.push(frame)
  }
  const connection = room.connect((frame) => {
    const message = decodeMessage(frame)
    if (!message || message.channel !== 'sync') return
    if (message.syncType === SYNC_STEP1) {
      send(encodeSyncStep2(new Uint8Array(doc.encodeStateAsUpdate(Buffer.from(message.payload)))))
      return
    }
    doc.applyUpdate(Buffer.from(message.payload))
  })
  if (!connection) return null
  conn = connection
  for (const frame of outbox) connection.send(frame)
  return connection
}

function publishNativeAwareness(state: NativeAgentState, active: boolean): void {
  state.awarenessClock += 1
  const payload = active ? JSON.stringify({ user: { name: 'agent', color: AGENT_COLOR } }) : 'null'
  const bytes = state.mod.encodeAgentAwareness(state.doc.clientId(), state.awarenessClock, payload)
  state.connection.send(encodeAwarenessFrame(new Uint8Array(bytes)))
}

function appendDiskBlocks(
  state: TiptapAgentState, markdown: MarkdownStorage, current: string, previousDiskBody: string | undefined, after: string,
): boolean {
  if (!current) return false
  // A coalesced watcher event may include an app save newer than the last read.
  const before = after.startsWith(current) ? current : previousDiskBody
  if (!before || !after.startsWith(before)) return false

  const { editor, deps } = state
  const parse = (body: string) => deps.createDocument(markdown.parser.parse(body), editor.schema)
  const previous = parse(before)
  const next = parse(after)
  // A byte suffix can extend the last paragraph, list or code block. Only append complete new blocks.
  if (next.childCount <= previous.childCount || !next.content.cut(0, previous.content.size).eq(previous.content)) return false

  const { doc, tr } = editor.state
  // Skip blocks the room already contains when its whole document matches the new prefix.
  const includesLivePrefix = doc.content.size >= previous.content.size
    && next.content.cut(0, doc.content.size).eq(doc.content)
  const start = includesLivePrefix ? doc.content.size : previous.content.size
  if (start < next.content.size) editor.view.dispatch(tr.insert(doc.content.size, next.content.cut(start)))
  return true
}

// 디스크 파일이 외부에서 바뀌었을 때 그 본문을 방에 주입한다 (앱 자신의 쓰기·본문 무변경은 건너뜀)
function reconcile(roomKey: string): void {
  const state = agents.get(roomKey)
  if (!state) return

  let content: string
  try {
    content = fs.readFileSync(state.absPath, 'utf-8')
  } catch {
    // 파일이 없거나(삭제/이동 중) 읽기 실패 — 방을 비우지 않는다. 다음 이벤트에서 따라잡는다.
    return
  }

  const { body } = splitFrontmatter(content)
  const previousDiskBody = state.diskBody
  state.diskBody = body
  // Duplicate watcher events and frontmatter-only edits can arrive while the room is ahead of disk.
  // Advance the disk baseline even when this event acknowledges an app save.
  if (consumeAppWrite(state.absPath, content) || body === previousDiskBody) return

  if (state.kind === 'rust') {
    const res = state.doc.reconcileMarkdown(body, previousDiskBody)
    if (!res.supported) {
      // Custom HTML / Mew extension node encountered: fall back lazily to the full Tiptap editor.
      void upgradeToTiptap(roomKey, state, body, previousDiskBody).catch((err) => {
        console.error('[mew] collabAgent Tiptap fallback failed:', err)
      })
      return
    }
    if (res.changed && res.update) {
      state.connection.send(encodeSyncUpdate(new Uint8Array(res.update)))
      publishNativeAwareness(state, true)
    }
    return
  }

  const { markdown } = state.editor.storage as unknown as { markdown: MarkdownStorage }
  const current = markdown.getMarkdown()
  if (body === current || body === current + '\n') return

  // setContent(문자열)은 tiptap-markdown이 마크다운으로 파싱한다. emitUpdate:false여도 Yrs 바인딩이
  // 트랜잭션을 가로채 room.doc에 반영하므로(클라이언트의 되돌리기 경로와 동일) 모든 클라이언트에 퍼진다.
  if (!appendDiskBlocks(state, markdown, current, previousDiskBody, body)) {
    state.editor.commands.setContent(body, { emitUpdate: false })
  }
  // agent 커서가 화면에 보이도록 문서 끝에 둔다 (Yrs 바인딩이 awareness로 퍼뜨림)
  state.editor.commands.setTextSelection(state.editor.state.doc.content.size)
}

async function upgradeToTiptap(roomKey: string, nativeState: NativeAgentState, pendingBody: string, previousDiskBody: string | undefined): Promise<void> {
  if (agents.get(roomKey) !== nativeState) return
  const deps = await loadEditorDeps()
  if (agents.get(roomKey) !== nativeState) return
  const ydoc = new deps.YrsDocument(deps.Y, (update) => connection?.send(encodeSyncUpdate(update)))
  const awareness = ydoc.awareness
  const connection = joinRoom(nativeState.room, ydoc, awareness)
  if (!connection) {
    ydoc.destroy()
    return
  }
  const editor = createEditor(ydoc, awareness, deps)
  publishNativeAwareness(nativeState, false)
  nativeState.connection.close()
  const upgraded: TiptapAgentState = {
    kind: 'tiptap',
    deps,
    editor,
    ydoc,
    awareness,
    connection,
    absPath: nativeState.absPath,
    diskBody: pendingBody,
    watcher: nativeState.watcher,
    timer: nativeState.timer,
  }
  agents.set(roomKey, upgraded)
  const { markdown } = editor.storage as unknown as { markdown: MarkdownStorage }
  const current = markdown.getMarkdown()
  if (pendingBody !== current && pendingBody !== current + '\n') {
    if (!appendDiskBlocks(upgraded, markdown, current, previousDiskBody, pendingBody)) {
      editor.commands.setContent(pendingBody, { emitUpdate: false })
    }
    editor.commands.setTextSelection(editor.state.doc.content.size)
  }
}

export function markdownRoomEdit(key: string, before: string, next: string): () => void {
  const state = agents.get(key)
  if (!state) throw new Error('CONFLICT: Markdown editor is synchronizing')
  const body = splitFrontmatter(before).body
  const edited = splitFrontmatter(next).body
  if (state.kind === 'rust') {
    const prepared = state.doc.prepareEdit(body, edited)
    if (prepared.conflict) throw new Error('CONFLICT: Markdown editor and disk differ; retry after saving')
    if (!prepared.supported || !prepared.ok) throw new Error('CONFLICT: Markdown editor is synchronizing')
    return () => {
      if (prepared.update) {
        state.doc.applyUpdate(prepared.update)
        state.connection.send(encodeSyncUpdate(new Uint8Array(prepared.update)))
        publishNativeAwareness(state, true)
      }
      state.diskBody = edited
    }
  }
  const storage = state.editor.storage as unknown as { markdown: { getMarkdown(): string } }
  // Serialization may omit the final file newline. Never discard pending editor changes.
  const current = storage.markdown.getMarkdown()
  if (body !== current && body !== current + '\n') throw new Error('CONFLICT: Markdown editor and disk differ; retry after saving')
  if (body === edited) return () => { state.diskBody = edited }
  // Prepare the actual update before touching disk; failed persistence cannot leak a room edit.
  const draft = new state.deps.YrsDocument(state.deps.Y)
  const awareness = draft.awareness
  let editor: Editor | undefined
  try {
    draft.apply(state.ydoc.diff())
    const baseline = draft.vector()
    editor = createEditor(draft, awareness, state.deps)
    if (!editor.commands.setContent(edited, { emitUpdate: false })) throw new Error('Invalid Markdown')
    const update = draft.diff(baseline)
    return () => {
      state.ydoc.apply(update, true)
      state.diskBody = edited
    }
  } finally {
    editor?.destroy()
    draft.destroy()
  }
}

async function onOpen(roomKey: string, room: CollabRoom): Promise<void> {
  if (agents.has(roomKey)) return
  const parsed = parseRoomKey(roomKey)
  // 마크다운 문서만 — 코드 파일 방(CodePane, Y.Text)은 스키마가 달라 이 브리지 대상이 아니다
  if (!parsed || !parsed.relPath.endsWith('.md')) return

  let absPath: string
  try {
    absPath = resolveProjectPath(parsed.project, parsed.relPath)
  } catch {
    return // 알 수 없는 프로젝트·경로 탈출 등 — 브리지를 붙이지 않는다
  }

  if (collabBridgeBackend() === 'rust') {
    const mod = loadNativeBridge()!
    const doc = new mod.MarkdownBridgeDoc()
    const connection = joinRoomNative(room, doc)
    if (!connection) return
    const dir = path.dirname(absPath)
    const base = path.basename(absPath)
    let watcher: fs.FSWatcher
    try {
      watcher = fs.watch(dir, (_event, filename) => {
        if (filename === null || filename === base) scheduleReconcile(roomKey)
      })
    } catch {
      connection.close()
      return
    }
    let diskBody: string | undefined
    try {
      diskBody = splitFrontmatter(fs.readFileSync(absPath, 'utf-8')).body
    } catch {
      // A missing or unreadable file can become available on the next watcher event.
    }
    const nativeState: NativeAgentState = {
      kind: 'rust',
      mod,
      doc,
      awarenessClock: 0,
      connection,
      room,
      absPath,
      diskBody,
      watcher,
      timer: null,
    }
    agents.set(roomKey, nativeState)
    publishNativeAwareness(nativeState, true)
    return
  }

  const deps = await loadEditorDeps()
  // 에디터보다 doc·awareness를 먼저 방에 붙인다 — 아래 에디터 로드를 기다리는 동안 도착한
  // 프레임이 doc에 쌓이고, Yrs 바인딩이 마운트 시점에 그 상태를 그대로 집어간다.
  const ydoc = new deps.YrsDocument(deps.Y, update => connection?.send(encodeSyncUpdate(update)))
  const awareness = ydoc.awareness
  const connection = joinRoom(room, ydoc, awareness)
  if (!connection) {
    ydoc.destroy()
    return
  }
  const abandon = () => {
    connection.close()
    ydoc.destroy()
  }

  let editor: Editor
  try {
    editor = createEditor(ydoc, awareness, deps)
  } catch (err) {
    abandon()
    throw err
  }
  // await하는 사이 방이 닫혔거나 중복 등록됐으면 이쪽을 버린다
  if (!connection.open || agents.has(roomKey)) {
    editor.destroy()
    abandon()
    return
  }

  // 파일이 있는 디렉터리를 감시한다 — temp+rename으로 저장하는 도구까지 잡기 위해 파일 자체가 아닌
  // 부모 디렉터리를 보고 파일명으로 거른다
  const dir = path.dirname(absPath)
  const base = path.basename(absPath)
  let watcher: fs.FSWatcher
  try {
    watcher = fs.watch(dir, (_event, filename) => {
      // filename이 null인 플랫폼도 있으니 그때는 일단 재검사한다
      if (filename === null || filename === base) scheduleReconcile(roomKey)
    })
  } catch {
    editor.destroy()
    abandon()
    return
  }
  let diskBody: string | undefined
  try {
    diskBody = splitFrontmatter(fs.readFileSync(absPath, 'utf-8')).body
  } catch {
    // A missing or unreadable file can become available on the next watcher event.
  }
  agents.set(roomKey, { kind: 'tiptap', deps, editor, ydoc, awareness, connection, absPath, diskBody, watcher, timer: null })
}

function onClose(roomKey: string): void {
  const state = agents.get(roomKey)
  if (!state) return
  agents.delete(roomKey)
  if (state.timer) clearTimeout(state.timer)
  state.watcher.close()
  if (state.kind === 'rust') {
    publishNativeAwareness(state, false)
    state.connection.close()
    return
  }
  // 에디터 → 방 연결 → 자체 상태 순으로 내린다. 연결을 먼저 끊으면 에디터 파괴 중에 나오는
  // 트랜잭션이 방에 전달되지 않고, 에이전트 커서도 남는다.
  state.editor.destroy()
  state.connection.close()
  state.ydoc.destroy()
}

// relay가 부르는 생명주기 훅 묶음 — 테스트가 방을 직접 만들어 onOpen/onClose를 호출할 수 있도록 반환한다
export interface CollabAgentBridge {
  onOpen(roomKey: string, room: CollabRoom): Promise<void>
  onClose(roomKey: string): void
}
let bridge: CollabAgentBridge | null = null

/** 협업 relay에 디스크→방 브리지를 붙인다 (serve.ts·plugin.ts에서 한 번 호출) */
export function attachCollabAgents(): CollabAgentBridge {
  if (bridge) return bridge
  bridge = { onOpen, onClose }
  // 부팅 때 미리 로드해 사용자의 첫 문서 열기에서 이 ~170ms를 뺀다. Rust 네이티브 브리지 선택 시엔
  // happy-dom/Tiptap을 로드하지 않는다.
  if (collabBridgeBackend() !== 'rust') {
    void loadEditorDeps().catch((err) => console.error('[mew] collabAgent 에디터 예열 실패:', err))
  }
  setRoomLifecycle({
    onOpen: (roomKey, room) => {
      void onOpen(roomKey, room).catch((err) => console.error('[mew] collabAgent onOpen 실패:', err))
    },
    onClose: (roomKey) => onClose(roomKey),
  })
  return bridge
}
