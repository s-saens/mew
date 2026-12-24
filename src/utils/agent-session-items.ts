import type { Item } from './agentFold.ts'

/** Latest conversation per session. Cards subscribe here so streaming never re-renders the whole panel. */
export function createSessionItems() {
  const values = new Map<string, Item[]>()
  const listeners = new Set<() => void>()
  const changed = () => { for (const listener of listeners) listener() }
  return {
    get: (id: string) => values.get(id),
    set(id: string, items: Item[]) { if (values.get(id) !== items) { values.set(id, items); changed() } },
    /** Drop sessions that no longer exist. */
    keep(ids: ReadonlySet<string>) {
      const removed = [...values.keys()].filter(id => !ids.has(id))
      for (const id of removed) values.delete(id)
      if (removed.length) changed()
    },
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
}
export type SessionItems = ReturnType<typeof createSessionItems>
