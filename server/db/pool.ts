// SQLite (node:sqlite) primary storage engine for Mew /db + optional Postgres pool for external read-only tables & one-time migration.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite'
import type { Pool, PoolClient, QueryResult as PgQueryResult, QueryResultRow } from 'pg'
import { workspaceContext } from '../paths.ts'

// pg is loaded on first external use: most installations never touch Postgres (docs: process-memory).
let pgModule: typeof import('pg') | null = null
export function pg(): typeof import('pg') {
  if (!pgModule) {
    pgModule = createRequire(import.meta.url)('pg') as typeof import('pg')
    // DATE (OID 1082) in external Postgres is kept as raw 'YYYY-MM-DD' string to avoid TZ day-shift.
    pgModule.types.setTypeParser(1082, (v) => v)
  }
  return pgModule
}

export class DbNotConfiguredError extends Error {}

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[]
  rowCount: number
}

export type Exec = <T extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  params?: unknown[],
) => Promise<QueryResult<T>>

const SQLITE_FILENAME = 'mew-db.sqlite'

function defaultDataDir(): string {
  const xdg = process.env.XDG_DATA_HOME
  if (xdg) return path.join(xdg, 'mew')
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'mew')
  return path.join(os.homedir(), '.local', 'share', 'mew')
}

export function getSqlitePath(): string {
  if (process.env.MEW_SQLITE_PATH) return process.env.MEW_SQLITE_PATH
  const dataDir = process.env.MEW_DATA_DIR ?? defaultDataDir()
  return path.join(dataDir, SQLITE_FILENAME)
}

export function sqliteFileExists(): boolean {
  const dbPath = getSqlitePath()
  if (dbPath === ':memory:') return writerDb !== null && currentSqlitePath === ':memory:'
  return fs.existsSync(dbPath)
}

// Built-in node:sqlite is always configured unless explicitly disabled via MEW_DB_DISABLED=1.
export function isDbConfigured(): boolean {
  return process.env.MEW_DB_DISABLED !== '1'
}

export function isExternalPgConfigured(): boolean {
  return typeof process.env.DATABASE_URL === 'string' && process.env.DATABASE_URL.length > 0
}

// ── SQLite connection & prepared statement cache ──────────────────────────────

let writerDb: DatabaseSync | null = null
let readerDb: DatabaseSync | null = null
let currentSqlitePath: string | null = null
let stmtCaches = new WeakMap<DatabaseSync, Map<string, StatementSync>>()

let txChain: Promise<void> = Promise.resolve()
let txInFlight = false

const MAX_CACHED_STATEMENTS = 256

function prepareCached(db: DatabaseSync, sql: string): StatementSync {
  let cache = stmtCaches.get(db)
  if (!cache) {
    cache = new Map()
    stmtCaches.set(db, cache)
  }
  let stmt = cache.get(sql)
  if (!stmt) {
    if (cache.size >= MAX_CACHED_STATEMENTS) cache.clear()
    stmt = db.prepare(sql)
    cache.set(sql, stmt)
  }
  return stmt
}

function bindParams(params: unknown[]): SQLInputValue[] {
  const bound = new Array<SQLInputValue>(params.length)
  for (let i = 0; i < params.length; i++) {
    const v = params[i]
    if (v === undefined || v === null) bound[i] = null
    else if (typeof v === 'boolean') bound[i] = v ? 1 : 0
    else if (typeof v === 'string' || typeof v === 'number' || typeof v === 'bigint' || ArrayBuffer.isView(v)) {
      bound[i] = v as SQLInputValue
    } else {
      bound[i] = JSON.stringify(v)
    }
  }
  return bound
}

function isReadSql(sql: string): boolean {
  const trimmed = sql.trimStart()
  return /^(?:SELECT|PRAGMA|VALUES)\b/i.test(trimmed) || (/^WITH\b/i.test(trimmed) && !/\b(?:INSERT|UPDATE|DELETE)\b/i.test(trimmed))
}

function returnsRows(sql: string): boolean {
  const trimmed = sql.trimStart()
  return /^(?:SELECT|WITH|PRAGMA|VALUES)\b/i.test(trimmed) || /\bRETURNING\b/i.test(trimmed)
}

function runOnSqlite<T extends Record<string, unknown>>(db: DatabaseSync, sql: string, params: unknown[] = []): QueryResult<T> {
  const stmt = prepareCached(db, sql)
  const bound = params.length ? bindParams(params) : []
  if (returnsRows(sql)) {
    const raw = stmt.all(...bound) as Record<string, unknown>[]
    const rows = raw.map((row) => Object.assign({}, row) as T)
    return { rows, rowCount: rows.length }
  }
  const info = stmt.run(...bound)
  return { rows: [], rowCount: Number(info.changes ?? 0) }
}

function closeSqliteHandles(): void {
  if (readerDb) {
    try { readerDb.close() } catch { /* ignore */ }
    readerDb = null
  }
  if (writerDb) {
    try { writerDb.close() } catch { /* ignore */ }
    writerDb = null
  }
  currentSqlitePath = null
  stmtCaches = new WeakMap()
}

export function getSqlite(): DatabaseSync {
  const targetPath = getSqlitePath()
  if (writerDb && currentSqlitePath === targetPath) return writerDb
  if (writerDb && currentSqlitePath !== targetPath) {
    for (const listener of poolCloseListeners) listener()
    closeSqliteHandles()
  }
  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true })
  }
  const db = new DatabaseSync(targetPath)
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA temp_store = MEMORY;
    PRAGMA cache_size = -16000;
  `)
  writerDb = db
  currentSqlitePath = targetPath
  return db
}

function getReaderSqlite(): DatabaseSync {
  const targetPath = getSqlitePath()
  if (targetPath === ':memory:') return getSqlite()
  if (readerDb && currentSqlitePath === targetPath) return readerDb
  // Ensure writerDb initialized the file and WAL mode at least once.
  getSqlite()
  const db = new DatabaseSync(targetPath, { readOnly: true })
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA temp_store = MEMORY;')
  readerDb = db
  return db
}

function acquireWriteMutex(): Promise<() => void> {
  let release!: () => void
  const next = new Promise<void>((resolve) => { release = resolve })
  const prev = txChain
  txChain = prev.then(() => next)
  return prev.then(() => release)
}

/** Execute a SQL statement against the built-in SQLite database. */
export const exec: Exec = async <T extends Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<QueryResult<T>> => {
  if (isReadSql(text)) {
    // If an async write transaction is open on writerDb, use the read-only handle so we never read uncommitted rows.
    const db = txInFlight ? getReaderSqlite() : getSqlite()
    return runOnSqlite<T>(db, text, params)
  }
  if (!txInFlight) {
    return runOnSqlite<T>(getSqlite(), text, params)
  }
  const release = await acquireWriteMutex()
  try {
    return runOnSqlite<T>(getSqlite(), text, params)
  } finally {
    release()
  }
}

/** Synchronous DDL/script execution on the writer SQLite handle (used for schema init). */
export function execRawSqlite(sql: string): void {
  getSqlite().exec(sql)
}

let prepareWrites: ((db: DatabaseSync) => () => void) | undefined
export function setTransactionPublisher(prepare: typeof prepareWrites) {
  prepareWrites = prepare
}

/** BEGIN IMMEDIATE / COMMIT / ROLLBACK transaction serialized across async callbacks. */
export async function withTransaction<T>(fn: (tx: Exec) => Promise<T>): Promise<T> {
  const release = await acquireWriteMutex()
  const db = getSqlite()
  const txExec: Exec = async <R extends Record<string, unknown>>(text: string, params: unknown[] = []) =>
    runOnSqlite<R>(db, text, params)
  txInFlight = true
  try {
    db.exec('BEGIN IMMEDIATE')
    const result = await fn(txExec)
    const publish = prepareWrites?.(db)
    db.exec('COMMIT')
    // A failed publication is retried from durable SQLite state. Do not report
    // a rollback to page editors after the underlying transaction committed.
    try { publish?.() } catch (error) { console.error('[mew] database snapshot pending', error) }
    return result
  } catch (err) {
    try { db.exec('ROLLBACK') } catch { /* ignore if not in transaction */ }
    throw err
  } finally {
    txInFlight = false
    release()
  }
}

/**
 * A scoped snapshot may read existing SQLite data in a read-only transaction,
 * without ever creating the database file, running migrations, or synchronizing files.
 */
export async function withScopedSnapshot<T>(fn: (tx: Exec) => Promise<T>): Promise<T> {
  if (!workspaceContext.getStore()?.explicit) throw new Error('A scoped database snapshot requires an explicit workspace')
  const targetPath = getSqlitePath()
  if (targetPath === ':memory:') {
    const db = writerDb ?? new DatabaseSync(':memory:')
    const owned = writerDb === null
    const roExec: Exec = async <R extends Record<string, unknown>>(text: string, params: unknown[] = []) =>
      runOnSqlite<R>(db, text, params)
    try {
      return await fn(roExec)
    } finally {
      if (owned) db.close()
    }
  }
  if (!fs.existsSync(targetPath)) {
    const empty = new DatabaseSync(':memory:', { readOnly: true })
    const roExec: Exec = async <R extends Record<string, unknown>>(text: string, params: unknown[] = []) =>
      runOnSqlite<R>(empty, text, params)
    try {
      return await fn(roExec)
    } finally {
      empty.close()
    }
  }
  const ro = new DatabaseSync(targetPath, { readOnly: true })
  const roExec: Exec = async <R extends Record<string, unknown>>(text: string, params: unknown[] = []) =>
    runOnSqlite<R>(ro, text, params)
  try {
    ro.exec('PRAGMA busy_timeout = 5000; BEGIN DEFERRED;')
    const result = await fn(roExec)
    ro.exec('COMMIT')
    return result
  } catch (err) {
    try { ro.exec('ROLLBACK') } catch { /* ignore */ }
    throw err
  } finally {
    ro.close()
  }
}

// ── Optional external Postgres pool (only for kind='external' read-only tables) ──

let pgPool: Pool | null = null
let pgPoolUrl: string | null = null

export function getPool(): Pool {
  const url = process.env.DATABASE_URL
  if (!url) {
    throw new DbNotConfiguredError(
      '외부 Postgres 연결에 필요한 DATABASE_URL이 설정되지 않았습니다.',
    )
  }
  if (pgPool && pgPoolUrl !== url) {
    const stale = pgPool
    pgPool = null
    pgPoolUrl = null
    void stale.end().catch(() => {})
  }
  if (!pgPool) {
    pgPool = new (pg().Pool)({ connectionString: url, max: 5 })
    pgPoolUrl = url
  }
  return pgPool
}

export const execExternalPg = <T extends QueryResultRow = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<PgQueryResult<T>> => getPool().query<T>(text, params)

export async function withExternalPgSnapshot<T>(
  fn: (tx: <R extends QueryResultRow = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<PgQueryResult<R>>) => Promise<T>,
): Promise<T> {
  const client: PoolClient = await getPool().connect()
  const tx = <R extends QueryResultRow = Record<string, unknown>>(text: string, params: unknown[] = []) =>
    client.query<R>(text, params)
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const result = await fn(tx)
    await client.query('COMMIT')
    return result
  } catch (err) {
    try { await client.query('ROLLBACK') } catch { /* ignore */ }
    throw err
  } finally {
    client.release()
  }
}

const poolCloseListeners = new Set<() => void>()

export function onPoolClose(listener: () => void): void {
  poolCloseListeners.add(listener)
}

export async function closePool(): Promise<void> {
  for (const listener of poolCloseListeners) listener()
  closeSqliteHandles()
  if (pgPool) {
    const closing = pgPool
    pgPool = null
    pgPoolUrl = null
    await closing.end()
  }
}
