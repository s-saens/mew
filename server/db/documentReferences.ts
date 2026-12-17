import { exec, withTransaction, type Exec } from './pool.ts'
import { ensureCatalog } from './schema.ts'
import { documentDatabaseReferences } from './documentReferenceParser.ts'
import { currentWorkspaceRoot, notifyDatabaseCacheInvalidate, type DatabaseRow } from './catalog.ts'
import { remapPagePath, type DocumentPageMove } from '../../shared/document-pages.ts'

export interface DatabaseReference {
  project: string
  path: string
  line: number
}

export interface ReferenceDocument {
  path: string
  content: string | null
  previous?: string
}

interface StoredReference extends Record<string, unknown>, DatabaseReference {
  database_id: string
  occurrence: number
}

export async function listDatabaseReferences(project: string, allowUnboundLegacy = true): Promise<Map<string, DatabaseReference[]>> {
  const root = currentWorkspaceRoot()
  const { rows } = await exec<StoredReference>(
    `SELECT r.database_id, r.project, r.path, r.line, r.occurrence
       FROM mew_database_references r JOIN mew_databases d ON d.id = r.database_id
      WHERE d.project = ?
        AND (d.workspace_root = ? OR (? = 1 AND d.workspace_root IS NULL))
        AND (r.workspace_root = ? OR r.workspace_root IS NULL)
      ORDER BY r.path, r.line, r.occurrence`,
    [project, root, allowUnboundLegacy ? 1 : 0, root],
  )
  const result = new Map<string, DatabaseReference[]>()
  for (const row of rows) {
    const items = result.get(row.database_id) ?? []
    items.push({ project: row.project, path: row.path, line: Number(row.line) })
    result.set(row.database_id, items)
  }
  return result
}

export async function syncDatabaseReferences(project: string, documents: ReferenceDocument[], allowUnboundLegacy = true): Promise<void> {
  if (!documents.length) return
  await ensureCatalog()
  await withTransaction((tx) => reconcileDatabaseReferences(tx, project, documents, allowUnboundLegacy))
}

/** The caller owns the transaction; registering the entire batch precedes orphan cleanup. */
export async function reconcileDatabaseReferences(
  q: Exec,
  project: string,
  documents: ReferenceDocument[],
  allowUnboundLegacy = true,
): Promise<void> {
  const unique = [...new Map(documents.map((document) => [document.path, document])).values()]
  const paths = unique.map((document) => document.path)
  if (!paths.length) return
  const root = currentWorkspaceRoot()
  const allowFlag = allowUnboundLegacy ? 1 : 0
  const pathPlaceholders = paths.map(() => '?').join(', ')

  const stored = await q<StoredReference>(
    `SELECT r.database_id, r.project, r.path, r.line, r.occurrence
       FROM mew_database_references r JOIN mew_databases d ON d.id = r.database_id
      WHERE r.project = ? AND r.path IN (${pathPlaceholders})
        AND (r.workspace_root = ? OR (r.workspace_root IS NULL AND (d.workspace_root = ? OR (? = 1 AND d.workspace_root IS NULL))))`,
    [project, ...paths, root, root, allowFlag],
  )
  const removedCandidates = new Set(stored.rows.map((row) => row.database_id))
  for (const document of unique) {
    for (const reference of documentDatabaseReferences(document.previous ?? '')) removedCandidates.add(reference.databaseId)
  }
  const next = unique.flatMap((document) =>
    documentDatabaseReferences(document.content ?? '').map((reference) => ({ ...reference, path: document.path })),
  )
  const ids = [...new Set([...removedCandidates, ...next.map((reference) => reference.databaseId)])].sort()
  if (!ids.length) return

  const idPlaceholders = ids.map(() => '?').join(', ')
  const databases = await q<DatabaseRow>(
    `SELECT * FROM mew_databases
      WHERE project = ? AND id IN (${idPlaceholders})
        AND (workspace_root = ? OR (? = 1 AND workspace_root IS NULL))
      ORDER BY id`,
    [project, ...ids, root, allowFlag],
  )
  const available = new Set(databases.rows.map((db) => db.id))

  await q(
    `DELETE FROM mew_database_references
      WHERE project = ? AND path IN (${pathPlaceholders})
        AND (workspace_root = ? OR (workspace_root IS NULL AND database_id IN (
          SELECT id FROM mew_databases WHERE workspace_root = ? OR (? = 1 AND workspace_root IS NULL)
        )))`,
    [project, ...paths, root, root, allowFlag],
  )

  const restored = new Set<string>()
  for (const reference of next) {
    if (!available.has(reference.databaseId)) continue
    await q(
      `INSERT INTO mew_database_references (database_id, project, path, line, occurrence, workspace_root)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [reference.databaseId, project, reference.path, reference.line, reference.occurrence, root],
    )
    restored.add(reference.databaseId)
  }

  for (const db of databases.rows) {
    if (!restored.has(db.id) || !db.trashed_at) continue
    await q(
      `UPDATE mew_databases
          SET trashed_at = NULL
        WHERE project = ? AND id = ?
          AND (workspace_root = ? OR (? = 1 AND workspace_root IS NULL))`,
      [project, db.id, root, allowFlag],
    )
    notifyDatabaseCacheInvalidate(db.id)
  }

  const trashedAtIso = new Date().toISOString()
  for (const db of databases.rows) {
    if (!removedCandidates.has(db.id)) continue
    const remaining = await q('SELECT 1 AS found FROM mew_database_references WHERE database_id = ? LIMIT 1', [db.id])
    if (remaining.rows.length) continue
    await q(
      `UPDATE mew_databases
          SET trashed_at = COALESCE(trashed_at, ?)
        WHERE project = ? AND id = ?
          AND (workspace_root = ? OR (? = 1 AND workspace_root IS NULL))`,
      [trashedAtIso, project, db.id, root, allowFlag],
    )
    notifyDatabaseCacheInvalidate(db.id)
  }
}

export async function remapDatabaseReferences(project: string, moves: DocumentPageMove[], allowUnboundLegacy = true): Promise<void> {
  if (!moves.length) return
  await ensureCatalog()
  const root = currentWorkspaceRoot()
  const allowFlag = allowUnboundLegacy ? 1 : 0
  await withTransaction(async (q) => {
    const { rows } = await q<StoredReference>(
      `SELECT r.database_id, r.project, r.path, r.line, r.occurrence
         FROM mew_database_references r JOIN mew_databases d ON d.id = r.database_id
        WHERE r.project = ?
          AND (r.workspace_root = ? OR (r.workspace_root IS NULL AND (d.workspace_root = ? OR (? = 1 AND d.workspace_root IS NULL))))`,
      [project, root, root, allowFlag],
    )
    const changed = rows.filter((row) => remapPagePath(row.path, moves) !== row.path)
    // Remove the old keys first so swaps and folder moves cannot collide midway.
    for (const row of changed) {
      await q(
        'DELETE FROM mew_database_references WHERE database_id = ? AND project = ? AND path = ? AND occurrence = ?',
        [row.database_id, project, row.path, row.occurrence],
      )
    }
    for (const row of changed) {
      await q(
        `INSERT INTO mew_database_references (database_id, project, path, line, occurrence, workspace_root)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (database_id, project, path, occurrence) DO UPDATE
           SET line = excluded.line, workspace_root = excluded.workspace_root`,
        [row.database_id, project, remapPagePath(row.path, moves), row.line, row.occurrence, root],
      )
    }
  })
}
