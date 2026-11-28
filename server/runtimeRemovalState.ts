import path from 'node:path'
import { DATA_DIR, readJsonRecord, writeFileAtomic } from './dataDir.ts'
import type { RuntimeRemoval } from '../shared/agent-runtime-status.ts'

// Supervisors, scheduled jobs and the HTTP server share installation-wide availability.
const file = path.join(DATA_DIR, 'removed-agent-runtimes.json')

export function runtimeRemovals(): Record<string, RuntimeRemoval> {
  return readJsonRecord<RuntimeRemoval>(file) ?? {}
}

export function setRuntimeRemoval(id: string, removal?: RuntimeRemoval): void {
  const all = runtimeRemovals()
  if (all[id] === removal) return
  if (removal) all[id] = removal
  else delete all[id]
  writeFileAtomic(file, JSON.stringify(all))
}

export const removedRuntimeMessage = 'Mew에서 제거한 런타임입니다. 런타임 설정에서 다시 설치하세요.'

export function assertRuntimeEnabled(id: string): void {
  if (Object.hasOwn(runtimeRemovals(), id)) throw new Error(removedRuntimeMessage)
}
