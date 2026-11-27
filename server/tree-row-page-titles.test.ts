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
    assert.equal(response.status, 200)
    const result = await response.json() as { entries: TreeNode[] }
    return new Map(result.entries.map(node => [node.name, node]))
  }
  const nodes = await list()
  assert.equal(nodes.get('2026-11-24.md')?.rowPage?.title, title)
  assert.equal(nodes.get('Older')?.rowPage?.title, 'Promoted row')
  assert.equal(nodes.get('Older')?.children, undefined)
  assert.deepEqual(nodes.get('Legacy')?.rowPage, { path: 'Diary/Legacy/_MOC.md', title: 'Legacy representative' })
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
