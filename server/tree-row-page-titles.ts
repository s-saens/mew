import fs from 'node:fs/promises'
import { constants } from 'node:fs'
import path from 'node:path'
import { parseDocument } from 'yaml'
import { pageRepresentative, representativeNames } from '../shared/document-pages.ts'
import type { TreeNode } from './tree.ts'

// Bound the work for a Markdown file beginning with an unterminated YAML header.
const maxHeaderBytes = 8 * 1024 * 1024

/** Read a bound page title. A regular file without a title still wins representative selection. */
export async function readRowPageTitle(root: string, relativePath: string, canList?: (file: string) => boolean): Promise<string | null | undefined> {
  const file = path.resolve(root, relativePath)
  if (!file.startsWith(root.endsWith(path.sep) ? root : root + path.sep)) return
  try {
    if (await fs.realpath(file) !== file || canList && !canList(relativePath)) return
    const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const stat = await handle.stat()
      if (!stat.isFile()) return
      // Most files have no YAML. Probe the opening delimiter before streaming any lines.
      const prefix = Buffer.alloc(8)
      const { bytesRead } = await handle.read(prefix, 0, prefix.length, 0)
      const opening = /^(?:\uFEFF)?---\r?\n/.exec(prefix.toString('utf8', 0, bytesRead))
      if (!opening) return null
      const lines: string[] = []
      for await (const line of handle.readLines({ start: Buffer.byteLength(opening[0]), end: maxHeaderBytes - 1, highWaterMark: 4096 })) {
        if (line !== '---') { lines.push(line); continue }
        const header = lines.join('\n')
        if (!header.includes('_mew_database') || !header.includes('_mew_row')) return null
        const doc = parseDocument(header)
        const title = doc.get('title')
        const database = doc.get('_mew_database'), row = doc.get('_mew_row')
        if (doc.errors.length || typeof database !== 'string' || !database.trim() || typeof row !== 'string' || !row.trim()) return null
        return typeof title === 'string' && title.trim() ? title : null
      }
      return null
    } finally { await handle.close() }
  } catch { return undefined }
}

/** Enrich the request's access-filtered copies, never the shared file catalog. */
export async function addRowPageTitles(root: string, entries: TreeNode[], canList: (file: string) => boolean): Promise<void> {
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
        const title = await readRowPageTitle(canonicalRoot, candidate, checkCandidate)
        if (title === undefined) continue
        if (title !== null) node.rowPage = { path: candidate, title }
        break
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, entries.length) }, readNodes))
}
