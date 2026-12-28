import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { on, once } from 'node:events'
import { WebSocket } from 'ws'
import express from 'express'
import type { TreeNode } from './tree.ts'
import { readRowPageTitle } from './tree-row-page-titles.ts'

const row = (title: string) => '\uFEFF---\r\ntitle: ' + JSON.stringify(title) + '\r\n_mew_database: database\r\n_mew_row: row\r\n---\r\nBody'

test('Documents reads short and split headers without treating body text as row metadata', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mew-tree-header-')))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const read = async (text: string) => {
    await fs.writeFile(path.join(root, 'page.md'), text)
    return readRowPageTitle(root, 'page.md')
  }
  const title = '페이지 제목'
  const header = row(title).split('---\r\nBody')[0]
  assert.equal(await read(row(title)), title)
  assert.equal(await read(header + '---'), title)
  assert.equal(await read('---\ntitle: Example\n---\n' + row(title)), null)
  for (const offset of [4092, 4093, 4094, 4095, 4096, 5000]) {
    const padding = '#' + 'x'.repeat(offset - Buffer.byteLength(header) - 2) + '\n'
    assert.equal(await read(header + padding + '---\nBody'), title)
    assert.equal(await read(header + padding + '---extra\n'), null)
  }
})

test('Documents lists saved DB titles at their existing paths and respects representative visibility', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-tree-row-titles-'))
  t.after(() => fs.rm(temp, { recursive: true, force: true }))
  process.env.MEW_DATA_DIR = path.join(temp, 'data')
  process.env.MEW_WORKSPACE = path.join(temp, 'workspace')
  process.env.DATABASE_URL = ''
  const root = path.join(process.env.MEW_WORKSPACE, 'docs')
  for (const name of ['Diary/Older', 'Diary/Legacy', 'Diary/Preferred', 'Diary/Private', 'Diary/Linked']) await fs.mkdir(path.join(root, name), { recursive: true })
  await fs.mkdir(process.env.MEW_DATA_DIR)
  const canonical = await fs.realpath(root)
  const write = (name: string, content: string) => fs.writeFile(path.join(root, name), content)
  const title = '관계에 대한 고찰: "메모"'
  await write('Diary/2026-11-24.md', row(title))
  await write('Diary/Older/_Older.md', row('Promoted row'))
  await write('Diary/Legacy/_MOC.md', row('Legacy representative'))
  await write('Diary/Preferred/_Preferred.md', '# Ordinary representative')
  await write('Diary/Preferred/MOC.md', row('Lower-priority page'))
  await write('Diary/Private/_Private.md', row('Restricted title'))
  await write('Diary/Private/visible.md', '# Visible')
  await write('Diary/ordinary.md', '---\ntitle: Ordinary\n---\nBody')
  await write('Diary/detached.md', '---\ntitle: Detached\n_mew_database: present\n---')
  await write('Diary/broken.md', '---\ntitle: [invalid\n_mew_database: present\n_mew_row: row\n---')
  const outside = path.join(temp, 'external.md')
  await fs.writeFile(outside, row('External title'))
  await fs.symlink(outside, path.join(root, 'Diary/Linked/_Linked.md'))
  assert.equal(await readRowPageTitle(canonical, '../../external.md'), undefined)

  const { createApiApp } = await import('./api.ts')
  const { attachPresenceWebSocket } = await import('./presence.ts')
  const { resetTreeWatchers } = await import('./watcher.ts')
  const { setFileRule } = await import('./access-policy.ts')
  const member = 'member@example.test'
  setFileRule(member, 'docs', 'Diary/Private/_Private.md', 'deny')
  const app = express()
  app.use((req, _res, next) => {
    const owner = req.headers['x-test-owner'] === 'yes'
    req.auth = { role: owner ? 'owner' : 'member', email: owner ? 'owner@example.test' : member, mustChangePassword: false }
    next()
  })
  app.use('/api', createApiApp())
  const server = app.listen(0, '127.0.0.1')
  attachPresenceWebSocket(server, { getAuth: () => ({ role: 'owner', email: 'owner@example.test', mustChangePassword: false }) })
  await once(server, 'listening')
  t.after(async () => { await new Promise<void>(resolve => server.close(() => resolve())); resetTreeWatchers() })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const list = async (owner = true, project = 'docs', dir = 'Diary') => {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/tree?project=${project}&path=${dir}&v=1`, { headers: { 'x-test-owner': owner ? 'yes' : 'no' } })
    assert.equal(response.status, 200, await response.clone().text())
    const result = await response.json() as { entries: TreeNode[] }
    return new Map(result.entries.map(node => [node.name, node]))
  }
  const nodes = await list()
  assert.equal(nodes.get('2026-11-24.md')?.rowPage?.title, title)
  assert.equal(nodes.get('Older')?.rowPage?.title, 'Promoted row')
  assert.equal(nodes.get('Older')?.children, undefined)
  assert.deepEqual(nodes.get('Legacy')?.rowPage, { path: 'Diary/Legacy/_MOC.md', title: 'Legacy representative', databaseId: 'database', rowId: 'row' })
  assert.equal(nodes.get('Private')?.rowPage?.title, 'Restricted title')
  for (const name of ['Preferred', 'Linked', 'ordinary.md', 'broken.md', 'detached.md']) {
    assert.ok(nodes.has(name))
    assert.equal(nodes.get(name)?.rowPage?.title, undefined, name)
  }
  const restricted = await list(false)
  assert.equal(restricted.get('Older')?.rowPage?.title, 'Promoted row')
  assert.equal(restricted.get('Private')?.rowPage?.title, undefined)
  assert.equal(restricted.get('Private')?.children, undefined)
  assert.deepEqual([...(await list(false, 'docs', 'Diary/Private')).keys()], ['visible.md'])
  const full = await fetch(`http://127.0.0.1:${address.port}/api/tree?project=docs`, { headers: { 'x-test-owner': 'yes' } })
  assert.equal((await full.text()).includes('"rowPage"'), false, 'full-tree filename lookups skip title reads')
  const socket = new WebSocket(`ws://127.0.0.1:${address.port}/api/presence`)
  try {
    await once(socket, 'open', { signal: AbortSignal.timeout(5000) })
    const messages = on(socket, 'message', { signal: AbortSignal.timeout(5000) })
    await write('Diary/2026-11-24.md', row('Edited in place'))
    for await (const [message] of messages) {
      const event = JSON.parse(message.toString())
      if (event.type === 'tree' && event.project === 'docs' && event.parents.includes('Diary')) break
    }
    assert.equal((await list()).get('2026-11-24.md')?.rowPage?.title, 'Edited in place')
  } finally { socket.terminate() }
  assert.equal((await list(true, '.workspace', 'docs/Diary')).get('2026-11-24.md')?.rowPage?.title, undefined)
})

test('Documents directory listings attach owned databases to folder, single-file, and representative nodes', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-tree-owner-dbs-'))
  t.after(() => fs.rm(temp, { recursive: true, force: true }))
  process.env.MEW_DATA_DIR = path.join(temp, 'data')
  process.env.MEW_WORKSPACE = path.join(temp, 'workspace')
  process.env.DATABASE_URL = ''
  const root = path.join(process.env.MEW_WORKSPACE, 'docs')
  await fs.mkdir(path.join(root, 'Diary'), { recursive: true })
  await fs.mkdir(path.join(root, 'Private'), { recursive: true })
  await fs.mkdir(process.env.MEW_DATA_DIR, { recursive: true })
  await fs.writeFile(path.join(root, 'Diary/_Diary.md'), '# Diary\n')
  await fs.writeFile(path.join(root, 'Notes.md'), '# Notes\n')
  await fs.writeFile(path.join(root, 'Orphan.md'), '# Orphan\n')
  await fs.writeFile(path.join(root, 'Private/_Private.md'), '# Private\n')

  const { closePool, exec } = await import('./db/pool.ts')
  const { ensureCatalog } = await import('./db/schema.ts')
  const { currentWorkspaceRoot } = await import('./db/catalog.ts')
  const { listOwnerDatabases, addRowPageTitles } = await import('./tree-row-page-titles.ts')
  await closePool()
  await ensureCatalog()
  t.after(async () => { await closePool() })

  const wsRoot = currentWorkspaceRoot()
  const insertDb = (id: string, title: string, ownerPath: string | null, trashedAt: string | null = null) =>
    exec(
      `INSERT INTO mew_databases (id, project, title, kind, phys_schema, phys_table, owner_path, workspace_root, trashed_at)
       VALUES (?, 'docs', ?, 'managed', 'mew_docs', ?, ?, ?, ?)`,
      [id, title, `tbl_${id.replace(/-/g, '')}`, ownerPath, wsRoot, trashedAt],
    )
  await insertDb('11111111-1111-4111-8111-111111111111', 'Diary DB', 'Diary/_Diary.md')
  await insertDb('22222222-2222-4222-8222-222222222222', 'Empty Notes DB', 'Notes.md')
  await insertDb('33333333-3333-4333-8333-333333333333', 'Trashed DB', 'Diary/_Diary.md', '2026-12-01T00:00:00.000Z')
  await insertDb('44444444-4444-4444-8444-444444444444', 'Private DB', 'Private/_Private.md')
  await insertDb('55555555-5555-4555-8555-555555555555', 'Orphan DB', null)
  await exec(
    `INSERT INTO mew_database_references (database_id, project, path, line, occurrence, workspace_root)
     VALUES ('55555555-5555-4555-8555-555555555555', 'docs', 'Orphan.md', 1, 0, ?)`,
    [wsRoot],
  )

  const canList = (file: string) => !file.startsWith('Private/')
  const ownerDbs = await listOwnerDatabases('docs', true, canList)
  assert.deepEqual(ownerDbs.get('Diary'), [{ id: '11111111-1111-4111-8111-111111111111', title: 'Diary DB', kind: 'managed' }])
  assert.deepEqual(ownerDbs.get('Notes.md'), [{ id: '22222222-2222-4222-8222-222222222222', title: 'Empty Notes DB', kind: 'managed' }])
  assert.deepEqual(ownerDbs.get('Orphan.md'), [{ id: '55555555-5555-4555-8555-555555555555', title: 'Orphan DB', kind: 'managed' }])
  assert.equal(ownerDbs.get('Private'), undefined)

  const rootEntries: TreeNode[] = [
    { name: 'Diary', path: 'Diary', type: 'dir' },
    { name: 'Notes.md', path: 'Notes.md', type: 'file' },
  ]
  await addRowPageTitles(root, rootEntries, canList, ownerDbs, '')
  assert.deepEqual(rootEntries[0].databases, [{ id: '11111111-1111-4111-8111-111111111111', title: 'Diary DB', kind: 'managed' }])
  assert.deepEqual(rootEntries[1].databases, [{ id: '22222222-2222-4222-8222-222222222222', title: 'Empty Notes DB', kind: 'managed' }])

  const diaryEntries: TreeNode[] = [{ name: '_Diary.md', path: 'Diary/_Diary.md', type: 'file' }]
  await addRowPageTitles(root, diaryEntries, canList, ownerDbs, 'Diary')
  assert.deepEqual(diaryEntries[0].databases, [{ id: '11111111-1111-4111-8111-111111111111', title: 'Diary DB', kind: 'managed' }])
})
