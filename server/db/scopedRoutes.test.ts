import '../test-isolated-data.ts'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import { once } from 'node:events'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import express from 'express'
import pg from 'pg'
import { setFeature, setFileRule } from '../access-policy.ts'
import { pathsForWorkspace, workspaceContext } from '../paths.ts'
import type { RequestAuth } from '../reqAuth.ts'
import { closePool } from './pool.ts'
import { createDbRouter } from './routes.ts'
import { saveDatabaseRowPage } from './rowPageIntegration.ts'

test('explicit multi-project DB routes allow full CRUD while isolating workspaces and enforcing access policy', async t => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-scoped-db-route-'))
  const rootA = path.join(base, 'a'), rootB = path.join(base, 'b')
  const originalUrl = process.env.DATABASE_URL
  t.after(async () => {
    await closePool()
    process.env.DATABASE_URL = originalUrl
    await fs.rm(base, { recursive: true, force: true })
  })
  await Promise.all([fs.mkdir(path.join(rootA, 'docs'), { recursive: true }), fs.mkdir(path.join(rootB, 'docs'), { recursive: true })])
  const actualA = await fs.realpath(rootA), actualB = await fs.realpath(rootB)

  const idA = randomUUID(), idB = randomUUID(), legacyId = randomUUID()
  const rowA = randomUUID()
  const databases = [
    { id: idA, project: 'docs', title: 'Workspace A DB', kind: 'managed', phys_schema: 'mew_docs', phys_table: 'db_a', owner_path: null, workspace_root: actualA, file_root: path.join(actualA, 'docs'), created_at: '2026-01-01T00:00:00Z' },
    { id: idB, project: 'docs', title: 'Workspace B DB', kind: 'managed', phys_schema: 'mew_docs', phys_table: 'db_b', owner_path: null, workspace_root: actualB, file_root: path.join(actualB, 'docs'), created_at: '2026-01-01T00:00:00Z' },
    { id: legacyId, project: 'docs', title: 'Legacy Unbound DB', kind: 'managed', phys_schema: 'mew_docs', phys_table: 'db_legacy', owner_path: null, workspace_root: null, file_root: null, created_at: '2026-01-01T00:00:00Z' },
  ]
  const rowsByTable: Record<string, Array<{ id: string; pos: number; c_title: string; c_score: string }>> = {
    db_a: [{ id: rowA, pos: 1, c_title: 'Task One', c_score: '1' }],
    db_b: [{ id: randomUUID(), pos: 1, c_title: 'Task B', c_score: '2' }],
    db_legacy: [{ id: randomUUID(), pos: 1, c_title: 'Legacy Task', c_score: '3' }],
  }
  const columns = [
    { id: 'c1', pg_name: 'c_title', name: 'Title', type: 'page', position: 0, options: [] },
    { id: 'c2', pg_name: 'c_score', name: 'Score', type: 'text', position: 1, options: [] },
  ]
  const rowPages: Array<{ database_id: string; row_id: string; path: string; baseline: { columns: Array<{ id: string; name: string }>; cells: Record<string, unknown> } }> = [
    { database_id: idA, row_id: rowA, path: 'Task One.md', baseline: { columns: columns.map(({ id, name }) => ({ id, name })), cells: { c1: 'Task One', c2: '1' } } },
  ]
  const initialPage = `---\n_mew_database: ${idA}\n_mew_row: ${rowA}\nScore: '1'\n---\nInitial body\n`
  await fs.writeFile(path.join(rootA, 'docs', 'Task One.md'), initialPage)

  const runQuery = async (sql: string, params: unknown[] = []) => {
    if (/^(BEGIN|COMMIT|ROLLBACK|CREATE |ALTER |LOCK )/i.test(sql.trim())) return { rows: [] }
    if (sql.includes("to_regclass('mew.row_pages')")) return { rows: [{ name: 'mew.row_pages' }] }
    if (sql.includes('FROM pg_constraint')) return { rows: [{ '?column?': 1 }] }
    if (sql.includes('SELECT p.database_id FROM mew.row_pages p')) {
      const [project, relPath, root, allowUnbound] = params as [string, string, string, boolean]
      const hit = rowPages.find(rp => {
        if (rp.path !== relPath) return false
        const db = databases.find(d => d.id === rp.database_id)
        return db && db.project === project && (db.workspace_root === root || (allowUnbound && db.workspace_root === null))
      })
      return { rows: hit ? [{ database_id: hit.database_id }] : [] }
    }
    if (sql.includes('FROM mew.databases') && sql.includes('WHERE project = $1')) {
      const [project, root, allowUnbound] = params as [string, string, boolean]
      return { rows: databases.filter(d => d.project === project && (d.workspace_root === root || (allowUnbound && d.workspace_root === null))) }
    }
    if (sql.includes('FROM mew.databases') && sql.includes('WHERE id = $1 AND project = $2')) {
      const [id, project, root, allowUnbound] = params as [string, string, string, boolean]
      return { rows: databases.filter(d => d.id === id && d.project === project && (d.workspace_root === root || (allowUnbound && d.workspace_root === null))) }
    }
    if (sql.startsWith('SELECT id, owner_path FROM mew.databases')) {
      const [id] = params as [string]
      return { rows: databases.filter(d => d.id === id) }
    }
    if (sql.includes('FROM mew.database_references')) return { rows: [] }
    if (sql.includes('FROM mew.columns')) {
      const [dbId] = params as [string]
      return {
        rows: [
          { id: 'c1', database_id: dbId, pg_name: 'c_title', name: 'Title', type: 'page', position: 0, options: [] },
          { id: 'c2', database_id: dbId, pg_name: 'c_score', name: 'Score', type: 'text', position: 1, options: [] },
        ],
      }
    }
    if (sql.includes('FROM mew.row_pages')) {
      const [dbId] = params as [string]
      return { rows: rowPages.filter(rp => rp.database_id === dbId) }
    }
    if (sql.startsWith('INSERT INTO mew.row_pages')) {
      const [dbId, rId, rpPath, baselineRaw] = params as [string, string, string, string]
      const baseline = typeof baselineRaw === 'string' ? JSON.parse(baselineRaw) : baselineRaw
      const existing = rowPages.find(rp => rp.database_id === dbId && rp.row_id === rId)
      if (existing) { existing.path = rpPath; existing.baseline = baseline }
      else rowPages.push({ database_id: dbId, row_id: rId, path: rpPath, baseline })
      return { rows: [] }
    }
    if (sql.includes('COALESCE(MAX(pos), 0)')) {
      const table = sql.match(/"(db_[a-z]+)"/)?.[1] ?? 'db_a'
      const max = rowsByTable[table].reduce((m, r) => Math.max(m, r.pos), 0)
      return { rows: [{ m: max }] }
    }
    if (sql.startsWith('INSERT INTO "mew_docs".')) {
      const table = sql.match(/"(db_[a-z]+)"/)?.[1] ?? 'db_a'
      const pos = typeof params[0] === 'number' ? params[0] : (rowsByTable[table].reduce((m, r) => Math.max(m, r.pos), 0) + 1)
      const inserted = { id: randomUUID(), pos, c_title: '', c_score: '' }
      rowsByTable[table].push(inserted)
      return { rows: [inserted] }
    }
    if (sql.startsWith('UPDATE "mew_docs".')) {
      const table = sql.match(/"(db_[a-z]+)"/)?.[1] ?? 'db_a'
      const rowId = params.at(-1) as string
      const row = rowsByTable[table].find(r => r.id === rowId)
      if (row) {
        const setClause = sql.slice(sql.indexOf('SET ') + 4, sql.indexOf(' WHERE'))
        for (const assign of setClause.split(',')) {
          const match = assign.match(/"(c_[a-z]+)"\s*=\s*\$(\d+)/)
          if (match) (row as Record<string, unknown>)[match[1]] = params[Number(match[2]) - 1]
        }
      }
      return { rows: [], rowCount: row ? 1 : 0 }
    }
    if (sql.includes('FROM "mew_docs".')) {
      const table = sql.match(/"(db_[a-z]+)"/)?.[1] ?? 'db_a'
      return { rows: rowsByTable[table] }
    }
    throw new Error(`Unexpected SQL: ${sql}`)
  }

  t.mock.method(pg.Pool.prototype, 'query', runQuery as unknown as pg.Pool['query'])
  t.mock.method(pg.Pool.prototype, 'connect', async () => ({ query: runQuery, release() {} }))
  process.env.DATABASE_URL = 'postgres://scoped-routes.invalid/test'

  const auth: RequestAuth = { email: 'user@example.test', role: 'member', mustChangePassword: false }
  let activeRoot = rootA
  const app = express()
  app.use(express.json())
  app.use((req, _res, next) => {
    req.auth = auth
    workspaceContext.run({ ...pathsForWorkspace(activeRoot, auth.email), explicit: true }, next)
  })
  app.use('/db', createDbRouter())
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())))
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}/db`

  // Editing BOTH frontmatter properties AND body of a DB row page works in explicit multi-project mode (including via .workspace).
  const edited = `---\n_mew_database: ${idA}\n_mew_row: ${rowA}\nScore: '42'\n---\nUpdated body in multi-project mode\n`
  const saved = await workspaceContext.run({ ...pathsForWorkspace(rootA, auth.email), explicit: true }, () =>
    saveDatabaseRowPage('.workspace', 'docs/Task One.md', edited, initialPage, true, false),
  )
  assert.ok(saved, 'row page save returns synced content in explicit multi-project mode')
  assert.equal(rowsByTable.db_a[0].c_score, '42', 'frontmatter property change synced to Postgres')
  assert.match(saved, /Updated body in multi-project mode/)
  assert.match(saved, /Score:\s*["']?42["']?/)

  // Member in Workspace A sees only Workspace A's DB (not B, not legacy unbound) and can insert rows.
  const listA = await fetch(`${origin}?project=docs`)
  assert.equal(listA.status, 200)
  assert.deepEqual((await listA.json() as Array<{ id: string }>).map(d => d.id), [idA])
  assert.equal((await fetch(`${origin}/${idB}?project=docs`)).status, 404, 'workspace B DB is invisible from workspace A')
  assert.equal((await fetch(`${origin}/${legacyId}?project=docs`)).status, 404, 'members cannot read unbound legacy DBs')
  const insertA = await fetch(`${origin}/${idA}/rows`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project: 'docs' }),
  })
  assert.equal(insertA.status, 200)
  assert.equal(rowsByTable.db_a.length, 2)

  // Workspace B sees only Workspace B's DB.
  activeRoot = rootB
  const listB = await fetch(`${origin}?project=docs`)
  assert.equal(listB.status, 200)
  assert.deepEqual((await listB.json() as Array<{ id: string }>).map(d => d.id), [idB])

  // Owner without deny rules can access unbound legacy DBs; a deny rule in another workspace revokes unbound legacy access.
  activeRoot = rootA
  auth.role = 'owner'
  assert.equal((await fetch(`${origin}/${legacyId}?project=docs`)).status, 200)
  workspaceContext.run(pathsForWorkspace(rootB, auth.email), () => setFileRule(auth.email!, '.workspace', 'private.md', 'deny'))
  assert.equal((await fetch(`${origin}/${legacyId}?project=docs`)).status, 404, 'a deny rule in another workspace rules out unbound legacy data')
  assert.equal((await fetch(`${origin}/${idA}?project=docs`)).status, 200, 'bound DB in workspace A remains accessible')

  // File deny rule on .workspace blocks .workspace DB requests while keeping docs DB requests working.
  workspaceContext.run(pathsForWorkspace(rootA, auth.email), () => setFileRule(auth.email!, '.workspace', 'root.md', 'deny'))
  assert.equal((await fetch(`${origin}/${idA}?project=.workspace`)).status, 403)
  assert.equal((await fetch(`${origin}/${idA}?project=docs`)).status, 200)

  // Disabling the database feature blocks all DB routes.
  setFeature(auth.email!, 'database', false)
  assert.equal((await fetch(`${origin}/${idA}?project=docs`)).status, 403)
})
