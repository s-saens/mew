import { normalizeDock, pruneDock, type DockNode, type DockState } from '../src/utils/dock-layout.ts'

export const layoutPanels = ['sidebar', 'editor', 'agent', 'terminal', 'git', 'memo', 'tasks'] as const
export type LayoutPanel = typeof layoutPanels[number]
export type PopupRect = { x: number; y: number; width: number; height: number }
export type LayoutSnapshot = {
  version: 1
  dock: DockState
  open: Record<LayoutPanel, boolean>
  sidebarWidth: number
  tools: { memo: 'tab' | 'popup'; tasks: 'tab' | 'popup' }
  popups: Partial<Record<'memo' | 'tasks', PopupRect>>
}
export type LayoutPreset = { id: string; number: number; name?: string; layout: LayoutSnapshot }
export type DesktopLayoutState = {
  dock: DockState | null
  chrome: Record<string, unknown> | null
}

export const LAYOUT_PRESETS_MAX_BYTES = 128 * 1024
export const LAYOUT_PRESETS_MAX_COUNT = 50
export const DESKTOP_LAYOUT_MAX_BYTES = 64 * 1024

export class LayoutPresetsError extends Error {
  readonly status = 400
}

export class DesktopLayoutError extends Error {
  readonly status = 400
}

const clampNumber = (value: unknown, fallback: number, min: number, max: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback

export function normalizeLayoutSnapshot(value: unknown): LayoutSnapshot {
  const raw = (value && typeof value === 'object' ? value : {}) as Partial<LayoutSnapshot>
  const popups: LayoutSnapshot['popups'] = {}
  for (const tool of ['memo', 'tasks'] as const) {
    const rect = raw.popups?.[tool]
    if (rect && ['x', 'y', 'width', 'height'].every(key => typeof rect[key as keyof PopupRect] === 'number' && Number.isFinite(rect[key as keyof PopupRect]))) {
      popups[tool] = {
        x: clampNumber(rect.x, 0, 0, 10000),
        y: clampNumber(rect.y, 0, 0, 10000),
        width: clampNumber(rect.width, 420, 240, 10000),
        height: clampNumber(rect.height, 480, 160, 10000),
      }
    }
  }
  return {
    version: 1,
    dock: { ...normalizeDock(raw.dock), tabs: {}, active: {} },
    open: Object.fromEntries(layoutPanels.map(id => [id, id !== 'tasks' && raw.open?.[id] === true])) as LayoutSnapshot['open'],
    sidebarWidth: clampNumber(raw.sidebarWidth, 256, 180, 480),
    tools: { memo: raw.tools?.memo === 'popup' ? 'popup' : 'tab', tasks: raw.tools?.tasks === 'popup' ? 'popup' : 'tab' },
    popups,
  }
}

/** Compare geometry and panel kinds, never generated group IDs, sessions or active tabs. */
export function layoutFingerprint(value: LayoutSnapshot): string {
  const layout = normalizeLayoutSnapshot(value)
  const visible = new Set(layout.dock.groups.filter(group => group.kind !== 'settings' && layout.open[group.kind] && !(group.kind in layout.tools && layout.tools[group.kind as 'memo' | 'tasks'] === 'popup')).map(group => group.id))
  const geometry: (string | number)[][] = []
  const walk = (node: DockNode | null, x = 0, y = 0, width = 1, height = 1) => {
    if (!node) return
    if ('id' in node) {
      geometry.push([layout.dock.groups.find(group => group.id === node.id)!.kind, ...[x, y, width, height].map(value => Math.round(value * 1000))])
      return
    }
    if (node.axis === 'row') {
      walk(node.first, x, y, width * node.ratio, height)
      walk(node.second, x + width * node.ratio, y, width * (1 - node.ratio), height)
    } else {
      walk(node.first, x, y, width, height * node.ratio)
      walk(node.second, x, y + height * node.ratio, width, height * (1 - node.ratio))
    }
  }
  walk(pruneDock(layout.dock.tree, visible))
  geometry.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
  return JSON.stringify({
    geometry,
    open: layout.open,
    sidebar: layout.open.sidebar ? Math.round(layout.sidebarWidth) : null,
    popups: (['memo', 'tasks'] as const).filter(tool => layout.open[tool] && layout.tools[tool] === 'popup').map(tool => [tool, layout.popups[tool] ?? { x: 24, y: 24, width: 420, height: 480 }]),
  })
}

export function parseLayoutPresets(raw: unknown): LayoutPreset[] | null {
  if (!Array.isArray(raw)) return null
  const result: LayoutPreset[] = []
  for (const item of raw) {
    if (result.length >= LAYOUT_PRESETS_MAX_COUNT) break
    if (!item || typeof item.id !== 'string' || item.id.length === 0 || item.id.length > 100 || !Number.isSafeInteger(item.number) || item.number < 0 || item.layout?.version !== 1 || result.some(preset => preset.id === item.id)) continue
    const layout = normalizeLayoutSnapshot(item.layout)
    const name = typeof item.name === 'string' ? item.name.trim().slice(0, 60) : undefined
    if (!result.some(preset => layoutFingerprint(preset.layout) === layoutFingerprint(layout))) result.push({ id: item.id, number: item.number, ...(name ? { name } : {}), layout })
  }
  return result
}

export function parseLayoutPresetsState(input: unknown): LayoutPreset[] {
  if (!Array.isArray(input)) throw new LayoutPresetsError('Invalid layout presets')
  if (input.length > LAYOUT_PRESETS_MAX_COUNT) throw new LayoutPresetsError('Too many layout presets')
  const serialized = JSON.stringify(input)
  if (serialized === undefined || serialized.length > LAYOUT_PRESETS_MAX_BYTES) {
    throw new LayoutPresetsError('Layout presets are too large')
  }
  const parsed = parseLayoutPresets(input)
  if (!parsed) throw new LayoutPresetsError('Invalid layout presets')
  return parsed
}

export function normalizeDesktopLayout(input: unknown): DesktopLayoutState | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const raw = input as Record<string, unknown>
  const dock = raw.dock === null || raw.dock === undefined
    ? null
    : typeof raw.dock === 'object' && !Array.isArray(raw.dock)
      ? { ...normalizeDock(raw.dock), tabs: {}, active: {} }
      : undefined
  const chrome = raw.chrome === null || raw.chrome === undefined
    ? null
    : typeof raw.chrome === 'object' && !Array.isArray(raw.chrome)
      ? JSON.parse(JSON.stringify(raw.chrome)) as Record<string, unknown>
      : undefined
  if (dock === undefined || chrome === undefined) return null
  return { dock, chrome }
}

export function parseDesktopLayoutState(input: unknown): DesktopLayoutState {
  const serialized = JSON.stringify(input)
  if (serialized === undefined || serialized.length > DESKTOP_LAYOUT_MAX_BYTES) {
    throw new DesktopLayoutError('Desktop layout is too large')
  }
  const normalized = normalizeDesktopLayout(input)
  if (!normalized) throw new DesktopLayoutError('Invalid desktop layout')
  return normalized
}

export function desktopLayoutFingerprint(value: DesktopLayoutState | null): string {
  const normalized = normalizeDesktopLayout(value)
  if (!normalized) return 'null'
  return JSON.stringify(normalized)
}

export function layoutPresetsFingerprint(value: LayoutPreset[] | null): string {
  if (!value) return 'null'
  return JSON.stringify(value)
}
