import { useSyncExternalStore } from 'react'
import { writeBrowserStorage } from '@mew/ui/browser-storage'
import { scopedBrowserStorage } from '@mew/ui/browser-storage-scope'

const AGENT_GRID_SIZE_KEY = 'mew:agent-grid-card-size'
/** Card size in percent. 100 keeps the default columns and one-line previews. */
export const DEFAULT_AGENT_GRID_SIZE = 100
export const MIN_AGENT_GRID_SIZE = 70
export const MAX_AGENT_GRID_SIZE = 200

const CARD_HEIGHT_REM = 9.25
const BUBBLE_LINE_REM = 18 / 16

export function normalizeAgentGridSize(value: unknown): number {
  const size = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN
  return Number.isFinite(size) ? Math.max(MIN_AGENT_GRID_SIZE, Math.min(MAX_AGENT_GRID_SIZE, Math.round(size))) : DEFAULT_AGENT_GRID_SIZE
}

/** In rem. Smaller cards only get narrower, because one line of question and answer already fills the default height. */
export function agentCardHeight(size: number): number {
  return CARD_HEIGHT_REM * Math.max(1, size / 100)
}

/** Lines that the question and the answer can each use inside that height. */
export function agentCardLines(size: number): number {
  return 1 + Math.floor((agentCardHeight(size) - CARD_HEIGHT_REM) / (2 * BUBBLE_LINE_REM))
}

function read(): number {
  try { return normalizeAgentGridSize(scopedBrowserStorage().getItem(AGENT_GRID_SIZE_KEY)) }
  catch { return DEFAULT_AGENT_GRID_SIZE }
}

// Only the slider and the grid subscribe, so dragging never renders the whole agent panel.
let size: number | undefined
const listeners = new Set<() => void>()

export function setAgentGridSize(next: number) {
  size = normalizeAgentGridSize(next)
  writeBrowserStorage(AGENT_GRID_SIZE_KEY, String(size))
  listeners.forEach(listener => listener())
}

export function useAgentGridSize(): number {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => size ??= read())
}
