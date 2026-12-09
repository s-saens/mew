import type { AntigravityInstructionsState } from '../../shared/antigravity-instructions.ts'

export function createAntigravityInstructionsSync(initial: boolean | undefined, options: {
  read: () => Promise<AntigravityInstructionsState | null>
  write: (value: AntigravityInstructionsState, initialize: boolean) => Promise<AntigravityInstructionsState>
  apply: (value: boolean | undefined, settled: boolean) => void
  onError: (error: unknown) => void
}) {
  let value = initial, version = 0, dirty = false, requested = false, running = false, disposed = false
  const apply = (next: boolean | undefined, settled: boolean) => {
    value = next
    options.apply(next, settled)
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
            const saved = await options.write({ disableMewInstructions: value }, false)
            if (disposed) return
            if (version === revision) {
              dirty = false
              apply(saved.disableMewInstructions, true)
            }
            // Reconcile updates committed on another device while this save was in flight.
            requested = true
          } else {
            let saved = await options.read()
            if (disposed) return
            if (version !== revision) { requested = true; continue }
            if (saved === null && value !== undefined) {
              saved = await options.write({ disableMewInstructions: value }, true)
            }
            if (!disposed && version === revision && !requested) {
              apply(saved ? saved.disableMewInstructions : undefined, true)
            }
          }
        } catch (error) {
          if (!disposed) options.onError(error)
          // Keep unsaved explicit choices for the next reconnect, focus, or explicit save.
          requested = false
        }
      }
    } finally {
      running = false
    }
  }

  return {
    refresh() { requested = true; void run() },
    save(disable: boolean) {
      if (disposed) return
      version++
      dirty = true
      apply(disable, true)
      requested = true
      void run()
    },
    dispose() { disposed = true },
  }
}
