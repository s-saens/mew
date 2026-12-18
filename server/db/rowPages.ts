import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { isDeepStrictEqual } from 'node:util'
import { isMap, isNode, isSeq, parseDocument, type Document } from 'yaml'
import { isDeniedSegment, projectRoot, resolveProjectPath } from '../paths.ts'
import { catalogParentOf, noteFileContentChanged, refreshFileCatalogParent } from '../fileCatalog.ts'
import { DocumentPages, DocumentPageError } from '../document-pages.ts'
import { ConflictError } from '../documents.ts'
import type { DatabaseView } from './databaseService.ts'
import type { Exec } from './pool.ts'
import { currentWorkspaceRoot } from './catalog.ts'
import { saveDocumentDatabaseReferences } from './documentReferenceIntegration.ts'
import { documentPageTarget, representativeName, remapPagePath, rewritePageLinks, type DocumentPageMove, type DocumentPageMutation } from '../../shared/document-pages.ts'

type Baseline = { columns: Array<{ id: string; name: string; type: string }>; cells: Record<string, unknown>; pathTitle?: string }
type PageRecord = { row_id: string; path: string; baseline: Baseline }
export type PageEdit = { rowId: string; columnId: string; value: unknown }
export class RowPageError extends Error { status: number; constructor(message: string, status = 400) { super(message); this.status = status } }

type SyncedFileEntry = {
  content: string
  dbId: string
  rowId: string
  baseline: Baseline
  schemaSig: string
  ownerPath: string | null
}

const SYNCED_FILE_CACHE_MAX = 4000
const syncedFileCache = new Map<string, SyncedFileEntry>()

function setSyncedFileCache(file: string, entry: SyncedFileEntry): void {
  if (syncedFileCache.size >= SYNCED_FILE_CACHE_MAX && !syncedFileCache.has(file)) {
    const oldest = syncedFileCache.keys().next().value
    if (oldest !== undefined) syncedFileCache.delete(oldest)
  }
  syncedFileCache.set(file, entry)
}

function viewSchemaSig(view: DatabaseView): string {
  return JSON.stringify(view.columns.map(col => [col.id, col.name, col.type, col.options ?? null, col.optionColors ?? null]))
}

function buildBaseline(view: DatabaseView, row: DatabaseView['rows'][number], pathTitle: unknown): Baseline {
  return {
    columns: view.columns.map(({ id, name, type }) => ({ id, name, type })),
    cells: row.cells,
    pathTitle: String(pathTitle ?? row.cells[view.columns[0].id]),
  }
}

export interface RowPageSession {
  project: string
  rawRoot: string
  realRoot: string
  verifiedDirs: Set<string>
  files: Map<string, string | null>
  parsed: Map<string, ReturnType<typeof frontmatter>>
  records?: PageRecord[]
  rowPaths?: Map<string, string>
}

export function createRowPageSession(project: string): RowPageSession {
  const rawRoot = projectRoot(project)
  const realRoot = fs.realpathSync(rawRoot)
  return {
    project,
    rawRoot,
    realRoot,
    verifiedDirs: new Set([realRoot]),
    files: new Map(),
    parsed: new Map(),
  }
}

export function hasActiveRowPageDraft(): boolean {
  return drafts.getStore() !== undefined
}

const drafts = new AsyncLocalStorage<Map<string, { content: string; expected?: string }>>()
const pendingFileChanges = new Map<string, Promise<unknown>>()

/** A managed DB change can rewrite or roll back several files in the same project. */
export async function withRowPageFileLock<T>(project: string, operation: () => T | Promise<T>): Promise<T> {
  let root: string
  try { root = fs.realpathSync(projectRoot(project)) } catch { root = `project:${project}` }
  const previous = pendingFileChanges.get(root) ?? Promise.resolve()
  const pending = previous.catch(() => {}).then(operation)
  pendingFileChanges.set(root, pending)
  try { return await pending }
  finally { if (pendingFileChanges.get(root) === pending) pendingFileChanges.delete(root) }
}

export function withRowPageDraft<T>(project: string, relative: string, content: string, run: () => Promise<T>, expected?: string): Promise<T> {
  return drafts.run(new Map([[resolveProjectPath(project, relative), { content, expected }]]), run)
}

/** Background refreshes cannot deliver path mutations to the initiating browser. */
export function withDeferredRowPageMoves<T>(run: () => Promise<T>): Promise<T> {
  return drafts.run(drafts.getStore() ?? new Map(), run)
}

function absolute(project: string, relative: string, session?: RowPageSession): string {
  if (!relative || relative.includes('\\') || path.posix.isAbsolute(relative) || relative.split('/').some(part => part === '..' || part === 'archives')) {
    throw new RowPageError('데이터베이스 페이지 경로를 사용할 수 없습니다')
  }
  const resolved = resolveProjectPath(project, relative)
  const root = session?.realRoot ?? fs.realpathSync(projectRoot(project))
  if (session) {
    const dir = path.dirname(resolved)
    const lstat = fs.lstatSync(resolved, { throwIfNoEntry: false })
    if (lstat && lstat.isFile()) {
      if (session.verifiedDirs.has(dir)) return resolved
      const realDir = fs.realpathSync(dir)
      if (realDir === root || realDir.startsWith(root + path.sep)) {
        if (realDir === dir) session.verifiedDirs.add(dir)
        return resolved
      }
      throw new RowPageError('프로젝트 밖의 페이지에는 연결할 수 없습니다')
    }
  }
  let ancestor = resolved
  while (!fs.existsSync(ancestor)) ancestor = path.dirname(ancestor)
  const real = fs.realpathSync(ancestor)
  if (real !== root && !real.startsWith(root + path.sep)) throw new RowPageError('프로젝트 밖의 페이지에는 연결할 수 없습니다')
  return resolved
}

function read(project: string, relative: string, session?: RowPageSession): string | null {
  const file = absolute(project, relative, session)
  const draft = drafts.getStore()?.get(file)
  if (draft !== undefined) return draft.content
  if (session?.files.has(relative)) return session.files.get(relative)!
  let content: string | null
  try { content = fs.readFileSync(file, 'utf8') }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') content = null
    else throw error
  }
  session?.files.set(relative, content)
  return content
}

function parseFrontmatterCached(relative: string, content: string | null, session?: RowPageSession): ReturnType<typeof frontmatter> {
  if (content === null || !session) return frontmatter(content)
  const cached = session.parsed.get(relative)
  if (cached) return cached
  const parsed = frontmatter(content)
  session.parsed.set(relative, parsed)
  return parsed
}

function invalidateSessionPath(session: RowPageSession | undefined, relative: string): void {
  session?.files.delete(relative)
  session?.parsed.delete(relative)
}

function frontmatter(content: string | null): { doc: Document; body: string; header: string } {
  if (content === null) return { doc: parseDocument(''), body: '\n', header: '' }
  const match = /^(?:\uFEFF)?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content)
  if (!match) throw new RowPageError('연결된 페이지의 프론트매터가 필요합니다')
  const doc = parseDocument(match[1])
  if (doc.errors.length || !doc.toJS() || Array.isArray(doc.toJS()) || typeof doc.toJS() !== 'object') {
    throw new RowPageError('페이지 프론트매터를 올바른 YAML 필드로 입력하세요')
  }
  if (isMap(doc.contents)) doc.contents.flow = false
  return { doc, body: content.slice(match[0].length), header: match[0] }
}

function boundPage(content: string): ReturnType<typeof frontmatter> | null {
  try {
    const parsed = frontmatter(content)
    return typeof parsed.doc.get('_mew_database') === 'string' ? parsed : null
  } catch { return null }
}

export function hasDatabasePageBinding(content: string): boolean {
  return boundPage(content) !== null
}

function field(column: { id: string; name: string }, primary: string): string { return column.id === primary ? 'title' : column.name }
function assertBinding(doc: Document, dbId: string, rowId?: string): void {
  if (doc.get('_mew_database') !== dbId || (rowId !== undefined && doc.get('_mew_row') !== rowId)) {
    throw new RowPageError('페이지의 데이터베이스 연결 정보가 일치하지 않습니다')
  }
}
async function records(q: Exec, dbId: string): Promise<PageRecord[]> {
  const { rows } = await q<{ row_id: string; path: string; baseline: Baseline | string }>(
    'SELECT row_id, path, baseline FROM mew_row_pages WHERE database_id = ?',
    [dbId],
  )
  return rows.map((row) => ({
    row_id: row.row_id,
    path: row.path,
    baseline: typeof row.baseline === 'string'
      ? (JSON.parse(row.baseline || '{}') as Baseline)
      : row.baseline,
  }))
}

// Rebind moved pages only when the recorded file is missing. Never follow symlinks
// or adopt a copy whose original still exists.
function movedPage(project: string, dbId: string, rowId: string): string | null {
  const matches: string[] = [], root = projectRoot(project)
  const visit = (directory: string) => {
    for (const entry of fs.readdirSync(path.join(root, directory), { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'archives' || isDeniedSegment(entry.name)) continue
      const relative = path.posix.join(directory, entry.name)
      if (entry.isDirectory()) visit(relative)
      else if (entry.isFile() && /\.md$/i.test(entry.name)) {
        const content = fs.readFileSync(path.join(root, relative), 'utf8')
        if (!content.includes(dbId) || !content.includes(rowId)) continue
        try {
          const { doc } = frontmatter(content)
          if (doc.get('_mew_database') === dbId && doc.get('_mew_row') === rowId) matches.push(relative)
        } catch { /* Unrelated invalid Markdown cannot take over a row binding. */ }
      }
    }
  }
  visit('')
  if (matches.length > 1) throw new RowPageError('같은 행에 연결된 페이지가 여러 개입니다. 연결 정보를 확인하세요')
  return matches[0] ?? null
}

/** Only fields changed since the last successful synchronization become DB edits. */
export async function readPageEdits(project: string, view: DatabaseView, q: Exec, session?: RowPageSession): Promise<PageEdit[]> {
  if (view.kind !== 'managed' || view.columns[0]?.type !== 'page') return []
  const edits: PageEdit[] = []
  const rowIds = new Set(view.rows.map(row => row.id))
  const loaded = session?.records ?? await records(q, view.id)
  if (session) session.records = loaded
  const draftMap = drafts.getStore()
  for (const record of loaded) {
    if (!rowIds.has(record.row_id)) continue
    let content = read(project, record.path, session)
    if (content === null) {
      const recovered = movedPage(project, view.id, record.row_id)
      if (recovered) {
        record.path = recovered
        await q('UPDATE mew_row_pages SET path = ? WHERE database_id = ? AND row_id = ?', [recovered, view.id, record.row_id])
        content = read(project, recovered, session)
      }
    }
    if (content === null) continue
    const file = absolute(project, record.path, session)
    const draft = draftMap?.get(file)
    if (!draft) {
      const cached = syncedFileCache.get(file)
      if (cached && cached.content === content && cached.dbId === view.id && cached.rowId === record.row_id
        && isDeepStrictEqual(cached.baseline, record.baseline)) {
        continue
      }
    }
    const { doc } = parseFrontmatterCached(record.path, content, session)
    assertBinding(doc, view.id, record.row_id)
    const values = doc.toJS() as Record<string, unknown>
    const expected = draft?.expected === undefined ? null : frontmatter(draft.expected).doc.toJS() as Record<string, unknown>
    const oldColumns = new Map((record.baseline.columns ?? []).map(c => [c.id, c]))
    for (const column of view.columns) {
      const oldColumn = oldColumns.get(column.id)
      if (!oldColumn) continue
      const key = field(oldColumn, view.columns[0].id)
      const raw = Object.hasOwn(values, key) ? values[key] : null
      const value = column.type === 'checkbox' && (raw === 'true' || raw === 'false') ? raw === 'true' : raw
      if (expected && isDeepStrictEqual(value, expected[key] ?? null)) continue
      if (expected && !isDeepStrictEqual(expected[key] ?? null, record.baseline.cells?.[column.id] ?? null)
        && !isDeepStrictEqual(value, record.baseline.cells?.[column.id] ?? null)) {
        throw new RowPageError('다른 곳에서 변경한 필드입니다. 페이지를 다시 연 뒤 저장하세요')
      }
      if (!isDeepStrictEqual(value, record.baseline.cells?.[column.id] ?? null)) edits.push({ rowId: record.row_id, columnId: column.id, value })
    }
  }
  return edits
}

function markdownFiles(project: string, directory = ''): string[] {
  const files: string[] = []
  for (const entry of fs.readdirSync(path.join(projectRoot(project), directory), { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'archives' || isDeniedSegment(entry.name)) continue
    const relative = path.posix.join(directory, entry.name)
    if (entry.isDirectory()) files.push(...markdownFiles(project, relative))
    else if (entry.isFile() && /\.md$/i.test(entry.name)) files.push(relative)
  }
  return files
}

export function rowPageName(title: string): string {
  let name = Array.from(title.trim()).map(char => char.charCodeAt(0) < 32 ? ' ' : char).join('').replace(/\.md$/i, '').replace(/[<>:"/\\|?*]/g, ' ').replace(/\s+/g, ' ').replace(/[. ]+$/, '')
  while (Buffer.byteLength(name) > 180) name = [...name].slice(0, -1).join('')
  if (!name) name = '페이지'
  if (/^[._]/.test(name) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) || name === 'archives' || isDeniedSegment(name) || /^MOC$/i.test(name)) name = `페이지 ${name}`
  return name
}

async function remapBindings(q: Exec, project: string, moves: DocumentPageMove[], allowUnboundLegacy = true): Promise<void> {
  const root = currentWorkspaceRoot()
  const allowFlag = allowUnboundLegacy ? 1 : 0
  const databases = await q<{ id: string; owner_path: string }>(
    `SELECT id, owner_path FROM mew_databases
      WHERE project = ? AND owner_path IS NOT NULL
        AND (workspace_root = ? OR (? = 1 AND workspace_root IS NULL))`,
    [project, root, allowFlag],
  )
  for (const database of databases.rows) {
    const next = remapPagePath(database.owner_path, moves)
    if (next !== database.owner_path) await q('UPDATE mew_databases SET owner_path = ? WHERE id = ?', [next, database.id])
  }
  const pages = await q<{ database_id: string; row_id: string; path: string }>(
    `SELECT p.database_id, p.row_id, p.path FROM mew_row_pages p
      JOIN mew_databases d ON d.id = p.database_id
     WHERE d.project = ?
       AND (d.workspace_root = ? OR (? = 1 AND d.workspace_root IS NULL))`,
    [project, root, allowFlag],
  )
  for (const page of pages.rows) {
    const next = remapPagePath(page.path, moves)
    if (next !== page.path) await q('UPDATE mew_row_pages SET path = ? WHERE database_id = ? AND row_id = ?', [next, page.database_id, page.row_id])
  }
}

function combinedMutation(path: string, changes: DocumentPageMutation[]): DocumentPageMutation | undefined {
  if (!changes.length) return undefined
  const moves: DocumentPageMove[] = []
  for (const change of changes) {
    const inverse = moves.map(move => ({ ...move, from: move.to, to: move.from }))
    for (const move of moves) move.to = remapPagePath(move.to, change.moves)
    for (const move of change.moves) {
      const from = remapPagePath(move.from, inverse)
      const previous = moves.find(candidate => candidate.from === from)
      if (previous) previous.to = move.to
      else moves.push({ ...move, from })
    }
  }
  return { path, moves, changed: [...new Set(changes.flatMap(change => change.changed))] }
}

function removeBoundRowPage(project: string, dbId: string, rowId: string, relative: string) {
  const file = absolute(project, relative)
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!stat) return
  const root = fs.realpathSync(projectRoot(project))
  if (!stat.isFile() || fs.realpathSync(file) !== path.resolve(root, relative)) {
    throw new RowPageError('연결된 문서의 실제 파일 경로를 확인하세요')
  }
  const content = fs.readFileSync(file)
  assertBinding(frontmatter(content.toString('utf8')).doc, dbId, rowId)
  fs.unlinkSync(file)
  return {
    body: frontmatter(content.toString('utf8')).body,
    rollback: () => fs.writeFileSync(file, content, { flag: 'wx', mode: stat.mode }),
    async commit() {
      await saveDocumentDatabaseReferences(project, relative, '', content.toString('utf8'))
      await refreshFileCatalogParent(project, catalogParentOf(relative))
    },
  }
}

/** File writes participate in the caller's DB transaction through explicit undo/commit. */
export async function syncDatabasePages(
  project: string,
  view: DatabaseView,
  q: Exec,
  deletedRowId?: string,
  allowUnboundLegacy = true,
  session?: RowPageSession,
  restoredBodies?: ReadonlyMap<string, string>,
): Promise<{ rollback(): void; commit(): Promise<void>; mutation?: DocumentPageMutation; deletedBody?: string }> {
  const pending = new Map<string, string>(), before = new Map<string, string | null>(), madeDirs: string[] = []
  const moves: DocumentPageMove[] = [], removals = new Set<string>()
  const renames: DocumentPageMutation[] = [], renameUndos: Array<() => void> = []
  const cacheUpdates: Array<{ relative: string; entry: SyncedFileEntry }> = []
  const previous = view.kind === 'managed' ? (session?.records ?? await records(q, view.id)) : []
  if (session && view.kind === 'managed') session.records = previous
  const previousByRow = new Map(previous.map(record => [record.row_id, record]))
  const rowIds = new Set(view.rows.map(row => row.id))
  const primary = view.columns[0]
  const deletedPage = primary?.type === 'page' && deletedRowId ? previousByRow.get(deletedRowId) : undefined
  const draftMap = drafts.getStore()
  let deletion: ReturnType<typeof removeBoundRowPage>
  const rollback = () => {
    deletion?.rollback()
    for (const [relative, original] of [...before].reverse()) {
      const file = absolute(project, relative)
      syncedFileCache.delete(file)
      if (original === null) fs.rmSync(file, { force: true })
      else fs.writeFileSync(file, original, 'utf8')
    }
    for (const directory of madeDirs.reverse()) { try { fs.rmdirSync(directory) } catch { /* Existing content is preserved. */ } }
    for (const undo of [...renameUndos].reverse()) undo()
  }
  const commit = async () => {
    for (const relative of removals) {
      const file = absolute(project, relative, session)
      syncedFileCache.delete(file)
      let directory = path.dirname(file)
      while (directory !== (session?.rawRoot ?? projectRoot(project))) {
        try { fs.rmdirSync(directory) } catch { break }
        directory = path.dirname(directory)
      }
    }
    for (const change of renames) {
      for (const rel of change.changed) {
        try { syncedFileCache.delete(absolute(project, rel, session)) } catch { /* Ignore invalid path. */ }
      }
    }
    for (const { relative, entry } of cacheUpdates) {
      try { setSyncedFileCache(absolute(project, relative, session), entry) } catch { /* Ignore invalid path. */ }
    }
    for (const relative of new Set([...pending.keys(), ...removals, ...renames.flatMap(change => change.changed)])) noteFileContentChanged(project, relative)
    await deletion?.commit()
  }
  if (view.kind !== 'managed') return { rollback, commit }
  try {
    const staleRowIds: string[] = []
    for (const record of previous) {
      if (!rowIds.has(record.row_id)) staleRowIds.push(record.row_id)
    }
    if (staleRowIds.length) {
      const placeholders = staleRowIds.map(() => '?').join(', ')
      await q(`DELETE FROM mew_row_pages WHERE database_id = ? AND row_id IN (${placeholders})`, [view.id, ...staleRowIds])
    }
    if (primary?.type === 'page') {
      const rowPaths = new Map<string, string>()
      if (!draftMap) for (const row of view.rows) {
        const record = previousByRow.get(row.id)
        const title = String(row.cells[primary.id])
        const pathTitle = record?.baseline.pathTitle ?? record?.baseline.cells?.[primary.id]
        if (!record || pathTitle === undefined || pathTitle === title || record.path.includes(`데이터베이스/${view.id}/`)) continue
        const content = read(project, record.path, session)
        if (content === null) continue
        assertBinding(parseFrontmatterCached(record.path, content, session).doc, view.id, row.id)
        const target = documentPageTarget(record.path), directory = target !== record.path
        if (!target) throw new RowPageError('프로젝트의 대표 문서는 행 제목으로 바꿀 수 없습니다')
        const parent = path.posix.dirname(target), name = rowPageName(title)
        let nextName = name, index = 1
        while (true) {
          const next = path.posix.join(parent, nextName + (directory ? '' : '.md'))
          const counterpart = directory ? `${next}.md` : next.slice(0, -3)
          if ((next === target || !fs.existsSync(absolute(project, next, session))) && !fs.existsSync(absolute(project, counterpart, session))) break
          nextName = `${name} ${++index}`
        }
        const pages = new DocumentPages(session?.rawRoot ?? projectRoot(project))
        const change = pages.rename(record.path, nextName, undo => renameUndos.push(undo))
        if (!change.moves.length) continue
        renames.push(change)
        for (const rel of change.changed) invalidateSessionPath(session, rel)
        for (const page of previous) page.path = remapPagePath(page.path, change.moves)
        if (view.ownerPath) view.ownerPath = remapPagePath(view.ownerPath, change.moves)
      }
      const renamed = combinedMutation(view.ownerPath ?? '', renames)
      if (renamed) await remapBindings(q, project, renamed.moves, allowUnboundLegacy)
      let ownerPath = view.ownerPath
      if (!ownerPath || read(project, ownerPath, session) === null) {
        const matches = markdownFiles(project).filter(relative => read(project, relative, session)?.includes(`data-mew-db="${view.id}"`))
        if (matches.length > 1 || ownerPath && !matches.length) throw new RowPageError('데이터베이스를 포함한 원본 문서를 확인하세요')
        ownerPath = matches[0] ?? null
      }
      let directory = ownerPath ? documentPageTarget(ownerPath) : ''
      if (ownerPath && directory === ownerPath && !draftMap) {
        directory = ownerPath.replace(/\.md$/i, '')
        if (!/\.md$/i.test(ownerPath) || fs.existsSync(absolute(project, directory, session))) throw new RowPageError('하위 페이지 폴더 이름이 기존 파일과 겹칩니다')
        const representative = `${directory}/${representativeName(directory)}`
        moves.push({ from: ownerPath, to: representative })
        pending.set(representative, read(project, ownerPath, session)!)
        removals.add(ownerPath)
        ownerPath = representative
      }
      const ownerChanged = ownerPath !== view.ownerPath
      if (ownerChanged) {
        await q('UPDATE mew_databases SET owner_path = ? WHERE id = ?', [ownerPath, view.id])
        view.ownerPath = ownerPath
      }
      const legacyRepresentative = [
        ...previous.map(record => `${path.posix.dirname(record.path)}/_${view.id}.md`),
        path.posix.join('데이터베이스', view.id, `_${view.id}.md`),
        path.posix.join(ownerPath ? path.posix.dirname(ownerPath) : '', '데이터베이스', view.id, `_${view.id}.md`),
      ]
      const schemaSig = viewSchemaSig(view)
      const currentKeys = new Set(view.columns.map(col => field(col, primary.id)))
      const columnMeta = view.columns.map(column => {
        const key = field(column, primary.id)
        const type = column.type === 'multi_select' ? 'multi-select' : column.type === 'checkbox' ? 'text' : column.type
        const settingsJson = column.id === primary.id
          ? ''
          : JSON.stringify({ type, ...(column.options ? { options: column.options, optionColors: column.optionColors ?? {} } : {}) })
        return { column, key, settingsJson }
      })
      const upsertRowIds: string[] = []
      const upsertPaths: string[] = []
      const upsertBaselines: string[] = []
      const canFastSkip = !renames.length && !moves.length && !ownerChanged
      for (const row of view.rows) {
        const record = previousByRow.get(row.id)
        let relative = record?.path ?? ''
        let content = relative ? read(project, relative, session) : null
        if (record && content === null) {
          const recovered = movedPage(project, view.id, row.id)
          if (recovered) { relative = recovered; content = read(project, relative, session) }
        }
        const oldPath = relative
        const legacy = relative.endsWith(`/데이터베이스/${view.id}/${row.id}.md`) || relative === `데이터베이스/${view.id}/${row.id}.md`
        const pathTitle = draftMap && record ? record.baseline.pathTitle ?? record.baseline.cells?.[primary.id] : row.cells[primary.id]
        const baseline = buildBaseline(view, row, pathTitle)
        // Fast skip: untouched row whose live disk bytes match the last synced content & schema & baseline.
        if (canFastSkip && record && relative && !legacy && content !== null) {
          const file = absolute(project, relative, session)
          if (!draftMap?.has(file)) {
            const cached = syncedFileCache.get(file)
            if (cached && cached.content === content && cached.dbId === view.id && cached.rowId === row.id
              && cached.schemaSig === schemaSig && cached.ownerPath === (ownerPath ?? null)
              && isDeepStrictEqual(cached.baseline, baseline)
              && isDeepStrictEqual(record.baseline, baseline) && record.path === relative) {
              rowPaths.set(row.id, relative)
              continue
            }
          }
        }
        // Keep a manually selected directory; title changes are handled above.
        if (!relative || legacy && !draftMap) {
          const name = rowPageName(String(row.cells[primary.id]))
          let index = 1
          do {
            relative = path.posix.join(directory, `${name}${index === 1 ? '' : ` ${index}`}.md`)
            index++
          } while (pending.has(relative) || fs.existsSync(absolute(project, relative, session)) || fs.existsSync(absolute(project, relative.slice(0, -3), session)))
          if (oldPath && oldPath !== relative) { moves.push({ from: oldPath, to: relative }); removals.add(oldPath) }
        }
        rowPaths.set(row.id, relative)
        const parsed = parseFrontmatterCached(relative, content, session), doc = parsed.doc
        // Undo of a row deletion brings back the page body that the deletion removed.
        const body = content === null ? restoredBodies?.get(row.id) ?? parsed.body : parsed.body
        if (content !== null) assertBinding(doc, view.id, row.id)
        for (const old of record?.baseline.columns ?? []) {
          const key = field(old, primary.id)
          if (!currentKeys.has(key)) doc.delete(key)
        }
        for (const { column, key, settingsJson } of columnMeta) {
          const priorNode = doc.get(key, true)
          const valueNode = doc.createNode(row.cells[column.id] ?? null)
          if (isNode(priorNode)) { valueNode.comment = priorNode.comment; valueNode.commentBefore = priorNode.commentBefore }
          doc.set(key, valueNode)
          if (column.id !== primary.id) {
            const node = doc.get(key, true)
            if (isNode(node)) {
              if (isSeq(node)) node.flow = true
              const comments = node.comment?.split('\n').filter(line => !line.trimStart().startsWith('mew:field ')).join('\n')
              node.comment = `${comments ? comments + '\n' : ''} mew:field ${settingsJson}`
            }
          }
        }
        doc.set('_mew_database', view.id)
        doc.set('_mew_row', row.id)
        if (ownerPath) doc.set('상위파일', path.posix.relative(path.posix.dirname(relative), ownerPath))
        else doc.delete('상위파일')
        const rendered = `---\n${doc.toString()}---\n${body}`
        pending.set(relative, rendered)
        cacheUpdates.push({
          relative,
          entry: { content: rendered, dbId: view.id, rowId: row.id, baseline, schemaSig, ownerPath: ownerPath ?? null },
        })
        if (!record || record.path !== relative || !isDeepStrictEqual(record.baseline, baseline)) {
          upsertRowIds.push(row.id)
          upsertPaths.push(relative)
          upsertBaselines.push(JSON.stringify(baseline))
        }
      }
      for (let i = 0; i < upsertRowIds.length; i++) {
        await q(
          `INSERT INTO mew_row_pages (database_id, row_id, path, baseline) VALUES (?, ?, ?, ?)
           ON CONFLICT (database_id, row_id) DO UPDATE SET path = excluded.path, baseline = excluded.baseline`,
          [view.id, upsertRowIds[i], upsertPaths[i], upsertBaselines[i]],
        )
      }
      if (session) session.rowPaths = rowPaths
      for (const representative of new Set(legacyRepresentative)) {
        if (!representative.includes(`데이터베이스/${view.id}/`)) continue
        const content = read(project, representative, session)
        if (!content) continue
        const parent = frontmatter(content)
        if (parent.doc.get('_mew_database') === view.id && !parent.body.trim()
          && fs.readdirSync(path.dirname(absolute(project, representative, session))).every(name => {
            const relative = path.posix.join(path.posix.dirname(representative), name)
            return relative === representative || removals.has(relative)
          })) removals.add(representative)
      }
    }
    if (moves.length) {
      for (const relative of markdownFiles(project)) {
        if (removals.has(relative) && !moves.some(move => move.from === relative)) continue
        const next = remapPagePath(relative, moves)
        const original = read(project, relative, session)!
        const content = pending.get(next) ?? original
        const rewritten = rewritePageLinks(content, relative, next, moves)
        if (next !== relative || rewritten !== original) pending.set(next, rewritten)
      }
      await remapBindings(q, project, moves, allowUnboundLegacy)
      if (session?.rowPaths) {
        for (const [id, rel] of session.rowPaths) session.rowPaths.set(id, remapPagePath(rel, moves))
      }
      for (const item of cacheUpdates) {
        item.relative = remapPagePath(item.relative, moves)
        const rewritten = pending.get(item.relative)
        if (rewritten !== undefined) item.entry.content = rewritten
      }
    }
    for (const relative of removals) {
      const file = absolute(project, relative, session)
      before.set(relative, fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null)
    }
    for (const [relative, content] of pending) {
      const file = absolute(project, relative, session)
      let original: string | null
      if (!draftMap?.has(file) && session?.files.has(relative)) {
        original = session.files.get(relative)!
      } else {
        original = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
      }
      if (original === content) { pending.delete(relative); continue }
      // All changes are preflighted before opening any destination file.
      before.set(relative, original)
    }
    for (const relative of pending.keys()) {
      const file = absolute(project, relative, session), missing: string[] = []
      let directory = path.dirname(file)
      while (!fs.existsSync(directory)) { missing.push(directory); directory = path.dirname(directory) }
      for (const dir of missing.reverse()) { fs.mkdirSync(dir); madeDirs.push(dir) }
      const temporary = `${file}.${randomUUID()}.tmp`
      try {
        fs.writeFileSync(temporary, pending.get(relative)!, { flag: 'wx', mode: before.get(relative) === null ? 0o644 : fs.statSync(file).mode & 0o777 })
        fs.renameSync(temporary, file)
      } finally { fs.rmSync(temporary, { force: true }) }
    }
    for (const relative of removals) fs.rmSync(absolute(project, relative, session), { force: true })
    const changed = [...new Set([...pending.keys(), ...removals])]
    const removedPath = deletedPage && remapPagePath(deletedPage.path, moves)
    if (removedPath && deletedPage) {
      deletion = removeBoundRowPage(project, view.id, deletedPage.row_id, removedPath)
      changed.push(removedPath)
    }
    const mutation = combinedMutation(view.ownerPath ?? '', [...renames, ...(moves.length || removedPath ? [{ path: view.ownerPath ?? '', moves, changed }] : [])])
    if (mutation && removedPath) mutation.removed = { path: removedPath, directory: false }
    return { rollback, commit, ...(mutation ? { mutation } : {}), ...(deletion ? { deletedBody: deletion.body } : {}) }
  } catch (error) {
    rollback()
    if (error instanceof DocumentPageError || error instanceof ConflictError) throw new RowPageError(error.message, error instanceof DocumentPageError ? error.status : 409)
    throw error
  }
}

/** Fast read-only path for page-type DB views when every row page on disk matches its last synced state. */
export async function tryReadCleanPageView(project: string, view: DatabaseView, q: Exec): Promise<DatabaseView | null> {
  if (view.kind !== 'managed' || view.columns[0]?.type !== 'page' || drafts.getStore()) return null
  if (!view.ownerPath || documentPageTarget(view.ownerPath) === view.ownerPath) return null
  let session: RowPageSession
  try { session = createRowPageSession(project) } catch { return null }
  if (read(project, view.ownerPath, session) === null) return null
  const loaded = await records(q, view.id)
  if (loaded.length !== view.rows.length) return null
  const recordByRow = new Map(loaded.map(record => [record.row_id, record]))
  const primary = view.columns[0]
  const schemaSig = viewSchemaSig(view)
  const paths = new Map<string, string>()
  for (const row of view.rows) {
    const record = recordByRow.get(row.id)
    if (!record || !record.path || record.path.includes(`데이터베이스/${view.id}/`)) return null
    const expectedBaseline = buildBaseline(view, row, row.cells[primary.id])
    if (!isDeepStrictEqual(record.baseline, expectedBaseline)) return null
    let file: string
    let content: string | null
    try {
      file = absolute(project, record.path, session)
      content = read(project, record.path, session)
    } catch { return null }
    if (content === null) return null
    const cached = syncedFileCache.get(file)
    if (!cached || cached.content !== content || cached.dbId !== view.id || cached.rowId !== row.id
      || cached.schemaSig !== schemaSig || cached.ownerPath !== view.ownerPath
      || !isDeepStrictEqual(cached.baseline, expectedBaseline)) {
      return null
    }
    paths.set(row.id, record.path)
  }
  return {
    ...view,
    rows: view.rows.map(row => ({ ...row, pagePath: paths.get(row.id)! })),
  }
}

/** Verifies a cached page-DB DatabaseView directly against live files on disk (zero Postgres queries). */
export function verifyCachedPageView(project: string, view: DatabaseView): boolean {
  if (view.kind !== 'managed' || view.columns[0]?.type !== 'page' || drafts.getStore()) return false
  if (!view.ownerPath || documentPageTarget(view.ownerPath) === view.ownerPath) return false
  let session: RowPageSession
  try { session = createRowPageSession(project) } catch { return false }
  if (read(project, view.ownerPath, session) === null) return false
  const primary = view.columns[0]
  const schemaSig = viewSchemaSig(view)
  for (const row of view.rows) {
    if (!row.pagePath) return false
    let file: string
    let content: string | null
    try {
      file = absolute(project, row.pagePath, session)
      content = read(project, row.pagePath, session)
    } catch { return false }
    if (content === null) return false
    const cached = syncedFileCache.get(file)
    if (!cached || cached.content !== content || cached.dbId !== view.id || cached.rowId !== row.id
      || cached.schemaSig !== schemaSig || cached.ownerPath !== view.ownerPath) {
      return false
    }
    const expectedBaseline = buildBaseline(view, row, row.cells[primary.id])
    if (!isDeepStrictEqual(cached.baseline, expectedBaseline)) return false
  }
  return true
}

export function clearSyncedFileCache(): void {
  syncedFileCache.clear()
}

export async function decoratePageRows(project: string, view: DatabaseView, q: Exec, session?: RowPageSession): Promise<DatabaseView> {
  if (view.columns[0]?.type !== 'page' || view.kind !== 'managed') return view
  if (session?.rowPaths) {
    return {
      ...view,
      rows: view.rows.map(row => {
        const pagePath = session.rowPaths!.get(row.id)
        return { ...row, ...(pagePath ? { pagePath } : {}) }
      }),
    }
  }
  const paths = new Map((await records(q, view.id)).map(record => [record.row_id, record.path]))
  return { ...view, rows: view.rows.map(row => {
    const pagePath = paths.get(row.id)
    if (pagePath) absolute(project, pagePath, session)
    return { ...row, ...(pagePath ? { pagePath } : {}) }
  }) }
}
