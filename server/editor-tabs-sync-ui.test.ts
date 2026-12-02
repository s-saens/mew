import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'rolldown'
import { Window } from 'happy-dom'

const stored = (paths: string[], activePath = paths.at(-1) ?? null) => ({
  panes: [{ id: 'main', tabs: paths.map(path => ({ path, preview: false, viewMode: 'hotview' })), activePath }],
  layout: { kind: 'leaf', pane: 'main' }, focusedPaneId: 'main',
})
type StoredState = ReturnType<typeof stored>
type FileTab = { path: string; content: string; savedContent: string; status: string; statusMessage?: string; editable: boolean; loading?: boolean; revalidating?: boolean }
type Device = {
  account: { hydrated: boolean }
  editor: {
    hydrated: boolean; tabs: FileTab[]; activePath: string | null; activeTab: FileTab | null
    openFile(path: string, options: { preview: boolean; forceNewTab?: boolean }): Promise<void>
    setActivePath(path: string): void; closeTab(path: string): void; updateTabContent(path: string, content: string): void; forgetProject(project: string): void
  }
}
type FixtureWindow = Window & { devices: Record<string, Device>; failures: string[]; editorProject?: string; workspacePath: string | null; renderDevices(): void; unmountFixture(): void }
const delay = () => new Promise(resolve => setTimeout(resolve, 5))
async function until(check: () => boolean, message: string) {
  const deadline = Date.now() + 5000
  while (!check() && Date.now() < deadline) await delay()
  assert.ok(check(), message)
}
function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

test('account editor tab hooks propagate live metadata without echoing or losing local drafts', { timeout: 25_000 }, async t => {
  const source = `
import React from ${JSON.stringify(import.meta.resolve('react'))};
import {createRoot} from ${JSON.stringify(import.meta.resolve('react-dom/client'))};
import {useTabs} from ${JSON.stringify(new URL('../src/hooks/useTabs.ts', import.meta.url).pathname)};
import {useAccountEditorTabs} from ${JSON.stringify(new URL('../src/hooks/use-account-editor-tabs.ts', import.meta.url).pathname)};
import {I18nProvider} from ${JSON.stringify(new URL('../src/i18n.tsx', import.meta.url).pathname)};
const noop=()=>{};
window.devices={};window.failures=[];
function Device({id}){
  const account=useAccountEditorTabs('owner@example.test',window.workspacePath,error=>window.failures.push(String(error)));
  const editor=useTabs(window.editorProject||'docs',noop,error=>window.failures.push(String(error)),window.workspacePath??undefined,account.tabs,account.change,account.hydrated,undefined,'owner@example.test');
  React.useEffect(()=>{window.devices[id]={account,editor}});return null;
}
const root=createRoot(document.getElementById('root'));
window.unmountFixture=()=>root.unmount();
window.renderDevices=()=>root.render(<React.StrictMode><I18nProvider><Device id="a"/><Device id="b"/></I18nProvider></React.StrictMode>);
window.renderDevices();`
  const bundle = await build({
    input: 'virtual:account-editor-tabs.tsx', write: false, platform: 'browser', output: { format: 'iife' },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    plugins: [{ name: 'account-editor-tabs-fixture', resolveId(id) {
      if (id === 'virtual:account-editor-tabs.tsx') return id
      if (id.endsWith('.css')) return 'virtual:style'
    }, load(id) {
      if (id === 'virtual:account-editor-tabs.tsx') return source
      if (id === 'virtual:style') return ''
    } }],
  })
  const code = bundle.output.find(item => item.type === 'chunk')!.code
  async function fixture(initial: Record<string, StoredState> | null, options: { holdHydration?: boolean; failHydration?: boolean; holdSave?: boolean; failSave?: boolean; holdValidation?: boolean; project?: string; startWithoutRoot?: boolean; browserTabs?: Record<string, StoredState> } = {}) {
    const win = new Window({ url: 'http://mew-editor-tabs.test/' }) as FixtureWindow
    win.console.timeStamp = () => {}
    win.editorProject = options.project
    win.workspacePath = options.startWithoutRoot ? null : '/fixture'
    win.addEventListener('error', event => { win.failures?.push('message' in event ? String(event.message) : event.type) })
    win.document.body.innerHTML = '<div id="root"></div>'
    for (const [key, value] of Object.entries(options.browserTabs ?? { 'mew:open-tabs:docs@/fixture': stored(['stale-device.md']) })) {
      win.localStorage.setItem(key, JSON.stringify(value))
    }
    let remote = initial, revision = initial ? 1 : 0, failHydration = !!options.failHydration
    const hydration = deferred(), save = deferred(), validation = deferred()
    if (!options.holdHydration) hydration.resolve()
    if (!options.holdSave) save.resolve()
    if (!options.holdValidation) validation.resolve()
    const writes: { project: string; state: StoredState; initialize: boolean }[] = []
    const fileWrites: { path: string; content: string }[] = [], disk = new Map<string, string>()
    const fileReads: string[] = [], rawChecks: { route: string; path: string; method: string | undefined }[] = [], denied = new Set<string>(), missing = new Set<string>()
    let reads = 0
    const signal = () => win.dispatchEvent(new win.CustomEvent('mew:editor-tabs-changed', { detail: { workspacePath: '/fixture' } }))
    const response = (value: unknown, status = 200) => new win.Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
    win.fetch = async (input, init) => {
      const url = new URL(String(input), win.location.href)
      if (url.pathname === '/api/workspace') return response({ hasProject: true, path: '/fixture', projectPath: '/fixture', workspaceScopeVersion: 1 })
      if (url.pathname === '/api/raw' || url.pathname === '/api/fs/raw') {
        const path = url.searchParams.get('path')!
        rawChecks.push({ route: url.pathname, path, method: init?.method })
        await validation.promise
        return new win.Response(null, { status: denied.has(path) ? 403 : missing.has(path) ? 404 : 200 })
      }
      if (url.pathname === '/api/file-access') return response({ view: !denied.has(url.searchParams.get('path')!), edit: true })
      if (url.pathname === '/api/user-ui/editor-tabs') {
        if (init?.method !== 'PUT') {
          reads++
          await hydration.promise
          if (failHydration) return response({ error: 'Offline' }, 503)
          return response({ state: remote, revision })
        }
        const body = JSON.parse(String(init.body)) as typeof writes[number]
        writes.push(body)
        if (!body.initialize || !remote || !Object.hasOwn(remote, body.project)) {
          remote = { ...remote, [body.project]: body.state }; revision++
        }
        const saved = { state: remote, revision }
        queueMicrotask(signal)
        return response(saved)
      }
      if (url.pathname === '/api/file') {
        if (init?.method === 'PUT') {
          const body = JSON.parse(String(init.body)) as typeof fileWrites[number]
          fileWrites.push(body)
          if (options.failSave) return response({ error: 'Draft conflict' }, 409)
          await save.promise; disk.set(body.path, body.content)
          return response({ ok: true, content: body.content })
        }
        const path = url.searchParams.get('path')!
        fileReads.push(path)
        if (missing.has(path)) return response({ error: 'Not found' }, 404)
        if (denied.has(path)) return response({ error: 'Forbidden' }, 403)
        return response({ path, content: disk.get(path) ?? `Body ${path}`, editable: true })
      }
      return response([])
    }
    win.eval(code)
    const a = () => win.devices.a.editor, b = () => win.devices.b.editor
    return {
      win, a, b, writes, fileWrites, fileReads, rawChecks, denied, missing, hydration, save, validation, signal,
      get reads() { return reads },
      get remote() { return remote },
      recover() { failHydration = false; win.dispatchEvent(new win.Event('online')) },
      update(next: Record<string, StoredState>) { remote = next; revision++; signal() },
      async ready() { await until(() => !!win.devices.a?.editor.hydrated && !!win.devices.b?.editor.hydrated, 'Both device hooks should hydrate') },
      async close() { hydration.resolve(); save.resolve(); validation.resolve(); win.unmountFixture(); await win.happyDOM.abort(); win.close() },
    }
  }

  await t.test('unsupported and download-only files open read-only tabs without loading or saving binary bodies', async () => {
    const f = await fixture({ docs: stored(['restored.exe']) }, { holdValidation: true })
    try {
      await f.ready()
      await until(() => f.rawChecks.some(check => check.path === 'restored.exe'), 'Restored fallback should validate its file')
      assert.equal(f.a().activeTab?.revalidating, true, 'the toolbar waits for file validation')
      assert.equal(f.a().activeTab?.editable, false)
      f.validation.resolve()
      await until(() => f.a().activeTab?.revalidating === false, 'Restored file should validate')
      for (const path of ['new.exe', 'archive.zip', 'unknown.bin', 'mystery', 'app.apk', '@fs:/outside/data.bin']) {
        await f.a().openFile(path, { preview: false, forceNewTab: true })
        await until(() => f.a().activePath === path && f.a().activeTab?.revalidating === false, `Fallback ${path} should validate`)
        assert.equal(f.a().activeTab?.content, '')
        assert.equal(f.a().activeTab?.savedContent, '')
        assert.equal(f.a().activeTab?.editable, false)
        assert.equal(f.a().activeTab?.status, 'idle')
        f.a().updateTabContent(path, 'Must never become binary file contents')
        await delay()
        assert.equal(f.a().activeTab?.content, '', 'fallback tabs reject text updates')
      }
      assert.deepEqual(f.fileReads, [], 'neither device may decode unsupported file bodies')
      assert.deepEqual(f.fileWrites, [])
      assert.ok(f.rawChecks.every(check => check.method === 'HEAD'))
      assert.ok(f.rawChecks.some(check => check.route === '/api/fs/raw' && check.path === '/outside/data.bin'))
      assert.equal(f.win.failures.length, 0, f.win.failures.join('; '))
    } finally { await f.close() }
  })

  await t.test('fallback validation preserves permission and missing-file failures and live revocation', async () => {
    const f = await fixture({ docs: stored([]) })
    try {
      await f.ready()
      f.denied.add('denied.bin'); f.missing.add('missing.zip')
      for (const [path, status] of [['denied.bin', '403'], ['missing.zip', '404']]) {
        await f.a().openFile(path, { preview: false, forceNewTab: true })
        await until(() => f.a().activePath === path && f.a().activeTab?.status === 'error', `${path} should expose validation failure`)
        assert.equal(f.a().activeTab?.editable, false)
        assert.equal(f.a().activeTab?.loading, false)
        assert.equal(f.a().activeTab?.revalidating, false)
        assert.match(f.a().activeTab?.statusMessage ?? '', new RegExp(status))
      }
      await f.a().openFile('allowed.bin', { preview: false, forceNewTab: true })
      await until(() => f.a().activeTab?.path === 'allowed.bin' && f.a().activeTab?.revalidating === false, 'Allowed fallback should validate')
      f.denied.add('allowed.bin')
      f.win.dispatchEvent(new f.win.Event('mew:permissions-changed'))
      await until(() => !f.a().tabs.some(tab => tab.path === 'allowed.bin'), 'Permission revocation should remove the fallback')
      assert.deepEqual(f.fileReads, [])
      assert.deepEqual(f.fileWrites, [])
    } finally { await f.close() }
  })

  await t.test('authoritative hydration replaces stale browser tabs and live open, selection and close propagate once', async () => {
    const f = await fixture({ docs: stored(['server.md']) }, { holdHydration: true })
    try {
      await until(() => f.reads > 0, 'Account hydration should begin')
      assert.equal(f.a().hydrated, false); assert.equal(f.b().hydrated, false); assert.deepEqual(f.writes, [])
      f.hydration.resolve(); await f.ready()
      await until(() => f.a().activeTab?.revalidating === false || f.a().activeTab?.revalidating === undefined, 'Initial file should validate')
      assert.deepEqual(Array.from(f.a().tabs, tab => tab.path), ['server.md']); assert.deepEqual(Array.from(f.b().tabs, tab => tab.path), ['server.md'])
      assert.deepEqual(f.rawChecks, [], 'Healthy restored text files need no additional metadata probes')
      assert.deepEqual(f.writes, [], 'Server restoration cannot echo a PUT')
      await f.a().openFile('new.md', { preview: false, forceNewTab: true })
      await until(() => f.b().activePath === 'new.md', 'Opening a file should update the other device')
      f.b().setActivePath('server.md')
      await until(() => f.a().activePath === 'server.md', 'Selecting a tab should update the other device')
      f.a().closeTab('new.md')
      await until(() => !f.b().tabs.some(tab => tab.path === 'new.md'), 'Closing a clean tab should update the other device')
      assert.equal(f.writes.length, 3, 'Only the three explicit local metadata changes should save')
      assert.equal(f.win.failures.length, 0, f.win.failures.join('; '))
    } finally { await f.close() }
  })

  await t.test('canonical workspace tabs cannot import stale browser Documents tabs during migration', async () => {
    const f = await fixture({ '.workspace': stored(['canonical.md']) }, { project: '.workspace' })
    try {
      await f.ready(); await delay()
      assert.deepEqual(Array.from(f.a().tabs, tab => tab.path), ['canonical.md'])
      assert.deepEqual(Array.from(f.b().tabs, tab => tab.path), ['canonical.md'])
      assert.equal(JSON.stringify(f.remote).includes('stale-device.md'), false)
      assert.ok(f.writes.length <= 2, 'Only the unified-scope migration may save once per device')
      assert.equal(f.win.failures.length, 0, f.win.failures.join('; '))
    } finally { await f.close() }
  })

  await t.test('a new project ignores unscoped editor history before and after root activation', async () => {
    const globalTabs = stored(['from-another-project.md'])
    const f = await fixture(null, {
      project: '.workspace', startWithoutRoot: true, holdHydration: true,
      browserTabs: { 'mew:open-tabs:.workspace': globalTabs, 'mew:open-tabs': stored(['another-document.md']) },
    })
    try {
      await until(() => !!f.win.devices.a && !!f.win.devices.b, 'The editor mounts before the workspace is known')
      assert.equal(f.a().hydrated, false)
      f.win.workspacePath = '/fixture'
      f.win.renderDevices()
      await until(() => f.reads > 0, 'The new root requests its own tabs')
      f.hydration.resolve()
      await f.ready()
      assert.deepEqual(Array.from(f.a().tabs), [])
      assert.deepEqual(f.fileReads, [], 'Unknown and new roots never request legacy file bodies')
      assert.ok(f.writes.every(write => write.state.panes.every(pane => pane.tabs.length === 0)))
      assert.deepEqual(f.win.localStorage.getItem('mew:open-tabs:.workspace'), JSON.stringify(globalTabs))
    } finally { await f.close() }
  })

  await t.test('a missing server ledger still restores browser tabs saved for the same logical project', async () => {
    const f = await fixture(null, { project: '.workspace', browserTabs: {
      'mew:open-tabs:.workspace@/fixture': stored(['mine.md']),
      'mew:open-tabs:docs@/fixture': stored(['notes.md']),
      'mew:open-tabs:.workspace@/other': stored(['foreign.md']),
    } })
    try {
      await f.ready()
      assert.deepEqual(Array.from(f.a().tabs, tab => tab.path), ['mine.md', 'mew:file:docs/notes.md'])
      assert.deepEqual(f.remote?.['.workspace'].panes[0].tabs.map(tab => tab.path), ['mine.md', 'mew:file:docs/notes.md'])
    } finally { await f.close() }
  })

  await t.test('restoring a copied legacy list removes missing files and saves the surviving tabs', async () => {
    const copied = stored(['gone.md', 'keep.md'], 'gone.md')
    const f = await fixture({ '.workspace': copied }, {
      project: '.workspace', holdValidation: true, browserTabs: { 'mew:open-tabs:.workspace': copied },
    })
    try {
      await until(() => f.rawChecks.some(check => check.path === 'gone.md'), 'Recovery checks file metadata')
      assert.deepEqual(Array.from(f.a().tabs), [])
      assert.equal(f.fileReads.length, 0)
      f.missing.add('gone.md')
      f.validation.resolve()
      await f.ready()
      await until(() => f.remote?.['.workspace'].panes[0].tabs.length === 1, 'The account receives the repaired metadata')
      assert.deepEqual(Array.from(f.a().tabs, tab => tab.path), ['keep.md'])
      assert.deepEqual(f.remote?.['.workspace'].panes[0].tabs.map(tab => tab.path), ['keep.md'])
      assert.ok(!f.fileReads.includes('gone.md'), 'The missing file body is never restored')
    } finally { await f.close() }
  })

  await t.test('a missing restored file repairs the account list on a browser with no legacy tab history', async () => {
    const copied = { ...stored(['old-plan.md', 'mew:file:docs/old-notes.md', 'keep.md', 'private.md'], 'old-plan.md'), unifiedScopes: true }
    const f = await fixture({ '.workspace': copied }, {
      project: '.workspace', browserTabs: {}, holdHydration: true, holdValidation: true,
    })
    try {
      f.missing.add('old-plan.md')
      f.missing.add('old-notes.md')
      f.denied.add('private.md')
      f.hydration.resolve()
      await until(() => f.rawChecks.some(check => check.path === 'old-notes.md'), 'A restored 404 should check the other saved paths')
      assert.ok(f.fileReads.includes('old-plan.md'), 'The active file starts the repair')
      assert.ok(!f.fileReads.includes('old-notes.md'), 'Recovery does not fetch inactive file bodies')
      await f.a().openFile('opened.md', { preview: false })
      await until(() => f.a().activeTab?.content === 'Body opened.md' && f.b().activePath === 'opened.md', 'A file can open during recovery')
      f.validation.resolve()
      const surviving = ['keep.md', 'private.md', 'opened.md']
      await until(() => f.remote?.['.workspace'].panes[0].tabs.length === surviving.length
        && f.a().tabs.length === surviving.length && f.b().tabs.length === surviving.length, 'Both devices and the account should retain only surviving tabs')
      assert.deepEqual(f.remote?.['.workspace'].panes[0].tabs.map(tab => tab.path), surviving)
      assert.deepEqual(Array.from(f.a().tabs, tab => tab.path), surviving)
      assert.equal(f.a().activePath, 'opened.md')
      assert.equal(f.a().activeTab?.content, 'Body opened.md')
    } finally { await f.close() }
  })

  await t.test('an explicit open of a missing text file keeps a visible error', async () => {
    const f = await fixture({ docs: stored([]) }, { browserTabs: {} })
    try {
      await f.ready()
      f.missing.add('typed.md')
      await f.a().openFile('typed.md', { preview: false })
      await until(() => f.a().activeTab?.status === 'error' && f.b().activeTab?.status === 'error', 'Both devices show why the explicit open failed')
      assert.equal(f.a().activePath, 'typed.md')
      assert.match(f.a().activeTab?.statusMessage ?? '', /Not found/)
      assert.deepEqual(f.rawChecks, [])
    } finally { await f.close() }
  })

  await t.test('a project whose restored files are all missing returns to an empty editor', async () => {
    const copied = { ...stored(['old-plan.md', 'mew:file:docs/old-notes.md'], 'old-plan.md'), unifiedScopes: true }
    const f = await fixture({ '.workspace': copied }, { project: '.workspace', browserTabs: {}, holdHydration: true })
    try {
      f.missing.add('old-plan.md')
      f.missing.add('old-notes.md')
      f.hydration.resolve()
      await f.ready()
      await until(() => f.remote?.['.workspace'].panes[0].tabs.length === 0
        && !f.a().tabs.length && !f.b().tabs.length, 'All missing saved files should close across devices')
      assert.equal(f.a().activePath, null)
      assert.equal(f.b().activePath, null)
    } finally { await f.close() }
  })

  await t.test('legacy verification keeps files opened by the user while the check is pending', async () => {
    const copied = stored(['old.md', 'keep.md'])
    const f = await fixture({ '.workspace': copied }, {
      project: '.workspace', holdValidation: true, browserTabs: { 'mew:open-tabs:.workspace': copied },
    })
    try {
      await until(() => f.rawChecks.length >= 4, 'Both devices begin recovery')
      f.missing.add('old.md')
      for (const editor of [f.a(), f.b()]) await editor.openFile('opened.md', { preview: false })
      await until(() => f.fileReads.filter(path => path === 'opened.md').length === 2, 'Both opens reach the file API')
      f.validation.resolve()
      await f.ready()
      assert.deepEqual(Array.from(f.a().tabs, tab => tab.path), ['opened.md', 'keep.md'])
      assert.equal(f.a().activePath, 'opened.md')
      assert.equal(f.a().activeTab?.content, 'Body opened.md')
      assert.ok(!f.fileReads.includes('old.md'))
    } finally { await f.close() }
  })

  await t.test('a newer account snapshot supersedes a pending legacy check', async () => {
    const copied = stored(['old.md'])
    const f = await fixture({ '.workspace': copied }, {
      project: '.workspace', holdValidation: true, browserTabs: { 'mew:open-tabs:.workspace': copied },
    })
    try {
      await until(() => f.rawChecks.some(check => check.path === 'old.md'), 'Recovery starts')
      f.missing.add('old.md')
      f.update({ '.workspace': stored(['latest.md']) })
      await f.ready()
      f.validation.resolve()
      await delay()
      assert.deepEqual(Array.from(f.a().tabs, tab => tab.path), ['latest.md'])
      assert.deepEqual(f.remote?.['.workspace'].panes[0].tabs.map(tab => tab.path), ['latest.md'])
      assert.ok(!f.fileReads.includes('old.md'))
    } finally { await f.close() }
  })

  await t.test('a remote close preserves the local dirty buffer until its save succeeds', async () => {
    const f = await fixture({ docs: stored(['draft.md', 'other.md'], 'draft.md') }, { holdSave: true })
    try {
      await f.ready(); await until(() => f.b().activeTab?.revalidating === false, 'Draft should become editable')
      await delay()
      f.b().updateTabContent('draft.md', 'Unsaved local draft')
      await until(() => f.b().tabs.some(tab => tab.content === 'Unsaved local draft'), 'Local edit should render')
      f.a().closeTab('draft.md')
      await until(() => f.fileWrites.length > 0 && f.b().tabs.find(tab => tab.path === 'draft.md')?.status === 'saving', 'Remote close should flush the draft and render its saving state')
      assert.equal(f.b().tabs.find(tab => tab.path === 'draft.md')?.content, 'Unsaved local draft')
      assert.equal(f.b().tabs.find(tab => tab.path === 'draft.md')?.status, 'saving')
      f.save.resolve()
      await until(() => !f.b().tabs.some(tab => tab.path === 'draft.md'), 'Remote close should complete after autosave acknowledgement')
      assert.deepEqual(f.fileWrites, [{ path: 'draft.md', content: 'Unsaved local draft', expectedContent: 'Body draft.md', project: 'docs', commit: false, workspace: '/fixture' }])
      assert.equal(f.writes.length, 1, 'The remote close cannot resurrect tabs through a save echo')
      assert.equal(f.win.failures.length, 0, f.win.failures.join('; '))
    } finally { await f.close() }
  })

  await t.test('failed initial reads leave tabs unhydrated and reconnect restores server state', async () => {
    const f = await fixture({ docs: stored(['server.md']) }, { failHydration: true })
    try {
      await until(() => f.win.failures.length > 0, 'Hydration failure should be reported')
      assert.equal(f.a().hydrated, false); assert.equal(f.b().hydrated, false); assert.deepEqual(f.writes, [])
      f.recover(); await f.ready()
      assert.deepEqual(Array.from(f.a().tabs, tab => tab.path), ['server.md']); assert.deepEqual(f.writes, [])
      const reads = f.reads
      f.win.dispatchEvent(new f.win.CustomEvent('mew:editor-tabs-changed', { detail: { workspacePath: '/different' } }))
      await delay(); assert.equal(f.reads, reads, 'Another workspace signal should not reload this workspace')
      f.update({ docs: stored(['latest.md']) })
      await until(() => f.a().activePath === 'latest.md' && f.b().activePath === 'latest.md', 'The live signal should refresh both devices')
    } finally { await f.close() }
  })

  await t.test('a failed autosave keeps a remotely closed draft in the local editor', async () => {
    const f = await fixture({ docs: stored(['draft.md']) }, { failSave: true })
    try {
      await f.ready(); await until(() => f.b().activeTab?.revalidating === false, 'Draft should become editable'); await delay()
      f.b().updateTabContent('draft.md', 'Draft retained after conflict')
      await until(() => f.b().activeTab?.content === 'Draft retained after conflict', 'Draft should render')
      f.a().closeTab('draft.md')
      await until(() => f.b().activeTab?.status === 'error', 'Failed remote-close save should remain visible as an error')
      assert.equal(f.b().activeTab?.content, 'Draft retained after conflict')
      assert.equal(f.b().activeTab?.savedContent, 'Body draft.md')
      assert.deepEqual(f.remote?.docs.panes[0].tabs, [])
      assert.equal(f.writes.length, 1, 'A preserved local draft cannot overwrite the remote tab closure')
    } finally { await f.close() }
  })

  await t.test('forgetting a project clears account-scoped hydration before its next restoration', async () => {
    const f = await fixture({ docs: stored(['restored.md']) })
    try {
      await f.ready(); await delay()
      f.a().forgetProject('docs')
      await until(() => f.a().tabs.length === 0, 'Forgotten project state should be discarded')
      f.update({ docs: stored(['restored.md']), other: stored([]) })
      await until(() => f.a().tabs.some(tab => tab.path === 'restored.md'), 'The next account snapshot should restore the forgotten project')
      assert.equal(f.win.failures.length, 0, f.win.failures.join('; '))
    } finally { await f.close() }
  })
})
