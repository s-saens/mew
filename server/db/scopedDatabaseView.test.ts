import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { pathsForWorkspace, workspaceContext } from '../paths.ts'
import { attachExternal, createDatabase, DbObjectNotFoundError, getScopedDatabaseView } from './databaseService.ts'
import { closePool, exec } from './pool.ts'
import { projectSchema, quoteIdent } from './identifiers.ts'

process.env.DATABASE_URL = process.env.MEW_DB_TEST_DATABASE_URL ?? ''

test('a scoped snapshot uses one read-only transaction without bootstrapping tables or synchronizing pages', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-snapshot-'))
  const id = randomUUID(), statements: string[] = []
  let found = true, captured: unknown[] = [], storedRoot: string | null = null
  const originalUrl = process.env.DATABASE_URL
  t.after(async () => {
    await closePool()
    process.env.DATABASE_URL = originalUrl
    await fs.rm(root, { recursive: true, force: true })
  })
  const connection = {
    async query(sql: string, params?: unknown[]) {
      statements.push(sql)
      if (sql.includes('to_regclass')) return { rows: [{ catalog: 'mew.databases' }] }
      if (sql.includes('FROM mew.databases d')) {
        captured = params!
        const fileRoots = captured[3] as string[]
        const matches = storedRoot ? fileRoots.includes(storedRoot) : captured[4]
        return { rows: found && matches ? [{ id, title: 'Projects', kind: 'managed', phys_schema: 'mew_docs', phys_table: 'projects',
          workspace_root: storedRoot ? root : null, file_root: storedRoot, owner_path: 'private.md' }] : [] }
      }
      if (sql.includes('FROM mew.columns')) return { rows: [{ id: 'title', pg_name: 'title', name: 'Title', type: 'page' }] }
      if (sql.includes('FROM "mew_docs"."projects"')) return { rows: [{ id: 'r', pos: 1, title: 'Sample' }] }
      if (['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [] }
      assert.fail(`Unexpected SQL during read-only snapshot: ${sql}`)
    },
    release() {},
  }
  t.mock.method(pg.Pool.prototype, 'connect', async () => connection)
  process.env.DATABASE_URL = 'postgres://snapshot.invalid/test'
  const actualRoot = await fs.realpath(root)
  const docs = path.join(actualRoot, 'docs'), moved = path.join(actualRoot, 'other-docs')
  await Promise.all([fs.mkdir(docs), fs.mkdir(moved)])
  const context = { ...pathsForWorkspace(actualRoot, 'owner@example.test'), docsRoot: docs, explicit: true }
  await workspaceContext.run(context, async () => {
    const document = { project: '.workspace', fileRoot: actualRoot }
    const read = (allowUnboundLegacy: boolean, alternateFileRoot?: string) =>
      getScopedDatabaseView('docs', id, { ...document, alternateFileRoot }, { allowUnboundLegacy })
    const view = await read(true)
    assert.equal(statements[0], 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    assert.equal(statements.at(-1), 'COMMIT')
    assert.deepEqual(captured, [id, 'docs', actualRoot, [actualRoot], true])
    assert.match(statements.at(-2)!, /LIMIT 1000$/)
    assert.equal(view.editable, false)
    assert.equal(view.ownerPath, null)
    assert.deepEqual(view.rows, [{ id: 'r', pos: 1, cells: { title: 'Sample' } }])
    statements.length = 0
    found = false
    await assert.rejects(read(false), DbObjectNotFoundError)
    assert.equal(statements.at(-1), 'ROLLBACK')
    assert.equal(statements.some(sql => sql.includes('FROM mew.columns') || sql.includes('FROM "mew_docs"')), false)
    found = true
    storedRoot = docs
    await assert.rejects(read(true), DbObjectNotFoundError)
    const alias = await read(false, docs)
    assert.equal(alias.ownerPath, null)
    assert.deepEqual(captured[3], [actualRoot, docs])
    await workspaceContext.run({ ...context, docsRoot: moved }, async () => {
      await assert.rejects(read(true, moved), DbObjectNotFoundError)
      assert.deepEqual(captured[3], [actualRoot, moved])
    })
  })
})

test('Postgres filters snapshots by actual root and file project for managed tables and external references', {
  skip: !process.env.MEW_DB_TEST_DATABASE_URL && 'MEW_DB_TEST_DATABASE_URL is not set',
}, async t => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-snapshot-pg-'))
  const root = path.join(parent, 'one'), otherRoot = path.join(parent, 'two')
  const docs = path.join(root, 'docs'), moved = path.join(root, 'other-docs')
  await Promise.all([fs.mkdir(docs, { recursive: true }), fs.mkdir(moved, { recursive: true }), fs.mkdir(otherRoot)])
  const project = 'snapshot_' + randomUUID().replaceAll('-', '').slice(0, 12)
  const schema = projectSchema(project), table = 'external_source'
  t.after(async () => {
    try {
      await exec(`DROP SCHEMA IF EXISTS ${quoteIdent(schema)} CASCADE`)
      await exec('DELETE FROM mew.databases WHERE project = $1', [project])
    } finally {
      await closePool()
      await fs.rm(parent, { recursive: true, force: true })
    }
  })
  const { managed, external } = await workspaceContext.run({ ...pathsForWorkspace(root, 'owner@example.test'), docsRoot: docs }, async () => {
    const managed = await createDatabase(project, 'Managed', null, 'Projects.md', undefined, '.workspace')
    await exec(`CREATE TABLE ${quoteIdent(schema)}.${quoteIdent(table)} (label text)`)
    await exec(`INSERT INTO ${quoteIdent(schema)}.${quoteIdent(table)} VALUES ($1)`, ['Attached'])
    const external = await attachExternal(project, schema, table, null, null, 'docs')
    return { managed, external }
  })
  const snapshot = (directory: string, id: string, fileProject: string, legacy = false, alternate?: string, docsRoot = path.join(directory, 'docs')) =>
    workspaceContext.run({ ...pathsForWorkspace(directory, 'owner@example.test'), docsRoot, explicit: true }, () =>
      getScopedDatabaseView(project, id, {
        project: fileProject, fileRoot: fileProject === 'docs' ? docsRoot : directory,
        alternateFileRoot: alternate === 'docs' ? docsRoot : alternate ? directory : undefined,
      }, { allowUnboundLegacy: legacy }))
  for (const db of [managed, external]) {
    const fileProject = db === managed ? '.workspace' : 'docs'
    const alternate = db === managed ? 'docs' : '.workspace'
    const view = await snapshot(root, db.id, fileProject)
    assert.equal(view.title, db.title)
    assert.equal(view.editable, false)
    if (db === managed) assert.deepEqual(view.rows, managed.rows)
    else assert.equal(view.rows[0].cells[external.columns[0].id], 'Attached')
    await assert.rejects(snapshot(otherRoot, db.id, fileProject, true, alternate), DbObjectNotFoundError)
    await assert.rejects(snapshot(root, db.id, alternate, true), DbObjectNotFoundError)
    assert.deepEqual((await snapshot(root, db.id, alternate, false, fileProject)).rows, view.rows)
  }
  await assert.rejects(snapshot(root, external.id, '.workspace', true, 'docs', moved), DbObjectNotFoundError)
  await exec('UPDATE mew.databases SET workspace_root = NULL, file_root = NULL WHERE id = $1', [managed.id])
  await assert.rejects(snapshot(root, managed.id, '.workspace'), DbObjectNotFoundError)
  const legacy = await snapshot(root, managed.id, '.workspace', true)
  assert.equal(legacy.ownerPath, null)
  assert.deepEqual(legacy.rows, managed.rows)
})
