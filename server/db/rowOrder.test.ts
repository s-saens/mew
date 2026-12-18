import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { closePool } from './pool.ts'
import { ensureCatalog } from './schema.ts'
import { createDatabase, getView, insertRow, moveRow } from './databaseService.ts'
import { subscribeDb, type DbEvent } from './hub.ts'
import { pathsForWorkspace, workspaceContext } from '../paths.ts'

process.env.DATABASE_URL = ''

test('moveRow persists the new row order and broadcasts it', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-db-row-order-'))
  await fs.mkdir(path.join(dir, 'docs'), { recursive: true })
  const prevDataDir = process.env.MEW_DATA_DIR
  process.env.MEW_DATA_DIR = path.join(dir, 'data')
  await closePool()
  try {
    await workspaceContext.run(pathsForWorkspace(dir, 'owner@example.test'), async () => {
      await ensureCatalog()
      const db = await createDatabase('docs', 'Tasks', 'owner@example.test')
      await insertRow('docs', db.id)
      const ids = (await getView('docs', db.id)).rows.map(row => row.id)
      assert.equal(ids.length, 3)
      const events: DbEvent[] = []
      const stop = subscribeDb('docs', db.id, event => events.push(event))
      try {
        assert.deepEqual(await moveRow('docs', db.id, ids[2], ids[0]), [ids[2], ids[0], ids[1]])
        assert.deepEqual((await getView('docs', db.id)).rows.map(row => [row.id, row.pos]), [[ids[2], 0], [ids[0], 1], [ids[1], 2]])
        await moveRow('docs', db.id, ids[2], null)
        assert.deepEqual((await getView('docs', db.id)).rows.map(row => row.id), [ids[0], ids[1], ids[2]])
        assert.deepEqual(events.at(-1), { type: 'row.order', rowIds: [ids[0], ids[1], ids[2]] })
        await assert.rejects(moveRow('docs', db.id, ids[0], '00000000-0000-4000-8000-000000000000'), /행을 찾을 수 없습니다/)
      } finally { stop() }
    })
  } finally {
    await closePool()
    if (prevDataDir === undefined) delete process.env.MEW_DATA_DIR
    else process.env.MEW_DATA_DIR = prevDataDir
    await fs.rm(dir, { recursive: true, force: true })
  }
})
