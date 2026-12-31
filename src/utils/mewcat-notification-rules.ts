import type { MewUpdateStatus } from '../api/client.ts'
import type { NoticeKind, NoticeLevel, NoticeTarget } from '../../shared/notifications.ts'
import { createAgentNoticeTracker } from '../../shared/agent-notification-rules.ts'

export type { NoticeKind, NoticeLevel, NoticeTarget }
export { createAgentNoticeTracker }

export interface NoticeInput {
  key: string
  kind: NoticeKind
  level: NoticeLevel
  source: string
  summary?: string
  serverId?: string
  updateVersions?: string[]
  target?: NoticeTarget
}

export function mewUpdateNoticeVersion(
  status: Pick<MewUpdateStatus, 'available' | 'installChannel' | 'latestVersion' | 'remoteHash'>,
): string | null {
  if (!status.available) return null
  if (status.installChannel && status.installChannel !== 'git' && status.latestVersion) {
    return `mew:${status.installChannel}:${status.latestVersion}`
  }
  return status.remoteHash ? `mew:${status.remoteHash}` : null
}

export interface ResourceSample {
  cpu: { usage: number | null; temperature: number | null }
  memory: { total: number; available: number }
  gpus: { memoryUsedMb: number | null; memoryTotalMb: number | null; temperature: number | null }[]
}

/** Three consecutive 15s samples; recovery hysteresis prevents repeat alarms near a threshold. */
export function createResourceNoticeTracker() {
  const state = new Map<string, { count: number; raised: boolean }>()
  return (sample: ResourceSample | null): NoticeInput[] => {
    if (!sample) {
      for (const entry of state.values()) entry.count = 0
      return []
    }
    const percent = (used: number | null, total: number | null) => used !== null && total !== null && total > 0 ? used / total * 100 : null
    const values: [NoticeKind, number | null, number, number][] = [
      ['cpu', sample.cpu.usage, 90, 75],
      ['memory', percent(sample.memory.total - sample.memory.available, sample.memory.total), 90, 80],
      ['gpu', sample.gpus.reduce<number | null>((max, gpu) => {
        const value = percent(gpu.memoryUsedMb, gpu.memoryTotalMb)
        return value === null ? max : Math.max(max ?? 0, value)
      }, null), 95, 85],
      ['temperature', [sample.cpu.temperature, ...sample.gpus.map(gpu => gpu.temperature)]
        .reduce<number | null>((max, value) => value === null ? max : Math.max(max ?? 0, value), null), 90, 80],
    ]
    const notices: NoticeInput[] = []
    for (const [kind, value, high, low] of values) {
      const entry = state.get(kind) ?? { count: 0, raised: false }
      if (value === null || !Number.isFinite(value)) entry.count = 0
      else if (value < low) { entry.count = 0; entry.raised = false }
      else if (value >= high) {
        entry.count += 1
        if (entry.count >= 3 && !entry.raised) {
          entry.raised = true
          notices.push({ key: `system:${kind}`, kind, level: 'warning', source: `${Math.round(value)}${kind === 'temperature' ? '°C' : '%'}`, target: 'system' })
        }
      } else entry.count = 0
      state.set(kind, entry)
    }
    return notices
  }
}
