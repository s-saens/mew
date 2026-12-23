import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { DATA_DIR } from './dataDir.ts'
import { createProjectPathResolver, projectRoot, resolveProjectPath, workspacePaths } from './paths.ts'
import { createPathVisibility, DOWNLOAD_EXTENSIONS, isPathVisible, MEDIA_EXTENSIONS } from './tree.ts'
import { subscribeFileCatalog, type CatalogUpdate } from './fileCatalog.ts'
import { measure, measureSync } from './perfMarks.ts'
import { workload } from './workload-profile.ts'
import {
  closeRustSearchIndexer,
  rustIndexFiles,
  rustRemovePrefix,
  rustSearchIndexerAvailable,
  type RustIndexStats,
} from './search-indexer-rust.ts'

const profile = workload?.index

export type SearchIndexState = 'ready' | 'building' | 'stale' | 'disabled'

type ProjectState = {
  state: SearchIndexState
  build: Promise<void> | null
  queue: Promise<void>
  dirty: Map<string, symbol>
}

const SCHEMA_VERSION = 2
const states = new Map<string, ProjectState>()
const databases = new Map<string, DatabaseSync>()
let generation = 0

function enabled(): boolean {
  return process.env.MEW_SEARCH_INDEX_ENABLED !== '0'
}

function projectScope(project: string): string {
  return crypto.createHash('sha256').update(project).digest('hex')
}

function projectState(project: string): ProjectState {
  const key = projectRoot(project)
  let state = states.get(key)
  if (!state) {
    state = { state: enabled() ? 'building' : 'disabled', build: null, queue: Promise.resolve(), dirty: new Map() }
    states.set(key, state)
  }
  return state
}

function dbPath(): string {
  const hash = crypto.createHash('sha256').update(workspacePaths.root).digest('hex').slice(0, 20)
  return path.join(DATA_DIR, 'search', hash, 'catalog.sqlite')
}

export function searchIndexDatabasePath(): string {
  return dbPath()
}

function initializeDatabase(file: string): DatabaseSync {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(file)
  try {
    try { fs.chmodSync(file, 0o600) } catch { /* chmod가 없는 플랫폼은 상위 0700 디렉터리에 의존한다 */ }
    db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS search_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS search_files (
        id INTEGER PRIMARY KEY,
        project TEXT NOT NULL,
        path TEXT NOT NULL,
        mtime_ms REAL NOT NULL,
        size INTEGER NOT NULL,
        UNIQUE(project, path)
      );
      CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
        body,
        scope,
        tokenize='trigram'
      );
    `)
    const version = db.prepare("SELECT value FROM search_meta WHERE key='schema_version'").get() as { value?: string } | undefined
    if (version && Number(version.value) !== SCHEMA_VERSION) {
      db.exec('DROP TABLE IF EXISTS search_files; DROP TABLE IF EXISTS search_fts;')
      db.exec(`
        CREATE TABLE search_files (
          id INTEGER PRIMARY KEY,
          project TEXT NOT NULL,
          path TEXT NOT NULL,
          mtime_ms REAL NOT NULL,
          size INTEGER NOT NULL,
          UNIQUE(project, path)
        );
        CREATE VIRTUAL TABLE search_fts USING fts5(body, scope, tokenize='trigram');
      `)
    }
    db.prepare("INSERT OR REPLACE INTO search_meta(key, value) VALUES ('schema_version', ?)").run(String(SCHEMA_VERSION))
    return db
  } catch (error) {
    try { db.close() } catch { /* 이미 닫힘 */ }
    throw error
  }
}

function discardDatabase(file: string) {
  try { databases.get(file)?.close() } catch { /* damaged handle */ }
  databases.delete(file)
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.rmSync(`${file}${suffix}`, { force: true }) } catch { /* 파생 캐시는 다음 재구축에서 다시 시도 */ }
  }
}

function openDatabase(): DatabaseSync {
  const file = dbPath()
  const existing = databases.get(file)
  if (existing) return existing
  let database: DatabaseSync
  try {
    database = initializeDatabase(file)
  } catch {
    discardDatabase(file)
    database = initializeDatabase(file)
  }
  databases.set(file, database)
  return database
}

function removePrefix(db: DatabaseSync, project: string, prefix: string) {
  // LIKE 와일드카드를 쓰지 않는다. `prefix/` 이상 `prefix0` 미만 범위가 정확히 그 하위 경로이며,
  // UNIQUE(project, path) 인덱스를 타므로 `%`·`_`가 든 파일명도 안전하고 전체 표를 훑지 않는다.
  const started = profile ? performance.now() : 0
  const lower = `${prefix}/`
  const upper = `${prefix}0`
  const rows = db.prepare(`
    SELECT id FROM search_files
    WHERE project=? AND (path=? OR (path>=? AND path<?))
  `).all(project, prefix, lower, upper) as Array<{ id: number }>
  const removeFts = db.prepare('DELETE FROM search_fts WHERE rowid=?')
  const removeFile = db.prepare('DELETE FROM search_files WHERE id=?')
  db.exec('BEGIN IMMEDIATE')
  try {
    for (const row of rows) { removeFts.run(row.id); removeFile.run(row.id) }
    db.exec('COMMIT')
    if (profile) {
      profile.removed += rows.length
      profile.writeMs += performance.now() - started
    }
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

type PreparedIndexChange =
  | { kind: 'remove'; path: string }
  | { kind: 'upsert'; path: string; mtimeMs: number; size: number; content: string }

async function prepareIndexChange(
  project: string,
  relPath: string,
  indexGeneration: number,
  batch?: { root: string; lookup: StatementSync },
  visible = isPathVisible(project, relPath, { type: 'file' }),
): Promise<PreparedIndexChange | null> {
  if (indexGeneration !== generation) return null
  if (!visible) {
    return { kind: 'remove', path: relPath }
  }
  const ext = path.extname(relPath).toLowerCase()
  if (MEDIA_EXTENSIONS.has(ext) || DOWNLOAD_EXTENSIONS.has(ext)) {
    return { kind: 'remove', path: relPath }
  }
  try {
    const absolutePath = resolveProjectPath(project, relPath)
    const checking = profile ? performance.now() : 0
    const stat = await fs.promises.stat(absolutePath)
    if (profile) profile.statMs += performance.now() - checking
    if (indexGeneration !== generation) return null
    if (!stat.isFile()) return { kind: 'remove', path: relPath }
    const querying = profile ? performance.now() : 0
    const existing = (batch?.lookup ?? openDatabase().prepare(FILE_METADATA)).get(project, relPath) as { mtime_ms: number; size: number } | undefined
    if (profile) profile.lookupMs += performance.now() - querying
    if (existing && existing.mtime_ms === stat.mtimeMs && existing.size === stat.size) return null
    // Recheck the server-data boundary after yielding to stat.
    const file = batch ? resolveProjectPath(project, relPath) : absolutePath
    if (batch && fs.realpathSync.native(file) !== path.resolve(batch.root, relPath)) {
      return { kind: 'remove', path: relPath }
    }
    const started = profile ? performance.now() : 0
    const content = await fs.promises.readFile(file, 'utf8')
    if (profile) { profile.reads++; profile.readMs += performance.now() - started }
    if (indexGeneration !== generation) return null
    if (content.includes('\u0000')) return { kind: 'remove', path: relPath }
    return { kind: 'upsert', path: relPath, mtimeMs: stat.mtimeMs, size: stat.size, content }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && indexGeneration === generation) {
      return { kind: 'remove', path: relPath }
    }
    throw error
  }
}

function applyIndexChanges(db: DatabaseSync, project: string, changes: PreparedIndexChange[]) {
  if (!changes.length) return
  const started = profile ? performance.now() : 0
  let added = 0, changed = 0, removed = 0
  const scope = projectScope(project)
  const select = db.prepare('SELECT id FROM search_files WHERE project=? AND path=?')
  const removeFts = db.prepare('DELETE FROM search_fts WHERE rowid=?')
  const removeFile = db.prepare('DELETE FROM search_files WHERE id=?')
  const updateFile = db.prepare('UPDATE search_files SET mtime_ms=?, size=? WHERE id=?')
  const insertFile = db.prepare('INSERT INTO search_files(project, path, mtime_ms, size) VALUES (?, ?, ?, ?)')
  const insertFts = db.prepare('INSERT INTO search_fts(rowid, body, scope) VALUES (?, ?, ?)')
  db.exec('BEGIN IMMEDIATE')
  try {
    for (const change of changes) {
      const existing = select.get(project, change.path) as { id: number } | undefined
      if (change.kind === 'remove') {
        if (existing) { removeFts.run(existing.id); removeFile.run(existing.id); removed++ }
        continue
      }
      let id = existing?.id
      if (id) {
        removeFts.run(id)
        updateFile.run(change.mtimeMs, change.size, id)
        changed++
      } else {
        added++
        id = Number(insertFile.run(project, change.path, change.mtimeMs, change.size).lastInsertRowid)
      }
      insertFts.run(id, change.content, scope)
    }
    db.exec('COMMIT')
    if (profile) {
      profile.added += added
      profile.changed += changed
      profile.removed += removed
      profile.writeMs += performance.now() - started
    }
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

const FILE_METADATA = 'SELECT mtime_ms, size FROM search_files WHERE project=? AND path=?'

function recordRustStats(stats?: RustIndexStats) {
  if (!profile || !stats) return
  profile.reads += stats.reads
  profile.added += stats.added
  profile.changed += stats.changed
  profile.removed += stats.removed
  profile.statMs += stats.statMs
  profile.readMs += stats.readMs
  profile.writeMs += stats.writeMs
}

async function splitAuthorizedPathsAsync(
  project: string,
  paths: string[],
  indexGeneration: number,
): Promise<{ allowed: string[]; removed: string[] } | null> {
  const allowed: string[] = []
  const removed: string[] = []
  const chunkSize = 32
  for (let offset = 0; offset < paths.length; offset += chunkSize) {
    if (indexGeneration !== generation) return null
    const visible = createPathVisibility(project)
    const resolvePath = createProjectPathResolver(project)
    const end = Math.min(paths.length, offset + chunkSize)
    for (let i = offset; i < end; i++) {
      const relPath = paths[i]
      if (!visible(relPath, 'file')) {
        removed.push(relPath)
        continue
      }
      const ext = path.extname(relPath).toLowerCase()
      if (MEDIA_EXTENSIONS.has(ext) || DOWNLOAD_EXTENSIONS.has(ext)) {
        removed.push(relPath)
        continue
      }
      try {
        resolvePath(relPath)
        allowed.push(relPath)
      } catch {
        removed.push(relPath)
      }
    }
    if (end < paths.length) await new Promise<void>((resolve) => setImmediate(resolve))
  }
  return { allowed, removed }
}

async function indexPaths(
  project: string,
  paths: string[],
  indexGeneration: number,
  onProcessed?: (relPath: string) => void,
  removeMissing = false,
): Promise<void> {
  if (rustSearchIndexerAvailable()) {
    const split = await splitAuthorizedPathsAsync(project, paths, indexGeneration)
    if (!split || indexGeneration !== generation) return
    const { allowed, removed } = split
    const stats = await rustIndexFiles({
      dbPath: dbPath(),
      project,
      scope: projectScope(project),
      projectRoot: fs.realpathSync.native(projectRoot(project)),
      paths: allowed,
      removeMissing,
      removedPaths: removed,
    })
    if (indexGeneration !== generation) return
    recordRustStats(stats)
    if (onProcessed) for (const relPath of paths) onProcessed(relPath)
    return
  }
  const batchSize = 128
  const parallel = process.env.MEW_SEARCH_PARALLEL_INDEX === '1'
  for (let offset = 0; offset < paths.length; offset += batchSize) {
    if (indexGeneration !== generation) return
    const source = paths.slice(offset, offset + batchSize)
    const changes: PreparedIndexChange[] = []
    if (parallel) {
      const batch = { root: fs.realpathSync.native(projectRoot(project)), lookup: openDatabase().prepare(FILE_METADATA) }
      const width = 4
      for (let start = 0; start < source.length; start += width) {
        // Visibility preparation lives only for the synchronous dispatch of this group.
        const visible = createPathVisibility(project)
        const group = await Promise.all(source.slice(start, start + width).map(file =>
          prepareIndexChange(project, file, indexGeneration, batch, visible(file, 'file'))))
        if (indexGeneration !== generation) return
        for (const change of group) if (change) changes.push(change)
      }
    } else {
      for (const file of source) {
        const change = await prepareIndexChange(project, file, indexGeneration)
        if (indexGeneration !== generation) return
        if (change) changes.push(change)
      }
    }
    applyIndexChanges(openDatabase(), project, changes)
    if (onProcessed) for (const relPath of source) onProcessed(relPath)
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
}

async function rebuild(project: string, paths: string[], buildGeneration: number): Promise<void> {
  const state = projectState(project)
  state.state = 'building'
  const prior = new Map(state.dirty)
  try {
    await measure('search-index.rebuild', { files: paths.length }, async () => {
      if (buildGeneration !== generation) return
      if (rustSearchIndexerAvailable()) {
        await indexPaths(project, paths, buildGeneration, undefined, true)
        return
      }
      const db = openDatabase()
      const visible = createPathVisibility(project)
      const wanted = new Set(paths.filter(file => visible(file, 'file')))
      const stored = db.prepare('SELECT path FROM search_files WHERE project=?').all(project) as Array<{ path: string }>
      applyIndexChanges(db, project, stored
        .filter((row) => !wanted.has(row.path))
        .map((row) => ({ kind: 'remove', path: row.path })))
      await indexPaths(project, paths, buildGeneration)
    })
    if (buildGeneration !== generation) return
    // Notifications that arrived before a catalog existed may not have a queued job.
    await indexPaths(project, [...prior.keys()], buildGeneration, file => {
      if (state.dirty.get(file) === prior.get(file)) state.dirty.delete(file)
    })
    if (buildGeneration !== generation) return
    state.state = 'ready'
  } catch (error) {
    if (buildGeneration === generation) {
      state.state = 'stale'
      console.error('[mew] exact search index rebuild failed; scanner fallback remains active:', error)
    }
  } finally {
    if (buildGeneration === generation) state.build = null
  }
}

export function ensureSearchIndex(project: string, paths: string[]): SearchIndexState {
  if (!enabled()) return 'disabled'
  const state = projectState(project)
  if (!state.build && state.state !== 'ready') state.build = rebuild(project, paths, generation)
  return state.state
}

function enqueue(state: ProjectState, run: () => void | Promise<void>) {
  const queued = profile ? performance.now() : 0
  state.queue = state.queue.then(async () => {
    // Keep deletions and edits behind any in-flight rebuild, including its last batch.
    if (state.build) await state.build
    if (profile) { profile.queued++; profile.queueMs += performance.now() - queued }
    return run()
  })
}

function queueIndex(project: string, paths: string[]) {
  if (!enabled() || paths.length === 0) return
  const state = projectState(project)
  const queueGeneration = generation
  const revision = Symbol()
  for (const relPath of paths) state.dirty.set(relPath, revision)
  enqueue(state, async () => {
    if (queueGeneration !== generation || state.state !== 'ready') return
    try {
      await indexPaths(project, paths, queueGeneration, file => {
        if (state.dirty.get(file) === revision) state.dirty.delete(file)
      })
    } catch (error) {
      if (queueGeneration !== generation) return
      state.state = 'stale'
      console.error('[mew] exact search index update failed:', error)
    }
  })
}

function onCatalogUpdate(update: CatalogUpdate) {
  if (!enabled()) return
  const state = projectState(update.project)
  if (update.version === 1 && update.parents.includes('') && update.changedPaths.length > 0 && state.state !== 'ready' && !state.build) {
    state.build = rebuild(update.project, update.changedPaths, generation)
    return
  }
  if (update.removedPaths.length) {
    const queueGeneration = generation
    enqueue(state, async () => {
      if (queueGeneration !== generation) return
      if (rustSearchIndexerAvailable()) {
        const stats = await rustRemovePrefix(dbPath(), update.project, update.removedPaths)
        recordRustStats(stats)
        return
      }
      const db = openDatabase()
      for (const removed of update.removedPaths) removePrefix(db, update.project, removed)
    })
  }
  queueIndex(update.project, update.changedPaths)
}

subscribeFileCatalog(onCatalogUpdate)

function quoteFts(input: string): string {
  return `"${input.replaceAll('"', '""')}"`
}

export function exactSearchCandidates(project: string, query: string, allowedPaths?: ReadonlySet<string>): {
  state: SearchIndexState
  paths: string[] | null
  dirtyPaths: string[]
} {
  if (!enabled()) return { state: 'disabled', paths: null, dirtyPaths: [] }
  const state = projectState(project)
  if (Array.from(query).length < 3 || state.state !== 'ready') {
    return { state: enabled() ? state.state : 'disabled', paths: null, dirtyPaths: [...state.dirty.keys()] }
  }
  const started = profile ? performance.now() : 0
  try {
    const rows = measureSync('search-index.query', {}, () => {
      const selected: string[] = []
      const match = `body : ${quoteFts(query)} AND scope : ${quoteFts(projectScope(project))}`
      // Intersect project and body postings before metadata lookups. CROSS JOIN keeps
      // FTS as the outer loop instead of rerunning MATCH once per project file.
      const iterator = openDatabase().prepare(`
        SELECT f.path AS path
        FROM search_fts s
        CROSS JOIN search_files f ON f.id = s.rowid
        WHERE search_fts MATCH ? AND f.project = ?
      `).iterate(match, project) as Iterable<{ path: string }>
      // scanner 자체의 4천 파일 상한보다 하나 더 모아 truncated 여부를 보존한다. scope 필터는
      // LIMIT 뒤가 아니라 여기서 먼저 적용해야 다른 scope의 대량 매치가 선택 scope를 밀어내지 않는다.
      for (const row of iterator) {
        if (allowedPaths && !allowedPaths.has(row.path)) continue
        selected.push(row.path)
        if (selected.length > 4_000) break
      }
      return selected
    })
    return { state: 'ready', paths: rows, dirtyPaths: [...state.dirty.keys()] }
  } catch (error) {
    state.state = 'stale'
    console.error('[mew] exact search index query failed; scanner fallback remains active:', error)
    return { state: 'stale', paths: null, dirtyPaths: [...state.dirty.keys()] }
  } finally {
    if (profile) { profile.queries++; profile.queryMs += performance.now() - started }
  }
}

export async function waitForSearchIndex(project: string): Promise<SearchIndexState> {
  const state = projectState(project)
  await state.build
  await state.queue
  return state.state
}

export function resetSearchIndex(): void {
  generation += 1
  states.clear()
  for (const database of databases.values()) database.close()
  databases.clear()
  closeRustSearchIndexer()
}
