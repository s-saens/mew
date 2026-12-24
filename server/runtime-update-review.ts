import { createHmac, randomBytes } from 'node:crypto'
import type { UpdateItem, UpdateProcessConfirmation } from '../shared/updates.ts'
import {
  discoverRuntimeUpdateProcesses, stopRuntimeUpdateProcesses, type RuntimeUpdateProcess,
} from './runtime-update-processes.ts'

type UpdateTarget = Pick<UpdateItem, 'category' | 'id' | 'label' | 'current' | 'latest'>
const signingKey = randomBytes(32)

export class RuntimeUpdateReviewRequired extends Error {
  readonly details: UpdateProcessConfirmation

  constructor(target: UpdateTarget | UpdateTarget[], account: string, processes: RuntimeUpdateProcess[]) {
    const targets = Array.isArray(target) ? target : [target]
    const label = targets.length === 1 ? `${targets[0].label} 실행 중입니다. 프로세스를 확인해 주세요.` : '실행 중인 에이전트 프로세스를 확인해 주세요.'
    super(label)
    const targetKey = targets.map(t => [t.id, t.current, t.latest]).toSorted((a, b) => String(a[0]).localeCompare(String(b[0])))
    const identities = processes.toSorted((a, b) => a.pid - b.pid).map(p => [p.pid, p.identity])
    const confirmation = createHmac('sha256', signingKey)
      .update(JSON.stringify([account, targetKey, identities])).digest('hex')
    this.details = {
      error: this.message, code: 'runtime_processes_running', confirmation,
      processes: processes.map(({ pid, label }) => ({ pid, label })),
    }
  }
}

async function discoverByRuntime(
  runtimes: string[],
  discover: typeof discoverRuntimeUpdateProcesses,
): Promise<{ byRuntime: Map<string, RuntimeUpdateProcess[]>; unique: RuntimeUpdateProcess[] }> {
  const entries = await Promise.all(runtimes.map(async runtime => [runtime, await discover(runtime)] as const))
  const byRuntime = new Map<string, RuntimeUpdateProcess[]>()
  const uniqueByPid = new Map<number, RuntimeUpdateProcess>()
  for (const [runtime, processes] of entries) {
    if (processes.length) byRuntime.set(runtime, processes)
    for (const proc of processes) {
      if (!uniqueByPid.has(proc.pid)) uniqueByPid.set(proc.pid, proc)
    }
  }
  return { byRuntime, unique: [...uniqueByPid.values()] }
}

export async function prepareRuntimeUpdates(
  targets: UpdateTarget[],
  account: string,
  confirmation: unknown,
  discover = discoverRuntimeUpdateProcesses,
  stop = stopRuntimeUpdateProcesses,
): Promise<void> {
  const agents = targets.filter(target => target.category === 'agent')
  if (!agents.length) return
  const runtimes = [...new Set(agents.map(target => target.id.split(':')[1]))]
  const found = await discoverByRuntime(runtimes, discover)
  if (!found.unique.length) return
  const review = new RuntimeUpdateReviewRequired(agents, account, found.unique)
  if (confirmation !== review.details.confirmation) throw review
  await Promise.all([...found.byRuntime.entries()].map(([runtime, processes]) => stop(runtime, processes)))
  const remaining = await discoverByRuntime(runtimes, discover)
  if (remaining.unique.length) throw new RuntimeUpdateReviewRequired(agents, account, remaining.unique)
}

export async function prepareRuntimeUpdate(
  target: UpdateTarget,
  account: string,
  confirmation: unknown,
  discover = discoverRuntimeUpdateProcesses,
  stop = stopRuntimeUpdateProcesses,
): Promise<void> {
  return prepareRuntimeUpdates([target], account, confirmation, discover, stop)
}
