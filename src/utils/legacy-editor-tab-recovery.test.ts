import assert from 'node:assert/strict'
import test from 'node:test'
import { readWorkspaceScope } from '../../shared/workspace-scope.ts'
import { recoverLegacyEditorTabs } from './legacy-editor-tab-recovery.ts'
import { leaf } from './paneTree.ts'
import type { StoredTabs } from './editor-tab-state.ts'

const scope = { workspacePath: '/projects/new', projectPath: '/projects/new' }
const snapshot = (paths: string[]): StoredTabs => ({
  panes: [{ id: 'main', activePath: paths[0] ?? null, tabs: paths.map(path => ({ path, preview: false, viewMode: 'plain' })) }],
  layout: leaf('main'), focusedPaneId: 'main', unifiedScopes: true,
})
const probe = (statuses: Record<string, number>, info: object = { ...scope, path: scope.workspacePath, hasProject: true, workspaceScopeVersion: 1 }) => {
  const requests: string[] = []
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input), 'http://mew.test')
    assert.deepEqual(readWorkspaceScope(url.searchParams), scope)
    if (url.pathname === '/api/workspace') return Response.json(info)
    assert.equal(url.pathname, '/api/raw')
    assert.equal(init?.method, 'HEAD')
    const file = url.searchParams.get('project') + '/' + url.searchParams.get('path')
    requests.push(file)
    if (!(file in statuses)) throw new Error('offline')
    return new Response(null, { status: statuses[file] })
  }
  return { requests, fetch }
}

test('a copied legacy tab list loses only verified missing files and retains newer tabs and pane layout', async () => {
  const paths = ['mew:file:docs/missing.md', 'existing.md', 'denied.md', 'offline.md']
  const legacy = snapshot(paths)
  const saved = snapshot([...paths, 'new.md'])
  const { requests, fetch } = probe({ 'docs/missing.md': 404, '.workspace/existing.md': 200, '.workspace/denied.md': 403 })
  const repaired = await recoverLegacyEditorTabs(saved, legacy, '.workspace', scope, fetch, new AbortController().signal)
  assert.deepEqual(repaired, snapshot([...paths.slice(1), 'new.md']))
  assert.deepEqual(requests.sort(), ['docs/missing.md', '.workspace/existing.md', '.workspace/denied.md', '.workspace/offline.md'].sort())
  assert.equal(saved.panes[0].tabs.length, 5)
})

test('partial matches, unrelated single names, unscoped records without saved copies, and worktrees skip probes', () => {
  const { requests, fetch } = probe({})
  const saved = snapshot(['README.md', 'new.md'])
  const signal = new AbortController().signal
  for (const old of [null, snapshot([]), snapshot(['README.md', 'different.md']), snapshot(['README.md'])]) {
    assert.equal(recoverLegacyEditorTabs(saved, old, '.workspace', scope, fetch, signal), saved)
  }
  assert.equal(recoverLegacyEditorTabs(saved, saved, '.workspace', { ...scope, workspacePath: '/worktree' }, fetch, signal), saved)
  assert.deepEqual(requests, [])
})

test('a missing or unsupported workspace and interrupted probes preserve saved tabs', async () => {
  const saved = snapshot(['missing.md'])
  for (const info of [{ path: '/old', projectPath: '/old', hasProject: true, workspaceScopeVersion: 1 }, { path: scope.projectPath, hasProject: true }]) {
    const { fetch } = probe({ '.workspace/missing.md': 404 }, info)
    assert.equal(await recoverLegacyEditorTabs(saved, saved, '.workspace', scope, fetch, new AbortController().signal), saved)
  }
  const controller = new AbortController()
  const { fetch } = probe({ '.workspace/missing.md': 404 })
  const pending = recoverLegacyEditorTabs(saved, saved, '.workspace', scope, fetch, controller.signal)
  controller.abort()
  assert.equal(await pending, saved)
})
