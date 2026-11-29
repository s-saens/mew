import { createHmac, randomBytes } from 'node:crypto'
import type { UpdateItem, UpdateProcessConfirmation } from '../shared/updates.ts'
import {
  discoverRuntimeUpdateProcesses, stopRuntimeUpdateProcesses, type RuntimeUpdateProcess,
} from './runtime-update-processes.ts'

type UpdateTarget = Pick<UpdateItem, 'category' | 'id' | 'label' | 'current' | 'latest'>
const signingKey = randomBytes(32)

export class RuntimeUpdateReviewRequired extends Error {
  readonly details: UpdateProcessConfirmation

  constructor(target: UpdateTarget, account: string, processes: RuntimeUpdateProcess[]) {
    super(`${target.label} 실행 중입니다. 프로세스를 확인해 주세요.`)
    const identities = processes.toSorted((a, b) => a.pid - b.pid).map(p => [p.pid, p.identity])
    const confirmation = createHmac('sha256', signingKey)
      .update(JSON.stringify([account, target.id, target.current, target.latest, identities])).digest('hex')
    this.details = {
      error: this.message, code: 'runtime_processes_running', confirmation,
      processes: processes.map(({ pid, label }) => ({ pid, label })),
    }
  }
}

export async function prepareRuntimeUpdate(
  target: UpdateTarget,
  account: string,
  confirmation: unknown,
  discover = discoverRuntimeUpdateProcesses,
  stop = stopRuntimeUpdateProcesses,
): Promise<void> {
  if (target.category !== 'agent') return
  const runtime = target.id.split(':')[1]
  const processes = await discover(runtime)
  if (!processes.length) return
  const review = new RuntimeUpdateReviewRequired(target, account, processes)
  if (confirmation !== review.details.confirmation) throw review
  await stop(runtime, processes)
  const remaining = await discover(runtime)
  if (remaining.length) throw new RuntimeUpdateReviewRequired(target, account, remaining)
}
