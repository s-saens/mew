import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { readyFileCatalog } from '../fileCatalog.ts'
import { pathsForWorkspace, workspaceContext } from '../paths.ts'
import { closePool, exec, withTransaction } from './pool.ts'
import { addColumn, createDatabase, deleteDatabase, getView, updateCell, updateColumn, listDatabases } from './databaseService.ts'
import { syncDatabaseReferences } from './documentReferences.ts'
import { RepositoryConflict } from './repositorySync.ts'

process.env.MEW_SQLITE_SKIP_PG_MIGRATION = '1'
process.env.MEW_DB_REPOSITORY = '1'
process.env.DATABASE_URL = ''

test('managed snapshots travel with a clone, reject stale writes and recover interrupted publication', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-portable-'))
  t.after(async () => { await closePool(); fs.rmSync(tmp, { recursive: true, force: true }) })
  const root = path.join(tmp, 'original')
  const clone = path.join(tmp, 'clone')
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true })
  process.env.MEW_SQLITE_PATH = path.join(tmp, 'one.sqlite')
  const original = await workspaceContext.run(pathsForWorkspace(root, null), async () => {
    const db = await createDatabase('docs', 'Tasks', 'private@example.org', 'tasks.md')
    const content = `<div data-mew-db="${db.id}"></div>`
    fs.writeFileSync(path.join(root, 'docs/tasks.md'), content)
    await syncDatabaseReferences('docs', [{ path: 'tasks.md', content }])
    const done = await addColumn('docs', db.id, 'Done', 'checkbox')
    await updateCell('docs', db.id, db.rows[0].id, done.id, true)
    await Promise.all(db.rows.map((r, i) => updateCell('docs', db.id, r.id, db.columns[1].id, 'value ' + i)))
    const view = await getView('docs', db.id)
    assert.deepEqual(view.rows.map(r => r.cells[db.columns[1].id]), ['value 0', 'value 1'])
    return view
  })
  await closePool()
  fs.cpSync(root, clone, { recursive: true })
  process.env.MEW_SQLITE_PATH = path.join(tmp, 'two.sqlite')
  await workspaceContext.run(pathsForWorkspace(clone, null), async () => {
    const { id, rows, columns } = original
    const file = path.join(clone, '.mew/databases', id + '.jsonl')
    const read = () => fs.readFileSync(file, 'utf8')
    const initial = read()
    assert.ok(!initial.includes(root) && !initial.includes('private@example.org'))
    assert.equal(initial.trim().split('\n').length, 3)
    assert.deepEqual((await listDatabases('docs'))[0].references?.map(r => r.path), ['tasks.md'])
    const view = () => getView('docs', id)
    assert.deepEqual(await view(), original)
    const external = initial.replace('value 0', 'from checkout')
    fs.writeFileSync(file, external)
    await assert.rejects(updateCell('docs', id, rows[0].id, columns[1].id, 'stale'), RepositoryConflict)
    assert.equal(read(), external)
    assert.equal((await view()).rows[0].cells[columns[1].id], 'from checkout')
    fs.writeFileSync(file, external + '<<<<<<< conflict')
    await assert.rejects(view(), RepositoryConflict)
    fs.unlinkSync(file)
    await assert.rejects(view(), RepositoryConflict)
    fs.writeFileSync(file, external)
    await assert.rejects(withTransaction(async tx => {
      await tx("UPDATE mew_databases SET title='rollback' WHERE id=?", [id])
      throw new Error('abort')
    }), /abort/)
    assert.equal(read(), external)
    await exec("UPDATE mew_databases SET title='pending' WHERE id=?", [id])
    await closePool()
    fs.writeFileSync(file, initial)
    await assert.rejects(view(), RepositoryConflict)
    assert.equal(read(), initial)
    fs.writeFileSync(file, external)
    assert.equal((await view()).title, 'pending')
    assert.ok(read().includes('"pending"'))
    await deleteDatabase('docs', id)
    assert.equal(fs.existsSync(file), false)
  })
})

test('existing databases require workspace opt-in, UUID collisions and links cannot replace data', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-legacy-'))
  t.after(async () => {
    delete process.env.MEW_DB_EXPORT_EXISTING
    process.env.MEW_DB_REPOSITORY = '1'
    await closePool()
    fs.rmSync(tmp, { recursive: true, force: true })
  })
  const root = path.join(tmp, 'source')
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true })
  process.env.MEW_SQLITE_PATH = path.join(tmp, 'db.sqlite')
  process.env.MEW_DB_REPOSITORY = '0'
  await workspaceContext.run(pathsForWorkspace(root, null), async () => {
    const { id } = await createDatabase('docs', 'Local', null)
    const file = path.join(root, '.mew/databases', id + '.jsonl')
    await closePool()
    process.env.MEW_DB_REPOSITORY = '1'
    await getView('docs', id)
    assert.equal(fs.existsSync(file), false)
    process.env.MEW_DB_EXPORT_EXISTING = fs.realpathSync(root)
    await getView('docs', id)
    assert.ok(fs.existsSync(file))
    const clone = path.join(tmp, 'other')
    fs.cpSync(root, clone, { recursive: true })
    await workspaceContext.run(pathsForWorkspace(clone, null), async () => {
      await assert.rejects(getView('docs', id), RepositoryConflict)
    })
    const outside = path.join(tmp, 'outside')
    fs.renameSync(file, outside)
    fs.symlinkSync(outside, file)
    await assert.rejects(getView('docs', id), RepositoryConflict)
    assert.ok(fs.readFileSync(outside, 'utf8').includes('Local'))
  })
})

test('linked pages retain their row bindings across workspace and SQLite relocation', async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-pages-'))
  t.after(async () => { await closePool(); fs.rmSync(tmp, { recursive: true, force: true }) })
  const root = path.join(tmp, 'source')
  const clone = path.join(tmp, 'copy')
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true })
  process.env.MEW_SQLITE_PATH = path.join(tmp, 'pages.sqlite')
  const saved = await workspaceContext.run(pathsForWorkspace(root, null), async () => {
    const db = await createDatabase('docs', 'Notes', null, 'notes.md')
    fs.writeFileSync(path.join(root, 'docs/notes.md'), `<div data-mew-db="${db.id}"></div>`)
    await updateColumn('docs', db.id, db.columns[0].id, { type: 'page' })
    await readyFileCatalog('docs')
    return getView('docs', db.id)
  })
  await closePool()
  fs.cpSync(root, clone, { recursive: true })
  process.env.MEW_SQLITE_PATH = path.join(tmp, 'copy.sqlite')
  await workspaceContext.run(pathsForWorkspace(clone, null), async () => {
    const view = await getView('docs', saved.id)
    assert.deepEqual(view, saved)
    await readyFileCatalog('docs')
    const pages = await exec('SELECT path FROM mew_row_pages WHERE database_id=?', [saved.id])
    assert.equal(pages.rows.length, saved.rows.length)
    for (const page of pages.rows) assert.ok(fs.existsSync(path.join(clone, 'docs', String(page.path))))
  })
})
