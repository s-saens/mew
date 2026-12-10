// One-time read-only automatic migration of existing Mew /db data from PostgreSQL to SQLite.
import { createHash } from 'node:crypto'
import pgpkg from 'pg'
import { quoteIdent } from './identifiers.ts'
import { exec, isExternalPgConfigured, withTransaction } from './pool.ts'

const { Client: PgClient } = pgpkg

const DEFAULT_ROW_TITLE = '제목 없음'

interface PgDatabaseRow {
  id: string
  project: string
  title: string
  kind: 'managed' | 'external'
  phys_schema: string
  phys_table: string
  created_at: Date | string
  created_by: string | null
  owner_path: string | null
  workspace_root: string | null
  file_root: string | null
}

interface PgColumnRow {
  id: string
  database_id: string
  name: string
  pg_name: string
  type: string
  options: unknown
  option_colors: unknown
  position: number
  created_at: Date | string
}

interface PgRowPageRow {
  database_id: string
  row_id: string
  path: string
  baseline: unknown
}

interface PgReferenceRow {
  database_id: string
  project: string
  path: string
  line: number
  occurrence: number
  workspace_root: string | null
}

function uniqueTitle(base: string, used: Set<string>): string {
  let title = base
  let count = 2
  while (used.has(title)) title = `${base} (${count++})`
  return title
}

/** Deduplicate and fill empty/null primary column values while preserving existing valid titles. */
export function dedupePrimaryValues(values: readonly (string | null | undefined)[]): string[] {
  const validTitles = new Set<string>()
  for (const raw of values) {
    const trimmed = typeof raw === 'string' ? raw.trim() : ''
    if (trimmed) validTitles.add(trimmed)
  }
  const seen = new Set<string>()
  return values.map((raw) => {
    const trimmed = typeof raw === 'string' ? raw.trim() : ''
    let next: string
    if (trimmed && !seen.has(trimmed)) {
      next = trimmed
    } else {
      const used = new Set([...validTitles, ...seen])
      next = uniqueTitle(trimmed || DEFAULT_ROW_TITLE, used)
    }
    seen.add(next)
    return next
  })
}

function normalizePgCell(type: string, value: unknown): unknown {
  if (value === null || value === undefined) return null
  if (type === 'number') {
    const n = typeof value === 'number' ? value : Number(value)
    return Number.isFinite(n) ? n : null
  }
  if (type === 'checkbox') return Boolean(value)
  if (type === 'multi_select') return Array.isArray(value) ? value.map(String) : []
  if (type === 'date' && value instanceof Date) return value.toISOString().slice(0, 10)
  return String(value)
}

function toIsoString(val: Date | string | null | undefined): string {
  if (val instanceof Date) return val.toISOString()
  if (typeof val === 'string' && val) return val
  return new Date().toISOString()
}

function migrationMetaKey(url: string): string {
  const hash = createHash('sha256').update(url).digest('hex').slice(0, 16)
  return `pg_migrated:${hash}`
}

export async function migrateFromPostgresIfNeeded(): Promise<{ migrated: number; skipped: boolean }> {
  if (process.env.MEW_SQLITE_SKIP_PG_MIGRATION === '1') return { migrated: 0, skipped: true }
  if (!isExternalPgConfigured()) return { migrated: 0, skipped: true }

  const url = process.env.DATABASE_URL!
  const metaKey = migrationMetaKey(url)
  const existing = await exec<{ value: string }>('SELECT value FROM mew_meta WHERE key = ?', [metaKey])
  if (existing.rows.length > 0) return { migrated: 0, skipped: true }

  const client = new PgClient({ connectionString: url, connectionTimeoutMillis: 3000 })
  try {
    await client.connect()
  } catch (err) {
    console.warn('[mew] Skipping PostgreSQL→SQLite migration (PostgreSQL unreachable):', (err as Error).message)
    return { migrated: 0, skipped: true }
  }

  try {
    const reg = await client.query<{ name: string | null }>("SELECT to_regclass('mew.databases') AS name")
    if (!reg.rows[0]?.name) {
      await exec('INSERT OR REPLACE INTO mew_meta (key, value) VALUES (?, ?)', [
        metaKey,
        JSON.stringify({ at: new Date().toISOString(), count: 0 }),
      ])
      return { migrated: 0, skipped: false }
    }

    const dbsRes = await client.query<PgDatabaseRow>(
      `SELECT id, project, title, kind, phys_schema, phys_table, created_at, created_by, owner_path, workspace_root, file_root
       FROM mew.databases`,
    )
    const colsRes = await client.query<PgColumnRow>(
      `SELECT id, database_id, name, pg_name, type, options, option_colors, position, created_at
       FROM mew.columns ORDER BY database_id, position, created_at`,
    )
    const rpReg = await client.query<{ name: string | null }>("SELECT to_regclass('mew.row_pages') AS name")
    const rowPagesRes = rpReg.rows[0]?.name
      ? await client.query<PgRowPageRow>('SELECT database_id, row_id, path, baseline FROM mew.row_pages')
      : { rows: [] as PgRowPageRow[] }
    const refReg = await client.query<{ name: string | null }>("SELECT to_regclass('mew.database_references') AS name")
    const refsRes = refReg.rows[0]?.name
      ? await client.query<PgReferenceRow>(
          'SELECT database_id, project, path, line, occurrence, workspace_root FROM mew.database_references',
        )
      : { rows: [] as PgReferenceRow[] }

    const colsByDb = new Map<string, PgColumnRow[]>()
    for (const col of colsRes.rows) {
      const list = colsByDb.get(col.database_id)
      if (list) list.push(col)
      else colsByDb.set(col.database_id, [col])
    }

    // Pre-fetch physical rows for each managed database before opening the SQLite write transaction.
    const rowsByDb = new Map<string, Array<{ id: string; pos: number; primary_value: string; cells: string }>>()
    for (const db of dbsRes.rows) {
      if (db.kind !== 'managed') continue
      const columns = colsByDb.get(db.id) ?? []
      const tableRef = `${quoteIdent(db.phys_schema)}.${quoteIdent(db.phys_table)}`
      const tblReg = await client.query<{ name: string | null }>('SELECT to_regclass($1) AS name', [tableRef])
      if (!tblReg.rows[0]?.name) continue

      const selectCols = ['id', 'pos', ...columns.map((c) => quoteIdent(c.pg_name))].join(', ')
      const rawRows = (await client.query<Record<string, unknown>>(
        `SELECT ${selectCols} FROM ${tableRef} ORDER BY pos, id`,
      )).rows

      const primaryCol = columns[0]
      const primaryValues = dedupePrimaryValues(
        rawRows.map((row) => (primaryCol ? (row[primaryCol.pg_name] == null ? null : String(row[primaryCol.pg_name])) : null)),
      )

      const prepared = rawRows.map((row, idx) => {
        const primaryValue = primaryValues[idx]
        const cells: Record<string, unknown> = {}
        for (let ci = 0; ci < columns.length; ci++) {
          const col = columns[ci]
          cells[col.id] = ci === 0 ? primaryValue : normalizePgCell(col.type, row[col.pg_name])
        }
        return {
          id: String(row.id),
          pos: Number(row.pos ?? idx),
          primary_value: primaryValue,
          cells: JSON.stringify(cells),
        }
      })
      rowsByDb.set(db.id, prepared)
    }

    await withTransaction(async (tx) => {
      for (const db of dbsRes.rows) {
        await tx(
          `INSERT OR IGNORE INTO mew_databases
             (id, project, title, kind, phys_schema, phys_table, created_at, created_by, owner_path, workspace_root, file_root)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            db.id,
            db.project,
            db.title,
            db.kind,
            db.phys_schema,
            db.phys_table,
            toIsoString(db.created_at),
            db.created_by,
            db.owner_path,
            db.workspace_root,
            db.file_root,
          ],
        )
      }
      for (const col of colsRes.rows) {
        const options = Array.isArray(col.options) ? col.options : []
        const optionColors = col.option_colors && typeof col.option_colors === 'object' ? col.option_colors : {}
        await tx(
          `INSERT OR IGNORE INTO mew_columns
             (id, database_id, name, pg_name, type, options, option_colors, position, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            col.id,
            col.database_id,
            col.name,
            col.pg_name,
            col.type,
            JSON.stringify(options),
            JSON.stringify(optionColors),
            Number(col.position),
            toIsoString(col.created_at),
          ],
        )
      }
      for (const [dbId, rows] of rowsByDb) {
        for (const row of rows) {
          await tx(
            `INSERT OR IGNORE INTO mew_rows (database_id, id, pos, primary_value, cells)
             VALUES (?, ?, ?, ?, ?)`,
            [dbId, row.id, row.pos, row.primary_value, row.cells],
          )
        }
      }
      for (const rp of rowPagesRes.rows) {
        const baseline = typeof rp.baseline === 'string' ? rp.baseline : JSON.stringify(rp.baseline ?? {})
        await tx(
          `INSERT OR IGNORE INTO mew_row_pages (database_id, row_id, path, baseline)
           VALUES (?, ?, ?, ?)`,
          [rp.database_id, rp.row_id, rp.path, baseline],
        )
      }
      for (const ref of refsRes.rows) {
        await tx(
          `INSERT OR IGNORE INTO mew_database_references (database_id, project, path, line, occurrence, workspace_root)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [ref.database_id, ref.project, ref.path, Number(ref.line), Number(ref.occurrence), ref.workspace_root],
        )
      }
      await tx(
        'INSERT OR REPLACE INTO mew_meta (key, value) VALUES (?, ?)',
        [metaKey, JSON.stringify({ at: new Date().toISOString(), count: dbsRes.rows.length })],
      )
    })

    if (dbsRes.rows.length > 0) {
      console.log(`[mew] Migrated ${dbsRes.rows.length} database(s) from PostgreSQL to SQLite`)
    }
    return { migrated: dbsRes.rows.length, skipped: false }
  } catch (err) {
    console.warn('[mew] PostgreSQL→SQLite migration error:', (err as Error).message)
    return { migrated: 0, skipped: true }
  } finally {
    await client.end().catch(() => {})
  }
}
