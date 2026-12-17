import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import type { AddressInfo } from 'node:net'
import { exec, closePool } from './pool.ts'
import { ensureCatalog } from './schema.ts'
import { createDatabase, listDatabases, emptyDatabaseTrash, getView } from './databaseService.ts'
import { syncDatabaseReferences } from './documentReferences.ts'
import { createDbRouter } from './routes.ts'
import { pathsForWorkspace, workspaceContext } from '../paths.ts'

process.env.DATABASE_URL = ''

async function withTempWorkspace(run: (root: string) => Promise<void>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-db-trash-'))
  await fs.mkdir(path.join(dir, 'docs'), { recursive: true })
  const prevDataDir = process.env.MEW_DATA_DIR
  process.env.MEW_DATA_DIR = path.join(dir, 'data')
  await closePool()
  try {
    await workspaceContext.run(pathsForWorkspace(dir, 'owner@example.test'), () => run(dir))
  } finally {
    await closePool()
    if (prevDataDir === undefined) delete process.env.MEW_DATA_DIR
    else process.env.MEW_DATA_DIR = prevDataDir
    await fs.rm(dir, { recursive: true, force: true })
  }
}

test('removing the last reference moves a DB to trash immediately and re-referencing restores it', async () => {
  await withTempWorkspace(async () => {
    await ensureCatalog()
    const created = await createDatabase('docs', 'Tasks', 'owner@example.test')
    const marker = `<div data-mew-db="${created.id}"></div>`

    await syncDatabaseReferences('docs', [{ path: 'a.md', content: marker }])
    let list = await listDatabases('docs')
    assert.equal(list.find((db) => db.id === created.id)?.trashedAt, null)

    // Removing the last reference moves it straight to trash instead of immediate permanent deletion.
    await syncDatabaseReferences('docs', [{ path: 'a.md', content: '', previous: marker }])
    list = await listDatabases('docs')
    const trashed = list.find((db) => db.id === created.id)
    assert.ok(trashed?.trashedAt, 'DB without remaining references is moved to trash immediately')
    // Data remains readable while in trash.
    const view = await getView('docs', created.id)
    assert.equal(view.title, 'Tasks')
    assert.equal(view.rows.length, 2)

    // Re-adding the reference (e.g. Undo) restores the DB from trash.
    await syncDatabaseReferences('docs', [{ path: 'a.md', content: marker, previous: '' }])
    list = await listDatabases('docs')
    assert.equal(list.find((db) => db.id === created.id)?.trashedAt, null)
  })
})

test('existing unreferenced DBs move to trash after grace period, auto-purge after 30 days, and emptyTrash clears them', async () => {
  await withTempWorkspace(async () => {
    await ensureCatalog()
    const active = await createDatabase('docs', 'Active', 'owner@example.test')
    const orphan = await createDatabase('docs', 'Orphan', 'owner@example.test')
    const expired = await createDatabase('docs', 'Expired', 'owner@example.test')
    await syncDatabaseReferences('docs', [{ path: 'active.md', content: `<div data-mew-db="${active.id}"></div>` }])

    const now = new Date('2026-12-17T06:00:00.000Z')
    const oldCreatedAt = new Date(now.getTime() - 5 * 60_000).toISOString()
    const expiredTrashedAt = new Date(now.getTime() - 31 * 24 * 60 * 60 * 1000).toISOString()
    await exec('UPDATE mew_databases SET created_at = ? WHERE id = ?', [oldCreatedAt, orphan.id])
    await exec('UPDATE mew_databases SET trashed_at = ? WHERE id = ?', [expiredTrashedAt, expired.id])

    const list = await listDatabases('docs', { now })
    assert.equal(list.find((db) => db.id === active.id)?.trashedAt, null)
    assert.equal(list.find((db) => db.id === orphan.id)?.trashedAt, now.toISOString(), 'old unreferenced DB is collected into trash')
    assert.equal(list.some((db) => db.id === expired.id), false, 'DB trashed >30 days ago is purged automatically')

    // Empty trash removes trashed DBs and leaves active DBs untouched.
    const emptied = await emptyDatabaseTrash('docs')
    assert.equal(emptied.deleted, 1)
    const afterEmpty = await listDatabases('docs', { now })
    assert.deepEqual(afterEmpty.map((db) => db.id), [active.id])
  })
})

test('DELETE /api/db/trash empties trashed databases via REST route', async () => {
  await withTempWorkspace(async (root) => {
    await ensureCatalog()
    const active = await createDatabase('docs', 'Keep', 'owner@example.test')
    const doomed = await createDatabase('docs', 'Trash me', 'owner@example.test')
    await syncDatabaseReferences('docs', [{ path: 'keep.md', content: `<div data-mew-db="${active.id}"></div>` }])
    await syncDatabaseReferences('docs', [{ path: 'gone.md', content: `<div data-mew-db="${doomed.id}"></div>` }])
    await syncDatabaseReferences('docs', [{ path: 'gone.md', content: '', previous: `<div data-mew-db="${doomed.id}"></div>` }])

    const app = express()
    app.use(express.json())
    app.use((req, _res, next) => {
      ;(req as express.Request & { auth?: unknown }).auth = { email: 'owner@example.test', role: 'owner', mustChangePassword: false }
      workspaceContext.run(pathsForWorkspace(root, 'owner@example.test'), next)
    })
    app.use('/api/db', createDbRouter())

    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s))
    })
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
      const res = await fetch(`${base}/api/db/trash?project=docs`, { method: 'DELETE' })
      assert.equal(res.status, 200)
      assert.deepEqual(await res.json(), { ok: true, deleted: 1 })

      const listRes = await fetch(`${base}/api/db?project=docs`)
      const remaining = await listRes.json() as { id: string }[]
      assert.deepEqual(remaining.map((db) => db.id), [active.id])
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})
