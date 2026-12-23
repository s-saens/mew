// 디스크→방 브리지 e2e: 외부(AI) 디스크 편집이 협업 방에 'agent' 협업자로 주입되고, 앱 자신의
// 자동저장(메아리)은 주입되지 않는지 확인한다.
//
// 브리지가 방의 doc을 붙들지 않고 프로토콜로만 말하게 된 뒤(ADR 0035)로는 가짜 방으로 검증할 수
// 없다 — 실제 WebSocket 서버 + 실제 클라이언트를 세워 collab.ts·syncCodec·roomDoc·브리지를 한
// 줄로 태운다. `MEW_COLLAB_RUST=1`로 돌리면 Rust 백엔드가 같은 검증을 받는다.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import * as Y from 'yjs'
import { WebSocket } from 'ws'
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness'
import type { HttpServer } from 'vite'
import { WORKSPACE_ROOT } from './paths.ts'
import { attachCollabWebSocket } from './collab.ts'
import { attachCollabAgents } from './collabAgent.ts'
import { editAgentText } from './agent-text-edit.ts'
import { noteAppWrite } from './appWrites.ts'
import { SYNC_STEP1, decodeMessage, encodeAwarenessFrame, encodeSyncStep2, encodeSyncUpdate } from './syncCodec.ts'

const REMOTE = 'remote'
const withFm = (body: string) => `---\ntitle: "T"\n---\n\n${body}`
const fragText = (doc: Y.Doc) => doc.getXmlFragment('default').toString()

/** 조건이 참이 될 때까지 기다린다 — 에디터 모듈 로드·fs.watch·디바운스가 겹쳐 고정 sleep은 불안정하다 */
async function waitFor(label: string, ok: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (ok()) return
    await new Promise((r) => setTimeout(r, 25))
  }
  assert.fail(`시간 초과: ${label}`)
}

/** 브라우저 클라이언트(src/hooks/useCollab.ts)와 같은 일을 하는 최소 협업 클라이언트 */
function connectClient(port: number, roomKey: string) {
  const doc = new Y.Doc()
  const awareness = new Awareness(doc)
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/collab?room=${encodeURIComponent(roomKey)}`)

  ws.on('message', (raw: Buffer) => {
    const message = decodeMessage(new Uint8Array(raw))
    if (!message) return
    if (message.channel === 'awareness') {
      applyAwarenessUpdate(awareness, message.payload, REMOTE)
      return
    }
    if (message.channel !== 'sync') return
    if (message.syncType === SYNC_STEP1) {
      ws.send(encodeSyncStep2(Y.encodeStateAsUpdate(doc, message.payload)))
      return
    }
    Y.applyUpdate(doc, message.payload, REMOTE)
  })

  doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin === REMOTE || ws.readyState !== WebSocket.OPEN) return
    ws.send(encodeSyncUpdate(update))
  })
  awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    if (origin === REMOTE || ws.readyState !== WebSocket.OPEN) return
    ws.send(encodeAwarenessFrame(encodeAwarenessUpdate(awareness, added.concat(updated, removed))))
  })

  const opened = new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve())
    ws.once('error', reject)
  })

  /** 방에 보이는 'agent' 협업자 (원격 awareness 상태로 들어온다) */
  const agentSeen = () => {
    for (const state of awareness.getStates().values()) {
      const user = (state as { user?: { name?: string } } | null)?.user
      if (user?.name === 'agent') return true
    }
    return false
  }

  return { doc, awareness, ws, opened, agentSeen }
}

test('the disk bridge relays external body edits and preserves newer room text on repeated autosave events', async () => {
  const project = `ztest${process.pid}${Math.random().toString(36).slice(2, 6)}`
  const projectDir = path.join(WORKSPACE_ROOT, project)
  const absPath = path.join(projectDir, 'doc.md')
  const roomKey = `${project}:doc.md`

  fs.mkdirSync(projectDir, { recursive: true })
  fs.writeFileSync(absPath, withFm('시작 본문\n'), 'utf-8')

  const server = http.createServer()
  attachCollabWebSocket(server as unknown as HttpServer)
  attachCollabAgents()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port

  const client = connectClient(port, roomKey)
  try {
    await client.opened
    // 방이 열리면 브리지가 붙어 자기 커서를 올린다
    await waitFor("awareness에 'agent'가 뜬다", client.agentSeen)

    // ── 외부(AI) 편집 → 방에 주입 ──
    fs.writeFileSync(absPath, withFm('AI가 고친 한 줄\n'), 'utf-8')
    await waitFor('외부 편집이 클라이언트 doc까지 도달한다', () => fragText(client.doc).includes('AI가 고친 한 줄'))

    const auth = { role: 'owner' as const, email: 'owner@test.local', mustChangePassword: false }
    const edit = (before: string, next: string) => editAgentText(auth, project + '/doc.md', before, next)
    edit('AI가 고친 한 줄', 'Checked edit')
    await waitFor('the checked edit reaches the browser', () => fragText(client.doc).includes('Checked edit'))
    assert.equal(fs.readFileSync(absPath, 'utf8'), withFm('Checked edit\n'))
    assert.throws(() => edit('AI가 고친 한 줄', 'stale'), /CONFLICT/)

    // ── 앱 자동저장(메아리) → 무시 ──
    const echo = withFm('A newer autosave\n')
    const paragraph = client.doc.getXmlFragment('default').get(0) as Y.XmlElement
    const text = paragraph.get(0) as Y.XmlText
    client.doc.transact(() => {
      text.delete(0, text.length)
      text.insert(0, 'A newer autosave')
      const fragment = client.doc.getXmlFragment('default')
      for (const line of ['Unsaved first line', 'Unsaved second line']) {
        const nextParagraph = new Y.XmlElement('paragraph')
        const nextText = new Y.XmlText()
        nextText.insert(0, line)
        nextParagraph.insert(0, [nextText])
        fragment.push([nextParagraph])
      }
    })
    const unsaved = fragText(client.doc)
    noteAppWrite(absPath, echo) // 앱이 쓴 것으로 먼저 기록
    fs.writeFileSync(absPath, echo, 'utf-8')
    await new Promise((r) => setTimeout(r, 600)) // 주입될 시간을 충분히 준 뒤에 없음을 확인
    assert.equal(fragText(client.doc), unsaved)

    // A later watcher event can report the same autosave after the ledger entry was consumed.
    const now = new Date()
    fs.utimesSync(absPath, now, now)
    await new Promise((r) => setTimeout(r, 600))
    assert.equal(fragText(client.doc), unsaved)

    // An external edit to properties keeps the same disk body while the room is ahead.
    fs.writeFileSync(absPath, echo.replace('title: "T"', 'title: "Updated"'), 'utf-8')
    await new Promise((r) => setTimeout(r, 600))
    assert.equal(fragText(client.doc), unsaved)

    fs.writeFileSync(absPath, withFm('A new external body\n'), 'utf-8')
    await waitFor('a new external body reaches the room', () => fragText(client.doc).includes('A new external body'))

    if (!('document' in globalThis)) {
      const { createCollabDom } = await import('./collab-dom.ts')
      const win = createCollabDom() as unknown as Record<string, unknown>
      for (const k of ['window', 'self', 'document', 'DOMParser', 'Node', 'Element', 'HTMLElement', 'Text', 'DocumentFragment', 'getComputedStyle', 'MutationObserver'] as const) {
        if (!(k in globalThis)) Object.defineProperty(globalThis, k, { value: win[k], configurable: true })
      }
    }
    const { Editor } = await import('@tiptap/core')
    const { Collaboration } = await import('@tiptap/extension-collaboration')
    const { serverEditorExtensions } = await import('@mew/editor/server')
    const dom = globalThis as unknown as { document: { createElement(tag: string): never } }
    const editor = new Editor({
      element: dom.document.createElement('div'),
      extensions: [...serverEditorExtensions(), Collaboration.configure({ document: client.doc, field: 'default' })],
    })
    try {
      editor.commands.setTextSelection(editor.state.doc.firstChild!.nodeSize - 1)
      editor.commands.splitBlock()
      editor.commands.insertContent('Typing here')
      const position = editor.state.selection.from

      for (const appended of ['Agent first paragraph', 'Agent second paragraph']) {
        fs.appendFileSync(absPath, '\n' + appended + '\n', 'utf-8')
        await waitFor(appended, () => editor.state.doc.textContent.includes(appended))
        assert.equal(editor.state.selection.from, position, 'the local caret stays in the unsaved paragraph')
        assert.equal(editor.state.selection.$from.parent.textContent, 'Typing here')
      }
      editor.commands.insertContent(' still')
      assert.equal(editor.state.doc.child(1).textContent, 'Typing here still')
      assert.equal(editor.state.doc.child(2).textContent, 'Agent first paragraph')
      assert.equal(editor.state.doc.child(3).textContent, 'Agent second paragraph')

      const { markdown } = editor.storage as unknown as { markdown: { getMarkdown(): string } }
      const saved = withFm(markdown.getMarkdown() + '\n')
      noteAppWrite(absPath, saved)
      fs.writeFileSync(absPath, saved)
      fs.appendFileSync(absPath, '\nAgent after autosave\n', 'utf-8')
      await waitFor('external append following a coalesced app save', () => editor.state.doc.textContent.includes('Agent after autosave'))
      assert.equal(editor.state.selection.$from.parent.textContent, 'Typing here still')
      assert.equal(editor.state.doc.child(4).textContent, 'Agent after autosave')
    } finally {
      editor.destroy()
    }

    const code = path.join(projectDir, 'code.ts')
    fs.writeFileSync(code, 'alpha beta')
    const codeClient = connectClient(port, project + ':code.ts')
    try {
      await codeClient.opened
      const source = codeClient.doc.getText('content')
      source.insert(0, 'alpha beta')
      await waitFor('code room is seeded', () => {
        try { editAgentText(auth, project + '/code.ts', 'alpha', 'first'); return true }
        catch (error) { if (String(error).includes('synchronizing')) return false; throw error }
      })
      await waitFor('targeted code update', () => source.toString() === 'first beta')
      assert.equal(fs.readFileSync(code, 'utf8'), 'first beta')
    } finally {
      codeClient.ws.close()
      codeClient.awareness.destroy()
      codeClient.doc.destroy()
    }
  } finally {
    client.ws.close()
    client.awareness.destroy()
    client.doc.destroy()
    // 마지막 실제 접속자가 나가면 방이 닫히고 브리지도 떨어진다 — 소켓 종료가 서버에 닿을 틈을 준다
    await new Promise((r) => setTimeout(r, 100))
    await new Promise<void>((resolve) => server.close(() => resolve()))
    fs.rmSync(projectDir, { recursive: true, force: true })
  }
})
