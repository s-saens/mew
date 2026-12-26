import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import { once } from 'node:events'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import express from 'express'
import { WebSocket } from 'ws'
import { createApiApp } from './api.ts'
import { createSession, upsertUser } from './auth.ts'
import { attachAuthContext, resolveAuth } from './reqAuth.ts'
import { attachPresenceWebSocket } from './presence.ts'
import { setFeature } from './access-policy.ts'
import { WORKSPACE_ROOT, setWorkspaceRoot } from './paths.ts'
import { readFullscreenGuideHidden, readAccountAntigravityInstructions, readAccountDesktopLayout, readAccountLayoutPresets, readRootProjects, writeRootProjects, readEditorTabs, readAccountTheme, readWorkspaceUi, writeWorkspaceUi, writeAgentTabs, writeActiveWorkspace, type StoredEditorTabsSnapshot } from './userUiState.ts'
import { THEME_PRESETS } from '../shared/theme.ts'

test('account UI routes preserve request identity, per-route permissions and API responses', { timeout: 15_000 }, async t => {
  const previousRoot = WORKSPACE_ROOT
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-user-ui-routes-'))
  const otherRoot = path.join(root, 'other')
  fs.mkdirSync(otherRoot)
  setWorkspaceRoot(root)
  const alice = 'user-ui-alice@example.test', bob = 'user-ui-bob@example.test'
  upsertUser(alice, { hash: '', role: 'owner', mustChangePassword: false, createdAt: Date.now(), passwordChangedAt: 0 })
  writeActiveWorkspace(alice, root)
  const cookies = [createSession(alice), createSession(bob)].map(token => `mew_session=${token}`)
  const app = express()
  app.use('/api', attachAuthContext, createApiApp())
  const server = http.createServer(app)
  attachPresenceWebSocket(server, { getAuth: resolveAuth })
  const clients: WebSocket[] = []
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  t.after(async () => {
    for (const client of clients) client.terminate()
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    setWorkspaceRoot(previousRoot)
    fs.rmSync(root, { recursive: true, force: true })
  })
  const theme = { palette: THEME_PRESETS[0].palette, custom: [] }
  const themeBody = { state: theme }
  const antigravityBody = { state: { disableMewInstructions: true } }
  const layoutPreset = {
    id: 'initial-0', number: 0, name: '기본값',
    layout: {
      version: 1,
      dock: { version: 1, groups: [{ id: 'editor:main', kind: 'editor' }], tree: { id: 'editor:main' }, tabs: {}, active: {} },
      open: { sidebar: true, editor: true, agent: false, terminal: false, git: false, memo: false, tasks: false },
      sidebarWidth: 256, tools: { memo: 'tab', tasks: 'tab' }, popups: {},
    },
  }
  const layoutPresetsBody = { state: [layoutPreset] }
  const desktopLayoutBody = {
    state: {
      dock: { version: 1, groups: [{ id: 'editor:main', kind: 'editor' }], tree: { id: 'editor:main' }, tabs: { 'editor:a.md': 'editor:main' }, active: { 'editor:main': 'a.md' } },
      chrome: { sidebarOpen: true, agentOpen: true, terminalOpen: false, gitOpen: false },
    },
  }
  const projectsBody = { paths: [root], icons: {} }
  const tabsBody = { workspacePath: root, tabs: [], activeId: null }
  const editorTabsBody = { workspacePath: root, project: 'docs', state: { panes: [] } }
  const workspaceBody = { workspacePath: root, state: { marker: 'workspace' } }
  const workspaceQuery = `?workspace=${encodeURIComponent(root)}`
  async function request(route: string, cookie?: string, body?: unknown) {
    const response = await fetch(`${origin}/api/user-ui${route}`, {
      method: body === undefined ? 'GET' : 'PUT',
      headers: { ...(cookie ? { Cookie: cookie } : {}), 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (response.status !== 403) assert.equal(response.headers.get('cache-control'), 'private, no-store', 'router stays after the API cache middleware')
    return response
  }
  async function json(route: string, cookie: string, body?: unknown) {
    const response = await request(route, cookie, body)
    assert.equal(response.status, 200, await response.clone().text())
    return response.json()
  }

  await t.test('fullscreen dismissal follows the authenticated account across sessions', async () => {
    const route = '/fullscreen-guide'
    const otherSession = `mew_session=${createSession(alice)}`
    assert.deepEqual(await json(route, cookies[0]), { hidden: false })
    await json(route, cookies[0], { hidden: true, email: bob })
    assert.deepEqual(await json(route, otherSession), { hidden: true })
    assert.equal(readFullscreenGuideHidden(bob), false)
    assert.equal((await request(route, otherSession, { hidden: 'false' })).status, 400)
    await json(route, otherSession, { hidden: false })
    assert.deepEqual(await json(route, cookies[0]), { hidden: false })
  })

  await t.test('all account UI endpoints reject guests before reading or writing account data', async () => {
    for (const [route, body] of [
      ['/fullscreen-guide', { hidden: true }], ['/theme', themeBody], ['/antigravity-instructions', antigravityBody],
      ['/layout-presets', layoutPresetsBody], ['/desktop-layout', desktopLayoutBody], ['/root-projects', projectsBody],
      ['/agent-tabs' + workspaceQuery, tabsBody], ['/workspace' + workspaceQuery, workspaceBody],
      ['/editor-tabs' + workspaceQuery, editorTabsBody],
    ] as const) {
      assert.equal((await request(route)).status, 403, `guest GET ${route}`)
      assert.equal((await request(route, undefined, body)).status, 403, `guest PUT ${route}`)
    }
    assert.equal((await request('/agent-tabs/workspaces')).status, 403, 'guest GET /agent-tabs/workspaces')
    assert.deepEqual(await json('/theme', cookies[0]), { state: null })
    assert.deepEqual(await json('/antigravity-instructions', cookies[0]), { state: null })
    assert.deepEqual(await json('/layout-presets', cookies[0]), { state: null })
    assert.deepEqual(await json('/desktop-layout', cookies[0]), { state: null })
    assert.deepEqual(await json('/workspace' + workspaceQuery, cookies[0]), { state: null })
    assert.deepEqual(await json('/editor-tabs' + workspaceQuery, cookies[0]), { state: null, revision: 0 })
  })

  await t.test('only agent tabs require agent or terminal capability', async () => {
    setFeature(alice, 'agent', false)
    setFeature(alice, 'terminal', false)
    try {
      assert.equal((await request('/agent-tabs' + workspaceQuery, cookies[0])).status, 403)
      assert.equal((await request('/agent-tabs/workspaces', cookies[0])).status, 403)
      assert.equal((await request('/agent-tabs', cookies[0], tabsBody)).status, 403)
      assert.equal((await request('/antigravity-instructions', cookies[0])).status, 403)
      assert.equal((await request('/antigravity-instructions', cookies[0], antigravityBody)).status, 403)
      for (const [route, body] of [
        ['/theme', themeBody], ['/layout-presets', layoutPresetsBody], ['/desktop-layout', desktopLayoutBody],
        ['/root-projects', projectsBody], ['/workspace' + workspaceQuery, workspaceBody], ['/editor-tabs' + workspaceQuery, editorTabsBody],
      ] as const) {
        assert.equal((await request(route, cookies[0])).status, 200)
        assert.equal((await request(route, cookies[0], body)).status, 200)
      }
      setFeature(alice, 'terminal', true)
      assert.equal((await request('/agent-tabs' + workspaceQuery, cookies[0])).status, 200)
      assert.equal((await request('/agent-tabs/workspaces', cookies[0])).status, 200)
      assert.equal((await request('/agent-tabs', cookies[0], tabsBody)).status, 200)
      assert.equal((await request('/antigravity-instructions', cookies[0])).status, 403)
    } finally {
      setFeature(alice, 'agent', true)
      setFeature(alice, 'terminal', null)
    }
  })

  await t.test('body and query identities cannot change the owning account or root key', async () => {
    await json('/theme', cookies[0], { ...themeBody, email: bob })
    assert.deepEqual(await json('/theme?email=' + bob, cookies[0]), { state: theme })
    assert.equal((await request('/theme', cookies[1])).status, 403)
    assert.equal(readAccountTheme(bob), null)

    await json('/antigravity-instructions', cookies[0], { ...antigravityBody, email: bob })
    assert.deepEqual(await json('/antigravity-instructions?email=' + bob, cookies[0]), antigravityBody)
    assert.deepEqual(await json('/antigravity-instructions', cookies[0], { state: { disableMewInstructions: false }, initialize: true }), antigravityBody)
    assert.equal((await request('/antigravity-instructions', cookies[1])).status, 403)
    assert.equal(readAccountAntigravityInstructions(bob), null)

    await json('/layout-presets', cookies[0], { ...layoutPresetsBody, email: bob })
    assert.deepEqual(await json('/layout-presets?email=' + bob, cookies[0]), layoutPresetsBody)
    assert.deepEqual(await json('/layout-presets', cookies[0], { state: [], initialize: true }), layoutPresetsBody, 'initialize does not overwrite saved presets')
    assert.equal(readAccountLayoutPresets(bob), null)
    assert.deepEqual(await json('/layout-presets', cookies[0], { state: [] }), { state: [] })
    assert.deepEqual(await json('/layout-presets', cookies[0], { ...layoutPresetsBody, initialize: true }), { state: [] }, 'initialize preserves intentionally empty presets')

    const expectedDesktop = {
      state: {
        dock: { version: 1, groups: [{ id: 'editor:main', kind: 'editor' }], tree: { id: 'editor:main' }, tabs: {}, active: {} },
        chrome: { sidebarOpen: true, agentOpen: true, terminalOpen: false, gitOpen: false },
      },
    }
    const aliceTabs = { tabs: [{ id: 'tab-a', label: 'Claude', runtime: 'claude', cwd: root }], activeId: 'tab-a' }
    const aliceOtherTabs = { tabs: [{ id: 'tab-b', label: 'Codex', runtime: 'codex', cwd: otherRoot }], activeId: 'tab-b' }
    const bobTabs = { tabs: [{ id: 'tab-bob', label: 'Claude', runtime: 'claude', cwd: root }], activeId: 'tab-bob' }
    writeAgentTabs(alice, root, aliceTabs)
    writeAgentTabs(alice, otherRoot, aliceOtherTabs)
    writeAgentTabs(bob, root, bobTabs)
    assert.deepEqual(await json('/agent-tabs/workspaces', cookies[0]), {
      workspaces: { [root]: aliceTabs, [otherRoot]: aliceOtherTabs },
    })
    assert.equal((await request('/agent-tabs/workspaces', cookies[1])).status, 403)

    assert.deepEqual(await json('/desktop-layout', cookies[0], { ...desktopLayoutBody, email: bob }), expectedDesktop)
    assert.deepEqual(await json('/desktop-layout?email=' + bob, cookies[0]), expectedDesktop)
    assert.deepEqual(await json('/desktop-layout', cookies[0], { state: { dock: null, chrome: { sidebarOpen: false } }, initialize: true }), expectedDesktop)
    assert.equal(readAccountDesktopLayout(bob), null)

    await json('/root-projects', cookies[0], { ...projectsBody, icons: { [root]: 'i:stale' }, email: bob })
    writeRootProjects(bob, { paths: [otherRoot], icons: {} })
    assert.deepEqual(readRootProjects(alice)?.paths, [root])
    assert.deepEqual(readRootProjects(alice)?.icons, {}, 'account writes cannot replace shared project icons')
    assert.deepEqual(readRootProjects(bob)?.paths, [otherRoot])

    await json('/workspace', cookies[0], { workspacePath: root, state: { marker: 'Alice first' }, email: bob })
    await json('/workspace', cookies[0], { workspacePath: otherRoot, state: { marker: 'Alice other' } })
    writeWorkspaceUi(bob, root, { marker: 'Bob' })
    assert.deepEqual(await json('/workspace' + workspaceQuery + '&email=' + bob, cookies[0]), { state: { marker: 'Alice first' } })
    assert.deepEqual(await json('/workspace?workspace=' + encodeURIComponent(otherRoot), cookies[0]), { state: { marker: 'Alice other' } })
    assert.deepEqual(readWorkspaceUi(bob, root), { marker: 'Bob' })

    const tab = (id: string) => ({ id, label: id, sessionIds: { legacy: 'session-' + id } })
    writeAgentTabs(bob, root, { tabs: [tab('bob')], activeId: 'bob' })
    for (const [cookie, workspacePath, id] of [
      [cookies[0], root, 'alice-first'], [cookies[0], otherRoot, 'alice-other'],
    ]) await json('/agent-tabs', cookie, { workspacePath, tabs: [tab(id)], activeId: id, email: bob })
    assert.deepEqual(await json('/agent-tabs' + workspaceQuery + '&email=' + bob, cookies[0]), {
      state: { tabs: [tab('alice-first')], activeId: 'alice-first' },
      claims: [
        { workspacePath: root, tabId: 'alice-first', sessionId: 'session-alice-first' },
        { workspacePath: otherRoot, tabId: 'alice-other', sessionId: 'session-alice-other' },
      ],
    }, 'session claims include other roots of this account without borrowing another account')
  })

  await t.test('the shared error policy preserves invalid-theme 400 and generic non-secret 500 responses', async () => {
    const logged = t.mock.method(console, 'error', () => {})
    const invalidTheme = await request('/theme', cookies[0], { state: [] })
    assert.equal(invalidTheme.status, 400)
    assert.deepEqual(await invalidTheme.json(), { error: 'Invalid theme settings' })
    const invalidAntigravity = await request('/antigravity-instructions', cookies[0], { state: { disableMewInstructions: 'yes' } })
    assert.equal(invalidAntigravity.status, 400)
    assert.deepEqual(await invalidAntigravity.json(), { error: 'Invalid Antigravity instructions setting' })
    const invalidPresets = await request('/layout-presets', cookies[0], { state: {} })
    assert.equal(invalidPresets.status, 400)
    assert.deepEqual(await invalidPresets.json(), { error: 'Invalid layout presets' })
    const invalidDesktop = await request('/desktop-layout', cookies[0], { state: [] })
    assert.equal(invalidDesktop.status, 400)
    assert.deepEqual(await invalidDesktop.json(), { error: 'Invalid desktop layout' })
    const invalidWorkspace = await request('/workspace', cookies[0], { workspacePath: root, state: [] })
    assert.equal(invalidWorkspace.status, 500)
    assert.deepEqual(await invalidWorkspace.json(), { error: 'Internal error' })
    assert.equal(logged.mock.callCount(), 1)
    assert.deepEqual(await json('/workspace' + workspaceQuery, cookies[0]), { state: { marker: 'Alice first' } }, 'failed writes preserve prior data')
  })

  await t.test('editor tabs merge projects across devices and isolate account and workspace keys', async () => {
    const docs = { panes: [{ id: 'main', tabs: [{ path: 'README.md' }], activePath: 'README.md' }] }
    const files = { panes: [{ id: 'main', tabs: [{ path: 'index.ts' }], activePath: 'index.ts' }] }
    const first = await json('/editor-tabs', cookies[0], { workspacePath: root, project: 'docs', state: docs, email: bob }) as StoredEditorTabsSnapshot
    assert.deepEqual(first.state, { docs })
    const merged = await json('/editor-tabs', cookies[0], { workspacePath: root, project: '.workspace', state: files })
    assert.deepEqual(merged, { state: { docs, '.workspace': files }, revision: first.revision + 1 })
    assert.deepEqual(await json('/editor-tabs', cookies[0], { workspacePath: root, project: 'docs', state: files, initialize: true }), merged, 'a second device cannot initialize over saved account tabs')
    await json('/workspace', cookies[0], { workspacePath: root, state: { tabs: { docs: files } } })
    assert.deepEqual(await json('/editor-tabs' + workspaceQuery + '&email=' + bob, cookies[0]), merged)
    assert.deepEqual(readEditorTabs(bob, root), { state: null, revision: 0 })
    assert.deepEqual(await json('/editor-tabs?workspace=' + encodeURIComponent(otherRoot), cookies[0]), { state: null, revision: 0 })
  })

  await t.test('editor and agent tab signals reach only the owning account and failed writes emit no signal', async () => {
    async function connect(cookie?: string) {
      const ws = new WebSocket(origin.replace('http:', 'ws:') + '/api/presence', { headers: cookie ? { Cookie: cookie } : {} })
      clients.push(ws)
      const signals: unknown[] = []
      ws.on('message', raw => {
        const message = JSON.parse(raw.toString())
        if (['editor-tabs', 'agent-tabs', 'antigravity-instructions', 'layout-presets', 'desktop-layout'].includes(message.type)) signals.push(message)
      })
      await once(ws, 'open')
      return signals
    }
    const aliceOne = await connect(cookies[0]), aliceTwo = await connect(cookies[0])
    const retired = new WebSocket(origin.replace('http:', 'ws:') + '/api/presence', { headers: { Cookie: cookies[1] } })
    await assert.rejects(once(retired, 'open'), /401/)
    async function flushSignals() {
      await Promise.all(clients.map(async ws => {
        const pong = once(ws, 'pong')
        ws.ping()
        await pong
      }))
    }
    await json('/editor-tabs', cookies[0], editorTabsBody)
    await flushSignals()
    const expected: unknown[] = [{ type: 'editor-tabs', workspacePath: root }]
    assert.deepEqual(aliceOne, expected)
    assert.deepEqual(aliceTwo, expected)

    const logged = t.mock.method(console, 'error', () => {})
    const failed = await request('/editor-tabs', cookies[0], { ...editorTabsBody, state: [] })
    assert.equal(failed.status, 500)
    assert.deepEqual(await failed.json(), { error: 'Internal error' })
    assert.equal(logged.mock.callCount(), 1)
    await flushSignals()
    assert.deepEqual(aliceOne, expected)
    assert.deepEqual(aliceTwo, expected)

    await json('/agent-tabs', cookies[0], tabsBody)
    await flushSignals()
    expected.push({ type: 'agent-tabs', workspacePath: root })
    assert.deepEqual(aliceOne, expected)
    assert.deepEqual(aliceTwo, expected)

    const failedAgent = await request('/agent-tabs', cookies[0], { ...tabsBody, tabs: null })
    assert.equal(failedAgent.status, 500)
    assert.deepEqual(await failedAgent.json(), { error: 'Internal error' })
    assert.equal(logged.mock.callCount(), 2)
    await flushSignals()
    assert.deepEqual(aliceOne, expected)
    assert.deepEqual(aliceTwo, expected)

    const invalidAntigravity = await request('/antigravity-instructions', cookies[0], { state: [] })
    assert.equal(invalidAntigravity.status, 400)
    await flushSignals()
    assert.deepEqual(aliceOne, expected)

    await json('/antigravity-instructions', cookies[0], antigravityBody)
    await flushSignals()
    expected.push({ type: 'antigravity-instructions' })
    assert.deepEqual(aliceOne, expected)
    assert.deepEqual(aliceTwo, expected)

    assert.equal((await request('/layout-presets', cookies[0], { state: 'bad' })).status, 400)
    assert.equal((await request('/desktop-layout', cookies[0], { state: 'bad' })).status, 400)
    await flushSignals()
    assert.deepEqual(aliceOne, expected)

    await json('/layout-presets', cookies[0], layoutPresetsBody)
    await flushSignals()
    expected.push({ type: 'layout-presets' })
    assert.deepEqual(aliceOne, expected)
    assert.deepEqual(aliceTwo, expected)

    await json('/desktop-layout', cookies[0], desktopLayoutBody)
    await flushSignals()
    expected.push({ type: 'desktop-layout' })
    assert.deepEqual(aliceOne, expected)
    assert.deepEqual(aliceTwo, expected)
  })
})
