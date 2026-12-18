// 카탈로그(mew_databases / mew_columns) 데이터 접근 계층 — 순수 메타데이터 CRUD.
// 물리 행 데이터는 databaseService.ts에서 다룬다. 모든 함수는 Exec를 받아 트랜잭션에 참여할 수 있다.
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Exec } from './pool.ts'
import type { ColumnType } from './schema.ts'
import { DEFAULT_PROJECT, projectRoot, UnknownProjectError, WORKSPACE_PROJECT, workspacePaths } from '../paths.ts'

export interface DatabaseRow extends Record<string, unknown> {
  id: string
  project: string
  title: string
  kind: 'managed' | 'external'
  phys_schema: string
  phys_table: string
  created_at?: string
  created_by: string | null
  owner_path: string | null
  workspace_root: string | null
  file_root: string | null
  trashed_at?: string | null
}

export interface ColumnRow extends Record<string, unknown> {
  id: string
  database_id: string
  name: string
  pg_name: string
  type: ColumnType
  position: number
  options?: string[]
  option_colors?: Record<string, number>
}

interface RawColumnRow extends Record<string, unknown> {
  id: string
  database_id: string
  name: string
  pg_name: string
  type: ColumnType
  position: number
  options?: string | string[]
  option_colors?: string | Record<string, number>
}

function hydrateColumn(raw: RawColumnRow): ColumnRow {
  let options: string[] = []
  if (Array.isArray(raw.options)) options = raw.options.map(String)
  else if (typeof raw.options === 'string' && raw.options) {
    try {
      const parsed = JSON.parse(raw.options)
      if (Array.isArray(parsed)) options = parsed.map(String)
    } catch { /* fallback to empty */ }
  }
  let optionColors: Record<string, number> = {}
  if (raw.option_colors && typeof raw.option_colors === 'object' && !Array.isArray(raw.option_colors)) {
    optionColors = raw.option_colors
  } else if (typeof raw.option_colors === 'string' && raw.option_colors) {
    try {
      const parsed = JSON.parse(raw.option_colors)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) optionColors = parsed as Record<string, number>
    } catch { /* fallback to empty */ }
  }
  return {
    id: raw.id,
    database_id: raw.database_id,
    name: raw.name,
    pg_name: raw.pg_name,
    type: raw.type,
    position: Number(raw.position),
    options,
    option_colors: optionColors,
  }
}

export function currentWorkspaceRoot(): string {
  try { return fs.realpathSync(workspacePaths.root) }
  catch { return path.resolve(workspacePaths.root) }
}

/** Resolve the file namespace without creating a missing Documents folder during a snapshot. */
export function databaseFileRoot(project: string, fileProject?: string): string | null {
  const target = fileProject ?? project
  try {
    if (target === DEFAULT_PROJECT) return fs.realpathSync(workspacePaths.docsRoot)
    if (target === WORKSPACE_PROJECT) return fs.realpathSync(workspacePaths.root)
    return fs.realpathSync(projectRoot(target))
  } catch (error) {
    // Service-only callers may create a table before a file project exists. Keep it unbound to a file root.
    if (error instanceof UnknownProjectError || (error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

export async function insertDatabase(
  q: Exec,
  input: {
    project: string
    title: string
    kind: 'managed' | 'external'
    phys_schema: string
    phys_table: string
    created_by: string | null
    owner_path?: string | null
    fileProject?: string
  },
): Promise<DatabaseRow> {
  const id = randomUUID()
  const { rows } = await q<DatabaseRow>(
    `INSERT INTO mew_databases (id, project, title, kind, phys_schema, phys_table, created_by, owner_path, workspace_root, file_root)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     RETURNING id, project, title, kind, phys_schema, phys_table, created_at, created_by, owner_path, workspace_root, file_root, trashed_at`,
    [
      id,
      input.project,
      input.title,
      input.kind,
      input.phys_schema,
      input.phys_table,
      input.created_by,
      input.owner_path ?? null,
      currentWorkspaceRoot(),
      databaseFileRoot(input.project, input.fileProject),
    ],
  )
  return rows[0]
}

export async function getScopedDatabaseRow(
  q: Exec,
  project: string,
  id: string,
  fileRoots: string[],
  allowUnboundLegacy: boolean,
): Promise<DatabaseRow | null> {
  const exists = await q<{ name: string }>(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'mew_databases'`,
  )
  if (!exists.rows.length) return null

  const root = currentWorkspaceRoot()
  if (fileRoots.length === 0) {
    if (!allowUnboundLegacy) return null
    const { rows } = await q<DatabaseRow>(
      `SELECT id, project, title, kind, phys_schema, phys_table, created_at, created_by, owner_path, workspace_root, file_root, trashed_at
       FROM mew_databases
       WHERE id = ? AND project = ? AND workspace_root IS NULL AND file_root IS NULL`,
      [id, project],
    )
    return rows[0] ?? null
  }
  const placeholders = fileRoots.map(() => '?').join(', ')
  const { rows } = await q<DatabaseRow>(
    `SELECT id, project, title, kind, phys_schema, phys_table, created_at, created_by, owner_path, workspace_root, file_root, trashed_at
     FROM mew_databases
     WHERE id = ? AND project = ?
       AND ((workspace_root = ? AND file_root IN (${placeholders}))
         OR (? = 1 AND workspace_root IS NULL AND file_root IS NULL))`,
    [id, project, root, ...fileRoots, allowUnboundLegacy ? 1 : 0],
  )
  return rows[0] ?? null
}

export async function getDatabaseRow(q: Exec, project: string, id: string, allowUnboundLegacy = true): Promise<DatabaseRow | null> {
  const { rows } = await q<DatabaseRow>(
    `SELECT id, project, title, kind, phys_schema, phys_table, created_at, created_by, owner_path, workspace_root, file_root, trashed_at
     FROM mew_databases
     WHERE id = ? AND project = ?
       AND (workspace_root = ? OR (? = 1 AND workspace_root IS NULL))`,
    [id, project, currentWorkspaceRoot(), allowUnboundLegacy ? 1 : 0],
  )
  return rows[0] ?? null
}

export async function listDatabaseRows(q: Exec, project: string, allowUnboundLegacy = true): Promise<DatabaseRow[]> {
  const { rows } = await q<DatabaseRow>(
    `SELECT id, project, title, kind, phys_schema, phys_table, created_at, created_by, owner_path, workspace_root, file_root, trashed_at
     FROM mew_databases
     WHERE project = ?
       AND (workspace_root = ? OR (? = 1 AND workspace_root IS NULL))
     ORDER BY created_at DESC`,
    [project, currentWorkspaceRoot(), allowUnboundLegacy ? 1 : 0],
  )
  return rows
}

export async function deleteDatabaseRow(q: Exec, project: string, id: string, allowUnboundLegacy = true): Promise<void> {
  await q(
    `DELETE FROM mew_databases
     WHERE id = ? AND project = ?
       AND (workspace_root = ? OR (? = 1 AND workspace_root IS NULL))`,
    [id, project, currentWorkspaceRoot(), allowUnboundLegacy ? 1 : 0],
  )
}

export async function trashUnreferencedDatabaseRows(
  q: Exec,
  project: string,
  trashedAtIso: string,
  createdBeforeIso: string,
  allowUnboundLegacy = true,
): Promise<string[]> {
  const { rows } = await q<{ id: string }>(
    `UPDATE mew_databases
        SET trashed_at = ?
      WHERE project = ?
        AND trashed_at IS NULL
        AND created_at <= ?
        AND (workspace_root = ? OR (? = 1 AND workspace_root IS NULL))
        AND NOT EXISTS (
          SELECT 1 FROM mew_database_references r WHERE r.database_id = mew_databases.id
        )
      RETURNING id`,
    [trashedAtIso, project, createdBeforeIso, currentWorkspaceRoot(), allowUnboundLegacy ? 1 : 0],
  )
  return rows.map((row) => row.id)
}

export async function purgeExpiredTrashedDatabaseRows(
  q: Exec,
  project: string,
  cutoffIso: string,
  allowUnboundLegacy = true,
): Promise<string[]> {
  const { rows } = await q<{ id: string }>(
    `DELETE FROM mew_databases
      WHERE project = ?
        AND trashed_at IS NOT NULL
        AND trashed_at <= ?
        AND (workspace_root = ? OR (? = 1 AND workspace_root IS NULL))
      RETURNING id`,
    [project, cutoffIso, currentWorkspaceRoot(), allowUnboundLegacy ? 1 : 0],
  )
  return rows.map((row) => row.id)
}

export async function emptyTrashedDatabaseRows(
  q: Exec,
  project: string,
  allowUnboundLegacy = true,
): Promise<string[]> {
  const { rows } = await q<{ id: string }>(
    `DELETE FROM mew_databases
      WHERE project = ?
        AND trashed_at IS NOT NULL
        AND (workspace_root = ? OR (? = 1 AND workspace_root IS NULL))
      RETURNING id`,
    [project, currentWorkspaceRoot(), allowUnboundLegacy ? 1 : 0],
  )
  return rows.map((row) => row.id)
}

export async function updateDatabaseTitle(q: Exec, project: string, id: string, title: string, allowUnboundLegacy = true): Promise<void> {
  await q(
    `UPDATE mew_databases SET title = ?
     WHERE id = ? AND project = ?
       AND (workspace_root = ? OR (? = 1 AND workspace_root IS NULL))`,
    [title, id, project, currentWorkspaceRoot(), allowUnboundLegacy ? 1 : 0],
  )
}

export async function insertColumn(
  q: Exec,
  input: { id?: string; database_id: string; name: string; pg_name: string; type: ColumnType; position: number; options?: string[] },
): Promise<ColumnRow> {
  const id = input.id ?? randomUUID()
  const { rows } = await q<RawColumnRow>(
    `INSERT INTO mew_columns (id, database_id, name, pg_name, type, position, options)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     RETURNING id, database_id, name, pg_name, type, position, options, option_colors`,
    [id, input.database_id, input.name, input.pg_name, input.type, input.position, JSON.stringify(input.options ?? [])],
  )
  return hydrateColumn(rows[0])
}

export async function insertColumnsBatch(
  q: Exec,
  inputs: readonly { database_id: string; name: string; pg_name: string; type: ColumnType; position: number; options?: string[] }[],
): Promise<ColumnRow[]> {
  if (!inputs.length) return []
  const result: ColumnRow[] = []
  for (const input of inputs) {
    result.push(await insertColumn(q, input))
  }
  return result
}

export async function listColumns(q: Exec, databaseId: string): Promise<ColumnRow[]> {
  const { rows } = await q<RawColumnRow>(
    `SELECT id, database_id, name, pg_name, type, position, options, option_colors
     FROM mew_columns WHERE database_id = ? ORDER BY position, created_at`,
    [databaseId],
  )
  return rows.map(hydrateColumn)
}

export async function getColumn(q: Exec, databaseId: string, columnId: string): Promise<ColumnRow | null> {
  const { rows } = await q<RawColumnRow>(
    `SELECT id, database_id, name, pg_name, type, position, options, option_colors
     FROM mew_columns WHERE id = ? AND database_id = ?`,
    [columnId, databaseId],
  )
  return rows[0] ? hydrateColumn(rows[0]) : null
}

export async function updateColumnName(q: Exec, columnId: string, name: string): Promise<void> {
  await q(`UPDATE mew_columns SET name = ? WHERE id = ?`, [name, columnId])
}

export async function updateColumnDefinition(q: Exec, columnId: string, type: ColumnType, options: string[]): Promise<void> {
  await q(`UPDATE mew_columns SET type = ?, options = ? WHERE id = ?`, [type, JSON.stringify(options), columnId])
}

export async function updateColumnOptions(q: Exec, columnId: string, options: string[]): Promise<void> {
  await q(`UPDATE mew_columns SET options = ? WHERE id = ?`, [JSON.stringify(options), columnId])
}

export async function updateColumnOptionsAndColors(
  q: Exec,
  columnId: string,
  options: string[],
  optionColors: Record<string, number>,
): Promise<void> {
  await q(
    `UPDATE mew_columns SET options = ?, option_colors = ? WHERE id = ?`,
    [JSON.stringify(options), JSON.stringify(optionColors), columnId],
  )
}

export async function deleteColumnRow(q: Exec, columnId: string): Promise<void> {
  await q(`DELETE FROM mew_columns WHERE id = ?`, [columnId])
}

export async function nextColumnPosition(q: Exec, databaseId: string): Promise<number> {
  const { rows } = await q<{ next: number }>(
    `SELECT COALESCE(MAX(position) + 1, 0) AS next FROM mew_columns WHERE database_id = ?`,
    [databaseId],
  )
  return Number(rows[0].next)
}

const cacheInvalidators: Array<(id?: string) => void> = []

export function onDatabaseCacheInvalidate(listener: (id?: string) => void): void {
  cacheInvalidators.push(listener)
}

export function notifyDatabaseCacheInvalidate(id?: string): void {
  for (const listener of cacheInvalidators) listener(id)
}

export interface DatabaseMeta {
  db: DatabaseRow
  columns: ColumnRow[]
  hasPrimaryConstraint: boolean
  hasRowPages: boolean
}

/** Fetch database metadata, ordered columns, and row_pages presence. */
export async function getDatabaseMeta(q: Exec, project: string, id: string, allowUnboundLegacy = true): Promise<DatabaseMeta | null> {
  const db = await getDatabaseRow(q, project, id, allowUnboundLegacy)
  if (!db) return null
  const columns = await listColumns(q, db.id)
  let hasRowPages = false
  if (db.kind === 'managed') {
    const pages = await q<{ found: number }>('SELECT 1 AS found FROM mew_row_pages WHERE database_id = ? LIMIT 1', [db.id])
    hasRowPages = pages.rows.length > 0
  }
  const hasPrimaryConstraint = db.kind === 'managed' && columns.length > 0
  return { db, columns, hasPrimaryConstraint, hasRowPages }
}
