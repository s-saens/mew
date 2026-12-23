import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import * as Y from 'yjs'
import { WebSocket } from 'ws'
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness'
import type { HttpServer } from 'vite'

process.env.MEW_COLLAB_BRIDGE_RUST = '1'

const { WORKSPACE_ROOT } = await import('./paths.ts')
const { attachCollabWebSocket } = await import('./collab.ts')
const { attachCollabAgents, collabBridgeBackend } = await import('./collabAgent.ts')
const { editAgentText } = await import('./agent-text-edit.ts')
const { SYNC_STEP1, decodeMessage, encodeAwarenessFrame, encodeSyncStep2, encodeSyncUpdate } = await import('./syncCodec.ts')

const REMOTE = 'remote'
const withFm = (body: string) => `---\ntitle: "Rust Bridge"\n---\n\n${body}`
const fragText = (doc: Y.Doc) => doc.getXmlFragment('default').toString()

async function waitFor(label: string, ok: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (ok()) return
    await new Promise((r) => setTimeout(r, 25))
  }
  assert.fail(`Timeout: ${label}`)
}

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
  const agentSeen = () => {
    for (const state of awareness.getStates().values()) {
      const user = (state as { user?: { name?: string } } | null)?.user
      if (user?.name === 'agent') return true
    }
    return false
  }
  return { doc, awareness, ws, opened, agentSeen }
}

test('Rust collab bridge syncs GFM Markdown without loading happy-dom or Tiptap', async () => {
  assert.equal(collabBridgeBackend(), 'rust')
  assert.equal('document' in globalThis, false, 'happy-dom must not be loaded before opening a room')

  const project = `zrustbridge${process.pid}${Math.random().toString(36).slice(2, 6)}`
  const projectDir = path.join(WORKSPACE_ROOT, project)
  const absPath = path.join(projectDir, 'note.md')
  const roomKey = `${project}:note.md`

  fs.mkdirSync(projectDir, { recursive: true })
  fs.writeFileSync(absPath, withFm('# Title\n\nInitial paragraph\n'), 'utf-8')

  const server = http.createServer()
  attachCollabWebSocket(server as unknown as HttpServer)
  attachCollabAgents()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port

  const client = connectClient(port, roomKey)
  try {
    await client.opened
    await waitFor('agent awareness appears', client.agentSeen)

    fs.writeFileSync(absPath, withFm('# Title\n\n**Bold** and `code` 한글\n'), 'utf-8')
    await waitFor('external GFM edit arrives', () => fragText(client.doc).includes('Bold') && fragText(client.doc).includes('한글'))

    const auth = { role: 'owner' as const, email: 'owner@test.local', mustChangePassword: false }
    editAgentText(auth, `${project}/note.md`, '**Bold** and `code` 한글', 'Verified native edit')
    await waitFor('checked edit arrives', () => fragText(client.doc).includes('Verified native edit'))
    assert.throws(() => editAgentText(auth, `${project}/note.md`, '**Bold**', 'stale'), /CONFLICT/)

    // Verify happy-dom was NEVER loaded during the entire native Markdown lifecycle.
    assert.equal('document' in globalThis, false, 'happy-dom must remain unloaded for native GFM Markdown')
  } finally {
    client.ws.close()
    client.awareness.destroy()
    client.doc.destroy()
    await new Promise((r) => setTimeout(r, 100))
    await new Promise<void>((resolve) => server.close(() => resolve()))
    fs.rmSync(projectDir, { recursive: true, force: true })
  }
})
