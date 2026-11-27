import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDemoTransport, demoFetch } from './transport.ts'
import { DemoWorkspaceStore } from './workspace-store.ts'
import { DEMO_DATABASE_ID } from './http-database.ts'
import fs from 'node:fs'
import { MEWPET_ANIMATIONS, type MewpetSkinCatalog } from '../../shared/mewpet-skins.ts'
import { THEME_PRESETS } from '../../shared/theme.ts'
import { createDemoSocketFactory } from './socket.ts'
import type { AdminUser } from '../api/client.ts'
import { defaultCapabilities, type AccessSettings } from '../../shared/access-policy.ts'

function write(method: string, body: unknown): RequestInit { return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } }
async function data(store: DemoWorkspaceStore, path: string, init?: RequestInit) {
  const response = await demoFetch(store, path, init)
  assert.equal(response.status, 200, `${path}: ${await response.clone().text()}`)
  return response.json()
}

test('account themes migrate once, notify presence and stay in the visitor memory store', async () => {
  const store = new DemoWorkspaceStore(), other = new DemoWorkspaceStore(), factory = createDemoSocketFactory(store)
  const socket = factory('ws://demo.test/api/presence'), messages: { type: string }[] = []
  socket.onmessage = event => messages.push(JSON.parse(String(event.data)))
  try {
    await new Promise(resolve => setTimeout(resolve, 0))
    const initial = { palette: THEME_PRESETS[1].palette, custom: [] }
    assert.deepEqual(await data(store, '/api/user-ui/theme'), { state: null })
    assert.deepEqual(await data(store, '/api/user-ui/theme', write('PUT', { state: initial, initialize: true })), { state: initial })
    assert.deepEqual(await data(store, '/api/user-ui/theme', write('PUT', { state: { ...initial, palette: THEME_PRESETS[0].palette }, initialize: true })), { state: initial })
    assert.deepEqual(await data(other, '/api/user-ui/theme'), { state: null })
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(messages.filter(message => message.type === 'theme').length, 1)
    store.reset()
    assert.deepEqual(await data(store, '/api/user-ui/theme'), { state: null })
  } finally { factory.close(); store.close(); other.close() }
})

test('file saves, version revalidation, search and Git agree through HTTP', async () => {
  const store = new DemoWorkspaceStore()
  const initial = await data(store, '/api/file?project=docs&path=welcome.md')
  const head = await demoFetch(store, '/api/raw?project=docs&path=welcome.md', { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(head.body, null)
  assert.equal(Number(head.headers.get('Content-Length')), Buffer.byteLength(initial.content))
  assert.equal((await demoFetch(store, '/api/raw?project=docs&path=missing.md', { method: 'HEAD' })).status, 404)
  const unchanged = await data(store, `/api/file?project=docs&path=welcome.md&version=${initial.version.tag}`)
  assert.equal(unchanged.unchanged, true)
  assert.equal(unchanged.content, undefined)
  await data(store, '/api/file', write('PUT', { path: 'welcome.md', project: 'docs', content: initial.content + '\nMoonlight idea\n', expectedContent: initial.content }))
  const search = await data(store, '/api/search?q=Moonlight&project=.workspace')
  assert.equal(search.results[0].path, 'docs/welcome.md')
  const files = await data(store, '/api/search/files?q=*.ts')
  assert.ok(files.results.some((file: { path: string }) => file.path === 'shared/task-list.ts'))
  const working = await data(store, '/api/git/working-tree')
  assert.deepEqual(working.files, [{ path: 'docs/welcome.md', status: 'M' }])
  const diff = await data(store, '/api/git/working-tree/diff?file=docs%2Fwelcome.md')
  assert.match(diff.diff, /\+Moonlight idea/)
  const commit = await data(store, '/api/git/commit', write('POST', { title: 'Add moonlight idea', files: ['docs/welcome.md'] }))
  assert.ok(commit.hash)
  assert.equal((await data(store, '/api/git/working-tree')).files.length, 0)
  const history = await data(store, '/api/file-history?path=welcome.md&project=docs')
  assert.equal(history.history[0].hash, commit.hash)
})

test('new, rename, copy and delete appear in the shared explorer', async () => {
  const store = new DemoWorkspaceStore()
  await data(store, '/api/new-folder', write('POST', { relPath: 'notes', project: '.workspace' }))
  await data(store, '/api/new-document', write('POST', { relPath: 'notes/idea.md', title: 'Idea', project: '.workspace' }))
  await data(store, '/api/rename', write('POST', { oldPath: 'notes/idea.md', newPath: 'notes/next.md' }))
  const duplicate = await data(store, '/api/copy', write('POST', { path: 'notes/next.md' }))
  const tree = await data(store, '/api/tree?path=notes&v=1')
  assert.equal(tree.entries.length, 2)
  await data(store, `/api/file?path=${encodeURIComponent(duplicate.relPath)}`, { method: 'DELETE' })
  assert.equal((await data(store, '/api/tree?path=notes&v=1')).entries.length, 1)
})

test('demo file and page creation adds descriptions only inside the Wiki', async () => {
  const store = new DemoWorkspaceStore()
  await data(store, '/api/new-document', write('POST', { relPath: 'wiki/README.md', title: 'Wiki', project: '.workspace' }))
  await data(store, '/api/new-document', write('POST', { relPath: 'public.md', title: 'Public', project: 'docs' }))
  assert.match(store.readFile('wiki/README.md').content, /^description: "Wiki"$/m)
  assert.doesNotMatch(store.readFile('public.md', 'docs').content, /^description:/m)

  const wiki = await data(store, '/api/docs/pages/create', write('POST', { path: 'wiki', name: 'Guide', project: '.workspace' }))
  const publicDoc = await data(store, '/api/docs/pages/create', write('POST', { path: '', name: 'Guide', project: 'docs' }))
  assert.match(store.readFile(wiki.path).content, /^description: "Guide"$/m)
  assert.doesNotMatch(store.readFile(publicDoc.path, 'docs').content, /^description:/m)
})

test('external file paths and agent directories remain absolute after a nested workspace switch', async () => {
  const store = new DemoWorkspaceStore(), docs = `${store.workspacePath}/docs`
  store.openWorkspace(docs)
  const entries = await data(store, `/api/fs/entries?path=${encodeURIComponent(docs)}`)
  const welcome = entries.entries.find((entry: { name: string }) => entry.name === 'welcome.md')
  assert.equal(welcome.path, `${docs}/welcome.md`)
  assert.equal((await data(store, `/api/fs/file?path=${encodeURIComponent(welcome.path)}`)).content, store.readFile('welcome.md').content)
  const created = await data(store, '/api/fs/folder', write('POST', { parent: docs, name: 'ideas' }))
  assert.equal(created.path, `${docs}/ideas`)
  const dirs = await data(store, `/api/fs/dirs?path=${encodeURIComponent(docs)}`)
  assert.ok(dirs.dirs.some((directory: { path: string }) => directory.path === `${docs}/ideas`))
  const renamed = await data(store, '/api/fs/rename', write('POST', { path: created.path, name: 'next' }))
  assert.equal(renamed.path, `${docs}/next`)
  assert.equal((await data(store, '/api/agent-cwd?path=next')).cwd, `${docs}/next`)
  assert.equal((await data(store, `/api/agent-cwd?path=docs&base=${encodeURIComponent(store.workspacePath)}`)).cwd, docs)
  const suggestions = await data(store, '/api/agent-cwd/suggestions?input=n')
  assert.equal(suggestions.directory, docs)
  assert.equal(suggestions.prefix, 'n')
  assert.deepEqual(suggestions.dirs, [{ name: 'next', path: `${docs}/next` }])
})

test('SSE content search returns matches followed by an explicit completion event', async () => {
  const store = new DemoWorkspaceStore()
  const response = await demoFetch(store, '/api/search/stream?q=Mew&project=docs')
  assert.match(response.headers.get('Content-Type') ?? '', /text\/event-stream/)
  const text = await response.text()
  assert.match(text, /event: result\ndata: /)
  assert.match(text, /event: done\ndata: .*"state":"ready"/)
})

test('editor tabs stay independent of device layout writes in the demo memory store', async () => {
  const store = new DemoWorkspaceStore(), other = new DemoWorkspaceStore()
  try {
    const url = `/api/user-ui/editor-tabs?workspace=${encodeURIComponent(store.workspacePath)}`
    const original = await data(store, url)
    const state = { panes: [{ id: 'main', tabs: [], activePath: null }], layout: { kind: 'leaf', pane: 'main' }, focusedPaneId: 'main' }
    const saved = await data(store, '/api/user-ui/editor-tabs', write('PUT', { workspacePath: store.workspacePath, project: '.workspace', state }))
    assert.deepEqual(saved, { state: { '.workspace': state }, revision: 1 })
    await data(store, '/api/user-ui/workspace', write('PUT', { workspacePath: store.workspacePath, state: { tabs: original.state } }))
    assert.deepEqual(await data(store, url), saved)
    assert.deepEqual(await data(store, '/api/user-ui/editor-tabs', write('PUT', { workspacePath: store.workspacePath, project: '.workspace', state: original.state['.workspace'], initialize: true })), saved)
    assert.deepEqual(await data(other, url), original, 'separate visitors do not share tabs')
    store.reset()
    assert.deepEqual(await data(store, url), original)
  } finally { store.close(); other.close() }
})

test('workspace UI, runtime defaults and icons round trip independently', async () => {
  const store = new DemoWorkspaceStore()
  const state = { chrome: { sidebarOpen: false }, tabs: {} }
  await data(store, '/api/user-ui/workspace', write('PUT', { workspacePath: store.workspacePath, state }))
  assert.deepEqual((await data(store, `/api/user-ui/workspace?workspace=${encodeURIComponent(store.workspacePath)}`)).state, state)
  await data(store, '/api/agent-defaults/codex', write('PUT', { modelId: 'demo-model', modeId: 'default' }))
  assert.equal((await data(store, '/api/agent-defaults/codex')).settings.modeId, 'default')
  await data(store, '/api/project-icons', write('PUT', { path: store.workspacePath, icon: '🚀' }))
  assert.deepEqual((await data(store, '/api/project-icons/read', write('POST', { paths: [store.workspacePath] }))).icons, { [store.workspacePath]: '🚀' })
  const runtimes = await data(store, '/api/agent-runtimes')
  assert.equal(runtimes.runtimes[0].id, 'codex')
})

test('database creation and cell changes use the same visitor state and publish events', async () => {
  const store = new DemoWorkspaceStore(), events: string[] = []
  store.subscribe(event => { if (event.type === 'state' && event.key?.startsWith('db-event:')) events.push(event.key) })
  const view = await data(store, `/api/db/${DEMO_DATABASE_ID}?project=docs`)
  const rootView = await data(store, `/api/db/${DEMO_DATABASE_ID}?project=.workspace`)
  const rowId = view.rows[0].id
  await data(store, `/api/db/${view.id}/rows/${rowId}`, write('PATCH', { project: 'docs', columnId: 'status', value: '완료' }))
  assert.equal((await data(store, `/api/db/${view.id}?project=docs`)).rows[0].cells.status, '완료')
  assert.equal(events.length, 1)
  const event = store.getState<{ event: { type: string } } | null>(events[0], null)
  assert.equal(event?.event.type, 'row.update')
  const created = await data(store, '/api/db', write('POST', { title: 'Ideas', project: 'docs' }))
  assert.deepEqual(created.columns.map((column: { name: string; type: string }) => [column.name, column.type]), [['제목', 'text'], ['텍스트', 'text']])
  assert.deepEqual(created.rows.map((row: { cells: Record<string, string> }) => created.columns.map((column: { id: string }) => row.cells[column.id])), [
    ['항목 1', '첫 번째 내용'], ['항목 2', '두 번째 내용'],
  ])
  assert.deepEqual((await data(store, `/api/db/${created.id}?project=docs`)).rows, created.rows)
  const inserted = await data(store, `/api/db/${created.id}/rows`, write('POST', { project: 'docs' }))
  const saved = await data(store, `/api/db/${created.id}?project=docs`)
  assert.equal(saved.rows.length, 3)
  assert.equal(saved.rows.at(-1).id, inserted.id)
  assert.equal((await data(store, `/api/db/${DEMO_DATABASE_ID}?project=.workspace`)).rows[0].cells.status, rootView.rows[0].cells.status)
})

test('table imports in the demo retain strings, normalize primary fields and omit example rows', async () => {
  const store = new DemoWorkspaceStore()
  const table = { columns: ['Name', 'Value'], rows: [['', '003'], ['', 'false']] }
  const imported = await data(store, '/api/db', write('POST', { project: 'docs', title: 'Imported', table }))
  assert.deepEqual(imported.columns.map((column: { name: string; type: string }) => [column.name, column.type]), [['제목', 'text'], ['Name', 'text'], ['Value', 'text']])
  assert.deepEqual(imported.rows.map((row: { cells: Record<string, string> }) => imported.columns.map((column: { id: string }) => row.cells[column.id])), [['항목 1', '', '003'], ['항목 2', '', 'false']])
  assert.deepEqual((await data(store, `/api/db/${imported.id}?project=docs&allRows=true`)).rows, imported.rows)
  const empty = await data(store, '/api/db', write('POST', { project: 'docs', title: 'Empty', table: { columns: ['A'], rows: [] } }))
  assert.deepEqual(empty.rows, [])
  assert.equal((await demoFetch(store, '/api/db', write('POST', { project: 'docs', table: { columns: [], rows: [] } }))).status, 400)
})

test('unsupported and cross-origin requests never call a native network function', async () => {
  const nativeFetch = globalThis.fetch, store = new DemoWorkspaceStore()
  let networkCalls = 0
  globalThis.fetch = (() => { networkCalls++; throw new Error('No real network') }) as typeof fetch
  try {
    assert.equal((await demoFetch(store, '/api/unknown')).status, 501)
    assert.equal((await demoFetch(store, 'https://outside.example/api/file')).status, 403)
    assert.equal((await demoFetch(store, '/api/file?path=README.md', { method: 'POST' })).status, 405)
    assert.equal((await demoFetch(store, '/api/file', write('PUT', { path: '/etc/passwd', content: 'bad' }))).status, 404)
    assert.equal(networkCalls, 0)
  } finally { globalThis.fetch = nativeFetch }
})

test('the demo rejects retired member chat endpoints but still provides member profiles', async () => {
  const store = new DemoWorkspaceStore()
  try {
    assert.equal(Object.hasOwn(store.capabilities, 'chat'), false)
    assert.equal((await demoFetch(store, '/api/chat')).status, 501)
    assert.equal((await demoFetch(store, '/api/chat', write('POST', { text: 'hello' }))).status, 501)
    assert.equal((await demoFetch(store, '/api/chat/read', write('POST', { conversation: 'group' }))).status, 501)
    assert.ok((await data(store, '/api/member-profiles')).members.length > 0)
  } finally { store.close() }
})

test('request cancellation and transport shutdown cleanly reject work', async () => {
  const store = new DemoWorkspaceStore(), controller = new AbortController()
  controller.abort()
  await assert.rejects(demoFetch(store, '/api/auth/me', { signal: controller.signal }), { name: 'AbortError' })
  let socketClosed = 0
  const factory = Object.assign(() => { throw new Error('unused') }, { close() { socketClosed++ } })
  const transport = createDemoTransport(store, factory)
  transport.close(); transport.close()
  await assert.rejects(transport.fetch('/api/auth/me'), /종료/)
  assert.equal(socketClosed, 1)
})

test('profile updates use the real account contract without introducing real credentials', async () => {
  const store = new DemoWorkspaceStore()
  const saved = await data(store, '/api/auth/profile', write('PUT', { displayName: '  My demo name  ', avatarDataUrl: null }))
  assert.equal(saved.ok, true)
  assert.equal(saved.profile.displayName, 'My demo name')
  assert.equal((await data(store, '/api/auth/me')).displayName, 'My demo name')
  assert.equal((await data(store, '/api/auth/me')).hasPassword, false)
  assert.equal((await demoFetch(store, '/api/auth/profile', write('PUT', { displayName: '', avatarDataUrl: null }))).status, 400)
  assert.equal((await demoFetch(store, '/api/auth/profile', write('PUT', { displayName: 'Valid', avatarDataUrl: 'https://outside.example/avatar.png' }))).status, 400)
  for (const path of ['/api/auth/login', '/api/auth/change-password']) {
    const response = await demoFetch(store, path, write('POST', { email: 'real@example.test', password: 'never store credentials' }))
    assert.equal(response.status, 501)
    assert.match((await response.json()).error, /실제 계정/)
  }
})

test('administrator password resets preserve demo account identity and access without issuing real credentials', async t => {
  const store = new DemoWorkspaceStore(), other = new DemoWorkspaceStore()
  t.after(() => { store.close(); other.close() })
  const subject = 'member@example.test'
  await data(store, '/api/admin/access/feature', write('PUT', { subject, feature: 'terminal', enabled: true }))
  await data(store, '/api/admin/access/path', write('PUT', { subject, project: '.workspace', path: 'src', access: 'deny' }))
  const users = await data(store, '/api/admin/users') as AdminUser[]
  const settings = await data(store, '/api/admin/access')
  const permissions = await data(store, '/api/admin/access/path?project=.workspace&path=src')
  const reset = await data(store, `/api/admin/users/${encodeURIComponent(subject)}/reset-password`, { method: 'POST' })
  assert.deepEqual(reset, { ok: true, email: subject, tempPassword: 'DEMO-ONLY-NOT-A-PASSWORD' })
  assert.deepEqual(await data(store, '/api/admin/users'), users.map(user => user.email === subject ? { ...user, mustChangePassword: true } : user))
  assert.deepEqual(await data(store, '/api/admin/access'), settings)
  assert.deepEqual(await data(store, '/api/admin/access/path?project=.workspace&path=src'), permissions)
  assert.deepEqual(await data(other, '/api/admin/users'), users)
  assert.deepEqual(store.gitWorkingTree().files, [])
  store.reset()
  assert.deepEqual(await data(store, '/api/admin/users'), users)
})

test('demo password resets protect self and passwordless accounts and require an owner POST', async t => {
  const store = new DemoWorkspaceStore()
  t.after(() => store.close())
  const current = store.authStatus().email!
  const users = await data(store, '/api/admin/users') as AdminUser[]
  const passwordless: AdminUser = { email: 'mewlink@example.test', displayName: 'Mewlink member', role: 'member', hasPassword: false, mustChangePassword: false, createdAt: 0 }
  store.setState('admin-users', [...users, passwordless])
  const before = await data(store, '/api/admin/users')
  for (const [subject, status] of [[current, 400], [passwordless.email, 400], ['missing@example.test', 404]] as const) {
    const response = await demoFetch(store, `/api/admin/users/${encodeURIComponent(subject)}/reset-password`, { method: 'POST' })
    assert.equal(response.status, status)
  }
  assert.equal((await demoFetch(store, '/api/admin/users/member%40example.test/reset-password')).status, 405)
  assert.deepEqual(await data(store, '/api/admin/users'), before)
  const auth = store.authStatus()
  for (const role of ['manager', 'member', 'guest'] as const) {
    store.authStatus = () => ({ ...auth, role })
    assert.equal((await demoFetch(store, '/api/admin/users/member%40example.test/reset-password', { method: 'POST' })).status, 403)
  }
  store.authStatus = () => auth
  assert.deepEqual(await data(store, '/api/admin/users'), before)
})

test('new demo password accounts can reset passwords in every account role', async t => {
  const store = new DemoWorkspaceStore()
  t.after(() => store.close())
  for (const role of ['member', 'manager', 'owner']) {
    const email = `new-${role}@example.test`
    await data(store, '/api/admin/users', write('POST', { email, role }))
    assert.deepEqual(await data(store, `/api/admin/users/${encodeURIComponent(email)}/reset-password`, { method: 'POST' }), { ok: true, email, tempPassword: 'DEMO-ONLY-NOT-A-PASSWORD' })
    const user = (await data(store, '/api/admin/users') as AdminUser[]).find(user => user.email === email)!
    assert.equal(user.role, role)
    assert.equal(user.hasPassword, true)
    assert.equal(user.mustChangePassword, true)
  }
})

test('demo account feature reset restores role defaults and preserves other accounts and file rules', async t => {
  const store = new DemoWorkspaceStore()
  t.after(() => store.close())
  const users = await data(store, '/api/admin/users') as AdminUser[]
  const owner = store.authStatus().email!, member = 'member@example.test'
  for (const [subject, role] of [[member, 'member'], [owner, 'owner'], ['guest', 'guest']] as const) {
    const otherSubject = subject === member ? owner : member
    await data(store, '/api/admin/access/feature', write('PUT', { subject, feature: 'filesRead', enabled: false }))
    await data(store, '/api/admin/access/feature', write('PUT', { subject, feature: 'filesWrite', enabled: false }))
    await data(store, '/api/admin/access/feature', write('PUT', { subject: otherSubject, feature: 'terminal', enabled: false }))
    for (const project of ['docs', '.workspace']) await data(store, '/api/admin/access/path', write('PUT', { subject, project, path: '', access: 'deny' }))
    const before = await data(store, '/api/admin/access') as AccessSettings
    const rules = store.getState('admin-path-rules', {})
    const result = await data(store, '/api/admin/access/features/reset', write('POST', { subject })) as AccessSettings
    const row = result.rows.find(row => row.subject === subject)!
    assert.deepEqual(row.overrides, {})
    assert.deepEqual(row.capabilities, defaultCapabilities(role))
    assert.equal(row.role, role)
    assert.deepEqual(result.rows.filter(row => row.subject !== subject), before.rows.filter(row => row.subject !== subject))
    assert.deepEqual(store.getState('admin-path-rules', {}), rules)
    assert.deepEqual(await data(store, '/api/admin/users'), users)
    assert.deepEqual(await data(store, '/api/admin/access'), result)
    assert.deepEqual(await data(store, '/api/admin/access/features/reset', write('POST', { subject })), result)
  }
})

test('demo feature reset requires an owner POST and an exact account or guest subject', async t => {
  const store = new DemoWorkspaceStore()
  t.after(() => store.close())
  const subject = 'member@example.test', route = '/api/admin/access/features/reset'
  await data(store, '/api/admin/access/feature', write('PUT', { subject, feature: 'terminal', enabled: true }))
  const before = await data(store, '/api/admin/access')
  assert.equal((await demoFetch(store, route)).status, 405)
  for (const body of [{}, { subject: null }, { subject: 1 }, { subject: 'missing@example.test' }, { subject: subject.toUpperCase() }, { subject: ` ${subject} ` }]) {
    assert.equal((await demoFetch(store, route, write('POST', body))).status, 400)
  }
  const auth = store.authStatus()
  for (const role of ['member', 'manager', 'guest'] as const) {
    store.authStatus = () => ({ ...auth, role })
    assert.equal((await demoFetch(store, route, write('POST', { subject }))).status, 403)
  }
  store.authStatus = () => auth
  assert.deepEqual(await data(store, '/api/admin/access'), before)
})

test('the demo pet reuses shipped sprite manifests and fetches only allowlisted public assets', async () => {
  const store = new DemoWorkspaceStore(), catalog = await data(store, '/api/mewpet/skins') as MewpetSkinCatalog
  assert.equal(catalog.canManage, false)
  assert.equal(catalog.skins.length, 1)
  for (const action of MEWPET_ANIMATIONS) {
    const sprite = catalog.skins[0].sprites[action]!
    const png = fs.readFileSync(new URL(`../../assets/mewpet/capybara/source/${action}.png`, import.meta.url))
    assert.equal(sprite.width, png.readUInt32BE(16))
    assert.equal(sprite.height, png.readUInt32BE(20))
  }
  const original = globalThis.fetch, requests: string[] = []
  globalThis.fetch = (async input => { requests.push(String(input)); return new Response('sprite', { headers: { 'Content-Type': 'image/webp' } }) }) as typeof fetch
  try {
    const response = await demoFetch(store, catalog.skins[0].sprites.idle.url)
    assert.equal(await response.text(), 'sprite')
    assert.deepEqual(requests, ['https://demo.mew.test/demo/mewcat/capybara/idle.webp'])
    assert.equal((await demoFetch(store, '/api/mewpet/skins/private/idle')).status, 501)
    assert.equal((await demoFetch(store, catalog.skins[0].sprites.idle.url, { method: 'POST' })).status, 405)
    assert.equal(requests.length, 1)
  } finally { globalThis.fetch = original }
})
