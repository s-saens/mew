import { afterFirstPaint } from './fileOpenPerformance'

// ponytail: fixed delay after first paint; switch to requestIdleCallback once Safari ships it by default.
const STARTUP_SETTLE_MS = 1000

/** Run optional warm-up work after the workspace's first paint has had time to settle. */
export function afterIdleStartup(task: () => void): () => void {
  let timer: number | undefined
  const cancel = afterFirstPaint(() => { timer = window.setTimeout(task, STARTUP_SETTLE_MS) })
  return () => { cancel(); window.clearTimeout(timer) }
}
