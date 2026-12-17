import { scopedBrowserStorage } from '@mew/ui/browser-storage-scope'
import type { AgentRuntimeStatus } from '../api/client'

export const ACP_RUNTIMES = [
  { id: 'claude', label: 'Claude Agent' },
  { id: 'antigravity', label: 'Antigravity' },
  { id: 'codex', label: 'Codex' },
  { id: 'hermes', label: 'Hermes' },
  { id: 'kimi', label: 'Kimi Code' },
  { id: 'openclaw', label: 'OpenClaw' },
  { id: 'opencode', label: 'OpenCode' },
  { id: 'cursor', label: 'Cursor CLI' },
  { id: 'prime', label: 'Prime Agent' },
] as const

export const RUNTIME_KEY = 'mew:agent-runtime'

/** 새 탭이 바로 쓸 런타임 — 마지막으로 고른 것, 없으면 선택기 순서의 첫 설치본. */
export function preferredRuntime(statuses: AgentRuntimeStatus[]): string | null {
  const installed = (id: string | null) => !!id && ACP_RUNTIMES.some(runtime => runtime.id === id)
    && statuses.some(status => status.id === id && status.installed && !status.installing)
  const last = scopedBrowserStorage().getItem(RUNTIME_KEY)
  if (installed(last)) return last
  let order: string[] = []
  try {
    const saved: unknown = JSON.parse(scopedBrowserStorage().getItem('mew:agent-runtime-order') ?? 'null')
    if (Array.isArray(saved)) order = saved.filter((id): id is string => typeof id === 'string')
  } catch { /* 순서를 못 읽어도 기본 순서를 쓴다 */ }
  return [...order, 'codex', 'claude', 'kimi', ...ACP_RUNTIMES.map(runtime => runtime.id)].find(installed) ?? null
}
