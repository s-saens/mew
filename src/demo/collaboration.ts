import * as Y from 'ywasm'
import { YrsDocument, type YrsPresence } from '@mew/editor/yrs'
import { sourceEdit } from '../utils/yrs-replica.ts'
import type { Editor } from '@tiptap/core'
import { splitFrontmatter } from '@mew/editor/frontmatter'
import { isMemoProject, isMemoRoom } from '../../shared/shared-memo.ts'
import type { CollaborationProvider, CollaborationSession } from '../runtime/app-runtime.ts'
import { identityColor } from '../utils/collabColor.ts'
import type { DemoWorkspaceStore } from './workspace-store.ts'

type Room = {
  ydoc: YrsDocument
  awareness: YrsPresence
  path: string
  content: string
  ready: boolean
  closed: boolean
  editor?: Editor
  listeners: Set<(session: CollaborationSession) => void>
}

export function createDemoCollaboration(store: DemoWorkspaceStore): CollaborationProvider {
  const rooms = new Map<string, Room>()
  let closed = false
  const state = (room: Room): CollaborationSession => ({ ydoc: room.ydoc, awareness: room.awareness, synced: room.ready, connected: room.ready && !room.closed })
  const notify = (room: Room) => { for (const listener of room.listeners) listener(state(room)) }

  function applyFile(room: Room): void {
    if (room.closed || !room.ready || isMemoRoom(room.path)) return
    let content: string
    try { content = store.readFile(`${store.workspacePath}/${room.path}`).content } catch { return }
    if (content === room.content) return
    room.content = content
    const text = room.ydoc.getText('content')
    const { from, to, insert } = sourceEdit(text.toString(undefined), content)
    room.ydoc.edit(room, txn => {
      if (to > from) text.delete(from, to - from, txn)
      if (insert) text.insert(from, insert, undefined, txn)
    }, false)
    text.free()
    if (room.editor) {
      const body = splitFrontmatter(content).body
      const storage = room.editor.storage as unknown as { markdown: { getMarkdown(): string } }
      if (body !== storage.markdown.getMarkdown()) room.editor.commands.setContent(body, { emitUpdate: false })
    }
  }

  async function prepare(room: Room): Promise<void> {
    const isMemo = isMemoRoom(room.path)
    if (!isMemo && !store.isFileLoaded(`${store.workspacePath}/${room.path}`)) await store.loadFile(`${store.workspacePath}/${room.path}`)
    if (room.path.endsWith('.md')) {
      const [{ Editor: TiptapEditor }, { yrsEditor }, { serverEditorExtensions }] = await Promise.all([
        import('@tiptap/core'), import('@mew/editor/yrs-editor'), import('@mew/editor/server'),
      ])
      if (closed || room.closed) return
      room.editor = new TiptapEditor({
        element: document.createElement('div'),
        extensions: [...serverEditorExtensions(), yrsEditor(room.ydoc)],
        content: '',
      })
    }
    if (closed || room.closed) return
    room.ready = true
    if (!isMemo) applyFile(room)
    notify(room)
  }

  const unsubscribe = store.subscribe(event => {
    if (event.type !== 'files' && event.type !== 'reset') return
    for (const room of rooms.values()) {
      if (!event.path || event.path === room.path) applyFile(room)
    }
  })

  return {
    open(identity, onState) {
      if (closed) throw new Error('데모 작업 공간이 닫혔습니다.')
      const key = isMemoProject(identity.project) ? `${identity.project}:${identity.path}` : store.canonicalFilePath(identity.path, identity.project, identity.workspacePath)
      let room = rooms.get(key)
      if (!room) {
        const ydoc = new YrsDocument(Y)
        room = { ydoc, awareness: ydoc.awareness, path: key, content: '', ready: false, closed: false, listeners: new Set() }
        rooms.set(key, room)
        const pendingRoom = room
        void prepare(pendingRoom).catch(error => {
          if (pendingRoom.closed || closed) return
          console.error('Demo document could not be initialized.', error)
        })
      }
      const activeRoom = room
      const name = identity.authEmail?.split('@')[0] ?? 'visitor'
      activeRoom.awareness.setLocalStateField('user', { name, color: identityColor(identity.authEmail ?? 'visitor@example.test') })
      activeRoom.listeners.add(onState)
      onState(state(activeRoom))
      return { close() { activeRoom.listeners.delete(onState); if (!activeRoom.listeners.size) activeRoom.awareness.setLocalState(null) } }
    },
    close() {
      if (closed) return
      closed = true
      unsubscribe()
      for (const room of rooms.values()) {
        room.closed = true
        room.editor?.destroy()
        room.ydoc.destroy()
        room.listeners.clear()
      }
      rooms.clear()
    },
  }
}
