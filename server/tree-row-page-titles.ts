import fs from 'node:fs/promises'
import { constants } from 'node:fs'
import path from 'node:path'
import { parseDocument } from 'yaml'
import { documentPageTarget, pageRepresentative, representativeNames } from '../shared/document-pages.ts'
import type { TreeDatabase, TreeNode } from './tree.ts'

// Bound the work for a Markdown file beginning with an unterminated YAML header.
const maxHeaderBytes = 8 * 1024 * 1024

export interface RowPageMeta {
  title: string | null
  databaseId: string
  rowId: string
}

function parseRowPageHeader(header: string): RowPageMeta | null {
  if (!header.includes('_mew_database') || !header.includes('_mew_row')) return null
  const doc = parseDocument(header)
  const title = doc.get('title')
  const database = doc.get('_mew_database'), row = doc.get('_mew_row')
  if (doc.errors.length || typeof database !== 'string' || !database.trim() || typeof row !== 'string' || !row.trim()) return null
  return { title: typeof title === 'string' && title.trim() ? title : null, databaseId: database.trim(), rowId: row.trim() }
}

/** Read a bound page title and DB linkage IDs. */
export async function readRowPageMeta(root: string, relativePath: string, canList?: (file: string) => boolean): Promise<RowPageMeta | null | undefined> {
  const file = path.resolve(root, relativePath)
  if (!file.startsWith(root.endsWith(path.sep) ? root : root + path.sep)) return
  try {
    if (await fs.realpath(file) !== file || canList && !canList(relativePath)) return
    const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const stat = await handle.stat()
      if (!stat.isFile()) return
      // A single read covers most headers without creating a line stream per page.
      const prefix = Buffer.allocUnsafe(4096)
      const { bytesRead } = await handle.read(prefix, 0, prefix.length, 0)
      const opening = /^(?:\uFEFF)?---\r?\n/.exec(prefix.toString('utf8', 0, Math.min(bytesRead, 8)))
      if (!opening) return null
      const start = Buffer.byteLength(opening[0])
      const body = prefix.toString('utf8', start, bytesRead)
      const end = body.search(/(?:^|\r\n?|\n)---(?=[\r\n])/)
      if (end >= 0) return parseRowPageHeader(body.slice(0, end).replace(/\r\n?/g, '\n'))

      // A partial line at the buffer boundary may still be a delimiter or a YAML value.
      const lines: string[] = []
      for await (const line of handle.readLines({ start, end: maxHeaderBytes - 1, highWaterMark: prefix.length })) {
        if (line === '---') return parseRowPageHeader(lines.join('\n'))
        lines.push(line)
      }
      return null
    } finally { await handle.close() }
  } catch { return undefined }
}

/** Read a bound page title. A regular file without a title still wins representative selection. */
export async function readRowPageTitle(root: string, relativePath: string, canList?: (file: string) => boolean): Promise<string | null | undefined> {
  const meta = await readRowPageMeta(root, relativePath, canList)
  return meta === undefined ? undefined : meta === null ? null : meta.title
}

/**
 * List active (non-trashed) databases grouped by their owning document target path
 * (e.g. `Diary` for `Diary/_Diary.md`, `Notes.md` for a single file, or `` for root MOC).
 */
export async function listOwnerDatabases(
  project: string,
  allowUnboundLegacy: boolean,
  canList: (file: string) => boolean,
): Promise<Map<string, TreeDatabase[]>> {
  const grouped = new Map<string, TreeDatabase[]>()
  if (process.env.MEW_DB_DISABLED === '1') return grouped
  try {
    const { exec, isDbConfigured, sqliteFileExists } = await import('./db/pool.ts')
    if (!isDbConfigured() || !sqliteFileExists()) return grouped
    const { currentWorkspaceRoot } = await import('./db/catalog.ts')
    const tables = await exec<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'mew_databases'`,
    )
    if (!tables.rows.length) return grouped
    const root = currentWorkspaceRoot()
    const { rows } = await exec<{ id: string; title: string; kind: 'managed' | 'external'; owner_path: string | null }>(
      `SELECT id, title, kind, owner_path
         FROM mew_databases
        WHERE project = ?
          AND trashed_at IS NULL
          AND (workspace_root = ? OR (? = 1 AND workspace_root IS NULL))
        ORDER BY title ASC, created_at ASC`,
      [project, root, allowUnboundLegacy ? 1 : 0],
    )
    if (!rows.length) return grouped
    const refOwners = new Map<string, string | null>()
    const orphanIds = rows.filter(row => !row.owner_path).map(row => row.id)
    if (orphanIds.length) {
      const refTable = await exec<{ name: string }>(
        `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'mew_database_references'`,
      )
      if (refTable.rows.length) {
        const placeholders = orphanIds.map(() => '?').join(', ')
        const refs = await exec<{ database_id: string; path: string }>(
          `SELECT DISTINCT database_id, path
             FROM mew_database_references
            WHERE project = ?
              AND database_id IN (${placeholders})
              AND (workspace_root = ? OR (? = 1 AND workspace_root IS NULL))`,
          [project, ...orphanIds, root, allowUnboundLegacy ? 1 : 0],
        )
        const candidates = new Map<string, Map<string, string>>()
        for (const ref of refs.rows) {
          const target = documentPageTarget(ref.path)
          let byTarget = candidates.get(ref.database_id)
          if (!byTarget) { byTarget = new Map(); candidates.set(ref.database_id, byTarget) }
          if (!byTarget.has(target)) byTarget.set(target, ref.path)
        }
        for (const [dbId, byTarget] of candidates) {
          if (byTarget.size === 1) refOwners.set(dbId, [...byTarget.values()][0])
        }
      }
    }
    for (const row of rows) {
      const ownerPath = row.owner_path ?? refOwners.get(row.id) ?? null
      if (!ownerPath || !canList(ownerPath)) continue
      const target = documentPageTarget(ownerPath)
      let list = grouped.get(target)
      if (!list) { list = []; grouped.set(target, list) }
      list.push({ id: row.id, title: row.title, kind: row.kind })
    }
  } catch {
    // Database metadata enrichment must never break regular document browsing.
  }
  return grouped
}

/** Enrich the request's access-filtered copies, never the shared file catalog. */
export async function addRowPageTitles(
  root: string,
  entries: TreeNode[],
  canList: (file: string) => boolean,
  ownerDatabases?: ReadonlyMap<string, TreeDatabase[]>,
  requestedPath?: string,
): Promise<void> {
  if (ownerDatabases && ownerDatabases.size) {
    const dirRepresentative = requestedPath !== undefined ? pageRepresentative(requestedPath, entries) : undefined
    const selfDbs = requestedPath !== undefined ? ownerDatabases.get(requestedPath) : undefined
    for (const node of entries) {
      const owned = ownerDatabases.get(node.path)
      if (owned?.length) node.databases = owned.map(db => ({ ...db }))
      else if (dirRepresentative && node === dirRepresentative && selfDbs?.length) {
        node.databases = selfDbs.map(db => ({ ...db }))
      }
    }
  }
  const canonicalRoot = await fs.realpath(root)
  let next = 0
  async function readNodes() {
    while (next < entries.length) {
      const node = entries[next++]
      let candidates: string[]
      let checkCandidate: typeof canList | undefined
      if (node.type === 'file') {
        if (!/\.md$/i.test(node.name)) continue
        candidates = [node.path]
      } else if (node.project) continue
      else if (node.children) {
        const representative = pageRepresentative(node.path, node.children)
        if (!representative) continue
        candidates = [representative.path]
      } else {
        candidates = representativeNames(node.path).map(name => `${node.path}/${name}`)
        checkCandidate = canList
      }
      for (const candidate of candidates) {
        const meta = await readRowPageMeta(canonicalRoot, candidate, checkCandidate)
        if (meta === undefined) continue
        if (meta !== null && meta.title !== null) {
          node.rowPage = { path: candidate, title: meta.title, databaseId: meta.databaseId, rowId: meta.rowId }
        }
        break
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, entries.length) }, readNodes))
}
