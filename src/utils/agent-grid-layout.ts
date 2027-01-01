import { useSyncExternalStore } from 'react'
import { writeBrowserStorage } from '@mew/ui/browser-storage'
import { scopedBrowserStorage } from '@mew/ui/browser-storage-scope'

const AGENT_GRID_LAYOUT_KEY = 'mew:agent-grid-layout'
export type AgentGridLayout = 'grid' | 'list'
export const DEFAULT_AGENT_GRID_LAYOUT: AgentGridLayout = 'grid'

export function normalizeAgentGridLayout(value: unknown): AgentGridLayout {
  return value === 'list' ? 'list' : DEFAULT_AGENT_GRID_LAYOUT
}

function read(): AgentGridLayout {
  try { return normalizeAgentGridLayout(scopedBrowserStorage().getItem(AGENT_GRID_LAYOUT_KEY)) }
  catch { return DEFAULT_AGENT_GRID_LAYOUT }
}

// Only the layout toggle and the grid subscribe, so switching views never renders the whole agent panel.
let layout: AgentGridLayout | undefined
const listeners = new Set<() => void>()

export function setAgentGridLayout(next: AgentGridLayout) {
  layout = normalizeAgentGridLayout(next)
  writeBrowserStorage(AGENT_GRID_LAYOUT_KEY, layout)
  listeners.forEach(listener => listener())
}

export function useAgentGridLayout(): AgentGridLayout {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => layout ??= read())
}
