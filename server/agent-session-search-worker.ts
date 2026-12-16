import { parentPort } from 'node:worker_threads'
import { workload, type HistorySample } from './workload-profile.ts'
import { runWithAgentAccount } from './agent-account-settings.ts'
import { searchAgentTranscripts } from './agentTranscript.ts'
import { searchRuntimeHistory } from './agent-runtime-history-search.ts'
import { mergeSessionSearchResults } from '../shared/agent-session-search.ts'

const port = parentPort!
const ready = workload ? performance.now() : 0
let pending = Promise.resolve()
port.on('message', (request: { id: number; runtime: string; cwd: string; query: string; localOnly?: boolean; sent?: number; account: string | null }) => {
  const received = workload ? performance.now() : 0
  pending = pending.then(async () => {
    const started = workload ? performance.now() : 0
    const before = workload && { ...workload.history }
    const sources = await runWithAgentAccount(request.account, () => Promise.allSettled([
      Promise.resolve().then(() => searchAgentTranscripts(request.cwd, request.query)),
      request.query && !request.localOnly
        ? searchRuntimeHistory(request.runtime, request.cwd, request.query).then(sessions => sessions.map(session => ({ ...session, runtime: request.runtime })))
        : Promise.resolve([]),
    ]))
    const result = {
      sessions: mergeSessionSearchResults(sources.flatMap(source => source.status === 'fulfilled' ? source.value : []), request.query),
      ...(sources.some(source => source.status === 'rejected') ? { error: '일부 대화를 검색하지 못했습니다' } : {}),
    }
    let sample: HistorySample | undefined
    if (workload && before && request.sent !== undefined) {
      // Both threads use the same process-relative clock. A burst can arrive during imports.
      const finished = performance.now()
      sample = {
        startupWaitMs: Math.max(0, ready - request.sent),
        dispatchMs: received - Math.max(ready, request.sent),
        queueMs: started - received,
        workMs: finished - started,
        finished,
        added: workload.history.added - before.added,
        changed: workload.history.changed - before.changed,
        removed: workload.history.removed - before.removed,
      }
    }
    port.postMessage({ id: request.id, result, sample })
  }).catch(() => port.postMessage({ id: request.id, result: { sessions: [], error: '대화 검색에 실패했습니다' } }))
})
