import './test-isolated-data.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import express from 'express'
import { DATA_DIR } from './dataDir.ts'
import { upsertUser } from './auth.ts'
import { DEFAULT_PROJECT, WORKSPACE_PROJECT, WORKSPACE_ROOT, pathsForWorkspace, setWorkspaceRoot, workspaceContext } from './paths.ts'
import { setFeature, setFileRule } from './access-policy.ts'
import { createDatabase, updateCell } from './db/databaseService.ts'
import { closePool } from './db/pool.ts'
import { createApiApp } from './api.ts'
import { newPublicCode, PUBLIC_CODE, publicNameProblem } from './public-addresses.ts'
import type { RequestAuth } from './reqAuth.ts'
import type { PublicPageFile, PublicPageInfo, PublicShare } from '../shared/public-share.ts'
import { publicShareRequest } from '../shared/remote-access.ts'
import { resetTreeWatchers } from './watcher.ts'

test('public addresses use unambiguous random codes and validated custom names', () => {
  const code = newPublicCode(new Set())
  assert.match(code, PUBLIC_CODE)
  assert.doesNotMatch(code, /[01lIO]/)
  for (const name of ['my-notes', '작업-목록', 'a1']) assert.equal(publicNameProblem(name), null, name)
  for (const name of ['a', 'Upper', '-a', 'a-', 'a--b', 'a_b', 'x'.repeat(65)]) assert.equal(publicNameProblem(name), 'invalid', name)
  for (const name of ['api', 'share', 'assets', '3000']) assert.equal(publicNameProblem(name), 'reserved', name)
})

test('public pages resolve by address and inner path, honour view and edit access, and expose only referenced media and databases', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-public-page-'))
  const root = fs.realpathSync(base)
  const wiki = path.join(root, '.mew/wiki')
  fs.mkdirSync(path.join(wiki, 'Guide'), { recursive: true })
  fs.mkdirSync(path.join(root, 'assets'))
  const tasks = '# Tasks\n\n![pic](../../assets/pic.png)\n\n<div data-mew-db="11111111-1111-4111-8111-111111111111"></div>\n'
  fs.writeFileSync(path.join(wiki, 'Tasks.md'), tasks)
  fs.writeFileSync(path.join(wiki, 'Private.md'), 'secret')
  fs.writeFileSync(path.join(wiki, 'Leaf.md'), 'leaf')
  fs.writeFileSync(path.join(wiki, 'Guide/_Guide.md'), '# Guide\n\n[Child](child.md)')
  fs.writeFileSync(path.join(wiki, 'Guide/child.md'), 'child page')
  fs.writeFileSync(path.join(root, 'assets/pic.png'), Buffer.from([137, 80, 78, 71]))
  fs.writeFileSync(path.join(root, 'assets/other.png'), Buffer.from([137, 80, 78, 71]))
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-public-page-other-'))
  const oldWorkspace = WORKSPACE_ROOT
  setWorkspaceRoot(root)
  const email = 'public-page-owner@example.com'
  upsertUser(email, { hash: '', role: 'owner', mustChangePassword: false, createdAt: 100, passwordChangedAt: 0 })
  let auth: RequestAuth = { role: 'owner', email, mustChangePassword: false }
  const app = express()
  app.use((req, _res, next) => { req.auth = auth; next() })
  app.use('/api', createApiApp())
  const server = http.createServer(app)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const api = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/public-shares`
  const owner = () => { auth = { role: 'owner', email, mustChangePassword: false } }
  const anonymous = () => { auth = { role: 'guest', email: null, mustChangePassword: false } }
  const publish = async (file: string, mode: string) => {
    owner()
    const response = await fetch(api, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project: WORKSPACE_PROJECT, path: file, mode }) })
    assert.equal(response.status, 200, await response.clone().text())
    anonymous()
    return (await response.json() as { share: PublicShare | null }).share
  }
  let key = 'aaaaaaaa'
  const address = (share: PublicShare | null) => { key = share!.name ?? share!.code!; return share }
  const page = (route: string, query: Record<string, string>) => fetch(`${api}/pages/${encodeURIComponent(key)}${route}?${new URLSearchParams(query)}`)
  const name = async (file: string, value: string | null) => {
    owner()
    const response = await fetch(`${api}/name`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project: WORKSPACE_PROJECT, path: file, name: value }) })
    anonymous()
    return response
  }
  const save = (file: string, content: string, baseVersion: string) => fetch(`${api}/pages/${encodeURIComponent(key)}/file`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: file, content, baseVersion }),
  })
  try {
    anonymous()
    assert.equal((await page('', { path: '' })).status, 404, 'unknown addresses are missing')
    assert.equal((await name('.mew/wiki/Tasks.md', 'tasks')).status, 409, 'names need a publication')

    const share = address(await publish('.mew/wiki/Tasks.md', 'view'))
    assert.match(share!.code!, PUBLIC_CODE)
    assert.equal(share?.url, `/${share!.code}`)
    assert.equal(share?.mode, 'view')
    assert.deepEqual(await (await page('', { path: '' })).json(), { name: 'Tasks.md', type: 'f', mode: 'view', path: '', entry: null })
    for (const target of ['Private.md', '../Private.md', '../x']) {
      assert.equal((await page('/file', { path: target })).status, 404, target)
    }
    const viewed = await (await page('/file', { path: '' })).json() as PublicPageFile
    assert.equal(viewed.content, tasks)
    assert.equal(viewed.editable, false)
    assert.equal((await save('', 'changed', viewed.version.tag!)).status, 403)

    assert.equal((await page('/raw', { path: '' })).status, 200, 'the published file itself is raw-readable')
    assert.equal((await page('/raw', { from: '', src: '../../assets/pic.png' })).status, 200)
    assert.equal((await page('/raw', { from: '', src: '../../assets/other.png' })).status, 404, 'unreferenced media stays private')
    assert.equal((await page('/raw', { from: '', src: '/etc/passwd' })).status, 404)

    assert.equal(address(await publish('.mew/wiki/Tasks.md', 'edit'))?.code, share!.code, 'changing access keeps the address')
    const editable = await (await page('/file', { path: '' })).json() as PublicPageFile
    assert.equal(editable.editable, true)
    const edited = tasks.replace('# Tasks', '# Edited')
    const saved = await save('', edited, editable.version.tag!)
    assert.equal(saved.status, 200, await saved.clone().text())
    assert.equal(fs.readFileSync(path.join(wiki, 'Tasks.md'), 'utf8'), edited)
    assert.equal((await save('', edited + 'again', editable.version.tag!)).status, 409, 'stale versions conflict')
    const current = (await (await saved.json()) as { version: { tag: string } }).version.tag
    assert.equal((await save('', '# No database', current)).status, 403, 'embedded databases cannot be removed')

    const named = await name('.mew/wiki/Tasks.md', '작업-목록')
    assert.equal(named.status, 200, await named.clone().text())
    assert.equal(address((await named.json() as { share: PublicShare }).share)?.url, `/${encodeURIComponent('작업-목록')}`)
    assert.equal((await page('/file', { path: '' })).status, 200, 'custom names address the page')
    assert.equal((await fetch(`${api}/pages/${share!.code}/file?path=`)).status, 200, 'the code keeps working')
    for (const [value, status, code] of [['api', 400, 'name-reserved'], ['Bad_Name', 400, 'name-invalid'], ['작업-목록', 200, undefined]] as const) {
      const own = await name('.mew/wiki/Tasks.md', value)
      assert.equal(own.status, status, value)
      assert.equal((await own.json() as { code?: string }).code, code, value)
    }

    const guide = address(await publish('.mew/wiki/Guide', 'view'))
    const taken = await name('.mew/wiki/Guide', '작업-목록')
    assert.deepEqual([taken.status, (await taken.json() as { code?: string }).code], [409, 'name-taken'])
    const folder = await (await page('', { path: '' })).json() as PublicPageInfo
    assert.equal(folder.entry, '_Guide.md')
    assert.equal((await (await page('/file', { path: 'child.md' })).json() as PublicPageFile).content, 'child page')
    assert.deepEqual((await (await page('/tree', { path: '' })).json() as { tree: { path: string }[] }).tree.map(node => node.path), ['_Guide.md', 'child.md'])
    assert.equal(key, guide!.code)

    const leaf = address(await publish('.mew/wiki/Leaf.md', 'view'))
    fs.mkdirSync(path.join(wiki, 'Leaf'))
    fs.renameSync(path.join(wiki, 'Leaf.md'), path.join(wiki, 'Leaf/_Leaf.md'))
    fs.writeFileSync(path.join(wiki, 'Leaf/sub.md'), 'subpage')
    assert.equal((await (await page('', { path: '' })).json() as PublicPageInfo).entry, '_Leaf.md', 'a leaf that gains children stays published')
    assert.equal((await page('/file', { path: 'sub.md' })).status, 200)

    key = guide!.code!
    await publish('.mew/wiki/Guide/child.md', 'edit')
    assert.equal((await (await page('/file', { path: 'child.md' })).json() as PublicPageFile).editable, true, 'a nested publication overrides its folder')
    owner()
    const cascade = await fetch(api, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project: WORKSPACE_PROJECT, path: '.mew/wiki/Guide', mode: 'view', descendants: true }) })
    assert.equal(cascade.status, 200, await cascade.clone().text())
    const listed = await (await fetch(`${api}/list?project=${WORKSPACE_PROJECT}`)).json() as { shares: PublicShare[] }
    assert.deepEqual(listed.shares.filter(share => share.path.startsWith('.mew/wiki/Guide')).map(share => [share.path, share.mode]), [['.mew/wiki/Guide', 'view']], 'cascading clears nested publications')
    anonymous()
    assert.equal((await (await page('/file', { path: 'child.md' })).json() as PublicPageFile).editable, false, 'descendants follow the cascaded setting')
    await publish('.mew/wiki/Guide/child.md', 'edit')
    owner()
    await fetch(api, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project: WORKSPACE_PROJECT, path: '.mew/wiki/Guide', mode: 'off', descendants: true }) })
    anonymous()
    assert.equal((await page('/file', { path: 'child.md' })).status, 404, 'cascading private hides the whole subtree')
    key = leaf!.code!
    assert.equal((await page('/file', { path: 'sub.md' })).status, 200, 'cascading leaves sibling publications alone')

    assert.equal(await publish('.mew/wiki/Tasks.md', 'off'), null)
    key = '작업-목록'
    for (const route of ['', '/file']) assert.equal((await page(route, { path: '' })).status, 404)
    const republished = address(await publish('.mew/wiki/Tasks.md', 'view'))
    assert.equal(republished?.name, '작업-목록', 'republishing keeps the custom name')
    assert.notEqual(republished?.code, share!.code, 'republishing draws a new code')
    assert.equal((await fetch(`${api}/pages/${share!.code}?path=`)).status, 404, 'the old code is gone')
    assert.equal((await page('', { path: '' })).status, 200)
    const cleared = await name('.mew/wiki/Tasks.md', null)
    assert.equal(address((await cleared.json() as { share: PublicShare }).share)?.url, `/${republished!.code}`, 'clearing the name falls back to the code')

    process.env.MEW_SQLITE_PATH = path.join(DATA_DIR, 'public-pages.sqlite')
    process.env.MEW_SQLITE_SKIP_PG_MIGRATION = '1'
    const embedded = await createDatabase(DEFAULT_PROJECT, 'Team', email, 'Private.md')
    const hidden = await createDatabase(DEFAULT_PROJECT, 'Unlisted', email, undefined, undefined, WORKSPACE_PROJECT)
    const foreign = await workspaceContext.run(pathsForWorkspace(other, email), () =>
      createDatabase(DEFAULT_PROJECT, 'Other workspace', email, undefined, undefined, WORKSPACE_PROJECT))
    const board = '.mew/wiki/Board.md', from = ''
    const content = [embedded, foreign].map(db => `<div data-mew-db="${db.id}"></div>`).join('\n\n')
    fs.writeFileSync(path.join(root, board), content)
    const database = (id: string) => page(`/db/${id}`, { from })
    assert.equal((await database(embedded.id)).status, 404, 'private document')
    for (const mode of ['view', 'edit']) {
      address(await publish(board, mode))
      const response = await database(embedded.id)
      assert.equal(response.status, 200, await response.clone().text())
      assert.deepEqual(await response.json(), { ...embedded, editable: false, ownerPath: null })
    }
    assert.equal((await database(hidden.id)).status, 404, 'unreferenced database')
    assert.equal((await database(foreign.id)).status, 404, 'database in another workspace')
    setFeature(email, 'database', false)
    assert.equal((await database(embedded.id)).status, 404, 'publisher lost database access')
    setFeature(email, 'database', null)
    setFileRule(email, WORKSPACE_PROJECT, '.mew/wiki/Private.md', 'deny')
    assert.equal((await database(embedded.id)).status, 404, 'publisher has restricted file access')
    setFileRule(email, WORKSPACE_PROJECT, '.mew/wiki/Private.md', 'inherit')
    assert.equal((await database(embedded.id)).status, 200, 'publisher regained access')
    const follow = async (file: PublicPageFile, change: () => Promise<void> | void) => {
      const started = new Promise<void>(resolve => server.once('request', () => resolve()))
      const response = page('/file', { path: from, since: file.version.tag!, databases: file.databaseRevision! })
      await started
      await change()
      return response
    }
    const initial = await (await page('/file', { path: from })).json() as PublicPageFile
    assert.ok(initial.databaseRevision)
    const dbRefresh = await follow(initial, async () => {
      await updateCell(DEFAULT_PROJECT, embedded.id, embedded.rows[0].id, embedded.columns[1].id, 'Updated cell')
    })
    const refreshed = await dbRefresh.json() as PublicPageFile
    assert.notEqual(refreshed.databaseRevision, initial.databaseRevision)
    assert.equal(refreshed.version.tag, initial.version.tag)
    assert.equal(JSON.stringify(refreshed).includes('Updated cell'), false, 'cell values require their own authorized snapshot')
    const changed = await follow(refreshed, () => {
      fs.writeFileSync(path.join(root, 'new.md'), '# Updated\n\n' + content)
      fs.renameSync(path.join(root, 'new.md'), path.join(root, board))
    })
    const latest = await changed.json() as PublicPageFile
    assert.equal(latest.content, '# Updated\n\n' + content)
    assert.notEqual(latest.version.tag, refreshed.version.tag)
    const revoked = await follow(latest, async () => {
      await publish(board, 'off')
      fs.writeFileSync(path.join(root, board), 'Now private')
    })
    assert.equal(revoked.status, 404)
    assert.doesNotMatch(await revoked.text(), /Now private/)
    assert.equal((await database(embedded.id)).status, 404, 'revoked publication')

    assert.equal(publicShareRequest('GET', '/api/public-shares/pages/aZ3kP9qx/file?path=a.md'), true)
    assert.equal(publicShareRequest('PUT', '/api/public-shares/pages/aZ3kP9qx/file'), true)
    assert.equal(publicShareRequest('GET', '/api/public-shares/pages/aZ3kP9qx/db/11111111-1111-4111-8111-111111111111?from=a.md'), true)
    for (const value of ['/api/public-shares/pages/aZ3kP9qx/file/extra', '/api/public-shares/pages', '/api/public-shares/pages/aZ3kP9qx/db/x']) {
      assert.equal(publicShareRequest('GET', value), false, value)
    }
    assert.equal(publicShareRequest('PUT', '/api/public-shares/pages/aZ3kP9qx'), false)
    assert.equal(publicShareRequest('DELETE', '/api/public-shares/pages/aZ3kP9qx/file'), false)
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
    await closePool()
    resetTreeWatchers()
    setWorkspaceRoot(oldWorkspace)
    fs.rmSync(base, { recursive: true, force: true })
    fs.rmSync(other, { recursive: true, force: true })
      }
})
