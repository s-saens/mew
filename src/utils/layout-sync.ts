export type AccountStateSyncOptions<T> = {
  read: () => Promise<T | null>
  write: (value: T, initialize: boolean) => Promise<T>
  apply: (value: T) => void
  onError?: (error: unknown) => void
  equals?: (a: T | undefined, b: T) => boolean
}

/**
 * Serializes reads and writes for an account-level preference stored in user-ui-state.json.
 * Local cached values migrate once via initialize=true only when the server has no record yet.
 */
export function createAccountStateSync<T>(initial: T | undefined, options: AccountStateSyncOptions<T>) {
  let value = initial
  let version = 0
  let dirty = false
  let requested = false
  let running = false
  let disposed = false
  const equals = options.equals ?? ((a: T | undefined, b: T) => JSON.stringify(a) === JSON.stringify(b))

  const apply = (next: T) => {
    const changed = value === undefined || !equals(value, next)
    value = next
    if (changed) options.apply(next)
  }

  async function run() {
    if (running || disposed) return
    running = true
    try {
      while (requested && !disposed) {
        requested = false
        const revision = version
        try {
          if (dirty && value !== undefined) {
            const saved = await options.write(value, false)
            if (disposed) return
            if (version === revision) {
              dirty = false
              apply(saved)
            }
            // Reconcile concurrent updates committed on another device while this save was in flight.
            requested = true
          } else {
            let saved = await options.read()
            if (disposed) return
            if (version !== revision) { requested = true; continue }
            if (saved === null && value !== undefined) {
              saved = await options.write(value, true)
            }
            if (!disposed && version === revision && !requested && saved !== null) {
              apply(saved)
            }
          }
        } catch (error) {
          if (!disposed) options.onError?.(error)
          // Preserve unsaved local edits for retry on the next refresh, focus, reconnect, or save.
          requested = false
        }
      }
    } finally {
      running = false
    }
  }

  return {
    refresh() {
      if (disposed) return
      requested = true
      void run()
    },
    save(next: T) {
      if (disposed) return
      version++
      dirty = true
      value = next
      requested = true
      void run()
    },
    dispose() {
      disposed = true
    },
  }
}
