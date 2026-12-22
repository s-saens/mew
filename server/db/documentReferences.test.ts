import test from 'node:test'
import assert from 'node:assert/strict'
import { documentDatabaseReferences } from './documentReferenceParser.ts'
import { reconcileDatabaseReferences } from './documentReferences.ts'
import { currentWorkspaceRoot } from './catalog.ts'
import { pathsForWorkspace, workspaceContext } from '../paths.ts'
import { closePool, exec, getSqlite } from './pool.ts'
import { ensureCatalog } from './schema.ts'

process.env.MEW_SQLITE_PATH = ':memory:'
process.env.MEW_SQLITE_SKIP_PG_MIGRATION = '1'
process.env.MEW_DB_REPOSITORY = '0'
test.afterEach(closePool)

const id = 'a1111111-1111-4111-8111-111111111111'
const other = 'b2222222-2222-4222-8222-222222222222'
const third = 'c3333333-3333-4333-8333-333333333333'
const block = (database = id) => `<div data-mew-db="${database}"></div>`

test('reference locations use source lines, retain repeated occurrences, and ignore examples', () => {
  const content = [
    '---', `example: '${block()}'`, '---', '',
    block(), '', '```html', block(), '```', '',
    `    ${block()}`, '', `<!-- ${block()} -->`, '',
    `<pre>${block()}</pre>`, '', `text \`${block()}\``, '',
    `${block()}${block(other)}`, '', `> ${block()}`, '',
    `<div\n data-mew-db='${id.toUpperCase()}' data-mew-db-readonly="true"></div>`,
  ].join('\r\n')
  assert.deepEqual(documentDatabaseReferences(content), [
    { databaseId: id, line: 5, occurrence: 0 },
    { databaseId: id, line: 19, occurrence: 1 },
    { databaseId: other, line: 19, occurrence: 0 },
    { databaseId: id, line: 21, occurrence: 2 },
    { databaseId: id, line: 23, occurrence: 3 },
  ])
  assert.deepEqual(documentDatabaseReferences(`<span data-mew-db="${id}"></span>\n\n<div data-mew-db="invalid"></div>\n\n<div data-mew-db="${id}">`), [])
})

async function memoryCatalog(defaultRoot: string | null = currentWorkspaceRoot()) {
  await ensureCatalog()
  const db = getSqlite()
  function add(key: string, project: string, root: string | null, kind = 'managed') {
    db.prepare(`INSERT INTO mew_databases(id,project,title,kind,phys_schema,phys_table,workspace_root)
      VALUES(?,?,'Test',?,'public',?,?)`).run(key, project, kind, key, root)
  }
  add(id, 'docs', defaultRoot)
  add(other, 'elsewhere', defaultRoot)
  return {
    q: exec,
    add,
    references: () => db.prepare('SELECT * FROM mew_database_references ORDER BY rowid').all(),
    trash: (key: string) => db.prepare('SELECT trashed_at FROM mew_databases WHERE id=?').get(key)?.trashed_at,
  }
}

test('saved documents maintain multiple references, line changes and last-reference trash and restoration', async () => {
  const catalog = await memoryCatalog()
  const sync = (path: string, content: string | null, previous?: string) => reconcileDatabaseReferences(catalog.q, 'docs', [{ path, content, previous }])
  await sync('one.md', `${block()}\n\n${block()}`)
  await sync('two.md', `Heading\n\n${block()}`)
  assert.deepEqual(catalog.references().map(ref => [ref.path, ref.line]), [['one.md', 1], ['one.md', 3], ['two.md', 3]])
  await sync('one.md', `Heading\n\n${block()}`)
  assert.deepEqual(catalog.references().map(ref => [ref.path, ref.line]), [['two.md', 3], ['one.md', 3]])
  await sync('one.md', '')
  assert.equal(catalog.trash(id), null)
  await sync('two.md', null)
  const trashed = catalog.trash(id)
  assert.ok(trashed)
  assert.deepEqual(catalog.references(), [])

  await sync('two.md', null, block())
  assert.equal(catalog.trash(id), trashed)
  await sync('restored.md', block())
  assert.equal(catalog.trash(id), null)
})

test('legacy removals tolerate absent metadata; other projects and external sources remain safe', async () => {
  const catalog = await memoryCatalog(null)
  await reconcileDatabaseReferences(catalog.q, 'docs', [{ path: 'bad.md', content: block(other) }])
  assert.deepEqual(catalog.references(), [])
  await reconcileDatabaseReferences(catalog.q, 'docs', [{ path: 'legacy.md', content: '', previous: block() }])
  assert.ok(catalog.trash(id))
  assert.equal(catalog.trash(other), null)
  catalog.add(third, 'docs', null, 'external')
  await reconcileDatabaseReferences(catalog.q, 'docs', [{ path: 'external.md', content: block(third) }])
  await reconcileDatabaseReferences(catalog.q, 'docs', [{ path: 'external.md', content: '' }])
  assert.ok(catalog.trash(third))
  assert.equal(catalog.trash(other), null)
})

test('a batch registers copied or moved references before removing the old last reference', async () => {
  const catalog = await memoryCatalog()
  await reconcileDatabaseReferences(catalog.q, 'docs', [{ path: 'old.md', content: block() }])
  await reconcileDatabaseReferences(catalog.q, 'docs', [
    { path: 'old.md', content: null }, { path: 'new.md', content: `\n${block()}` },
  ])
  assert.equal(catalog.trash(id), null)
  assert.deepEqual(catalog.references().map(ref => [ref.path, ref.line]), [['new.md', 2]])
})

test('database references with identical project and path stay isolated across workspaces', async () => {
  const rootA = '/tmp/mew-ref-isolation-a', rootB = '/tmp/mew-ref-isolation-b'
  const catalog = await memoryCatalog(rootA)
  catalog.add(third, 'docs', rootB)
  await workspaceContext.run({ ...pathsForWorkspace(rootA, 'owner@example.test'), explicit: true }, () =>
    reconcileDatabaseReferences(catalog.q, 'docs', [{ path: 'shared.md', content: block(id) }], false),
  )
  await workspaceContext.run({ ...pathsForWorkspace(rootB, 'owner@example.test'), explicit: true }, () =>
    reconcileDatabaseReferences(catalog.q, 'docs', [{ path: 'shared.md', content: block(third) }], false),
  )
  assert.equal(catalog.references().length, 2)
  await workspaceContext.run({ ...pathsForWorkspace(rootB, 'owner@example.test'), explicit: true }, () =>
    reconcileDatabaseReferences(catalog.q, 'docs', [{ path: 'shared.md', content: '' }], false),
  )
  assert.equal(catalog.trash(id), null)
  assert.ok(catalog.trash(third))
  assert.deepEqual(catalog.references().map(ref => [ref.workspace_root, ref.database_id, ref.path]), [[rootA, id, 'shared.md']])
})
