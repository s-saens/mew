import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parse } from 'yaml'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-registry-'))
process.env.MEW_DATA_DIR = path.join(temporary, 'server-data')
process.env.GIT_CONFIG_GLOBAL = path.join(temporary, 'gitconfig')
fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, '[init]\n\tdefaultBranch = master\n')
const { ProjectRegistry, ProjectRegistryError } = await import('./project-registry.ts')
const { DataFileError } = await import('./dataDir.ts')
const { pathsForWorkspace, workspaceContext, ensureDocsRoot, UnknownProjectError } = await import('./paths.ts')
let sequence = 0
function fixture() {
  const directory = path.join(temporary, `fixture-${sequence++}`)
  const store = new ProjectRegistry(path.join(directory, 'data'), path.join(directory, 'projects'))
  fs.mkdirSync(path.dirname(store.file), { recursive: true })
  return store
}
after(() => fs.rmSync(temporary, { recursive: true, force: true }))

test('fresh installations have no projects or implicit default root', () => {
  const store = fixture()
  assert.deepEqual(store.list('new@example.test'), [])
  assert.equal(store.readMine('new@example.test'), null)
})

test('a managed create or clone starts with an empty editor even when a project path is reused', async () => {
  const store = fixture(), owner = 'owner@example.test', member = 'member@example.test'
  const target = path.join(store.managedRoot, 'example'), other = path.join(store.managedRoot, 'other')
  const file = path.join(path.dirname(store.file), 'user-ui-state.json')
  const old = { state: { '.workspace': { tabs: [{ path: 'old.md', preview: false }] } }, revision: 5 }
  const legacy = { tabs: { docs: { tabs: [{ path: 'old-document.md', preview: false }] } } }
  const readTabs = () => JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, {
    editorTabs: Record<string, { state: { '.workspace': { unifiedScopes: boolean; panes: { tabs: unknown[] }[] } }; revision: number }>
    workspaceUi?: Record<string, unknown>
  }>
  for (const mode of ['create', 'clone']) {
    fs.writeFileSync(file, JSON.stringify({
      [owner]: { editorTabs: { [target]: old, [other]: old } },
      [member]: { workspaceUi: { [target]: legacy } },
    }))
    const project = mode === 'create' ? await store.create(owner, 'example', false) : await store.clone(owner, 'example', async () => {})
    const accounts = readTabs()
    for (const account of [owner, member]) {
      const saved = accounts[account].editorTabs[target]
      assert.deepEqual(saved.state['.workspace'].panes.map(pane => pane.tabs), [[]])
      assert.equal(saved.state['.workspace'].unifiedScopes, true)
    }
    assert.equal(accounts[owner].editorTabs[target].revision, 6)
    assert.deepEqual(accounts[owner].editorTabs[other], old)
    assert.deepEqual(accounts[member].workspaceUi?.[target], legacy)

    fs.writeFileSync(file, JSON.stringify({ [owner]: { editorTabs: { [target]: old } } }))
    store.link(owner, project.path)
    await assert.rejects(store.create(owner, 'example'), ProjectRegistryError)
    assert.deepEqual(readTabs()[owner].editorTabs[target], old, 'linking or a failed creation preserves open tabs')
    store.delete(project.path)
  }
})

test('migrates every account shortcut and active legacy root into the shared YAML ledger', () => {
  const store = fixture(), first = path.join(temporary, 'legacy-a'), second = path.join(temporary, 'legacy-b')
  const legacy = {
    'A@Example.Test': { rootProjects: { paths: [first], icons: { [first]: '🌱' }, groups: [] } },
    'b@example.test': { rootProjects: { paths: [second, first], icons: {} } },
    'c@example.test': { activeWorkspace: second },
    'd@example.test': { theme: {} },
  }
  const file = path.join(path.dirname(store.file), 'user-ui-state.json')
  fs.writeFileSync(file, JSON.stringify(legacy))
  assert.deepEqual(store.list('a@example.test').map(project => [project.path, project.mine]), [[first, true], [second, false]])
  assert.deepEqual(store.readMine('b@example.test')?.paths, [second, first])
  assert.deepEqual(store.readMine('c@example.test')?.paths, [second])
  assert.equal(store.readMine('d@example.test'), null)
  assert.deepEqual(store.readMine('a@example.test')?.icons, { [first]: '🌱' })
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), legacy, 'migration preserves the source ledger')
  fs.writeFileSync(file, '{}')
  assert.deepEqual(store.readMine('a@example.test')?.paths, [first], 'subsequent reads use YAML')
})

test('catalog marks paths inside the managed root by location, including nested and previously linked projects', () => {
  const store = fixture()
  const inside = path.join(store.managedRoot, 'inside')
  const nested = path.join(inside, 'nested')
  const outside = `${store.managedRoot}-other`
  for (const directory of [nested, outside]) fs.mkdirSync(directory, { recursive: true })
  for (const directory of [inside, nested, outside]) store.link('a@example.test', directory)
  for (const rows of [store.snapshot('a@example.test'), store.list('a@example.test')]) {
    assert.deepEqual(rows.map(project => [project.path, project.inManagedRoot]), [[inside, true], [nested, true], [outside, false]])
  }
})

test('creation uses only the name and initializes Git on main even when Git defaults to master', async () => {
  const store = fixture()
  const created = await store.create('A@example.test', '새 프로젝트')
  assert.equal(created.path, path.join(store.managedRoot, '새 프로젝트'))
  assert.deepEqual(fs.readdirSync(created.path).sort(), ['.git', '.gitignore', '.mew'])
  assert.equal(execFileSync('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: created.path, encoding: 'utf8' }).trim(), 'main')
  assert.equal(pathsForWorkspace(created.path, 'a@example.test').docsDir, '.mew/docs')
  assert.ok(fs.existsSync(path.join(created.path, '.mew/docs')))
  workspaceContext.run(pathsForWorkspace(created.path, 'a@example.test'), () => ensureDocsRoot())
  assert.deepEqual(fs.readdirSync(created.path).sort(), ['.git', '.gitignore', '.mew'], 'opening Documents keeps the empty project root unchanged')
  assert.equal(fs.readFileSync(path.join(created.path, '.gitignore'), 'utf8'), '.mew/temp/\n')
  assert.equal(created.managed, true)
  assert.equal(store.list('a@example.test')[0].mine, true)
  assert.equal(store.list('b@example.test')[0].mine, false)
  await assert.rejects(store.create('b@example.test', '새 프로젝트'), error => error instanceof ProjectRegistryError && error.status === 409)
  assert.equal(store.list('b@example.test')[0].mine, false)
})

test('Git can be disabled and invalid names cannot escape the managed root', async () => {
  const store = fixture()
  const created = await store.create('a@example.test', 'plain', false)
  assert.deepEqual(fs.readdirSync(created.path), ['.mew'])
  for (const name of ['', '..', '../escape', '/absolute', 'nested/path', 'nested\\path', '.hidden', ' bad', 'bad.', 'CON', 'a\0b']) {
    await assert.rejects(store.create('a@example.test', name), ProjectRegistryError)
  }
  await assert.rejects(store.create('a@example.test', 'wrong-git', 'yes'), ProjectRegistryError)
  assert.equal(store.list('a@example.test').length, 1)
})

test('linking canonicalizes paths and My Projects changes preserve the global catalog and other accounts', () => {
  const store = fixture(), external = path.join(temporary, `external-${sequence}`), alias = `${external}-alias`
  fs.mkdirSync(external)
  fs.symlinkSync(external, alias, 'dir')
  const linked = store.link('a@example.test', external)
  assert.equal(linked.managed, false)
  assert.equal(store.link('b@example.test', alias).path, external)
  assert.equal(store.list('a@example.test').length, 1)
  store.setMine('a@example.test', external, false)
  assert.deepEqual(store.readMine('a@example.test')?.paths, [])
  assert.deepEqual(store.readMine('b@example.test')?.paths, [external])
  assert.equal(store.list('a@example.test')[0].mine, false)
  store.setMine('a@example.test', external, true)
  assert.equal(store.list('a@example.test')[0].mine, true)
  assert.throws(() => store.link('a@example.test', path.join(external, 'missing')), ProjectRegistryError)
  assert.throws(() => store.link('a@example.test', process.env.MEW_DATA_DIR!), /서버 데이터/)
  assert.throws(() => store.setMine('a@example.test', '/unregistered', true), ProjectRegistryError)
  const yaml = parse(fs.readFileSync(store.file, 'utf8'))
  assert.equal(yaml.projects.length, 1)
  assert.deepEqual(yaml.myProjects['a@example.test'].paths, [external])
})

test('corrupt YAML and schema are never overwritten by mutations or project creation', async () => {
  const store = fixture()
  for (const raw of ['projects: [', 'version: 1\nprojects: []\nmyProjects: []\n', 'version: 1\nprojects: []\nmyProjects:\n  user:\n    paths: wrong\n    icons: {}\n']) {
    fs.writeFileSync(store.file, raw)
    assert.throws(() => store.list('a@example.test'), DataFileError)
    await assert.rejects(store.create('a@example.test', 'untouched'), DataFileError)
    assert.equal(fs.readFileSync(store.file, 'utf8'), raw)
    assert.equal(fs.existsSync(path.join(store.managedRoot, 'untouched')), false)
  }
})


test('managed content remains accessible when server metadata uses ~/.mew, while metadata and symlink escapes stay private', () => {
  const home = path.join(temporary, 'home'), serverData = path.join(home, '.mew')
  const script = `
    import fs from 'node:fs';
    import path from 'node:path';
    import assert from 'node:assert/strict';
    const { projectRegistry } = await import(${JSON.stringify(new URL('./project-registry.ts', import.meta.url).href)});
    const { assertNotServerDataPath, createProjectPathResolver, pathsForWorkspace, workspaceContext } = await import(${JSON.stringify(new URL('./paths.ts', import.meta.url).href)});
    const project = await projectRegistry.create('user@example.test', 'safe', false);
    assertNotServerDataPath(project.path);
    const secret = path.join(process.env.MEW_DATA_DIR, 'users.json');
    fs.writeFileSync(secret, '{}');
    assert.throws(() => assertNotServerDataPath(secret));
    fs.symlinkSync(secret, path.join(project.path, 'escape.json'));
    workspaceContext.run(pathsForWorkspace(project.path, 'user@example.test'), () => {
      const resolve = createProjectPathResolver('.workspace');
      assert.equal(resolve('README.md'), path.join(project.path, 'README.md'));
      assert.throws(() => resolve('escape.json'));
    });
    projectRegistry.delete(project.path);
    assert.equal(fs.existsSync(project.path), false);
    assert.equal(fs.readFileSync(secret, 'utf8'), '{}');
  `
  execFileSync(process.execPath, ['--input-type=module', '--eval', script], { env: { ...process.env, HOME: home, MEW_DATA_DIR: serverData }, encoding: 'utf8' })
})

test('catalog discovers nested Git and Mew roots, registers them and returns nearest-parent hierarchy', () => {
  const store = fixture(), root = path.join(temporary, `hierarchy-${sequence}`)
  const child = path.join(root, 'apps', 'child'), grandchild = path.join(child, 'nested')
  fs.mkdirSync(path.join(child, '.mew'), { recursive: true })
  fs.mkdirSync(grandchild)
  fs.writeFileSync(path.join(grandchild, '.git'), 'gitdir: /fixture/worktree')
  for (const ignored of ['node_modules/dependency', '.worktrees/branch', '.hidden/secret']) fs.mkdirSync(path.join(root, ignored, '.mew'), { recursive: true })
  const outside = path.join(temporary, `outside-${sequence}`)
  fs.mkdirSync(path.join(outside, '.mew'), { recursive: true })
  fs.symlinkSync(outside, path.join(root, 'linked'), 'dir')
  store.link('a@example.test', root)
  const catalog = store.list('a@example.test')
  assert.deepEqual(catalog.map(project => project.path), [root, child, grandchild])
  assert.equal(catalog[1].parentPath, root)
  assert.equal(catalog[2].parentPath, child)
  assert.equal(catalog[1].discovered, true)
  assert.equal(catalog[1].mine, false)
  assert.equal(store.has(child), true)
  store.setMine('a@example.test', grandchild, true)
  assert.deepEqual(store.readMine('a@example.test')?.paths, [root, grandchild])
  assert.deepEqual(parse(fs.readFileSync(store.file, 'utf8')).projects.map((project: { path: string }) => project.path), [root, child, grandchild])
})

test('HTTP catalog discovery yields to other work, shares concurrent scans, and preserves live account updates', async t => {
  const store = fixture(), root = path.join(temporary, `async-hierarchy-${sequence}`)
  const child = path.join(root, 'apps', 'child'), outside = path.join(temporary, `async-outside-${sequence}`)
  fs.mkdirSync(path.join(child, '.mew'), { recursive: true })
  fs.mkdirSync(outside)
  for (const ignored of ['node_modules/dependency', '.hidden/secret']) fs.mkdirSync(path.join(root, ignored, '.mew'), { recursive: true })
  fs.symlinkSync(outside, path.join(root, 'alias'), 'dir')
  store.link('a@example.test', root)
  const readdir = fs.promises.readdir.bind(fs.promises)
  let release!: () => void, scanning!: () => void, rootReads = 0
  const held = new Promise<void>(resolve => { release = resolve })
  const started = new Promise<void>(resolve => { scanning = resolve })
  t.mock.method(fs.promises, 'readdir', async (directory: fs.PathLike, options: { withFileTypes: true }) => {
    if (directory === root) { rootReads++; scanning(); await held }
    return readdir(directory, options)
  })
  try {
    const first = store.listAsync('a@example.test'), second = store.listAsync('b@example.test')
    await started
    await new Promise<void>(resolve => setImmediate(resolve))
    store.setMine('a@example.test', root, false)
    store.link('b@example.test', outside)
    release()
    const [a, b] = await Promise.all([first, second])
    assert.equal(rootReads, 1, 'simultaneous HTTP callers share disk discovery')
    assert.deepEqual(a.map(project => project.path), [root, outside, child])
    assert.equal(a.find(project => project.path === root)?.mine, false, 'late discovery preserves shortcut removal')
    assert.equal(b.find(project => project.path === outside)?.mine, true, 'each caller receives its current account shortcuts')
    assert.equal(a.find(project => project.path === child)?.parentPath, root)
    assert.equal(a.find(project => project.path === child)?.discovered, true)
  } finally { release() }
})

test('HTTP discovery cannot restore a project deleted while a captured descendant is being scanned', async t => {
  const store = fixture(), root = path.join(temporary, `async-deleted-${sequence}`), child = path.join(root, 'child')
  fs.mkdirSync(path.join(child, '.mew'), { recursive: true })
  store.link('a@example.test', root)
  const readdir = fs.promises.readdir.bind(fs.promises)
  let release!: () => void, scanning!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  const started = new Promise<void>(resolve => { scanning = resolve })
  t.mock.method(fs.promises, 'readdir', async (directory: fs.PathLike, options: { withFileTypes: true }) => {
    if (directory === child) { scanning(); await held }
    return readdir(directory, options)
  })
  try {
    const listing = store.listAsync('a@example.test')
    await started
    store.delete(root)
    release()
    assert.deepEqual(await listing, [])
    assert.equal(store.has(child), false)
    assert.deepEqual(store.readMine('a@example.test')?.paths, [])
  } finally { release() }
})

test('a pending Documents watcher refresh cannot recreate a permanently deleted managed project', { timeout: 5000 }, async t => {
  const { watchDocsTree, resetTreeWatchers } = await import('./watcher.ts')
  const { readyFileCatalog } = await import('./fileCatalog.ts')
  const store = fixture(), account = 'watcher@example.test'
  const root = path.join(store.managedRoot, 'watched')
  const docs = path.join(root, '.mew', 'docs')
  fs.mkdirSync(docs, { recursive: true })
  assert.deepEqual(store.list(account).map(project => project.path), [root])
  const watch = t.mock.method(fs, 'watch')
  await workspaceContext.run(pathsForWorkspace(root, account), async () => {
    try {
      watchDocsTree()
      await readyFileCatalog('docs')
      const watcher = watch.mock.calls.find(call => call.arguments[0] === docs)?.result
      assert.ok(watcher, 'the legacy Documents directory is watched')
      const changed = once(watcher, 'change')
      fs.writeFileSync(path.join(docs, 'draft.md'), '# Draft')
      await changed
      store.delete(root)
      assert.equal(fs.existsSync(root), false)
      await delay(600) // Let the pending 300 ms watcher debounce expire.
      assert.equal(fs.existsSync(root), false, 'a delayed refresh must leave the project folder deleted')
      assert.throws(ensureDocsRoot, UnknownProjectError, 'a stale Documents request must also leave the folder deleted')
      assert.equal(fs.existsSync(root), false)
      assert.deepEqual(await store.listAsync(account), [])
      fs.mkdirSync(root)
      assert.equal(ensureDocsRoot(), docs)
      watchDocsTree()
      await readyFileCatalog('docs')
      assert.equal(watch.mock.calls.filter(call => call.arguments[0] === docs).length, 2, 'a replacement workspace gets a new watcher')
    } finally { resetTreeWatchers(root) }
  })
})

test('in-flight discovery cannot restore a project unregistered while files remain', async t => {
  const store = fixture(), root = path.join(temporary, `async-unregistered-${sequence}`), child = path.join(root, 'child')
  fs.mkdirSync(path.join(child, '.mew'), { recursive: true })
  store.link('a@example.test', root)
  const readdir = fs.promises.readdir.bind(fs.promises)
  let release!: () => void, scanning!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  const started = new Promise<void>(resolve => { scanning = resolve })
  t.mock.method(fs.promises, 'readdir', async (directory: fs.PathLike, options: { withFileTypes: true }) => {
    if (directory === child) { scanning(); await held }
    return readdir(directory, options)
  })
  try {
    const listing = store.listAsync('a@example.test')
    await started
    store.delete(root, false)
    release()
    assert.deepEqual(await listing, [])
    assert.equal(fs.existsSync(child), true)
    assert.equal(store.has(child), false)
  } finally { release() }
})

test('My Projects drops orphan shortcuts after global catalog removal without re-registering them', async () => {
  const store = fixture(), first = await store.create('a@example.test', 'first'), second = await store.create('a@example.test', 'second')
  const ledger = parse(fs.readFileSync(store.file, 'utf8'))
  ledger.projects = ledger.projects.filter((project: { path: string }) => project.path !== first.path)
  fs.rmSync(first.path, { recursive: true })
  fs.writeFileSync(store.file, JSON.stringify(ledger))
  assert.deepEqual(store.readMine('a@example.test')?.paths, [second.path])
  assert.deepEqual(store.list('a@example.test').map(project => project.path), [second.path])
  assert.equal(store.has(first.path), false)
})

test('managed clone population accepts a real Git clone and preserves repository files', async () => {
  const store = fixture(), source = path.join(temporary, `clone-source-${sequence}`)
  fs.mkdirSync(source)
  execFileSync('git', ['init', '--quiet', source])
  fs.writeFileSync(path.join(source, 'README.md'), '# Original repository\n')
  execFileSync('git', ['-C', source, 'add', 'README.md'])
  execFileSync('git', ['-C', source, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '--quiet', '-m', 'Initial fixture'])
  const project = await store.clone('a@example.test', 'cloned', async directory => {
    execFileSync('git', ['clone', '--quiet', '--', source, directory])
  })
  assert.equal(fs.readFileSync(path.join(project.path, 'README.md'), 'utf8'), '# Original repository\n')
  assert.equal(execFileSync('git', ['-C', project.path, 'log', '-1', '--format=%s'], { encoding: 'utf8' }).trim(), 'Initial fixture')
  assert.equal(project.managed, true)
  assert.deepEqual(store.readMine('a@example.test')?.paths, [project.path])
})

test('catalog imports existing managed folders without adding personal shortcuts or following aliases', () => {
  const store = fixture(), existing = path.join(store.managedRoot, 'existing')
  fs.mkdirSync(existing, { recursive: true })
  fs.mkdirSync(path.join(store.managedRoot, '.hidden'))
  fs.symlinkSync(existing, path.join(store.managedRoot, 'alias'), 'dir')
  const projects = store.list('a@example.test')
  assert.deepEqual(projects.map(project => [project.path, project.managed, project.mine]), [[existing, true, false]])
  assert.equal(store.readMine('a@example.test'), null)
})

test('concurrent catalog listing never registers an unfinished or failing managed clone', async () => {
  const store = fixture()
  let failClone: (() => void) | undefined
  const clone = store.clone('a@example.test', 'in-progress', () => new Promise<void>((_resolve, reject) => {
    failClone = () => reject(new Error('fixture clone failure'))
  }))
  assert.deepEqual(store.list('b@example.test'), [])
  assert.equal(store.has(path.join(store.managedRoot, 'in-progress')), false)
  failClone!()
  await assert.rejects(clone, /fixture clone failure/)
  assert.deepEqual(store.list('b@example.test'), [])
})

test('permanent deletion removes managed descendants and every account shortcut while preserving siblings', async () => {
  const store = fixture(), owner = 'delete-owner@example.test', other = 'delete-other@example.test'
  const project = await store.create(owner, 'delete-tree', false), keep = await store.create(owner, 'keep-tree', false)
  const child = path.join(project.path, 'apps', 'child')
  fs.mkdirSync(path.join(child, '.mew'), { recursive: true })
  fs.writeFileSync(path.join(child, 'draft.md'), 'Delete this project tree')
  store.list(owner)
  store.writeMine(other, { paths: [project.path, child, keep.path], icons: { [project.path]: '🌱', [child]: '🌿', [keep.path]: '📚' }, groups: [{ id: 'projects', paths: [project.path, child, keep.path], collapsed: true }] })
  const deleted = store.delete(project.path)
  assert.deepEqual(deleted.removedPaths, [project.path, child])
  assert.deepEqual(deleted.affectedAccounts, [owner, other])
  assert.equal(fs.existsSync(project.path), false)
  assert.equal(fs.existsSync(keep.path), true)
  assert.deepEqual(store.list(owner).map(project => project.path), [keep.path])
  assert.deepEqual(store.readMine(owner)?.paths, [keep.path])
  assert.deepEqual(store.readMine(other), { paths: [keep.path], icons: { [keep.path]: '📚' }, groups: [] })
})

test('permanent deletion removes a linked folder without following its directory links or similarly named siblings', () => {
  const store = fixture(), parent = path.join(temporary, `linked-delete-${sequence}`)
  const target = path.join(parent, 'project'), sibling = path.join(parent, 'project-keep'), outside = path.join(parent, 'outside')
  for (const directory of [target, sibling, outside]) {
    fs.mkdirSync(directory, { recursive: true })
    fs.writeFileSync(path.join(directory, 'keep.md'), directory)
  }
  fs.symlinkSync(outside, path.join(target, 'linked-outside'), 'dir')
  store.link('a@example.test', target)
  store.link('a@example.test', sibling)
  store.link('b@example.test', outside)
  store.delete(target)
  assert.equal(fs.existsSync(target), false)
  assert.equal(fs.readFileSync(path.join(sibling, 'keep.md'), 'utf8'), sibling)
  assert.equal(fs.readFileSync(path.join(outside, 'keep.md'), 'utf8'), outside)
  assert.deepEqual(store.list('a@example.test').map(project => project.path), [sibling, outside])
})

test('deleted paths reject stale shortcut saves but allow explicit recreation and keep unavailable migrations', async () => {
  const store = fixture(), account = 'stale-delete@example.test'
  const first = await store.create(account, 'deleted', false), keep = await store.create(account, 'retained', false)
  const stale = { paths: [first.path, keep.path], icons: { [first.path]: '🌱' }, groups: [{ id: 'stale', paths: [first.path, keep.path], collapsed: false }] }
  store.delete(first.path)
  assert.deepEqual(store.writeMine(account, stale), { paths: [keep.path], icons: {}, groups: [] })
  assert.equal(store.has(first.path), false, 'a delayed save cannot restore the deleted catalog entry')
  const unavailable = path.join(temporary, `unavailable-migration-${sequence}`)
  assert.deepEqual(store.writeMine(account, { paths: [unavailable, first.path], icons: {} }).paths, [unavailable], 'unrelated legacy unavailable paths remain supported')
  const recreated = await store.create(account, 'deleted', false)
  assert.equal(recreated.path, first.path)
  assert.deepEqual(store.writeMine(account, stale).paths, stale.paths, 'explicit project recreation clears its deletion marker')
})

test('permanent deletion rejects invalid, unregistered, missing and replaced roots without changing the registry', () => {
  const store = fixture(), base = path.join(temporary, `delete-errors-${sequence}`), target = path.join(base, 'registered'), outside = path.join(base, 'outside')
  fs.mkdirSync(target, { recursive: true })
  fs.mkdirSync(outside)
  fs.writeFileSync(path.join(outside, 'keep.md'), 'Untouched')
  store.link('a@example.test', target)
  const snapshot = fs.readFileSync(store.file, 'utf8')
  for (const value of [undefined, null, '', 'relative/path', target + '\0']) assert.throws(() => store.delete(value), error => error instanceof ProjectRegistryError && error.status === 400)
  assert.throws(() => store.delete(outside), error => error instanceof ProjectRegistryError && error.status === 404)
  fs.rmSync(target, { recursive: true })
  assert.throws(() => store.delete(target), error => error instanceof ProjectRegistryError && error.status === 404)
  fs.writeFileSync(target, 'Replacement file')
  assert.throws(() => store.delete(target), error => error instanceof ProjectRegistryError && error.status === 404)
  fs.rmSync(target)
  fs.symlinkSync(outside, target, 'dir')
  assert.throws(() => store.delete(target), error => error instanceof ProjectRegistryError && error.status === 409)
  assert.equal(fs.readFileSync(store.file, 'utf8'), snapshot)
  assert.equal(fs.readFileSync(path.join(outside, 'keep.md'), 'utf8'), 'Untouched')
})

test('permanent deletion protects filesystem, home, metadata and installation roots and their ancestors', t => {
  const store = fixture(), metadata = path.dirname(store.file), secret = path.join(metadata, 'secret')
  fs.mkdirSync(secret)
  fs.mkdirSync(process.env.MEW_DATA_DIR!, { recursive: true })
  const source = fs.realpathSync(path.resolve(import.meta.dirname, '..'))
  const protectedPaths = [...new Set([path.parse(source).root, os.homedir(), path.dirname(os.homedir()), source, path.dirname(source), metadata, path.dirname(metadata), secret, process.env.MEW_DATA_DIR!])]
  fs.writeFileSync(store.file, JSON.stringify({ version: 1, projects: protectedPaths.map(directory => ({ path: directory, name: path.basename(directory), managed: false })), myProjects: {} }))
  const snapshot = fs.readFileSync(store.file, 'utf8')
  const removal = t.mock.method(fs, 'rmSync', () => { throw new Error('Protected deletion reached the filesystem') })
  for (const directory of protectedPaths) assert.throws(() => store.delete(directory), error => error instanceof ProjectRegistryError && error.status === 403, directory)
  assert.equal(removal.mock.callCount(), 0)
  assert.equal(fs.readFileSync(store.file, 'utf8'), snapshot)
})

test('filesystem deletion failure preserves catalog and shortcuts for recovery', async t => {
  const store = fixture(), created = await store.create('delete-failure@example.test', 'retained-on-error', false)
  const snapshot = fs.readFileSync(store.file, 'utf8')
  t.mock.method(fs, 'rmSync', () => { throw Object.assign(new Error('Fixture permission denied'), { code: 'EACCES' }) })
  assert.throws(() => store.delete(created.path), /Fixture permission denied/)
  assert.equal(fs.readFileSync(store.file, 'utf8'), snapshot)
  assert.equal(fs.existsSync(created.path), true)
})

test('unregister preserves external files, excludes discovery, prevents stale saves, and permits explicit relinking', async () => {
  const store = fixture(), account = 'unregister-owner@example.test'
  const external = path.join(temporary, `external-unregister-${sequence}`, 'preserved')
  fs.mkdirSync(path.join(external, '.mew'), { recursive: true })
  store.link('parent@example.test', path.dirname(external))
  const created = store.link(account, external)
  const child = path.join(created.path, 'nested')
  fs.mkdirSync(path.join(child, '.mew'), { recursive: true })
  fs.writeFileSync(path.join(created.path, 'keep.txt'), 'kept')
  store.link('other@example.test', child)
  const stale = { paths: [created.path, child], icons: {} }
  assert.deepEqual(new Set(store.delete(created.path, false).removedPaths), new Set([created.path, child]))
  assert.equal(fs.readFileSync(path.join(created.path, 'keep.txt'), 'utf8'), 'kept')
  assert.equal(store.list(account).some(project => project.path === created.path || project.path === child), false)
  assert.equal((await store.listAsync(account)).some(project => project.path === created.path || project.path === child), false)
  assert.deepEqual(store.writeMine(account, stale).paths, [])
  store.link(account, created.path)
  assert.equal(store.list(account).some(project => project.path === created.path), true)
})

test('managed projects cannot be unregistered without explicitly deleting their files', async () => {
  const store = fixture(), account = 'managed-delete-owner@example.test'
  const created = await store.create(account, 'managed-delete', false)
  const linked = fs.realpathSync(path.join(created.path, '.mew', 'docs'))
  const ancestor = fs.realpathSync(path.dirname(store.managedRoot))
  store.link(account, linked)
  store.link(account, ancestor)
  const snapshot = fs.readFileSync(store.file, 'utf8')
  for (const directory of [created.path, linked, ancestor]) {
    assert.throws(() => store.delete(directory, false), error => error instanceof ProjectRegistryError && error.status === 409)
    assert.equal(fs.existsSync(directory), true)
  }
  assert.equal(fs.readFileSync(store.file, 'utf8'), snapshot)
  assert.deepEqual(store.delete(created.path).removedPaths, [created.path, linked])
  assert.equal(fs.existsSync(created.path), false)
})

test('linking accepts a custom display name and rename updates or resets it', () => {
  const store = fixture(), account = 'rename-owner@example.test'
  const external = path.join(temporary, `display-name-${sequence}`)
  fs.mkdirSync(external, { recursive: true })
  const linked = store.link(account, external, '  My Custom App  ')
  assert.equal(linked.name, 'My Custom App')
  assert.equal(store.snapshot(account).find(project => project.path === linked.path)?.name, 'My Custom App')

  const renamed = store.rename(account, linked.path, 'Renamed App')
  assert.equal(renamed.name, 'Renamed App')
  assert.equal(store.snapshot(account).find(project => project.path === linked.path)?.name, 'Renamed App')

  const reset = store.rename(account, linked.path, '   ')
  assert.equal(reset.name, path.basename(linked.path))

  assert.throws(() => store.rename(account, linked.path, 'bad\nname'), error => error instanceof ProjectRegistryError && error.status === 400)
  assert.throws(() => store.rename(account, path.join(temporary, 'unregistered'), 'Name'), error => error instanceof ProjectRegistryError && error.status === 404)
})
