// Opt-in, process-local counters. Only numeric totals and fixed keys leave this module.
import { isMainThread } from 'node:worker_threads'

function scanTotals() {
  return { scans: 0, reads: 0, resolveMs: 0, readMs: 0, matchMs: 0, yieldMs: 0 }
}

export type ScanTotals = ReturnType<typeof scanTotals>

function totals() {
  return {
    requests: 0, cancellations: 0,
    indexed: scanTotals(), fallback: scanTotals(),
    index: {
      added: 0, changed: 0, removed: 0, statMs: 0, lookupMs: 0, reads: 0, readMs: 0,
      queries: 0, queryMs: 0, writeMs: 0, queued: 0, queueMs: 0,
    },
    history: {
      requests: 0, added: 0, changed: 0, removed: 0,
      startupWaitMs: 0, dispatchMs: 0, queueMs: 0, workMs: 0, replyMs: 0,
    },
  }
}

export interface HistorySample {
  startupWaitMs: number
  dispatchMs: number
  queueMs: number
  workMs: number
  finished: number
  added: number
  changed: number
  removed: number
}

export const workload = process.env.MEW_WORKLOAD_PROFILE === '1' ? totals() : undefined

export function scanProfile(indexed: boolean, allowedFiles: number): ScanTotals | undefined {
  if (!workload || !allowedFiles) return
  return indexed ? workload.indexed : workload.fallback
}

// The History worker sends its deltas to the parent before it can idle out.
if (workload && isMainThread) {
  const started = performance.now()
  let previous = JSON.stringify(workload)
  const report = () => {
    const current = JSON.stringify(workload)
    if (current === previous) return
    previous = current
    console.log(JSON.stringify({ type: 'mew.workload', elapsedMs: performance.now() - started, ...workload }))
  }
  setInterval(report, 60_000).unref()
  process.once('exit', report)
}
