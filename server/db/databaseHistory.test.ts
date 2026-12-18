import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { closePool } from './pool.ts'
import { ensureCatalog } from './schema.ts'
import { addColumn, createDatabase, deleteColumn, deleteRow, getView, insertRow, moveColumn, moveRow, restoreColumn, restoreRow, updateCell, updateColumn } from './databaseService.ts'
import { subscribeDb, type DbEvent } from './hub.ts'
import { pathsForWorkspace, workspaceContext } from '../paths.ts'

process.env.DATABASE_URL = ''

test('moveRow and moveColumn persist the new order and broadcast it', async () => {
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
        const a = await addColumn('docs', db.id, 'A', 'text'), b = await addColumn('docs', db.id, 'B', 'number')
        const columnIds = () => getView('docs', db.id).then(view => view.columns.map(column => column.id))
        const [primary, text] = await columnIds()
        assert.deepEqual((await moveColumn('docs', db.id, b.id, text)).map(column => column.id), [primary, b.id, text, a.id])
        assert.deepEqual(await columnIds(), [primary, b.id, text, a.id])
        assert.deepEqual(events.at(-1)?.type, 'schema')
        await moveColumn('docs', db.id, b.id, null)
        assert.deepEqual(await columnIds(), [primary, text, a.id, b.id])
        await assert.rejects(moveColumn('docs', db.id, b.id, primary), /대표열은 맨 앞/)
        await assert.rejects(moveColumn('docs', db.id, primary, null), /대표열은 맨 앞/)
      } finally { stop() }
    })
  } finally {
    await closePool()
    if (prevDataDir === undefined) delete process.env.MEW_DATA_DIR
    else process.env.MEW_DATA_DIR = prevDataDir
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('restoreRow and restoreColumn undo deletions with ids, values, places and page bodies', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-db-restore-'))
  await fs.mkdir(path.join(dir, 'docs', 'people'), { recursive: true })
  await fs.writeFile(path.join(dir, 'docs', 'people', 'People.md'), '# People\n')
  const prevDataDir = process.env.MEW_DATA_DIR
  process.env.MEW_DATA_DIR = path.join(dir, 'data')
  await closePool()
  try {
    await workspaceContext.run(pathsForWorkspace(dir, 'owner@example.test'), async () => {
      await ensureCatalog()
      const db = await createDatabase('docs', 'People', null, 'people/People.md')
      const primary = db.columns[0].id
      const tag = await addColumn('docs', db.id, 'Tag', 'select')
      const [first, second] = db.rows.map(row => row.id)
      await updateCell('docs', db.id, first, primary, 'Ada')
      await updateCell('docs', db.id, second, primary, 'Bob')
      await updateCell('docs', db.id, first, tag.id, 'red')

      // Column: delete then restore definition, values and place.
      const before = (await getView('docs', db.id)).columns
      const tagIndex = before.findIndex(column => column.id === tag.id)
      const saved = before[tagIndex]
      await deleteColumn('docs', db.id, tag.id)
      await restoreColumn('docs', db.id, saved, { [first]: 'red' }, before[tagIndex + 1]?.id ?? null)
      let view = await getView('docs', db.id)
      assert.deepEqual(view.columns.map(column => column.id), before.map(column => column.id))
      assert.deepEqual(view.columns[tagIndex].options, ['red'])
      assert.equal(view.rows.find(row => row.id === first)!.cells[tag.id], 'red')
      // Restoring over an existing column replaces a changed type and its values.
      await updateColumn('docs', db.id, tag.id, { type: 'text' })
      await updateCell('docs', db.id, first, tag.id, 'changed')
      await restoreColumn('docs', db.id, saved, { [first]: 'red' }, before[tagIndex + 1]?.id ?? null)
      view = await getView('docs', db.id)
      assert.equal(view.columns[tagIndex].type, 'select')
      assert.equal(view.rows.find(row => row.id === first)!.cells[tag.id], 'red')
      await assert.rejects(restoreColumn('docs', db.id, { ...view.columns[0], type: 'text' }, {}, null), /대표열/)

      // Page row: delete returns the body; restore brings back id, place, cells and body.
      await updateColumn('docs', db.id, primary, { type: 'page' })
      view = await getView('docs', db.id)
      const ada = view.rows.find(row => row.id === first)!
      const page = path.join(dir, 'docs', ada.pagePath!)
      await fs.writeFile(page, (await fs.readFile(page, 'utf8')) + 'Kept body\n')
      await getView('docs', db.id)
      const { pageBody } = await deleteRow('docs', db.id, first)
      assert.match(pageBody ?? '', /Kept body/)
      await assert.rejects(fs.access(page))
      await restoreRow('docs', db.id, { id: first, cells: ada.cells }, second, pageBody)
      view = await getView('docs', db.id)
      assert.deepEqual(view.rows.map(row => row.id), [first, second])
      assert.equal(view.rows[0].cells[tag.id], 'red')
      assert.match(await fs.readFile(path.join(dir, 'docs', view.rows[0].pagePath!), 'utf8'), /Kept body/)
      await assert.rejects(restoreRow('docs', db.id, { id: first, cells: ada.cells }, null), /이미 있는 행/)
    })
  } finally {
    await closePool()
    if (prevDataDir === undefined) delete process.env.MEW_DATA_DIR
    else process.env.MEW_DATA_DIR = prevDataDir
    await fs.rm(dir, { recursive: true, force: true })
  }
})
