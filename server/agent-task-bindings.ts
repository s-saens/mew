import path from 'node:path'
import { DATA_DIR, readJsonFile, writeFileAtomic } from './dataDir.ts'
import { AgentChoiceError, normalizeChoice } from './agentChoice.ts'
import { normalizeTaskBindings, type AgentTaskBindings } from '../shared/agent-task-bindings.ts'

const file = path.join(DATA_DIR, 'agent-task-bindings.json')
// 예전 연결은 에이전트셋 id를 저장했다. 남아 있는 셋 파일에서 조합만 옮겨 읽는다.
const legacyFile = path.join(DATA_DIR, 'agent-sets.json')

export function readTaskBindings(): AgentTaskBindings {
  const value = readJsonFile<Record<string, unknown>>(file) ?? {}
  const legacy = readJsonFile<unknown>(legacyFile)
  const sets = Array.isArray(legacy) ? legacy as { id?: unknown }[] : []
  const result: AgentTaskBindings = {}
  for (const [task, stored] of Object.entries(value)) {
    const choice = typeof stored === 'string' ? sets.find(set => set?.id === stored) : stored
    // 한 항목이 깨져도 나머지 연결은 살린다.
    try { Object.assign(result, normalizeTaskBindings({ [task]: choice ?? null }, normalizeChoice)) } catch { /* 미지정 */ }
  }
  return result
}
export function writeTaskBindings(input: unknown): AgentTaskBindings {
  try {
    const bindings = normalizeTaskBindings(input, normalizeChoice)
    writeFileAtomic(file, `${JSON.stringify(bindings, null, 2)}\n`)
    return bindings
  } catch { throw new AgentChoiceError('에이전트 작업 연결이 올바르지 않습니다') }
}
