import { scopedBrowserStorage } from '@mew/ui/browser-storage-scope'
import { defaultDockTree, dockIds, pruneDock, type DockKind, type DockNode } from './dock-layout.ts'
import {
  layoutFingerprint,
  layoutPanels,
  normalizeLayoutSnapshot,
  parseLayoutPresets,
  type LayoutPanel,
  type LayoutPreset,
  type LayoutSnapshot,
  type PopupRect,
} from '../../shared/layout-presets.ts'

export {
  layoutFingerprint,
  layoutPanels,
  normalizeLayoutSnapshot,
  parseLayoutPresets,
  type LayoutPanel,
  type LayoutPreset,
  type LayoutSnapshot,
  type PopupRect,
}

export function factoryLayout(current: LayoutSnapshot): LayoutSnapshot {
  const editor = current.dock.groups.find(group => group.kind === 'editor') ?? { id: 'editor:main', kind: 'editor' as const }
  const groups = [editor, ...(['terminal', 'git', 'agent'] as DockKind[]).map(kind => ({ id: kind, kind }))]
  return normalizeLayoutSnapshot({ ...current, dock: { version: 1, groups, tree: defaultDockTree({ id: editor.id }, groups), tabs: {}, active: {} },
    open: Object.fromEntries(layoutPanels.map(id => [id, ['sidebar', 'editor', 'terminal', 'git', 'agent'].includes(id)])), sidebarWidth: 256, tools: { memo: 'tab', tasks: 'tab' }, popups: {} })
}
export function initialLayoutPresets(factory: LayoutSnapshot): LayoutPreset[] {
  const editor = factory.dock.groups.find(group => group.kind === 'editor')!
  const focus = normalizeLayoutSnapshot({ ...factory, dock: { ...factory.dock, tree: { id: editor.id } }, open: { editor: true, sidebar: factory.open.sidebar } })
  const terminal = factory.dock.groups.find(group => group.kind === 'terminal')!
  const coding = normalizeLayoutSnapshot({ ...factory, dock: { ...factory.dock, tree: { axis: 'col', ratio: .7, first: { id: editor.id }, second: { id: terminal.id } } }, open: { editor: true, sidebar: factory.open.terminal ? factory.open.sidebar : false, terminal: factory.open.terminal } })
  const result: LayoutPreset[] = []
  for (const [index, candidate] of [factory, focus, coding].entries()) {
    let layout = candidate
    if (result.some(preset => layoutFingerprint(preset.layout) === layoutFingerprint(layout))) {
      const second = { id: `editor:layout-${index}`, kind: 'editor' as const }
      layout = normalizeLayoutSnapshot({ ...focus, dock: { ...focus.dock, groups: [...focus.dock.groups, second], tree: { axis: index === 1 ? 'row' : 'col', ratio: .5, first: { id: editor.id }, second: { id: second.id } } } })
    }
    result.push({ id: `initial-${index}`, number: index, layout })
  }
  return result
}
export function changeLayoutPreset(presets: LayoutPreset[], layout: LayoutSnapshot, id?: string): { presets: LayoutPreset[]; duplicate: boolean } {
  const normalized = normalizeLayoutSnapshot(layout), fingerprint = layoutFingerprint(normalized)
  if (presets.some(preset => preset.id !== id && layoutFingerprint(preset.layout) === fingerprint)) return { presets, duplicate: true }
  if (id) return { presets: presets.map(preset => preset.id === id ? { ...preset, layout: normalized } : preset), duplicate: false }
  const nextNumber = Math.max(0, ...presets.map(preset => preset.number)) + 1
  return { presets: [...presets, { id: `preset-${globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`}`, number: nextNumber, layout: normalized }], duplicate: false }
}
export const layoutPresetsKey = (account: string) => `mew:layout-presets:${encodeURIComponent(account)}`
export const legacyLayoutPresetsKey = (account: string, workspace: string) => `${layoutPresetsKey(account)}:${encodeURIComponent(workspace)}`

/** Read presets persisted in browser storage without synthesizing initial defaults. */
export function readStoredLayoutPresets(key: string, legacyKey?: string): LayoutPreset[] | null {
  try {
    const stored = scopedBrowserStorage().getItem(key)
    if (stored !== null) return parseLayoutPresets(JSON.parse(stored))
    if (!legacyKey) return null
    const keys = Array.from({ length: scopedBrowserStorage().length }, (_, index) => scopedBrowserStorage().key(index))
      .filter((candidate): candidate is string => !!candidate && candidate.startsWith(key + ':'))
      .sort((a, b) => a === legacyKey ? -1 : b === legacyKey ? 1 : a.localeCompare(b))
    const merged: LayoutPreset[] = []
    let found = false
    for (const oldKey of keys) {
      let old: LayoutPreset[] | null
      try { old = parseLayoutPresets(JSON.parse(scopedBrowserStorage().getItem(oldKey) ?? 'null')) } catch { continue }
      if (!old) continue
      found = true
      for (const preset of old) {
        if (merged.some(saved => layoutFingerprint(saved.layout) === layoutFingerprint(preset.layout))) continue
        const number = merged.some(saved => saved.number === preset.number) ? Math.max(0, ...merged.map(saved => saved.number)) + 1 : preset.number
        const id = merged.some(saved => saved.id === preset.id) ? `migrated-${globalThis.crypto.randomUUID()}` : preset.id
        merged.push({ ...preset, id, number })
      }
    }
    if (!found) return null
    try { scopedBrowserStorage().setItem(key, JSON.stringify(merged)) } catch { /* Original project presets remain available for a later retry. */ }
    return merged
  } catch { return null }
}

export function readLayoutPresets(key: string, factory: LayoutSnapshot, legacyKey?: string): LayoutPreset[] {
  return readStoredLayoutPresets(key, legacyKey) ?? initialLayoutPresets(factory)
}

/** A deterministic miniature: header, dock, sidebar, nested splits and floating tools. */
export function layoutIconRects(value: LayoutSnapshot): (PopupRect & { role: 'chrome' | 'editor' | 'panel' | 'popup' })[] {
  const layout = normalizeLayoutSnapshot(value)
  const rects: ReturnType<typeof layoutIconRects> = [{ x: 1, y: 1, width: 62, height: 4, role: 'chrome' }, { x: 1, y: 7, width: 3, height: 40, role: 'chrome' }]
  let x = 6, width = 57
  if (layout.open.sidebar) { const w = Math.min(18, layout.sidebarWidth / 1200 * 57); rects.push({ x, y: 7, width: w, height: 40, role: 'panel' }); x += w + 2; width -= w + 2 }
  const visible = new Set(layout.dock.groups.filter(group => group.kind !== 'settings' && layout.open[group.kind] && !(group.kind in layout.tools && layout.tools[group.kind as 'memo' | 'tasks'] === 'popup')).map(group => group.id))
  const walk = (node: DockNode | null, rect: PopupRect) => {
    if (!node) return
    if ('id' in node) { rects.push({ ...rect, role: layout.dock.groups.find(group => group.id === node.id)?.kind === 'editor' ? 'editor' : 'panel' }); return }
    const horizontal = node.axis === 'row', length = (horizontal ? rect.width : rect.height) - 2, first = length * node.ratio
    walk(node.first, { ...rect, [horizontal ? 'width' : 'height']: first })
    walk(node.second, { ...rect, [horizontal ? 'x' : 'y']: (horizontal ? rect.x : rect.y) + first + 2, [horizontal ? 'width' : 'height']: length - first })
  }
  walk(pruneDock(layout.dock.tree, visible), { x, y: 7, width, height: 40 })
  for (const tool of ['memo', 'tasks'] as const) if (layout.open[tool] && layout.tools[tool] === 'popup') {
    const popup = layout.popups[tool] ?? { x: 24, y: 24, width: 420, height: 480 }
    const w = Math.min(width, popup.width / 1200 * width), h = Math.min(40, popup.height / 800 * 40)
    rects.push({ x: x + Math.min(width - w, popup.x / 1200 * width), y: 7 + Math.min(40 - h, popup.y / 800 * 40), width: w, height: h, role: 'popup' })
  }
  return rects.filter(rect => rect.width > 0 && rect.height > 0).map(rect => ({ ...rect, x: +rect.x.toFixed(3), y: +rect.y.toFixed(3), width: +rect.width.toFixed(3), height: +rect.height.toFixed(3) }))
}
export function layoutIconSvg(layout: LayoutSnapshot): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 48" fill="currentColor" stroke="none">${layoutIconRects(layout).map(rect => `<rect x="${rect.x}" y="${rect.y}" width="${rect.width}" height="${rect.height}" rx="2" fill-opacity="${rect.role === 'popup' ? 1 : rect.role === 'editor' ? .9 : .6}"/>`).join('')}</svg>`
}
export function editorIds(layout: LayoutSnapshot): string[] {
  return layout.dock.groups.filter(group => group.kind === 'editor' && dockIds(layout.dock.tree).includes(group.id)).map(group => group.id.slice('editor:'.length))
}
