import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DesktopLayoutError,
  LayoutPresetsError,
  desktopLayoutFingerprint,
  parseDesktopLayoutState,
  parseLayoutPresetsState,
  type DesktopLayoutState,
  type LayoutPreset,
} from '../../shared/layout-presets.ts'
import { factoryLayout, initialLayoutPresets, normalizeLayoutSnapshot } from './layout-presets.ts'
import { createAccountStateSync } from './layout-sync.ts'

const samplePresets = (): LayoutPreset[] =>
  initialLayoutPresets(factoryLayout(normalizeLayoutSnapshot({ version: 1, dock: { version: 1, groups: [{ id: 'editor:main', kind: 'editor' }], tree: { id: 'editor:main' } } })))

test('layout presets and desktop layout parsers validate input and strip project tab assignments', () => {
  const presets = samplePresets()
  assert.deepEqual(parseLayoutPresetsState([]), [], 'empty preset list is preserved')
  assert.equal(parseLayoutPresetsState(presets).length, 3)
  assert.throws(() => parseLayoutPresetsState({}), LayoutPresetsError)
  assert.throws(() => parseLayoutPresetsState(Array.from({ length: 51 }, (_, i) => ({ ...presets[0], id: `p-${i}`, number: i }))), LayoutPresetsError)

  const desktop = parseDesktopLayoutState({
    dock: {
      version: 1,
      groups: [{ id: 'editor:main', kind: 'editor' }, { id: 'agent', kind: 'agent' }],
      tree: { axis: 'row', ratio: 0.65, first: { id: 'editor:main' }, second: { id: 'agent' } },
      tabs: { 'editor:secret.md': 'editor:main' },
      active: { 'editor:main': 'secret.md' },
    },
    chrome: { sidebarOpen: true, agentOpen: true, terminalOpen: false, gitOpen: false },
  })
  assert.deepEqual(desktop.dock?.tabs, {})
  assert.deepEqual(desktop.dock?.active, {})
  assert.equal(desktop.chrome?.sidebarOpen, true)
  assert.equal(desktopLayoutFingerprint(desktop), desktopLayoutFingerprint({
    ...desktop,
    dock: desktop.dock ? { ...desktop.dock, tabs: { 'editor:other.md': 'editor:main' }, active: { 'editor:main': 'other.md' } } : null,
  }))
  assert.throws(() => parseDesktopLayoutState([]), DesktopLayoutError)
  assert.throws(() => parseDesktopLayoutState({ dock: [], chrome: null }), DesktopLayoutError)
  assert.throws(() => parseDesktopLayoutState({ dock: null, chrome: 'bad' }), DesktopLayoutError)
})

test('createAccountStateSync migrates saved local data once and never clobbers from a fresh device', async () => {
  const calls: string[] = []
  let server: DesktopLayoutState | null = null
  const applied: DesktopLayoutState[] = []
  const fresh = createAccountStateSync<DesktopLayoutState>(undefined, {
    read: async () => { calls.push('fresh-read'); return server },
    write: async (state, init) => { calls.push(`fresh-write:${init}`); server = state; return state },
    apply: state => applied.push(state),
  })
  fresh.refresh()
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.deepEqual(calls, ['fresh-read'])
  assert.equal(server, null)
  assert.deepEqual(applied, [])
  fresh.dispose()

  const localState: DesktopLayoutState = { dock: null, chrome: { sidebarOpen: false } }
  const migratedCalls: string[] = []
  const migrated = createAccountStateSync<DesktopLayoutState>(localState, {
    read: async () => { migratedCalls.push('read'); return server },
    write: async (state, init) => { migratedCalls.push(`write:${init}`); server = state; return state },
    apply: state => applied.push(state),
  })
  migrated.refresh()
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.deepEqual(migratedCalls, ['read', 'write:true'])
  assert.deepEqual(server, localState)
  assert.deepEqual(applied, [], 'unchanged initial migration does not trigger a redundant apply')
  migrated.dispose()
})

test('createAccountStateSync retries failed writes and reconciles concurrent server updates', async () => {
  let server: number | null = 1
  let failNext = true
  const applied: number[] = []
  const errors: unknown[] = []
  const sync = createAccountStateSync<number>(1, {
    read: async () => server,
    write: async value => {
      if (failNext) { failNext = false; throw new Error('offline') }
      server = value
      return value
    },
    apply: value => applied.push(value),
    onError: error => errors.push(error),
  })
  sync.save(2)
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(errors.length, 1)
  assert.equal(server, 1)

  sync.refresh()
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(server, 2)
  assert.deepEqual(applied, [])

  server = 3
  sync.refresh()
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.deepEqual(applied, [3])
  sync.dispose()
})
