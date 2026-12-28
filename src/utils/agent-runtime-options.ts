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
export const RUNTIME_ORDER_KEY = 'mew:agent-runtime-order'

/** The order the user dragged the new-session list into, as saved in this browser. */
export function loadRuntimeOrder(): string[] {
  try {
    const saved: unknown = JSON.parse(scopedBrowserStorage().getItem(RUNTIME_ORDER_KEY) ?? 'null')
    if (Array.isArray(saved)) return saved.filter((id): id is string => typeof id === 'string')
  } catch { /* 순서를 못 읽어도 기본 순서를 쓴다 */ }
  return []
}

/** Saved order first, then the default order for runtimes it does not name. */
export const runtimeIdsInOrder = (order: string[]): string[] =>
  [...new Set([...order, 'codex', 'claude', 'kimi', ...ACP_RUNTIMES.map(runtime => runtime.id)])]

/** 새 탭이 바로 쓸 런타임 — 마지막으로 고른 것, 없으면 선택기 순서의 첫 설치본. */
export function preferredRuntime(statuses: AgentRuntimeStatus[]): string | null {
  const installed = (id: string | null) => !!id && ACP_RUNTIMES.some(runtime => runtime.id === id)
    && statuses.some(status => status.id === id && status.installed && !status.installing)
  const last = scopedBrowserStorage().getItem(RUNTIME_KEY)
  if (installed(last)) return last
  return runtimeIdsInOrder(loadRuntimeOrder()).find(installed) ?? null
}
