import type { DatabaseSync } from 'node:sqlite'
import { isDbId } from '../../packages/editor/src/database/databaseMarkdown.ts'
import { DEFAULT_PROJECT, isDeniedSegment, isValidProjectName, WORKSPACE_PROJECT } from '../paths.ts'
import { databaseFileRoot } from './catalog.ts'
import { newColumnName, newTableName, projectSchema } from './identifiers.ts'
import { isColumnType } from './schema.ts'

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid database snapshot')
}

function relative(value: unknown): asserts value is string {
  check(typeof value === 'string' && !/[\\:\0]/.test(value)
    && value.split('/').every(part => part && part !== '.' && part !== '..' && part.toLowerCase() !== '.git' && !isDeniedSegment(part)))
}

function record(value: unknown): asserts value is Record<string, unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value))
}

export function serializeSnapshot(db: DatabaseSync, id: string, root: string): string | null {
  const meta = db.prepare(`SELECT project,title,owner_path,created_at,trashed_at,file_root FROM mew_databases
    WHERE id=? AND kind='managed' AND workspace_root=?`).get(id, root)
  if (!meta) return null
  const columns = db.prepare(`SELECT id,name,type,options,option_colors FROM mew_columns
    WHERE database_id=? ORDER BY position,created_at,id`).all(id).map(c => ({
    id: c.id, name: c.name, type: c.type, options: JSON.parse(String(c.options)), option_colors: JSON.parse(String(c.option_colors)),
  }))
  const references = db.prepare(`SELECT project,path,line,occurrence FROM mew_database_references
    WHERE database_id=? ORDER BY project,path,occurrence`).all(id)
  const header = JSON.stringify({
    version: 1, id, project: meta.project, workspace: meta.file_root === root,
    title: meta.title, owner: meta.owner_path, created: meta.created_at, trashed: meta.trashed_at, columns, references,
  })
  // Format ordered rows in SQLite so a snapshot crosses the native boundary once.
  const rows = db.prepare(`SELECT group_concat(line, char(10)) AS body FROM (
    SELECT json_object('id', r.id, 'pos', r.pos, 'cells', json_set(r.cells, ?, r.primary_value),
      'page', CASE WHEN p.path IS NOT NULL THEN json_object('path', p.path, 'baseline', json(p.baseline)) END
    ) AS line
    FROM mew_rows r LEFT JOIN mew_row_pages p ON p.database_id=r.database_id AND p.row_id=r.id
    WHERE r.database_id=? ORDER BY r.pos,r.id
  )`).get('$."' + columns[0].id + '"', id)
  return header + '\n' + (rows?.body ? rows.body + '\n' : '')
}

// Only portable fields cross the repository boundary. Never trust physical names or absolute roots.
export function restoreSnapshot(db: DatabaseSync, root: string, id: string, text: string): void {
  const [header, ...rows] = text.trimEnd().split('\n')
  const meta = JSON.parse(header)
  check(meta.version === 1 && meta.id === id && isDbId(id) && typeof meta.title === 'string')
  check(typeof meta.project === 'string' && (meta.project === DEFAULT_PROJECT || isValidProjectName(meta.project)))
  check(typeof meta.workspace === 'boolean' && (!meta.workspace || meta.project === DEFAULT_PROJECT))
  check(typeof meta.created === 'string' && Number.isFinite(Date.parse(meta.created)))
  check(meta.trashed === null || typeof meta.trashed === 'string' && Number.isFinite(Date.parse(meta.trashed)))
  if (meta.owner !== null) relative(meta.owner)
  const current = db.prepare('SELECT workspace_root,project,kind FROM mew_databases WHERE id=?').get(id)
  check(!current || current.workspace_root === root && current.project === meta.project && current.kind === 'managed')
  const fileRoot = databaseFileRoot(meta.project, meta.workspace ? WORKSPACE_PROJECT : meta.project)
  check(fileRoot || meta.project === DEFAULT_PROJECT)
  db.prepare('DELETE FROM mew_databases WHERE id=?').run(id)
  db.prepare(`INSERT INTO mew_databases(id,project,title,kind,phys_schema,phys_table,created_at,owner_path,workspace_root,file_root,trashed_at)
    VALUES(?,?,?,'managed',?,?,?,?,?,?,?)`).run(id, meta.project, meta.title, projectSchema(meta.project),
    newTableName(), meta.created, meta.owner, root, fileRoot, meta.trashed)
  check(Array.isArray(meta.columns) && meta.columns.length && ['text', 'page'].includes(meta.columns[0].type))
  const types = new Map<string, string>()
  const column = db.prepare(`INSERT INTO mew_columns(id,database_id,name,pg_name,type,options,option_colors,position)
    VALUES(?,?,?,?,?,?,?,?)`)
  for (const c of meta.columns) {
    check(isDbId(c.id) && typeof c.name === 'string' && isColumnType(c.type))
    check(Array.isArray(c.options) && c.options.every((v: unknown) => typeof v === 'string'))
    record(c.option_colors)
    check(Object.values(c.option_colors).every(Number.isInteger))
    column.run(c.id, id, c.name, newColumnName(), c.type, JSON.stringify(c.options), JSON.stringify(c.option_colors), types.size)
    check(!types.size || c.type !== 'page')
    types.set(c.id, c.type)
  }
  const insert = db.prepare('INSERT INTO mew_rows(database_id,id,pos,primary_value,cells) VALUES(?,?,?,?,?)')
  const page = db.prepare('INSERT INTO mew_row_pages(database_id,row_id,path,baseline) VALUES(?,?,?,?)')
  for (const line of rows) {
    const row = JSON.parse(line)
    check(isDbId(row.id) && Number.isFinite(row.pos))
    record(row.cells)
    for (const [key, value] of Object.entries(row.cells)) {
      const type = types.get(key)
      check(type)
      if (value === null) continue
      if (type === 'number') check(Number.isFinite(value))
      else if (type === 'checkbox') check(typeof value === 'boolean')
      else if (type === 'multi_select') check(Array.isArray(value) && value.every(v => typeof v === 'string'))
      else check(typeof value === 'string')
    }
    const title = row.cells[meta.columns[0].id]
    check(typeof title === 'string' && title.trim())
    insert.run(id, row.id, row.pos, title, JSON.stringify(row.cells))
    if (row.page) {
      relative(row.page.path)
      check(/\.md$/i.test(row.page.path) && meta.columns[0].type === 'page')
      record(row.page.baseline)
      page.run(id, row.id, row.page.path, JSON.stringify(row.page.baseline))
    }
  }
  check(Array.isArray(meta.references))
  for (const ref of meta.references) {
    relative(ref.path)
    check(ref.project === meta.project && Number.isSafeInteger(ref.line) && Number.isSafeInteger(ref.occurrence))
    db.prepare(`INSERT INTO mew_database_references(database_id,project,path,line,occurrence,workspace_root)
      VALUES(?,?,?,?,?,?)`).run(id, ref.project, ref.path, ref.line, ref.occurrence, root)
  }
}
