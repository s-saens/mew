import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { isDbId } from '../../packages/editor/src/database/databaseMarkdown.ts'
import { currentWorkspaceRoot, notifyDatabaseCacheInvalidate } from './catalog.ts'
import { restoreSnapshot, serializeSnapshot } from './repositorySnapshot.ts'

export class DbValidationError extends Error {}

export class RepositoryConflict extends DbValidationError {
  constructor(id: string, cause?: unknown) {
    super(`DB 파일 충돌 또는 형식 오류입니다. .mew/databases/${id}.jsonl 파일을 확인한 뒤 다시 열어 주세요.`, { cause })
  }
}

export function installRepositorySync(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS mew_repository (
    id TEXT PRIMARY KEY, root TEXT NOT NULL, digest TEXT, dirty INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX IF NOT EXISTS mew_repository_pending ON mew_repository(root,dirty);
  `)
  if (process.env.MEW_DB_REPOSITORY !== '0') db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS track_managed AFTER INSERT ON mew_databases
    WHEN NEW.kind='managed' AND NEW.workspace_root IS NOT NULL
    BEGIN INSERT OR IGNORE INTO mew_repository(id,root) VALUES(NEW.id,NEW.workspace_root); END;`)
  for (const table of ['mew_databases', 'mew_rows', 'mew_columns', 'mew_row_pages', 'mew_database_references']) {
    for (const action of ['INSERT', 'UPDATE', 'DELETE']) {
      const key = (action === 'DELETE' ? 'OLD' : 'NEW') + (table === 'mew_databases' ? '.id' : '.database_id')
      db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS dirty_${table}_${action} AFTER ${action} ON ${table}
        BEGIN UPDATE mew_repository SET dirty=1 WHERE id=${key}; END;`)
    }
  }
}

function directory(root: string, create = false) {
  let dir = root
  for (const name of ['.mew', 'databases']) {
    dir = path.join(dir, name)
    if (create && !fs.existsSync(dir)) fs.mkdirSync(dir)
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false })
    if (stat && !stat.isDirectory()) throw new Error('Unsafe database directory')
  }
  return dir
}

const hash = (text: string) => createHash('sha256').update(text).digest('hex')
const cache = new Map<string, { stamp: string; digest: string }>()

function inspect(file: string, fresh = false) {
  const stat = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false })
  if (!stat) return { digest: null }
  if (!stat.isFile() || stat.nlink !== 1n) throw new Error('Unsafe database file')
  const stamp = [stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('/')
  const cached = cache.get(file)
  if (!fresh && cached?.stamp === stamp) return { digest: cached.digest }
  const text = fs.readFileSync(file, 'utf8')
  const digest = hash(text)
  if (cache.size >= 1024) cache.clear()
  cache.set(file, { stamp, digest })
  return { digest, text }
}

// Run inside the SQLite writer lock before view-cache lookup. A dirty entry is
// recovered by the commit hook, never replaced with the repository version.
export function reconcileRepository(db: DatabaseSync, target?: string, writing = false) {
  const root = currentWorkspaceRoot()
  const dir = directory(root)
  if (process.env.MEW_DB_EXPORT_EXISTING === root) {
    db.prepare(`INSERT OR IGNORE INTO mew_repository(id,root)
      SELECT id,workspace_root FROM mew_databases WHERE workspace_root=? AND kind='managed' AND trashed_at IS NULL`).run(root)
  }
  const ids = new Set<string>()
  if (target) {
    if (!isDbId(target)) return
    ids.add(target)
  } else {
    if (fs.existsSync(dir)) for (const name of fs.readdirSync(dir)) {
      if (name.endsWith('.jsonl') && isDbId(name.slice(0, -6))) ids.add(name.slice(0, -6))
    }
    for (const row of db.prepare('SELECT id FROM mew_repository WHERE root=?').all(root)) ids.add(String(row.id))
  }
  for (const id of ids) {
    try {
      if (!isDbId(id)) throw new RepositoryConflict(id)
      const state = db.prepare('SELECT root,digest,dirty FROM mew_repository WHERE id=?').get(id)
      if (state?.root === root && state.dirty) continue
      const file = path.join(dir, id + '.jsonl')
      const disk = inspect(file)
      if (state?.root !== root && disk.digest === null) continue
      if (state?.root === root && disk.digest === state.digest) continue
      if (!disk.digest || (state && state.root !== root) || (writing && state)
        || (!state && db.prepare('SELECT 1 FROM mew_databases WHERE id=?').get(id))) throw new RepositoryConflict(id)
      restoreSnapshot(db, root, id, disk.text ?? fs.readFileSync(file, 'utf8'))
      db.prepare('UPDATE mew_repository SET digest=?,dirty=0 WHERE id=? AND root=?').run(disk.digest, id, root)
      notifyDatabaseCacheInvalidate(id)
    } catch (error) {
      throw new RepositoryConflict(id, error)
    }
  }
}

function acknowledge(db: DatabaseSync, id: string, digest: string | null) {
  if (digest === null) db.prepare('DELETE FROM mew_repository WHERE id=?').run(id)
  else db.prepare('UPDATE mew_repository SET digest=?,dirty=0 WHERE id=?').run(digest, id)
}

// Preflight before COMMIT. The dirty bit survives a crash between COMMIT and
// rename, and matching content acknowledges a crash just after rename.
export function prepareRepositoryWrites(db: DatabaseSync) {
  const root = currentWorkspaceRoot()
  const pending = db.prepare('SELECT id,digest FROM mew_repository WHERE root=? AND dirty=1').all(root)
  const writes: Array<() => void> = []
  for (const row of pending) {
    const id = String(row.id)
    if (!isDbId(id)) throw new RepositoryConflict(id)
    const file = path.join(directory(root, true), id + '.jsonl')
    const text = serializeSnapshot(db, id, root)
    const next = text === null ? null : hash(text)
    const disk = inspect(file, true).digest
    if (disk === next) {
      acknowledge(db, id, next)
      continue
    }
    if (disk !== row.digest) throw new RepositoryConflict(id)
    writes.push(() => {
      const tmp = file + '.' + randomUUID() + '.tmp'
      try {
        directory(root)
        if (text !== null) fs.writeFileSync(tmp, text, { flag: 'wx', mode: 0o600, flush: true })
        if (inspect(file, true).digest !== disk) throw new RepositoryConflict(id)
        if (text === null) fs.unlinkSync(file)
        else fs.renameSync(tmp, file)
        acknowledge(db, id, next)
      } finally {
        fs.rmSync(tmp, { force: true })
      }
    })
  }
  return () => { for (const write of writes) write() }
}
