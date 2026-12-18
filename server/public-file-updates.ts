import { createHash } from 'node:crypto'
import fs from 'node:fs'
import type { PublicShareFile } from '../shared/public-share.ts'
import { documentDatabaseReferences } from './db/documentReferenceParser.ts'
import { databaseInvalidation } from './db/hub.ts'
import { textFileVersion } from './text-file.ts'

// Share one OS watcher across readers. A replacement invalidates the watched inode.
const watched = new Map<string, { watcher: fs.FSWatcher; listeners: Set<() => void> }>()

function observe(target: string, listener: () => void) {
  let entry = watched.get(target)
  if (!entry) {
    const listeners = new Set<() => void>()
    const watcher = fs.watch(target, { persistent: false })
    const changed = () => {
      watcher.close()
      watched.delete(target)
      for (const notify of listeners) notify()
    }
    watcher.once('change', changed)
    watcher.once('error', changed)
    entry = { watcher, listeners }
    watched.set(target, entry)
  }
  entry.listeners.add(listener)
  return () => {
    entry.listeners.delete(listener)
    if (!entry.listeners.size && watched.get(target) === entry) {
      entry.watcher.close()
      watched.delete(target)
    }
  }
}

/** Called inside the validated share scope. Only the file is safe to serialize. */
export function publicFileSnapshot<T extends PublicShareFile>(target: string, file: T, project?: string) {
  const rooms = project && /\.md$/i.test(target)
    ? [...new Set(documentDatabaseReferences(file.content).map(ref => ref.databaseId))].map(id => databaseInvalidation(project, id))
    : []
  if (rooms.length) file.databaseRevision = createHash('sha256').update(rooms.map(room => room.revision).join()).digest('base64url')

  return { file, wait: watchChanges(target, file.version.tag, rooms) }
}

// A pending read needs only the tag and subscriptions, even for a multi-megabyte file.
function watchChanges(target: string, tag: string | undefined, rooms: ReturnType<typeof databaseInvalidation>[]) {
  return (signal: AbortSignal) => {
    return new Promise<void>(resolve => {
      const cleanup: (() => void)[] = []
      let timer = setTimeout(finish, 12_000)
      function finish() {
        clearTimeout(timer)
        signal.removeEventListener('abort', finish)
        for (const stop of cleanup) stop()
        resolve()
      }
      let pending = false
      function changed() {
        if (pending) return
        pending = true
        clearTimeout(timer)
        // Coalesce write bursts, including truncation followed by the new contents.
        timer = setTimeout(finish, 60)
      }
      signal.addEventListener('abort', finish, { once: true })
      try {
        cleanup.push(observe(target, changed))
        for (const room of rooms) cleanup.push(room.subscribe(changed))
        if (textFileVersion(target, fs.statSync(target)).tag !== tag) changed()
      } catch {
        clearTimeout(timer)
        timer = setTimeout(finish, 1000)
      }
      if (signal.aborted) finish()
    })
  }
}
