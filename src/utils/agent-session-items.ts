import type { Item } from './agentFold.ts'

/** Latest value per session. Cards subscribe here so streaming never re-renders the whole panel. */
export function createSessionStore<T>() {
  const values = new Map<string, T>()
  const listeners = new Set<() => void>()
  const changed = () => { for (const listener of listeners) listener() }
  return {
    get: (id: string) => values.get(id),
    set(id: string, value: T) { if (values.get(id) !== value) { values.set(id, value); changed() } },
    /** Drop sessions that no longer exist. */
    keep(ids: ReadonlySet<string>) {
      const removed = [...values.keys()].filter(id => !ids.has(id))
      for (const id of removed) values.delete(id)
      if (removed.length) changed()
    },
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
}
export type SessionStore<T> = ReturnType<typeof createSessionStore<T>>
export type SessionItems = SessionStore<Item[]>
