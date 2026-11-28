import { RangeSet, StateEffect, StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, GutterMarker, lineNumberMarkers, lineNumbers, hoverTooltip, keymap, type DecorationSet } from '@codemirror/view'
import { debuggerRequest as defaultDebuggerRequest, type DebuggerStatus } from '../api/debugger'
import { subscribeLive as defaultSubscribeLive } from './live-updates'
import { breakpointKey, type DebugConfig } from '../../shared/debugger'

type DebuggerEnvironment = { debuggerRequest: typeof defaultDebuggerRequest; subscribeLive: typeof defaultSubscribeLive; scope?: { workspacePath: string; projectPath: string } }
const defaultEnvironment: DebuggerEnvironment = { debuggerRequest: defaultDebuggerRequest, subscribeLive: defaultSubscribeLive }

type BreakpointAppearance = 'configured' | 'verified' | 'unverified' | 'disabled'
type Marks = { breakpoints: { line: number; appearance: BreakpointAppearance; key: string; column?: number }[]; line?: number }
export const setDebugMarks = StateEffect.define<Marks>()
export const debugMarks = StateField.define<Marks>({ create: () => ({ breakpoints: [] }), update(value, tr) {
  if (tr.docChanged) value = { ...value, breakpoints: value.breakpoints.filter(b => b.line > 0 && b.line <= tr.startState.doc.lines).map(b => {
    const old = tr.startState.doc.line(b.line), position = tr.changes.mapPos(Math.min(old.to, old.from + Math.max(0, (b.column ?? 1) - 1)), 1), line = tr.newDoc.lineAt(position)
    return { ...b, line: line.number, column: b.column === undefined ? undefined : position - line.from + 1,
      appearance: b.appearance === 'verified' ? 'unverified' : b.appearance }
  }) }
  for (const effect of tr.effects) if (effect.is(setDebugMarks)) value = effect.value
  return value
} })
const debugLine = StateField.define<DecorationSet>({ create: () => Decoration.none, update(_value, tr) { const line = tr.state.field(debugMarks).line; return line && line <= tr.newDoc.lines ? Decoration.set([Decoration.line({ class: 'cm-debugger-execution' }).range(tr.newDoc.line(line).from)]) : Decoration.none }, provide: field => EditorView.decorations.from(field) })
class Marker extends GutterMarker {
  override readonly elementClass: string
  constructor(appearance: BreakpointAppearance) {
    super()
    this.elementClass = `cm-debugger-marker cm-debugger-${appearance}`
  }
  eq(other: Marker) { return other.elementClass === this.elementClass }
}
interface Store { status?: DebuggerStatus; controller: AbortController; listeners: Set<(status?: DebuggerStatus) => void>; unsubscribe?: () => void; saving: Promise<unknown>; pending: number; revision: number }
const stores = new Map<string, Store>()
const storeKey = (root: string, account: string, environment: DebuggerEnvironment) => JSON.stringify([root, account, environment.scope?.workspacePath, environment.scope?.projectPath])
export function subscribeDebugger(root: string, account: string, listener: (status?: DebuggerStatus) => void, environment: DebuggerEnvironment = defaultEnvironment) {
  const { debuggerRequest, subscribeLive } = environment
  const key = storeKey(root, account, environment)
  let store = stores.get(key)
  if (!store) { store = { controller: new AbortController(), listeners: new Set(), saving: Promise.resolve(), pending: 0, revision: 0 }; stores.set(key, store) }
  store.listeners.add(listener); listener(store.status)
  const current = store
  async function refresh() {
    try { const revision = current.revision; const status = await debuggerRequest<DebuggerStatus>(root, '', undefined, 'GET', current.controller.signal); if (!current.controller.signal.aborted) { if (current.status && (current.pending || revision !== current.revision)) status.config = current.status.config; current.status = status; for (const callback of current.listeners) callback(status) } }
    catch { if (!current.controller.signal.aborted) { current.status = undefined; for (const callback of current.listeners) callback(undefined) } }
  }
  if (current.listeners.size === 1) {
    void refresh()
    current.unsubscribe = subscribeLive<DebuggerStatus>({ kind: 'debugger', workspace: root }, status => {
      if (current.status && current.pending) status.config = current.status.config
      current.status = status; for (const callback of current.listeners) callback(status)
    }, () => { current.status = undefined; for (const callback of current.listeners) callback(undefined) })
  }
  return () => { current.listeners.delete(listener); if (!current.listeners.size) { current.controller.abort(); current.unsubscribe?.(); stores.delete(key) } }
}
export function debuggerEditorExtension(root: string, account: string, file: string, lineOffset = 0, relocate = false, environment: DebuggerEnvironment = defaultEnvironment): { extension: Extension; attach: (view: EditorView) => () => void } {
  const { debuggerRequest } = environment
  let status: DebuggerStatus | undefined
  const absolute = file.startsWith('/') ? file : `${root}/${file}`
  const relative = absolute.startsWith(root + '/') ? absolute.slice(root.length + 1) : file
  const matches = (path: string) => path === absolute || path === relative
  let view: EditorView | undefined, errorTimer: ReturnType<typeof setTimeout> | undefined
  const showError = (error: unknown) => {
    if (!view) return
    const el = document.createElement('div'); el.className = 'cm-debugger-error'; el.setAttribute('role', 'alert'); el.textContent = error instanceof Error ? error.message : String(error); view.dom.querySelector('.cm-debugger-error')?.remove(); view.dom.append(el); clearTimeout(errorTimer); errorTimer = setTimeout(() => el.remove(), 6000)
  }
  const save = (change: (c: DebugConfig) => DebugConfig) => {
    const store = stores.get(storeKey(root, account, environment)); if (!store?.status) return
    const config = change(store.status.config)
    store.status = { ...store.status, config }; ++store.pending; ++store.revision
    for (const callback of store.listeners) callback(store.status)
    store.saving = store.saving.catch(() => {}).then(async () => {
      if (!store.controller.signal.aborted) await debuggerRequest<DebugConfig>(root, '/config', config, 'PUT', store.controller.signal)
    }).catch(showError).finally(() => { --store.pending })
  }
  const toggle = (line: number) => {
    if (!status) return
    save(config => { const existing = config.breakpoints.find(b => matches(b.file) && b.line === line && !b.column); if (existing) { const key = breakpointKey(existing); return { ...config, breakpoints: config.breakpoints.filter(b => b !== existing).map(b => b.trigger === key ? { ...b, trigger: undefined } : b) } } return { ...config, breakpoints: [...config.breakpoints, { file: relative, line, enabled: true }] } })
  }
  const extension: Extension = [debugMarks, debugLine,
    lineNumberMarkers.compute([debugMarks], state => {
      const lines = new Map<number, Marker>()
      for (const bp of state.field(debugMarks).breakpoints) {
        if (bp.line > 0 && bp.line <= state.doc.lines && !lines.has(bp.line)) lines.set(bp.line, new Marker(bp.appearance))
      }
      return RangeSet.of([...lines].map(([line, marker]) => marker.range(state.doc.line(line).from)), true)
    }),
    lineNumbers({ domEventHandlers: { mousedown(v, line, event) { if ((event as MouseEvent).button !== 0 || !status) return false; event.preventDefault(); toggle(v.state.doc.lineAt(line.from).number + lineOffset); return true } } }),
    EditorView.updateListener.of(update => {
      if (!update.docChanged || !relocate || lineOffset) return
      const before = update.startState.field(debugMarks).breakpoints, after = update.state.field(debugMarks).breakpoints
      const moved = after.filter(b => before.some(old => old.key === b.key && (old.line !== b.line || old.column !== b.column)))
      if (!moved.length) return
      // Notifications dispatch marks; wait until the current editor transaction has completed.
      queueMicrotask(() => { if (view) save(config => {
        const keys = new Map<string, string>()
        const breakpoints = config.breakpoints.map(b => { const next = moved.find(m => m.key === breakpointKey(b)); if (!next) return b; const result = { ...b, line: next.line, column: next.column }; keys.set(breakpointKey(b), breakpointKey(result)); return result })
        return { ...config, breakpoints: breakpoints.map(b => b.trigger && keys.has(b.trigger) ? { ...b, trigger: keys.get(b.trigger) } : b) }
      }) })
    }),
    keymap.of([{ key: 'F9', run(v) { if (!status) return false; toggle(v.state.doc.lineAt(v.state.selection.main.head).number + lineOffset); return true } }, { key: 'Shift-F9', run(v) { if (status?.session.state !== 'stopped') return false; const line = v.state.doc.lineAt(v.state.selection.main.head); void debuggerRequest(root, '/command', { sessionId: status.session.id, command: 'runTo', arguments: { connectionId: status.session.connectionId, stopRevision: status.session.stopRevision, file: relative, line: line.number + lineOffset, column: v.state.selection.main.head - line.from + 1 } }).catch(showError); return true } }]),
    hoverTooltip(async (v, pos) => {
      const current = status?.session
      if (current?.state !== 'stopped' || current.capabilities.supportsEvaluateForHovers !== true || !current.frames[0] || !matches(current.frames[0].source?.path ?? '')) return null
      const line = v.state.doc.lineAt(pos), index = pos - line.from
      const word = [...line.text.matchAll(/[A-Za-z_$][\w$]*/g)].find(m => m.index <= index && m.index + m[0].length >= index)
      if (!word) return null
      try { const result = await debuggerRequest<{ result: string }>(root, '/command', { sessionId: current.id, command: 'evaluate', arguments: { connectionId: current.connectionId, stopRevision: current.stopRevision, frameId: current.frames[0].id, expression: word[0], context: 'hover' } }); if (current.id !== status?.session.id || current.stopRevision !== status.session.stopRevision) return null; return { pos: line.from + word.index, end: line.from + word.index + word[0].length, create() { const dom = document.createElement('div'); dom.className = 'cm-debugger-hover'; dom.textContent = `${word[0]} = ${result.result.slice(0, 4096)}`; return { dom } } } } catch { return null }
    }, { hoverTime: 600 }),
    EditorView.theme({
      '.cm-lineNumbers': { cursor: 'pointer' },
      '.cm-gutters': { paddingLeft: '0' },
      '.cm-lineNumbers .cm-gutterElement': { position: 'relative', paddingLeft: '16px' },
      '.cm-debugger-marker::before': {
        content: '""', position: 'absolute', left: '3px', top: '0.5lh', transform: 'translateY(-50%)',
        width: '10px', height: '10px', boxSizing: 'border-box', borderRadius: '50%', pointerEvents: 'none',
        backgroundColor: 'var(--color-danger)', border: '2px solid var(--color-danger)',
      },
      '.cm-debugger-unverified::before': { backgroundColor: 'transparent' },
      '.cm-debugger-disabled::before': { backgroundColor: 'transparent', border: '1px dashed var(--color-ink-muted)' },
      '@media (hover: hover)': { '.cm-lineNumbers .cm-gutterElement:hover': { color: 'var(--color-ink-secondary)' } },
      '.cm-debugger-execution': { background: 'color-mix(in srgb, var(--color-accent) 15%, transparent)' },
      '.cm-debugger-hover': { maxWidth: '320px', padding: '4px 6px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', color: 'var(--color-ink)', background: 'var(--color-surface-raised)', fontSize: '12px' },
      '.cm-debugger-error': { position: 'sticky', bottom: '0', padding: '4px 6px', background: 'var(--color-surface-raised)', color: 'var(--color-ink)', fontSize: '12px' }
    })]
  function attach(v: EditorView) {
    view = v
    const unsubscribe = subscribeDebugger(root, account, next => {
      status = next
      const session = next?.session
      const frame = session?.state === 'stopped' ? session.frames.find(f => matches(f.source?.path ?? '')) : undefined
      const active = session && ['starting', 'running', 'stopped'].includes(session.state)
      const breakpoints = next?.config.breakpoints.filter(b => matches(b.file)).map(b => {
        let appearance: BreakpointAppearance = 'configured'
        if (!b.enabled) appearance = 'disabled'
        else if (active) {
          const verified = session.breakpoints.some(p => matches(p.file) && p.line === b.line && p.column === b.column && p.verified)
          appearance = verified ? 'verified' : 'unverified'
        }
        return { key: breakpointKey(b), column: b.column, line: b.line - lineOffset, appearance }
      }) ?? []
      view?.dispatch({ effects: setDebugMarks.of({ breakpoints, line: frame ? frame.line - lineOffset : undefined }) })
    }, environment)
    return () => { view = undefined; unsubscribe(); clearTimeout(errorTimer) }
  }
  return { extension, attach }
}
