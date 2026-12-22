// SQLite(node:sqlite) 기반 관리형 DB + 선택적 외부 Postgres 읽기 전용 테이블 서비스.
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  exec,
  execExternalPg,
  onPoolClose,
  withExternalPgSnapshot,
  withScopedSnapshot,
  withTransaction,
  type Exec,
} from './pool.ts'
import { DbValidationError } from './repositorySync.ts'
import { ensureCatalog, mapPgType, isColumnType, type ColumnType } from './schema.ts'
import { quoteVerifiedIdent, projectSchema, newTableName, newColumnName } from './identifiers.ts'
import * as catalog from './catalog.ts'
import type { DatabaseRow, ColumnRow } from './catalog.ts'
import { publishDbEvent, type DbEvent } from './hub.ts'
import { moveId } from '../../shared/database-row-order.ts'
import {
  clearSyncedFileCache,
  createRowPageSession,
  decoratePageRows,
  hasActiveRowPageDraft,
  readPageEdits,
  syncDatabasePages,
  tryReadCleanPageView,
  verifyCachedPageView,
  withRowPageFileLock,
} from './rowPages.ts'
import { recordPageMutation } from './page-mutations.ts'
import { editSelection, type OptionEdit } from '../../shared/selection-options.ts'
import { DATABASE_INITIAL_ROWS, DATABASE_TEXT_COLUMN_NAME } from '../../shared/database-defaults.ts'
import { prepareDatabaseTable, type DatabaseTableData } from '../../shared/database-table.ts'
import { listDatabaseReferences, type DatabaseReference } from './documentReferences.ts'
import type { ScopedDatabaseDocument } from './scopedDocument.ts'

const VIEW_CACHE_MAX = 128
const VIEW_CACHE_TTL_MS = 5_000

type CachedViewEntry = {
  id: string
  view: DatabaseView
  storedAt: number
  isPage: boolean
}

const viewCache = new Map<string, CachedViewEntry>()

function viewCacheKey(project: string, id: string, allowUnboundLegacy: boolean, allRows: boolean): string {
  return `${catalog.currentWorkspaceRoot()}\0${project}\0${id}\0${allowUnboundLegacy ? '1' : '0'}\0${allRows ? '1' : '0'}`
}

function storeCachedView(project: string, id: string, allowUnboundLegacy: boolean, allRows: boolean, result: DatabaseView): void {
  if (result.kind !== 'managed' || hasActiveRowPageDraft()) return
  const key = viewCacheKey(project, id, allowUnboundLegacy, allRows)
  if (viewCache.has(key)) viewCache.delete(key)
  else if (viewCache.size >= VIEW_CACHE_MAX) {
    const oldest = viewCache.keys().next().value
    if (oldest !== undefined) viewCache.delete(oldest)
  }
  viewCache.set(key, {
    id,
    view: result,
    storedAt: Date.now(),
    isPage: result.columns[0]?.type === 'page',
  })
}

export function invalidateDatabaseViewCache(id?: string): void {
  if (!id) {
    viewCache.clear()
    return
  }
  for (const [key, entry] of viewCache) {
    if (entry.id === id) viewCache.delete(key)
  }
}

onPoolClose(() => {
  viewCache.clear()
  clearSyncedFileCache()
})

catalog.onDatabaseCacheInvalidate((id) => {
  invalidateDatabaseViewCache(id)
})

export class DbObjectNotFoundError extends Error {}
export class DbReadOnlyError extends Error {}
export { DbValidationError }

export interface ColumnDef {
  id: string
  name: string
  type: ColumnType
  optionColors?: Record<string, number>
  primary?: boolean
  options?: string[]
}

export interface RowData {
  id: string
  pos: number
  cells: Record<string, unknown>
  pagePath?: string
}

export interface DatabaseView {
  id: string
  title: string
  kind: 'managed' | 'external'
  editable: boolean
  columns: ColumnDef[]
  rows: RowData[]
  ownerPath?: string | null
}

export interface DatabaseSummary {
  id: string
  title: string
  kind: 'managed' | 'external'
  editable: boolean
  references?: DatabaseReference[]
  trashedAt?: string | null
}

export const DATABASE_TRASH_RETENTION_DAYS = 30
const DATABASE_TRASH_RETENTION_MS = DATABASE_TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000
const DATABASE_UNREFERENCED_GRACE_MS = 60_000

const ROW_LIMIT = 1000
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const RESERVED_FIELDS = new Set(['title', '_mew_database', '_mew_row', '상위파일'])

interface RawManagedRow extends Record<string, unknown> {
  id: string
  pos: number
  primary_value: string
  cells: string
}

function parseCellsJson(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return { ...(raw as Record<string, unknown>) }
  if (typeof raw === 'string' && raw) {
    try {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
    } catch { /* fallback to empty */ }
  }
  return {}
}

function managedRowToRowData(columns: ColumnRow[], row: RawManagedRow): RowData {
  const parsed = parseCellsJson(row.cells)
  const cells: Record<string, unknown> = {}
  for (let i = 0; i < columns.length; i++) {
    const col = columns[i]
    const rawVal = i === 0 ? row.primary_value : parsed[col.id]
    cells[col.id] = normalizeOut(col.type, rawVal)
  }
  return { id: String(row.id), pos: Number(row.pos), cells }
}

export async function createDatabase(
  project: string,
  title: string,
  createdBy: string | null,
  ownerPath?: string,
  initialTable?: unknown,
  fileProject = project,
): Promise<DatabaseView> {
  let data: DatabaseTableData
  try {
    data = initialTable === undefined
      ? { columns: ['제목', DATABASE_TEXT_COLUMN_NAME], rows: DATABASE_INITIAL_ROWS.map((row) => [row.title, row.text]) }
      : prepareDatabaseTable(initialTable)
  } catch (error) {
    throw new DbValidationError((error as Error).message)
  }
  await ensureCatalog()
  const schema = projectSchema(project)
  const table = newTableName()
  const pgNames = data.columns.map(() => newColumnName())
  return withTransaction(async (tx) => {
    const db = await catalog.insertDatabase(tx, {
      project,
      fileProject,
      title: cleanTitle(title),
      kind: 'managed',
      phys_schema: schema,
      phys_table: table,
      created_by: createdBy,
      owner_path: ownerPath ?? null,
    })
    const columns = await catalog.insertColumnsBatch(
      tx,
      data.columns.map((name, position) => ({
        database_id: db.id,
        name,
        pg_name: pgNames[position],
        type: 'text' as const,
        position,
      })),
    )
    const rows: RowData[] = []
    for (let index = 0; index < data.rows.length; index++) {
      const source = data.rows[index]
      const rowId = randomUUID()
      const primaryValue = String(source[0] ?? '')
      const cells: Record<string, unknown> = {}
      for (let ci = 0; ci < columns.length; ci++) {
        cells[columns[ci].id] = source[ci] ?? null
      }
      try {
        await tx(
          `INSERT INTO mew_rows (database_id, id, pos, primary_value, cells) VALUES (?, ?, ?, ?, ?)`,
          [db.id, rowId, index, primaryValue, JSON.stringify(cells)],
        )
      } catch (err) {
        mapConstraintError(err)
      }
      rows.push({
        id: rowId,
        pos: index,
        cells: Object.fromEntries(columns.map((col, ci) => [col.id, normalizeOut(col.type, source[ci])])),
      })
    }
    return view(db, columns, rows)
  })
}

export async function attachExternal(
  project: string,
  schemaName: string,
  tableName: string,
  title: string | null,
  createdBy: string | null,
  fileProject = project,
): Promise<DatabaseView> {
  await ensureCatalog()
  const lower = schemaName.toLowerCase()
  if (lower === 'mew' || lower === 'information_schema' || lower.startsWith('pg_')) {
    throw new DbValidationError('이 스키마는 참조할 수 없습니다')
  }
  const tbl = await execExternalPg(
    `SELECT 1 FROM information_schema.tables WHERE table_schema = $1 AND table_name = $2`,
    [schemaName, tableName],
  )
  if (!tbl.rowCount) throw new DbObjectNotFoundError('해당 테이블을 찾을 수 없습니다')

  const colMeta = await execExternalPg<{ column_name: string; udt_name: string; ordinal_position: number }>(
    `SELECT column_name, udt_name, ordinal_position
       FROM information_schema.columns
      WHERE table_schema = $1 AND table_name = $2
      ORDER BY ordinal_position`,
    [schemaName, tableName],
  )
  if (colMeta.rows.length === 0) throw new DbValidationError('컬럼이 없는 테이블은 참조할 수 없습니다')

  const { db, columns } = await withTransaction(async (tx) => {
    const insertedDb = await catalog.insertDatabase(tx, {
      project,
      fileProject,
      title: cleanTitle(title || `${schemaName}.${tableName}`),
      kind: 'external',
      phys_schema: schemaName,
      phys_table: tableName,
      created_by: createdBy,
    })
    const insertedCols = await catalog.insertColumnsBatch(
      tx,
      colMeta.rows.map((meta, idx) => ({
        database_id: insertedDb.id,
        name: meta.column_name,
        pg_name: meta.column_name,
        type: mapPgType(meta.udt_name),
        position: idx,
      })),
    )
    return { db: insertedDb, columns: insertedCols }
  })

  const rows = await readExternalRows(db, columns)
  return view(db, columns, rows)
}

export interface DatabaseAccessOptions {
  allowUnboundLegacy?: boolean
  now?: Date
  unreferencedGraceMs?: number
}

export async function listDatabases(project: string, options: DatabaseAccessOptions = {}): Promise<DatabaseSummary[]> {
  await ensureCatalog()
  const allowUnboundLegacy = options.allowUnboundLegacy ?? true
  const now = options.now ?? new Date()
  const cutoffIso = new Date(now.getTime() - DATABASE_TRASH_RETENTION_MS).toISOString()
  const graceMs = options.unreferencedGraceMs ?? DATABASE_UNREFERENCED_GRACE_MS
  const createdBeforeIso = new Date(now.getTime() - graceMs).toISOString()
  const { purged, trashed } = await withTransaction(async (tx) => {
    const purged = await catalog.purgeExpiredTrashedDatabaseRows(tx, project, cutoffIso, allowUnboundLegacy)
    const trashed = await catalog.trashUnreferencedDatabaseRows(tx, project, now.toISOString(), createdBeforeIso, allowUnboundLegacy)
    return { purged, trashed }
  })
  for (const id of [...purged, ...trashed]) invalidateDatabaseViewCache(id)
  const [rows, references] = await Promise.all([
    catalog.listDatabaseRows(exec, project, allowUnboundLegacy),
    listDatabaseReferences(project, allowUnboundLegacy),
  ])
  return rows.map((row) => ({ ...summary(row), references: references.get(row.id) ?? [] }))
}

export async function getView(
  project: string,
  id: string,
  allRows = false,
  options: DatabaseAccessOptions = {},
): Promise<DatabaseView> {
  await ensureCatalog(id)
  const allowUnboundLegacy = options.allowUnboundLegacy ?? true

  // Fast-path cache check before touching SQLite or disk.
  if (!hasActiveRowPageDraft()) {
    const key = viewCacheKey(project, id, allowUnboundLegacy, allRows)
    const cached = viewCache.get(key)
    if (cached && Date.now() - cached.storedAt < VIEW_CACHE_TTL_MS) {
      if (!cached.isPage) return cached.view
      if (verifyCachedPageView(project, cached.view)) return cached.view
      viewCache.delete(key)
    }
  }

  const meta = await catalog.getDatabaseMeta(exec, project, id, allowUnboundLegacy)
  if (!meta) throw new DbObjectNotFoundError('데이터베이스를 찾을 수 없습니다')
  const { db } = meta
  if (db.kind === 'external') {
    const rows = await readExternalRows(db, meta.columns, allRows)
    return view(db, meta.columns, rows)
  }

  // Fast path: non-page managed DB with columns already present.
  const hasPageColumn = meta.columns.some((c) => c.type === 'page')
  if (meta.hasPrimaryConstraint && !hasPageColumn && !meta.hasRowPages) {
    const rows = await readManagedRows(exec, db.id, meta.columns, allRows)
    const result = view(db, meta.columns, rows)
    storeCachedView(project, id, allowUnboundLegacy, allRows, result)
    return result
  }

  // Fast path for clean page DBs: verify disk files match synced cache before opening a write transaction.
  if (meta.hasPrimaryConstraint && hasPageColumn && meta.hasRowPages && !hasActiveRowPageDraft()) {
    const rows = await readManagedRows(exec, db.id, meta.columns, allRows)
    const cleanView = await tryReadCleanPageView(project, view(db, meta.columns, rows), exec)
    if (cleanView) {
      storeCachedView(project, id, allowUnboundLegacy, allRows, cleanView)
      return cleanView
    }
  }

  const events: DbEvent[] = []
  let synced!: DatabaseView
  let pageChanges: Awaited<ReturnType<typeof syncDatabasePages>> | undefined
  await withRowPageFileLock(project, async () => {
    try {
      await withTransaction(async (tx) => {
        const columns = await ensurePrimary(tx, db)
        let session: ReturnType<typeof createRowPageSession> | undefined
        const getSession = () => (session ??= createRowPageSession(project))
        const current = view(db, columns, await readManagedRows(tx, db.id, columns, allRows))
        const hasPage = columns[0]?.type === 'page'
        const edits = hasPage ? await readPageEdits(project, current, tx, getSession()) : []
        for (const edit of edits) {
          const saved = await setCell(tx, db, columns, edit.rowId, edit.columnId, edit.value)
          events.push({ type: 'row.update', rowId: edit.rowId, columnId: edit.columnId, value: saved })
        }
        const rows = edits.length ? await readManagedRows(tx, db.id, columns, allRows) : current.rows
        synced = view(db, columns, rows)
        if (hasPage || meta.hasRowPages) {
          pageChanges = await syncDatabasePages(project, synced, tx, undefined, allowUnboundLegacy, getSession())
          synced = await decoratePageRows(project, synced, tx, getSession())
        }
      })
      pageChanges?.commit()
      if (pageChanges?.mutation) recordPageMutation(pageChanges.mutation)
    } catch (error) {
      pageChanges?.rollback()
      throw error
    }
  })
  storeCachedView(project, id, allowUnboundLegacy, allRows, synced)
  for (const event of events) publishDbEvent(project, id, event)
  return synced
}

interface RowWindow { offset: number; limit: number }

function documentRoots(document: ScopedDatabaseDocument): string[] {
  return document.alternateFileRoot ? [document.fileRoot, document.alternateFileRoot] : [document.fileRoot]
}

/** Read a single-snapshot, strictly read-only database view scoped to a document's workspace and file project. */
export async function getScopedDatabaseView(
  project: string,
  id: string,
  document: ScopedDatabaseDocument,
  options: DatabaseAccessOptions & { page?: RowWindow } = {},
): Promise<DatabaseView> {
  const allowUnboundLegacy = options.allowUnboundLegacy ?? false
  const fileRoots = documentRoots(document)
  const snapshot = await withScopedSnapshot(async (tx) => {
    const db = await catalog.getScopedDatabaseRow(tx, project, id, fileRoots, allowUnboundLegacy)
    if (!db || db.trashed_at) throw new DbObjectNotFoundError('데이터베이스를 찾을 수 없습니다')
    const columns = await catalog.listColumns(tx, db.id)
    if (db.kind === 'managed') {
      const rows = await readManagedRows(tx, db.id, columns, false, options.page)
      return { db, columns, rows }
    }
    return { db, columns, rows: null as RowData[] | null }
  })
  const rows = snapshot.rows ?? await withExternalPgSnapshot((pgTx) => readExternalRowsWith(pgTx, snapshot.db, snapshot.columns, false, options.page))
  return { ...view(snapshot.db, snapshot.columns, rows), editable: false, ownerPath: null }
}

export interface InsertRowOptions extends DatabaseAccessOptions {
  cells?: Record<string, unknown>
}

function mapConstraintError(err: unknown): never {
  if (isSqliteUniqueError(err)) throw new DbValidationError('대표열 값은 다른 행과 중복될 수 없습니다')
  if (isSqliteRequiredError(err)) throw new DbValidationError('대표열 값은 비워 둘 수 없습니다')
  throw err
}

async function insertManagedRow(
  q: Exec,
  db: DatabaseRow,
  columns: ColumnRow[],
  initialCells?: Record<string, unknown>,
): Promise<{ row: RowData; schemaChanged: boolean }> {
  const titleCol = columns[0]
  const colById = new Map(columns.map((c) => [c.id, c]))
  let explicitTitle: string | undefined
  const extras: Array<{ col: ColumnRow; value: unknown; newOptions?: string[] }> = []

  if (initialCells && typeof initialCells === 'object') {
    for (const [colId, raw] of Object.entries(initialCells)) {
      const col = colById.get(colId)
      if (!col) throw new DbObjectNotFoundError('컬럼을 찾을 수 없습니다')
      const coerced = coerceCellValue(col.type, raw)
      if (col.id === titleCol.id) {
        if (coerced === null || !String(coerced).trim()) throw new DbValidationError('대표열 값은 비워 둘 수 없습니다')
        explicitTitle = String(coerced)
      } else {
        let newOptions: string[] | undefined
        if (isSelection(col.type)) {
          const added = selectionValues(col.type, coerced).filter((option) => !(col.options ?? []).includes(option))
          if (added.length) newOptions = [...(col.options ?? []), ...added]
        }
        extras.push({ col, value: coerced, newOptions })
      }
    }
  }

  let title = explicitTitle
  if (title === undefined) {
    const titles = await q<{ primary_value: string }>(
      `SELECT primary_value FROM mew_rows WHERE database_id = ? AND primary_value LIKE '제목 없음%'`,
      [db.id],
    )
    title = uniqueTitle('제목 없음', new Set(titles.rows.map((r) => String(r.primary_value))))
  }

  const posRes = await q<{ next_pos: number }>(
    `SELECT COALESCE(MAX(pos) + 1, 0) AS next_pos FROM mew_rows WHERE database_id = ?`,
    [db.id],
  )
  const pos = Number(posRes.rows[0]?.next_pos ?? 0)
  const rowId = randomUUID()
  const cells: Record<string, unknown> = {}
  for (const col of columns) cells[col.id] = null
  cells[titleCol.id] = title
  for (const extra of extras) cells[extra.col.id] = extra.value

  try {
    await q(
      `INSERT INTO mew_rows (database_id, id, pos, primary_value, cells) VALUES (?, ?, ?, ?, ?)`,
      [db.id, rowId, pos, title, JSON.stringify(cells)],
    )
  } catch (err) {
    mapConstraintError(err)
  }

  let schemaChanged = false
  for (const extra of extras) {
    if (extra.newOptions) {
      await catalog.updateColumnDefinition(q, extra.col.id, extra.col.type, extra.newOptions)
      extra.col.options = extra.newOptions
      schemaChanged = true
    }
  }

  const normalizedCells: Record<string, unknown> = {}
  for (const col of columns) normalizedCells[col.id] = normalizeOut(col.type, cells[col.id])
  return { row: { id: rowId, pos, cells: normalizedCells }, schemaChanged }
}

export async function insertRow(project: string, id: string, options: InsertRowOptions = {}): Promise<RowData> {
  const allowUnboundLegacy = options.allowUnboundLegacy ?? true
  await ensureCatalog(id, true)
  const meta = await catalog.getDatabaseMeta(exec, project, id, allowUnboundLegacy)
  if (!meta) throw new DbObjectNotFoundError('데이터베이스를 찾을 수 없습니다')
  if (meta.db.kind !== 'managed') throw new DbReadOnlyError('참조(external) 데이터베이스는 편집할 수 없습니다')
  if (meta.hasPrimaryConstraint && meta.columns[0] && meta.columns[0].type !== 'page' && !meta.hasRowPages) {
    const { row, schemaChanged } = await withTransaction((tx) =>
      insertManagedRow(tx, meta.db, meta.columns, options.cells),
    )
    invalidateDatabaseViewCache(id)
    if (schemaChanged) {
      publishDbEvent(project, id, { type: 'schema', columns: meta.columns.map((c, i) => colDef(c, i === 0)) })
    }
    publishDbEvent(project, id, { type: 'row.insert', row })
    return row
  }
  const result = await withManagedChange(project, id, async (tx, db, columns) => {
    const { row } = await insertManagedRow(tx, db, columns, options.cells)
    return row.id
  }, undefined, allowUnboundLegacy)
  const row = result.view.rows.find((candidate) => candidate.id === result.value)!
  publishDbEvent(project, id, { type: 'row.insert', row })
  return row
}

export async function updateCell(
  project: string,
  id: string,
  rowId: string,
  columnId: string,
  value: unknown,
  options: DatabaseAccessOptions = {},
): Promise<unknown> {
  assertRowId(rowId)
  const allowUnboundLegacy = options.allowUnboundLegacy ?? true
  await ensureCatalog(id, true)
  const meta = await catalog.getDatabaseMeta(exec, project, id, allowUnboundLegacy)
  if (!meta) throw new DbObjectNotFoundError('데이터베이스를 찾을 수 없습니다')
  if (meta.db.kind !== 'managed') throw new DbReadOnlyError('참조(external) 데이터베이스는 편집할 수 없습니다')
  if (meta.hasPrimaryConstraint && meta.columns[0] && meta.columns[0].type !== 'page' && !meta.hasRowPages) {
    const targetCol = meta.columns.find((c) => c.id === columnId)
    const prevOptCount = targetCol?.options?.length ?? 0
    const saved = await withTransaction(async (tx) => {
      try {
        return await setCell(tx, meta.db, meta.columns, rowId, columnId, value)
      } catch (err) {
        mapConstraintError(err)
      }
    })
    invalidateDatabaseViewCache(id)
    if (targetCol && (targetCol.options?.length ?? 0) !== prevOptCount) {
      publishDbEvent(project, id, { type: 'schema', columns: meta.columns.map((c, i) => colDef(c, i === 0)) })
    }
    publishDbEvent(project, id, { type: 'row.update', rowId, columnId, value: saved })
    return saved
  }
  const { value: saved } = await withManagedChange(project, id, async (tx, db, columns) => {
    return setCell(tx, db, columns, rowId, columnId, value)
  }, undefined, allowUnboundLegacy)
  publishDbEvent(project, id, { type: 'row.update', rowId, columnId, value: saved })
  return saved
}

export interface CheckedCellChange {
  rowId: string
  columnId: string
  expected: unknown
  value: unknown
}

/** Compare after importing linked page edits. Publish only after the entire batch commits. */
export async function updateDocumentCells(
  project: string, id: string, changes: CheckedCellChange[], verifyDocument: () => Promise<ScopedDatabaseDocument>,
) {
  const { value: updates } = await withManagedChange(project, id, async (tx, db, columns) => {
    const updates = []
    for (const { rowId, columnId, expected, value } of changes) {
      assertRowId(rowId)
      const saved = await setCell(tx, db, columns, rowId, columnId, value, { expected })
      updates.push({ rowId, columnId, value: saved })
    }
    return updates
  }, undefined, false, undefined, verifyDocument)
  for (const update of updates) publishDbEvent(project, id, { type: 'row.update', ...update })
  return updates
}

/** Returns the deleted row page's body so an undo can restore it. */
export async function deleteRow(project: string, id: string, rowId: string, options: DatabaseAccessOptions = {}): Promise<{ pageBody?: string }> {
  assertRowId(rowId)
  const allowUnboundLegacy = options.allowUnboundLegacy ?? true
  await ensureCatalog(id, true)
  const meta = await catalog.getDatabaseMeta(exec, project, id, allowUnboundLegacy)
  if (!meta) throw new DbObjectNotFoundError('데이터베이스를 찾을 수 없습니다')
  if (meta.db.kind !== 'managed') throw new DbReadOnlyError('참조(external) 데이터베이스는 편집할 수 없습니다')
  if (meta.hasPrimaryConstraint && meta.columns[0] && meta.columns[0].type !== 'page' && !meta.hasRowPages) {
    const { rowCount } = await withTransaction((tx) =>
      tx(`DELETE FROM mew_rows WHERE database_id = ? AND id = ?`, [id, rowId]),
    )
    if (!rowCount) throw new DbObjectNotFoundError('행을 찾을 수 없습니다')
    invalidateDatabaseViewCache(id)
    publishDbEvent(project, id, { type: 'row.delete', rowId })
    return {}
  }
  const { deletedPageBody } = await withManagedChange(project, id, async (tx, db) => {
    const { rowCount } = await tx(`DELETE FROM mew_rows WHERE database_id = ? AND id = ?`, [db.id, rowId])
    if (!rowCount) throw new DbObjectNotFoundError('행을 찾을 수 없습니다')
  }, rowId, allowUnboundLegacy)
  publishDbEvent(project, id, { type: 'row.delete', rowId })
  return deletedPageBody === undefined ? {} : { pageBody: deletedPageBody }
}

export type RestoredRow = { id: string; cells: Record<string, unknown> }

/** Undo support: re-create a deleted row with its id, cells, place and (for page databases) page body. */
export async function restoreRow(
  project: string,
  id: string,
  row: RestoredRow,
  beforeRowId: string | null,
  pageBody?: string,
  options: DatabaseAccessOptions = {},
): Promise<RowData> {
  assertRowId(row.id)
  if (beforeRowId !== null) assertRowId(beforeRowId)
  const bodies = pageBody === undefined ? undefined : new Map([[row.id, pageBody]])
  const { view: restored } = await withManagedChange(project, id, async (tx, db, columns) => {
    const exists = await tx<{ id: string }>(`SELECT id FROM mew_rows WHERE database_id = ? AND id = ?`, [db.id, row.id])
    if (exists.rows.length) throw new DbValidationError('이미 있는 행입니다')
    const primary = columns[0]
    const title = String(row.cells[primary.id] ?? '').trim()
    if (!title) throw new DbValidationError('대표열 값은 비워 둘 수 없습니다')
    try {
      await tx(`INSERT INTO mew_rows (database_id, id, pos, primary_value, cells) VALUES (?, ?, ?, ?, ?)`, [db.id, row.id, -1, title, '{}'])
      for (const column of columns) await setCell(tx, db, columns, row.id, column.id, column.id === primary.id ? title : row.cells[column.id] ?? null)
    } catch (err) {
      mapConstraintError(err)
    }
    const ids = (await tx<{ id: string }>(`SELECT id FROM mew_rows WHERE database_id = ? AND id != ? ORDER BY pos, id`, [db.id, row.id])).rows.map((item) => String(item.id))
    const next = moveId([...ids, row.id], row.id, beforeRowId !== null && ids.includes(beforeRowId) ? beforeRowId : null)
    for (const [pos, nextId] of next.entries()) await tx(`UPDATE mew_rows SET pos = ? WHERE database_id = ? AND id = ?`, [pos, db.id, nextId])
  }, undefined, options.allowUnboundLegacy ?? true, bodies)
  const view = restored.rows.length ? restored : await getView(project, id, true, options)
  const saved = view.rows.find((candidate) => candidate.id === row.id)
  if (!saved) throw new DbObjectNotFoundError('행을 찾을 수 없습니다')
  publishDbEvent(project, id, { type: 'row.insert', row: saved })
  publishDbEvent(project, id, { type: 'row.order', rowIds: view.rows.map((candidate) => candidate.id) })
  return saved
}

/** Move one row before another (null = to the end) and renumber every row's pos. */
export async function moveRow(
  project: string,
  id: string,
  rowId: string,
  beforeRowId: string | null,
  options: DatabaseAccessOptions = {},
): Promise<string[]> {
  assertRowId(rowId)
  if (beforeRowId !== null) assertRowId(beforeRowId)
  const allowUnboundLegacy = options.allowUnboundLegacy ?? true
  await ensureCatalog(id, true)
  const meta = await catalog.getDatabaseMeta(exec, project, id, allowUnboundLegacy)
  if (!meta) throw new DbObjectNotFoundError('데이터베이스를 찾을 수 없습니다')
  if (meta.db.kind !== 'managed') throw new DbReadOnlyError('참조(external) 데이터베이스는 편집할 수 없습니다')
  // ponytail: renumbers every row in one transaction (O(n) updates); switch to sparse positions if row counts grow large.
  const rowIds = await withTransaction(async (tx) => {
    const ids = (await tx<{ id: string }>(`SELECT id FROM mew_rows WHERE database_id = ? ORDER BY pos, id`, [meta.db.id])).rows.map((row) => String(row.id))
    if (!ids.includes(rowId) || (beforeRowId !== null && !ids.includes(beforeRowId))) throw new DbObjectNotFoundError('행을 찾을 수 없습니다')
    const next = moveId(ids, rowId, beforeRowId)
    for (const [pos, nextId] of next.entries()) {
      await tx(`UPDATE mew_rows SET pos = ? WHERE database_id = ? AND id = ?`, [pos, meta.db.id, nextId])
    }
    return next
  })
  invalidateDatabaseViewCache(id)
  publishDbEvent(project, id, { type: 'row.order', rowIds })
  return rowIds
}

export async function addColumn(
  project: string,
  id: string,
  name: string,
  type: ColumnType,
  options?: unknown,
  access: DatabaseAccessOptions = {},
): Promise<ColumnDef> {
  if (!isColumnType(type)) throw new DbValidationError('알 수 없는 컬럼 타입입니다')
  if (type === 'page') throw new DbValidationError('대표열만 페이지로 전환할 수 있습니다')
  const { value: col } = await withManagedChange(project, id, async (tx, db, columns) => {
    const clean = validateColumnName(name, columns)
    const choices = options === undefined ? [] : coerceOptions(options)
    if (choices.length && !isSelection(type)) throw new DbValidationError('선택 열에만 옵션을 지정할 수 있습니다')
    const pgName = newColumnName()
    const position = await catalog.nextColumnPosition(tx, db.id)
    return catalog.insertColumn(tx, { database_id: db.id, name: clean, pg_name: pgName, type, position, options: choices })
  }, undefined, access.allowUnboundLegacy ?? true)
  return colDef(col)
}

export interface ColumnUpdate {
  name?: unknown
  type?: unknown
  options?: unknown
}

export async function updateColumn(
  project: string,
  id: string,
  columnId: string,
  update: ColumnUpdate,
  access: DatabaseAccessOptions = {},
): Promise<ColumnDef> {
  const { view: updated } = await withManagedChange(project, id, async (tx, db, columns) => {
    const col = columns.find((candidate) => candidate.id === columnId)
    if (!col) throw new DbObjectNotFoundError('컬럼을 찾을 수 없습니다')
    const primary = columns[0].id === columnId
    if (update.name !== undefined) {
      if (typeof update.name !== 'string') throw new DbValidationError('열 이름은 문자열이어야 합니다')
      const name = validateColumnName(update.name, columns, columnId)
      await catalog.updateColumnName(tx, col.id, name)
      col.name = name
    }
    const nextType = update.type === undefined ? col.type : update.type
    if (!isColumnType(nextType)) throw new DbValidationError('알 수 없는 컬럼 타입입니다')
    if (primary && nextType !== 'text' && nextType !== 'page') throw new DbValidationError('대표열은 텍스트 또는 페이지 타입이어야 합니다')
    if (!primary && nextType === 'page') throw new DbValidationError('대표열만 페이지로 전환할 수 있습니다')
    if (nextType === 'page') validatePageFields(columns)
    let options = update.options === undefined ? [...(col.options ?? [])] : coerceOptions(update.options)
    if (update.options !== undefined && !isSelection(nextType)) throw new DbValidationError('선택 열에만 옵션을 지정할 수 있습니다')
    if (col.type !== nextType || update.options !== undefined) {
      const raw = await tx<RawManagedRow>(
        `SELECT id, pos, primary_value, cells FROM mew_rows WHERE database_id = ? ORDER BY pos, id`,
        [db.id],
      )
      const updates: Array<{ id: string; primaryValue: string; cells: Record<string, unknown>; changed: boolean }> = []
      const selected: string[] = []
      for (const row of raw.rows) {
        const parsed = parseCellsJson(row.cells)
        const prev = normalizeOut(col.type, primary ? row.primary_value : parsed[col.id])
        const nextVal = convertColumnValue(col.type, nextType, prev)
        selected.push(...selectionValues(nextType, nextVal))
        const changed = col.type !== nextType && JSON.stringify(prev) !== JSON.stringify(nextVal)
        if (changed) {
          parsed[col.id] = nextVal
          updates.push({
            id: row.id,
            primaryValue: primary ? String(nextVal) : row.primary_value,
            cells: parsed,
            changed: true,
          })
        }
      }
      if (update.options !== undefined && selected.some((value) => !options.includes(value))) {
        throw new DbValidationError('사용 중인 선택 옵션은 삭제할 수 없습니다')
      }
      if (isSelection(nextType)) options = [...new Set([...options, ...selected])]
      else options = []

      for (const item of updates) {
        await tx(
          `UPDATE mew_rows SET primary_value = ?, cells = ? WHERE database_id = ? AND id = ?`,
          [item.primaryValue, JSON.stringify(item.cells), db.id, item.id],
        )
      }
      await catalog.updateColumnDefinition(tx, col.id, nextType, options)
    }
  }, undefined, access.allowUnboundLegacy ?? true)
  return updated.columns.find((col) => col.id === columnId)!
}

export async function renameColumn(
  project: string,
  id: string,
  columnId: string,
  name: string,
  access: DatabaseAccessOptions = {},
): Promise<ColumnDef> {
  return updateColumn(project, id, columnId, { name }, access)
}

export async function editColumnOption(
  project: string,
  id: string,
  columnId: string,
  option: string,
  edit: OptionEdit,
  access: DatabaseAccessOptions = {},
): Promise<ColumnDef> {
  const { view: updated } = await withManagedChange(project, id, async (tx, db, columns) => {
    const col = columns.find((column) => column.id === columnId)
    if (!col) throw new DbObjectNotFoundError('컬럼을 찾을 수 없습니다')
    if (!isSelection(col.type)) throw new DbValidationError('선택 열만 편집할 수 있습니다')
    let next: ReturnType<typeof editSelection>
    try { next = editSelection(col.options ?? [], col.option_colors ?? {}, option, edit) }
    catch (error) { throw new DbValidationError((error as Error).message) }
    if (edit.remove || next.name !== option) {
      const raw = await tx<RawManagedRow>(
        `SELECT id, pos, primary_value, cells FROM mew_rows WHERE database_id = ?`,
        [db.id],
      )
      for (const row of raw.rows) {
        const parsed = parseCellsJson(row.cells)
        const value = normalizeOut(col.type, parsed[col.id])
        if (value === null) continue
        const replacement = col.type === 'multi_select'
          ? (value as string[]).flatMap((item) => item === option ? (edit.remove ? [] : [next.name]) : [item])
          : value === option ? (edit.remove ? null : next.name) : value
        if (JSON.stringify(value) !== JSON.stringify(replacement)) {
          parsed[col.id] = replacement
          await tx(
            `UPDATE mew_rows SET cells = ? WHERE database_id = ? AND id = ?`,
            [JSON.stringify(parsed), db.id, row.id],
          )
        }
      }
    }
    await catalog.updateColumnOptionsAndColors(tx, col.id, next.options, next.optionColors)
  }, undefined, access.allowUnboundLegacy ?? true)
  return updated.columns.find((column) => column.id === columnId)!
}

/** Move a non-primary column before another (null = to the end); the primary column stays first. */
export async function moveColumn(
  project: string,
  id: string,
  columnId: string,
  beforeColumnId: string | null,
  access: DatabaseAccessOptions = {},
): Promise<ColumnDef[]> {
  const { view: updated } = await withManagedChange(project, id, async (tx, db, columns) => {
    const ids = columns.map((column) => column.id)
    if (!ids.includes(columnId) || (beforeColumnId !== null && !ids.includes(beforeColumnId))) throw new DbObjectNotFoundError('컬럼을 찾을 수 없습니다')
    if (columnId === ids[0] || beforeColumnId === ids[0]) throw new DbValidationError('대표열은 맨 앞에 있어야 합니다')
    for (const [position, nextId] of moveId(ids, columnId, beforeColumnId).entries()) {
      await tx(`UPDATE mew_columns SET position = ? WHERE database_id = ? AND id = ?`, [position, db.id, nextId])
    }
  }, undefined, access.allowUnboundLegacy ?? true)
  return updated.columns
}

export type RestoredColumn = { id: string; name: string; type: ColumnType; options?: string[]; optionColors?: Record<string, number> }

/**
 * Undo support: put a non-primary column back exactly — definition, every row's value and place —
 * re-creating it when it was deleted. Rows missing from `values` become empty.
 */
export async function restoreColumn(
  project: string,
  id: string,
  column: RestoredColumn,
  values: Record<string, unknown>,
  beforeColumnId: string | null,
  access: DatabaseAccessOptions = {},
): Promise<ColumnDef[]> {
  if (!isColumnType(column.type) || column.type === 'page') throw new DbValidationError('알 수 없는 컬럼 타입입니다')
  const { view: updated } = await withManagedChange(project, id, async (tx, db, columns) => {
    if (columns[0]?.id === column.id) throw new DbValidationError('대표열은 복원할 수 없습니다')
    const name = validateColumnName(column.name, columns, column.id)
    const options = isSelection(column.type) ? coerceOptions(column.options ?? []) : []
    const existing = columns.find((candidate) => candidate.id === column.id)
    if (existing) {
      await catalog.updateColumnName(tx, column.id, name)
      await catalog.updateColumnDefinition(tx, column.id, column.type, options)
    } else {
      if (!UUID_RE.test(column.id)) throw new DbValidationError('올바르지 않은 열 ID입니다')
      await catalog.insertColumn(tx, { id: column.id, database_id: db.id, name, pg_name: newColumnName(), type: column.type, position: columns.length, options })
    }
    await catalog.updateColumnOptionsAndColors(tx, column.id, options, column.optionColors ?? {})
    const raw = await tx<{ id: string; cells: string }>(`SELECT id, cells FROM mew_rows WHERE database_id = ?`, [db.id])
    for (const row of raw.rows) {
      const parsed = parseCellsJson(row.cells)
      parsed[column.id] = coerceCellValue(column.type, values[row.id] ?? null)
      await tx(`UPDATE mew_rows SET cells = ? WHERE database_id = ? AND id = ?`, [JSON.stringify(parsed), db.id, row.id])
    }
    const ids = (await catalog.listColumns(tx, db.id)).map((candidate) => candidate.id)
    const before = beforeColumnId !== null && beforeColumnId !== ids[0] && ids.includes(beforeColumnId) ? beforeColumnId : null
    for (const [position, nextId] of moveId(ids, column.id, before).entries()) {
      await tx(`UPDATE mew_columns SET position = ? WHERE database_id = ? AND id = ?`, [position, db.id, nextId])
    }
  }, undefined, access.allowUnboundLegacy ?? true)
  return updated.columns
}

export async function deleteColumn(project: string, id: string, columnId: string, access: DatabaseAccessOptions = {}): Promise<void> {
  await withManagedChange(project, id, async (tx, db, columns) => {
    const col = columns.find((candidate) => candidate.id === columnId)
    if (!col) throw new DbObjectNotFoundError('컬럼을 찾을 수 없습니다')
    if (col.id === columns[0].id) throw new DbValidationError('대표열은 삭제할 수 없습니다')
    const raw = await tx<{ id: string; cells: string }>(
      `SELECT id, cells FROM mew_rows WHERE database_id = ?`,
      [db.id],
    )
    for (const row of raw.rows) {
      const parsed = parseCellsJson(row.cells)
      if (Object.hasOwn(parsed, columnId)) {
        delete parsed[columnId]
        await tx(
          `UPDATE mew_rows SET cells = ? WHERE database_id = ? AND id = ?`,
          [JSON.stringify(parsed), db.id, row.id],
        )
      }
    }
    await catalog.deleteColumnRow(tx, columnId)
  }, undefined, access.allowUnboundLegacy ?? true)
}

export async function renameDatabase(project: string, id: string, title: string, options: DatabaseAccessOptions = {}): Promise<DatabaseSummary> {
  await ensureCatalog(id, true)
  const allowUnboundLegacy = options.allowUnboundLegacy ?? true
  const db = await getDatabaseOrThrow(exec, project, id, allowUnboundLegacy)
  const clean = cleanTitle(title)
  await withTransaction((tx) => catalog.updateDatabaseTitle(tx, project, id, clean, allowUnboundLegacy))
  invalidateDatabaseViewCache(id)
  publishDbEvent(project, id, { type: 'title', title: clean })
  return { ...summary(db), title: clean }
}

export async function deleteDatabase(project: string, id: string, options: DatabaseAccessOptions = {}): Promise<void> {
  await ensureCatalog(id, true)
  const allowUnboundLegacy = options.allowUnboundLegacy ?? true
  await getDatabaseOrThrow(exec, project, id, allowUnboundLegacy)
  await withTransaction((tx) => catalog.deleteDatabaseRow(tx, project, id, allowUnboundLegacy))
  invalidateDatabaseViewCache(id)
}

export async function emptyDatabaseTrash(project: string, options: DatabaseAccessOptions = {}): Promise<{ deleted: number }> {
  await ensureCatalog()
  const allowUnboundLegacy = options.allowUnboundLegacy ?? true
  const deletedIds = await withTransaction((tx) => catalog.emptyTrashedDatabaseRows(tx, project, allowUnboundLegacy))
  for (const id of deletedIds) invalidateDatabaseViewCache(id)
  return { deleted: deletedIds.length }
}

async function getDatabaseOrThrow(q: Exec, project: string, id: string, allowUnboundLegacy = true): Promise<DatabaseRow> {
  const db = await catalog.getDatabaseRow(q, project, id, allowUnboundLegacy)
  if (!db) throw new DbObjectNotFoundError('데이터베이스를 찾을 수 없습니다')
  return db
}

async function withManagedChange<T>(
  project: string,
  id: string,
  operation: (tx: Exec, db: DatabaseRow, columns: ColumnRow[]) => Promise<T>,
  deletedRowId?: string,
  allowUnboundLegacy = true,
  restoredBodies?: ReadonlyMap<string, string>,
  verifyDocument?: () => Promise<ScopedDatabaseDocument>,
): Promise<{ value: T; view: DatabaseView; deletedPageBody?: string }> {
  await ensureCatalog(id, true)
  const events: DbEvent[] = []
  let value!: T
  let synced!: DatabaseView
  let schemaChanged = false
  let pageChanges: Awaited<ReturnType<typeof syncDatabasePages>> | undefined
  await withRowPageFileLock(project, async () => {
    try {
      await withTransaction(async (tx) => {
        const db = verifyDocument
          ? await catalog.getScopedDatabaseRow(tx, project, id, documentRoots(await verifyDocument()), false)
          : await getDatabaseOrThrow(tx, project, id, allowUnboundLegacy)
        if (!db || (verifyDocument && db.trashed_at)) {
          throw new DbObjectNotFoundError('Database is unavailable in this document')
        }
        if (db.kind !== 'managed') throw new DbReadOnlyError('참조(external) 데이터베이스는 편집할 수 없습니다')
        const columns = await ensurePrimary(tx, db)
        let session: ReturnType<typeof createRowPageSession> | undefined
        const getSession = () => (session ??= createRowPageSession(project))
        const hadPage = columns[0]?.type === 'page'
        if (hadPage) {
          const current = view(db, columns, await readManagedRows(tx, db.id, columns, true))
          const edits = await readPageEdits(project, current, tx, getSession())
          for (const edit of edits) {
            const saved = await setCell(tx, db, columns, edit.rowId, edit.columnId, edit.value)
            events.push({ type: 'row.update', rowId: edit.rowId, columnId: edit.columnId, value: saved })
          }
        }
        const beforeSchema = JSON.stringify(columns.map((column, index) => colDef(column, index === 0)))
        value = await operation(tx, db, columns)
        const afterColumns = await catalog.listColumns(tx, db.id)
        const afterDefs = afterColumns.map((column, index) => colDef(column, index === 0))
        schemaChanged = JSON.stringify(afterDefs) !== beforeSchema
        const hasPage = afterColumns[0]?.type === 'page'
        const hasPages = hadPage || hasPage
          || (await tx<{ found: number }>('SELECT 1 AS found FROM mew_row_pages WHERE database_id = ? LIMIT 1', [db.id])).rows.length > 0
        if (hasPages) {
          const rows = await readManagedRows(tx, db.id, afterColumns, true)
          synced = view(db, afterColumns, rows)
          pageChanges = await syncDatabasePages(project, synced, tx, deletedRowId, allowUnboundLegacy, getSession(), restoredBodies)
          synced = await decoratePageRows(project, synced, tx, getSession())
        } else {
          synced = view(db, afterColumns, [])
        }
      })
      pageChanges?.commit()
      if (pageChanges?.mutation) recordPageMutation(pageChanges.mutation)
    } catch (err) {
      pageChanges?.rollback()
      mapConstraintError(err)
    }
  })
  invalidateDatabaseViewCache(id)
  if (schemaChanged) publishDbEvent(project, id, { type: 'schema', columns: synced.columns })
  for (const event of events) publishDbEvent(project, id, event)
  return { value, view: synced, ...(pageChanges?.deletedBody !== undefined ? { deletedPageBody: pageChanges.deletedBody } : {}) }
}

async function setCell(
  tx: Exec,
  db: DatabaseRow,
  columns: ColumnRow[],
  rowId: string,
  columnId: string,
  value: unknown,
  check?: { expected: unknown },
): Promise<unknown> {
  const col = columns.find((candidate) => candidate.id === columnId)
  if (!col) throw new DbObjectNotFoundError('컬럼을 찾을 수 없습니다')
  const isPrimary = columns[0].id === columnId
  const coerced = coerceCellValue(col.type, value)
  if (isPrimary && (coerced === null || !String(coerced).trim())) {
    throw new DbValidationError('대표열 값은 비워 둘 수 없습니다')
  }

  const existing = await tx<RawManagedRow>(
    `SELECT id, pos, primary_value, cells FROM mew_rows WHERE database_id = ? AND id = ?`,
    [db.id, rowId],
  )
  if (!existing.rows.length) throw new DbObjectNotFoundError('행을 찾을 수 없습니다')

  const row = existing.rows[0]
  const parsed = parseCellsJson(row.cells)
  if (check && !isDeepStrictEqual(normalizeOut(col.type, isPrimary ? row.primary_value : parsed[col.id]), check.expected)) {
    throw new DbValidationError(`CONFLICT: reread row ${rowId}, column ${columnId} before retrying`)
  }
  parsed[col.id] = coerced
  const nextPrimary = isPrimary ? String(coerced) : row.primary_value

  await tx(
    `UPDATE mew_rows SET primary_value = ?, cells = ? WHERE database_id = ? AND id = ?`,
    [nextPrimary, JSON.stringify(parsed), db.id, rowId],
  )

  if (isSelection(col.type)) {
    const added = selectionValues(col.type, coerced).filter((option) => !(col.options ?? []).includes(option))
    if (added.length) {
      const next = [...(col.options ?? []), ...added]
      await catalog.updateColumnDefinition(tx, col.id, col.type, next)
      col.options = next
    }
  }
  return normalizeOut(col.type, coerced)
}

async function ensurePrimary(tx: Exec, db: DatabaseRow): Promise<ColumnRow[]> {
  const columns = await catalog.listColumns(tx, db.id)
  if (columns.length > 0) return columns
  const primary = await catalog.insertColumn(tx, {
    database_id: db.id,
    name: '제목',
    pg_name: newColumnName(),
    type: 'text',
    position: 0,
  })
  return [primary]
}

async function readManagedRows(q: Exec, dbId: string, columns: ColumnRow[], allRows = false, page?: RowWindow): Promise<RowData[]> {
  const limit = page ? ' LIMIT ? OFFSET ?' : allRows ? '' : ` LIMIT ${ROW_LIMIT}`
  const { rows } = await q<RawManagedRow>(
    `SELECT id, pos, primary_value, cells FROM mew_rows WHERE database_id = ? ORDER BY pos, id${limit}`,
    page ? [dbId, page.limit, page.offset] : [dbId],
  )
  return rows.map((row) => managedRowToRowData(columns, row))
}

async function readExternalRows(db: DatabaseRow, columns: ColumnRow[], allRows = false): Promise<RowData[]> {
  return readExternalRowsWith(execExternalPg, db, columns, allRows)
}

async function readExternalRowsWith(
  pgExec: <R extends Record<string, unknown>>(text: string, params?: unknown[]) => Promise<{ rows: R[] }>,
  db: DatabaseRow,
  columns: ColumnRow[],
  allRows = false,
  page?: RowWindow,
): Promise<RowData[]> {
  const selectCols = columns.map((c) => quoteVerifiedIdent(c.pg_name)).join(', ')
  const limit = page ? ' LIMIT $1 OFFSET $2' : allRows ? '' : ` LIMIT ${ROW_LIMIT}`
  const target = `${quoteVerifiedIdent(db.phys_schema)}.${quoteVerifiedIdent(db.phys_table)}`
  const { rows } = await pgExec<Record<string, unknown>>(`SELECT ${selectCols} FROM ${target}${limit}`, page ? [page.limit, page.offset] : [])
  return rows.map((r, i) => ({
    id: `ext-${i + (page?.offset ?? 0)}`,
    pos: i + (page?.offset ?? 0),
    cells: Object.fromEntries(columns.map((column) => [column.id, normalizeOut(column.type, r[column.pg_name])])),
  }))
}

export function coerceCellValue(type: ColumnType, value: unknown): unknown {
  if (value === null || value === undefined || value === '') return null
  switch (type) {
    case 'number': {
      if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') throw new DbValidationError('숫자가 아닙니다')
      const n = Number(value)
      if (!Number.isFinite(n)) throw new DbValidationError('유한한 숫자를 입력하세요')
      return n
    }
    case 'checkbox':
      if (value === true || value === 'true') return true
      if (value === false || value === 'false') return false
      throw new DbValidationError('체크박스 값은 true 또는 false여야 합니다')
    case 'date': {
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new DbValidationError('날짜는 YYYY-MM-DD 형식이어야 합니다')
      const date = new Date(`${value}T00:00:00.000Z`)
      if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new DbValidationError('올바르지 않은 날짜입니다')
      return value
    }
    case 'multi_select':
      return coerceOptions(value)
    default:
      if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') throw new DbValidationError('텍스트 값을 입력하세요')
      return type === 'text' ? String(value) : String(value).trim() || null
  }
}

export function convertColumnValue(from: ColumnType, to: ColumnType, value: unknown): unknown {
  if (from === to || value === null || value === undefined) return value
  if (from === 'multi_select') {
    const values = coerceOptions(value)
    if (values.length > 1) throw new DbValidationError('여러 선택값이 있는 열은 이 타입으로 바꿀 수 없습니다')
    value = values[0] ?? null
  }
  if (value === null) return null
  if (to === 'multi_select') return coerceOptions([String(value)])
  return coerceCellValue(to, value)
}

function normalizeOut(type: ColumnType, value: unknown): unknown {
  if (value === null || value === undefined) return null
  if (type === 'number') return typeof value === 'number' ? value : Number(value)
  if (type === 'checkbox') return Boolean(value)
  if (type === 'multi_select') return Array.isArray(value) ? value.map(String) : []
  return String(value)
}

function colDef(row: ColumnRow, primary = false): ColumnDef {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    ...(primary ? { primary: true } : {}),
    ...(isSelection(row.type) ? { options: row.options ?? [], optionColors: row.option_colors ?? {} } : {}),
  }
}

function view(db: DatabaseRow, columns: ColumnRow[], rows: RowData[]): DatabaseView {
  return {
    id: db.id,
    title: db.title,
    kind: db.kind,
    editable: db.kind === 'managed',
    columns: columns.map((column, index) => colDef(column, db.kind === 'managed' && index === 0)),
    rows,
    ownerPath: db.owner_path ?? null,
  }
}

function summary(db: DatabaseRow): DatabaseSummary {
  return { id: db.id, title: db.title, kind: db.kind, editable: db.kind === 'managed', trashedAt: db.trashed_at ?? null }
}

function isSelection(type: ColumnType): boolean {
  return type === 'select' || type === 'multi_select'
}

function selectionValues(type: ColumnType, value: unknown): string[] {
  if (!isSelection(type) || value === null || value === undefined) return []
  return type === 'multi_select' ? coerceOptions(value) : [String(value)]
}

function coerceOptions(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((option) => typeof option !== 'string' || !option.trim())) {
    throw new DbValidationError('선택 옵션은 비어 있지 않은 문자열 목록이어야 합니다')
  }
  return [...new Set(value.map((option: string) => option.trim()))]
}

function validateColumnName(name: string, columns: ColumnRow[], exceptId?: string): string {
  const cleaned = cleanName(name)
  if (columns.some((column) => column.id !== exceptId && column.name === cleaned)) throw new DbValidationError('열 이름은 중복될 수 없습니다')
  if (columns[0]?.id !== exceptId && RESERVED_FIELDS.has(cleaned)) throw new DbValidationError('문서 속성에서 사용하는 예약된 이름입니다')
  return cleaned
}

function validatePageFields(columns: ColumnRow[]): void {
  const names = columns.map((column) => column.name)
  if (new Set(names).size !== names.length) throw new DbValidationError('페이지로 바꾸기 전에 중복된 열 이름을 바꾸세요')
  if (columns.slice(1).some((column) => RESERVED_FIELDS.has(column.name))) throw new DbValidationError('문서 속성의 예약된 이름을 사용하는 열을 먼저 바꾸세요')
}

function uniqueTitle(base: string, used: Set<string>): string {
  let title = base
  let count = 2
  while (used.has(title)) title = `${base} (${count++})`
  return title
}

function isSqliteUniqueError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false
  const e = err as { errcode?: number; code?: string; message?: string }
  return e.errcode === 2067 || e.errcode === 1555 || e.code === '23505' || Boolean(e.message?.includes('UNIQUE constraint failed'))
}

function isSqliteRequiredError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false
  const e = err as { errcode?: number; code?: string; message?: string }
  return e.errcode === 275 || e.errcode === 1299 || e.code === '23502' || e.code === '23514'
    || Boolean(e.message?.includes('CHECK constraint failed'))
    || Boolean(e.message?.includes('NOT NULL constraint failed'))
}

function assertRowId(id: string): void {
  if (!UUID_RE.test(id)) throw new DbValidationError('올바르지 않은 행 ID입니다')
}

function cleanTitle(t: string | null | undefined): string {
  return (t ?? '').trim() || '제목 없음'
}

function cleanName(n: string | null | undefined): string {
  return (n ?? '').trim() || '열'
}
