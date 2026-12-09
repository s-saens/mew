// 카탈로그(mew.databases / mew.columns) 데이터 접근 계층 — 순수 메타데이터 CRUD.
// DDL(테이블/컬럼 생성)이나 물리 데이터는 다루지 않는다 (그건 databaseService.ts). 모든 함수는 Exec를 받아 트랜잭션에 참여할 수 있다.
import type { Exec } from './pool.ts'
import type { ColumnType } from './schema.ts'
import { realpathSync } from 'node:fs'
import path from 'node:path'
import { DEFAULT_PROJECT, projectRoot, UnknownProjectError, WORKSPACE_PROJECT, workspacePaths } from '../paths.ts'

export interface DatabaseRow {
  id: string
  project: string
  title: string
  kind: 'managed' | 'external'
  phys_schema: string
  phys_table: string
  created_by: string | null
  owner_path?: string | null
  workspace_root?: string | null
  file_root?: string | null
}

export interface ColumnRow {
  id: string
  database_id: string
  name: string
  pg_name: string
  type: ColumnType
  position: number
  options: string[]
  option_colors?: Record<string, number>
}

export function currentWorkspaceRoot(): string {
  try { return realpathSync(workspacePaths.root) }
  catch { return path.resolve(workspacePaths.root) }
}

/** Resolve the file namespace without creating a missing Documents folder during a snapshot. */
export function databaseFileRoot(project: string): string | null {
  try {
    if (project === DEFAULT_PROJECT) return realpathSync(workspacePaths.docsRoot)
    if (project === WORKSPACE_PROJECT) return realpathSync(workspacePaths.root)
    return realpathSync(projectRoot(project))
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
    fileProject: string
    title: string
    kind: 'managed' | 'external'
    phys_schema: string
    phys_table: string
    created_by: string | null
    owner_path?: string | null
  },
): Promise<DatabaseRow> {
  const { rows } = await q<DatabaseRow>(
    `INSERT INTO mew.databases (project, title, kind, phys_schema, phys_table, created_by, owner_path, workspace_root, file_root)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id, project, title, kind, phys_schema, phys_table, created_by, owner_path, workspace_root, file_root`,
    [input.project, input.title, input.kind, input.phys_schema, input.phys_table, input.created_by, input.owner_path ?? null,
      currentWorkspaceRoot(), databaseFileRoot(input.fileProject)],
  )
  return rows[0]
}

/** JSON field lookup also works when an older catalog has never run the ownership migration. */
export async function getScopedDatabaseRow(q: Exec, project: string, id: string, fileRoots: string[], allowUnboundLegacy: boolean): Promise<DatabaseRow | null> {
  if (!(await q("SELECT to_regclass('mew.databases') AS catalog")).rows[0]?.catalog) return null
  const { rows } = await q<DatabaseRow>(`SELECT d.* FROM mew.databases d
    WHERE d.id = $1 AND d.project = $2
      AND ((to_jsonb(d)->>'workspace_root' = $3 AND to_jsonb(d)->>'file_root' = ANY($4::text[]))
        OR ($5::boolean AND to_jsonb(d)->>'workspace_root' IS NULL AND to_jsonb(d)->>'file_root' IS NULL))`,
    [id, project, currentWorkspaceRoot(), fileRoots, allowUnboundLegacy])
  return rows[0] ?? null
}

// 프로젝트 + 워크스페이스 루트 단위로 스코프 — 다른 워크스페이스·프로젝트의 dbId는 조회/수정되지 않는다 (격리 보장).
export async function getDatabaseRow(q: Exec, project: string, id: string, allowUnboundLegacy = true): Promise<DatabaseRow | null> {
  const { rows } = await q<DatabaseRow>(
    `SELECT id, project, title, kind, phys_schema, phys_table, created_by, owner_path, workspace_root, file_root
       FROM mew.databases
      WHERE id = $1 AND project = $2
        AND (workspace_root = $3 OR ($4::boolean AND workspace_root IS NULL))`,
    [id, project, currentWorkspaceRoot(), allowUnboundLegacy],
  )
  return rows[0] ?? null
}

export async function listDatabaseRows(q: Exec, project: string, allowUnboundLegacy = true): Promise<DatabaseRow[]> {
  const { rows } = await q<DatabaseRow>(
    `SELECT id, project, title, kind, phys_schema, phys_table, created_by, owner_path, workspace_root, file_root
       FROM mew.databases
      WHERE project = $1
        AND (workspace_root = $2 OR ($3::boolean AND workspace_root IS NULL))
      ORDER BY created_at`,
    [project, currentWorkspaceRoot(), allowUnboundLegacy],
  )
  return rows
}

export async function deleteDatabaseRow(q: Exec, project: string, id: string, allowUnboundLegacy = true): Promise<void> {
  await q(
    `DELETE FROM mew.databases
      WHERE id = $1 AND project = $2
        AND (workspace_root = $3 OR ($4::boolean AND workspace_root IS NULL))`,
    [id, project, currentWorkspaceRoot(), allowUnboundLegacy],
  )
}

export async function updateDatabaseTitle(q: Exec, project: string, id: string, title: string, allowUnboundLegacy = true): Promise<void> {
  await q(
    `UPDATE mew.databases SET title = $3
      WHERE id = $1 AND project = $2
        AND (workspace_root = $4 OR ($5::boolean AND workspace_root IS NULL))`,
    [id, project, title, currentWorkspaceRoot(), allowUnboundLegacy],
  )
}

export async function insertColumn(
  q: Exec,
  input: { database_id: string; name: string; pg_name: string; type: ColumnType; position: number; options?: string[] },
): Promise<ColumnRow> {
  const { rows } = await q<ColumnRow>(
    `INSERT INTO mew.columns (database_id, name, pg_name, type, position, options)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)
     RETURNING id, database_id, name, pg_name, type, position, options`,
    [input.database_id, input.name, input.pg_name, input.type, input.position, JSON.stringify(input.options ?? [])],
  )
  return rows[0]
}

export async function listColumns(q: Exec, databaseId: string): Promise<ColumnRow[]> {
  const { rows } = await q<ColumnRow>(
    `SELECT * FROM mew.columns WHERE database_id = $1 ORDER BY position, created_at`,
    [databaseId],
  )
  return rows
}

export async function getColumn(q: Exec, databaseId: string, columnId: string): Promise<ColumnRow | null> {
  const { rows } = await q<ColumnRow>(
    `SELECT id, database_id, name, pg_name, type, position, options, option_colors
       FROM mew.columns WHERE id = $1 AND database_id = $2`,
    [columnId, databaseId],
  )
  return rows[0] ?? null
}

export async function updateColumnName(q: Exec, columnId: string, name: string): Promise<void> {
  await q(`UPDATE mew.columns SET name = $2 WHERE id = $1`, [columnId, name])
}

export async function updateColumnDefinition(q: Exec, columnId: string, type: ColumnType, options: string[]): Promise<void> {
  await q(`UPDATE mew.columns SET type = $2, options = $3::jsonb WHERE id = $1`, [columnId, type, JSON.stringify(options)])
}

export async function deleteColumnRow(q: Exec, columnId: string): Promise<void> {
  await q(`DELETE FROM mew.columns WHERE id = $1`, [columnId])
}

export async function nextColumnPosition(q: Exec, databaseId: string): Promise<number> {
  const { rows } = await q<{ next: number }>(
    `SELECT COALESCE(MAX(position) + 1, 0) AS next FROM mew.columns WHERE database_id = $1`,
    [databaseId],
  )
  return Number(rows[0].next)
}
