// Undo/redo for database edits. Each step pairs a server-side inverse with its replay; steps run one at a
// time so a fast repeat of Ctrl+Z cannot race the previous request.
export type DatabaseHistoryStep = { undo: () => Promise<unknown>; redo: () => Promise<unknown> }

const LIMIT = 100

export function createDatabaseHistory() {
  const past: DatabaseHistoryStep[] = []
  let future: DatabaseHistoryStep[] = []
  let queue: Promise<unknown> = Promise.resolve()
  const run = (from: DatabaseHistoryStep[], to: DatabaseHistoryStep[], direction: 'undo' | 'redo') => {
    const next = queue.then(async () => {
      const step = from.pop()
      if (!step) return false
      // A failed step is dropped: its target changed underneath, so replaying it later would be wrong.
      await step[direction]()
      to.push(step)
      return true
    })
    queue = next.catch(() => {})
    return next
  }
  return {
    /** A new edit starts a new branch: anything undone before it can no longer be redone. */
    record(step: DatabaseHistoryStep) {
      past.push(step)
      if (past.length > LIMIT) past.shift()
      future = []
    },
    undo: () => run(past, future, 'undo'),
    redo: () => run(future, past, 'redo'),
  }
}
