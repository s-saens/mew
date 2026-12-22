import fs from 'node:fs'
import path from 'node:path'
import { ensureCatalog } from './schema.ts'
import { isDbConfigured, exec, withTransaction, onPoolClose, sqliteFileExists } from './pool.ts'
import { currentWorkspaceRoot } from './catalog.ts'
import { getView, invalidateDatabaseViewCache } from './databaseService.ts'
import { DEFAULT_PROJECT, projectRoot, resolveProjectPath, WORKSPACE_PROJECT } from '../paths.ts'
import { withRowPageDraft, withDeferredRowPageMoves, RowPageError, hasDatabasePageBinding } from './rowPages.ts'
import type { DocumentPageMove } from '../../shared/document-pages.ts'
import { remapPagePath } from '../../shared/document-pages.ts'

let rowPagesTablePresent = false
onPoolClose(() => { rowPagesTablePresent = false })

async function hasRowPagesTable(): Promise<boolean> {
  if (rowPagesTablePresent) return true
  if (!sqliteFileExists()) return false
  const present = (await exec<{ name: string }>(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'mew_row_pages'`,
  )).rows.length > 0
  if (present) rowPagesTablePresent = true
  return present
}

function normalizeRowPageTarget(project: string, relative: string): { project: string; relative: string } {
  if (project !== WORKSPACE_PROJECT) return { project, relative }
  try {
    const file = resolveProjectPath(project, relative)
    const docsRoot = fs.realpathSync(projectRoot(DEFAULT_PROJECT))
    let ancestor = file
    const suffix: string[] = []
    while (!fs.existsSync(ancestor)) { suffix.unshift(path.basename(ancestor)); ancestor = path.dirname(ancestor) }
    const canonical = path.join(fs.realpathSync(ancestor), ...suffix)
    const insideDocs = path.relative(docsRoot, canonical).split(path.sep).join('/')
    if (insideDocs && insideDocs !== '..' && !insideDocs.startsWith('../') && !path.isAbsolute(insideDocs)) {
      return { project: DEFAULT_PROJECT, relative: insideDocs }
    }
  } catch { /* Fall back to the submitted project if docsRoot does not exist yet. */ }
  return { project, relative }
}

function canonicalPath(project: string, relative: string): string {
  const file = resolveProjectPath(project, relative), root = fs.realpathSync(projectRoot(project))
  let ancestor = file
  const suffix: string[] = []
  while (!fs.existsSync(ancestor)) { suffix.unshift(path.basename(ancestor)); ancestor = path.dirname(ancestor) }
  const canonical = path.join(fs.realpathSync(ancestor), ...suffix)
  const normalized = path.relative(root, canonical).split(path.sep).join('/')
  if (normalized === '..' || normalized.startsWith('../') || path.isAbsolute(normalized)) throw new RowPageError('프로젝트 밖의 데이터베이스 페이지에는 연결할 수 없습니다', 403)
  return normalized
}

async function boundDatabase(project: string, relative: string, allowUnboundLegacy = true): Promise<string | null> {
  if (!isDbConfigured() || !/\.md$/i.test(relative)) return null
  relative = canonicalPath(project, relative)
  if (!(await hasRowPagesTable())) return null
  const root = currentWorkspaceRoot()
  const { rows } = await exec<{ database_id: string }>(
    `SELECT p.database_id FROM mew_row_pages p
       JOIN mew_databases d ON d.id = p.database_id
      WHERE d.project = ? AND p.path = ?
        AND (d.workspace_root = ? OR (? = 1 AND d.workspace_root IS NULL))
        AND (SELECT type FROM mew_columns WHERE database_id = d.id ORDER BY position, created_at LIMIT 1) = 'page'`,
    [project, relative, root, allowUnboundLegacy ? 1 : 0],
  )
  return rows[0]?.database_id ?? null
}

/** Autosaves validate the complete shared row before any submitted file is written. */
export async function saveDatabaseRowPage(
  project: string,
  relative: string,
  content: string,
  expected?: string,
  allowed = true,
  allowUnboundLegacy = true,
): Promise<string | null> {
  if (!/\.md$/i.test(relative)) return null
  const target = normalizeRowPageTarget(project, relative)
  project = target.project
  relative = target.relative
  let previous = ''
  const file = resolveProjectPath(project, relative)
  try { previous = fs.readFileSync(file, 'utf8') } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
  const bound = [content, expected ?? '', previous].some(hasDatabasePageBinding)
  if (!bound && !/[0-9a-f-]{36}\.md$/i.test(relative)) return null
  relative = canonicalPath(project, relative)
  const id = await boundDatabase(project, relative, allowUnboundLegacy)
  if (!id) {
    if (hasDatabasePageBinding(expected ?? previous) && !fs.existsSync(file)) {
      throw new RowPageError('연결된 페이지가 이동 또는 삭제되었습니다. 페이지를 다시 열어 주세요.', 409)
    }
    return null
  }
  if (!allowed) throw new RowPageError('연결된 데이터베이스를 변경할 권한이 없습니다', 403)
  await withRowPageDraft(project, relative, content, () => getView(project, id, false, { allowUnboundLegacy }), expected)
  return fs.readFileSync(resolveProjectPath(project, relative), 'utf8')
}

/** Tree watcher calls this after external file writes; failures retain the original file. */
export async function refreshDatabaseRowPages(project: string, paths: readonly string[]): Promise<void> {
  if (!isDbConfigured()) return
  const ids = new Set<string>()
  const targets = new Map<string, string>()
  for (const rawRelative of paths) {
    if (!/\.md$/i.test(rawRelative)) continue
    const { project: targetProject, relative } = normalizeRowPageTarget(project, rawRelative)
    let content: string
    try { content = fs.readFileSync(resolveProjectPath(targetProject, relative), 'utf8') } catch { continue }
    if (!hasDatabasePageBinding(content)) continue
    try {
      const id = await boundDatabase(targetProject, relative)
      if (id) {
        ids.add(id)
        targets.set(id, targetProject)
      }
    } catch { /* Optional DB outages must not break the file tree. */ }
  }
  for (const id of ids) {
    invalidateDatabaseViewCache(id)
    try { await withDeferredRowPageMoves(() => getView(targets.get(id) ?? project, id)) }
    catch (error) { console.error('[mew] database page sync:', (error as Error).message) }
  }
}

export async function remapDatabaseRowPages(project: string, moves: DocumentPageMove[], allowUnboundLegacy = true): Promise<void> {
  if (!isDbConfigured() || !moves.length) return
  let containsPage = false
  for (const move of moves) {
    const inspect = (relative: string): void => {
      if (containsPage) return
      const absolute = resolveProjectPath(project, relative)
      if (!fs.existsSync(absolute)) return
      const stat = fs.lstatSync(absolute)
      if (stat.isDirectory()) {
        for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
          if (!entry.name.startsWith('.') && !entry.isSymbolicLink()) inspect(`${relative}/${entry.name}`)
        }
      } else if (stat.isFile() && /\.md$/i.test(relative)) {
        const content = fs.readFileSync(absolute, 'utf8')
        if (hasDatabasePageBinding(content) || /data-mew-db=/.test(content)) containsPage = true
      }
    }
    inspect(move.to)
    if (containsPage) break
  }
  if (!containsPage) return
  try {
    if (!(await hasRowPagesTable())) return
    await ensureCatalog()
    await withTransaction(async tx => {
      const root = currentWorkspaceRoot()
      const allowFlag = allowUnboundLegacy ? 1 : 0
      const { rows } = await tx<{ database_id: string; row_id: string; path: string }>(
        `SELECT p.database_id, p.row_id, p.path FROM mew_row_pages p
           JOIN mew_databases d ON d.id = p.database_id
          WHERE d.project = ? AND (d.workspace_root = ? OR (? = 1 AND d.workspace_root IS NULL))`,
        [project, root, allowFlag],
      )
      for (const record of rows) {
        const updated = remapPagePath(record.path, moves)
        if (updated !== record.path) {
          await tx('UPDATE mew_row_pages SET path = ? WHERE database_id = ? AND row_id = ?', [updated, record.database_id, record.row_id])
          invalidateDatabaseViewCache(record.database_id)
        }
      }
      const owners = await tx<{ id: string; owner_path: string | null }>(
        `SELECT id, owner_path FROM mew_databases
          WHERE project = ? AND owner_path IS NOT NULL
            AND (workspace_root = ? OR (? = 1 AND workspace_root IS NULL))`,
        [project, root, allowFlag],
      )
      for (const db of owners.rows) {
        if (!db.owner_path) continue
        const updated = remapPagePath(db.owner_path, moves)
        if (updated !== db.owner_path) {
          await tx('UPDATE mew_databases SET owner_path = ? WHERE id = ?', [updated, db.id])
          invalidateDatabaseViewCache(db.id)
        }
      }
    })
  } catch (error) { console.error('[mew] database page remap:', (error as Error).message) }
}
