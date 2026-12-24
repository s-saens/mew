import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import test from 'node:test'
import { DATA_DIR } from './dataDir.ts'
import { setFeature, setFileRule } from './access-policy.ts'
import { bindAgentEdit } from './agent-edit-mcp.ts'
import { createDatabase, getView, updateCell, updateColumn } from './db/databaseService.ts'
import { closePool } from './db/pool.ts'
import { subscribeDb, type DbEvent } from './db/hub.ts'
import { relayLine } from './mcp-line-relay.mjs'
import { DEFAULT_PROJECT, pathsForWorkspace, WORKSPACE_PROJECT, workspaceContext } from './paths.ts'

test('agent MCP reads document databases and commits checked cells through the workspace service', async t => {
  process.env.MEW_SQLITE_PATH = path.join(DATA_DIR, 'agent.sqlite')
  process.env.MEW_SQLITE_SKIP_PG_MIGRATION = '1'
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-agent-db-'))
  const root = fs.realpathSync(base)
  const wiki = path.join(root, '.mew/wiki')
  fs.mkdirSync(wiki, { recursive: true })
  const auth = { role: 'owner' as const, email: 'owner@test.local', mustChangePassword: false }
  const scope = pathsForWorkspace(root, auth.email)
  const run = <T>(fn: () => T) => workspaceContext.run(scope, fn)
  let allowed = true
  let onApproval: (() => void) | undefined
  const approvals: string[] = []
  const binding = await run(() => bindAgentEdit(auth.email, 'codex', 'database', async label => {
    if (label) {
      approvals.push(label)
      if (!allowed) throw new Error('Edit declined')
      onApproval?.()
    }
    return auth
  }))
  t.after(async () => {
    binding.close()
    await closePool()
    fs.rmSync(base, { recursive: true, force: true })
  })
  const [endpoint, directory] = binding.config.args.slice(-2)
  async function request(method: string, params = {}) {
    const line = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
    return JSON.parse(await relayLine(endpoint, line, directory)).result
  }
  assert.deepEqual((await request('tools/list')).tools.map((tool: { name: string }) => tool.name),
    ['replace_text', 'read_database', 'update_database_cells', 'set_session_title'])
  const db = await run(() => createDatabase(DEFAULT_PROJECT, 'Projects', auth.email, 'Projects.md', {
    columns: ['Title', 'Description'], rows: Array.from({ length: 7 }, (_, i) => [`Project ${i}`, `설명 ${i}`]),
  }))
  const target = { path: '.mew/wiki/Projects.md', databaseId: db.id }
  const file = path.join(root, target.path)
  const embed = `<div data-mew-db="${db.id}"></div>`
  fs.writeFileSync(file, embed)
  const call = (name: string, args = {}) => request('tools/call', { name, arguments: { ...target, ...args } })
  const read = async (args = {}) => {
    const response = await call('read_database', args)
    assert.ok(!response.isError, response.content[0].text)
    return JSON.parse(response.content[0].text)
  }
  const write = (changes: unknown[]) => call('update_database_cells', { changes })
  const first = await read({ limit: 3 })
  assert.equal(first.nextOffset, 3)
  assert.deepEqual(first.rows, db.rows.slice(0, 3))
  const rest = await read({ offset: first.nextOffset })
  assert.deepEqual(rest.rows, db.rows.slice(3))
  assert.equal(rest.nextOffset, null)
  assert.equal(approvals.length, 0)
  const columnId = first.columns[1].id
  const changes = db.rows.map((row, i) => ({ rowId: row.id, columnId, expected: row.cells[columnId], value: `Description ${i}` }))
  const events: DbEvent[] = []
  t.after(run(() => subscribeDb(DEFAULT_PROJECT, db.id, event => events.push(event))))
  const view = () => run(() => getView(DEFAULT_PROJECT, db.id))
  await view()
  const saved = await write(changes)
  assert.equal(saved.content[0].text, '{"updated":7}')
  assert.equal(approvals.length, 1)
  assert.ok(approvals[0].includes(db.id))
  assert.deepEqual(events, changes.map(({ rowId, columnId, value }) => ({ type: 'row.update', rowId, columnId, value })))
  assert.deepEqual((await view()).rows.map(row => row.cells[columnId]), changes.map(change => change.value))
  assert.equal(fs.readFileSync(file, 'utf8'), embed)

  const undo = changes.map(change => ({ ...change, expected: change.value, value: change.expected }))
  await run(() => updateCell(DEFAULT_PROJECT, db.id, db.rows[6].id, columnId, 'Concurrent edit'))
  events.length = 0
  assert.match((await write(undo)).content[0].text, /CONFLICT/)
  assert.deepEqual(events, [])
  assert.equal((await read()).rows[0].cells[columnId], 'Description 0')
  assert.equal((await read()).rows[6].cells[columnId], 'Concurrent edit')
  assert.ok((await write([undo[0], undo[0]])).isError)
  assert.ok((await write([{ ...undo[0], expected: undefined }])).isError)
  allowed = false
  assert.match((await write([undo[0]])).content[0].text, /declined/)
  await read()
  allowed = true

  onApproval = () => fs.writeFileSync(file, embed.replace('<div', '<div data-mew-db-readonly="true"'))
  assert.ok((await write([undo[0]])).isError, 'read-only reference saved during approval blocks the write')
  onApproval = undefined
  await read()
  assert.ok((await write([undo[0]])).isError)
  fs.writeFileSync(file, '```html\n' + embed + '\n```')
  assert.ok((await call('read_database')).isError)
  fs.writeFileSync(file, embed)
  assert.ok((await call('read_database', { path: '../Projects.md' })).isError)
  setFeature(auth.email, 'database', false)
  assert.ok((await call('read_database')).isError)
  setFeature(auth.email, 'database', null)
  run(() => setFileRule(auth.email, WORKSPACE_PROJECT, target.path, 'view'))
  await read()
  assert.ok((await write([undo[0]])).isError)
  run(() => setFileRule(auth.email, WORKSPACE_PROJECT, target.path, 'inherit'))
  const other = path.join(root, 'other')
  fs.mkdirSync(other)
  const foreign = await workspaceContext.run(pathsForWorkspace(other, auth.email), () =>
    createDatabase(DEFAULT_PROJECT, 'Other', auth.email, undefined, undefined, WORKSPACE_PROJECT))
  fs.writeFileSync(file, embed.replace(db.id, foreign.id))
  assert.ok((await call('read_database', { databaseId: foreign.id })).isError)
  assert.ok((await call('update_database_cells', { databaseId: foreign.id, changes: [{
    rowId: foreign.rows[0].id, columnId: foreign.columns[1].id, expected: foreign.rows[0].cells[foreign.columns[1].id], value: 'Denied',
  }] })).isError)
  fs.writeFileSync(file, embed)
  await run(() => updateColumn(DEFAULT_PROJECT, db.id, db.columns[0].id, { type: 'page' }))
  const owner = (await view()).ownerPath
  assert.ok(owner)
  target.path = '.mew/wiki/' + owner
  assert.equal((await write([undo[0]])).content[0].text, '{"updated":1}')
  const linked = (await view()).rows[0].pagePath
  assert.ok(linked)
  assert.match(fs.readFileSync(path.join(wiki, linked), 'utf8'), /설명 0/)
})
