import fs from 'node:fs'
import path from 'node:path'
import { canUse, fileAccess, unrestrictedFiles } from './access-policy.ts'
import { DEFAULT_PROJECT, WORKSPACE_PROJECT } from './paths.ts'
import { publicProjectRoot } from './public-page-ids.ts'
import { publicFileSnapshot } from './public-file-updates.ts'
import {
  accessOf, belongsToOwner, liveShares, missing, openRawTarget, PublicShareError, privateSegment, readTextTarget, relativePath,
  safeTarget, shareChildren, targetFor, toPosix, within, withShare, type StoredShare,
} from './public-shares.ts'
import { textFileVersion } from './text-file.ts'
import { hasDatabasePageBinding } from './db/rowPages.ts'
import { documentDatabaseReferences } from './db/documentReferenceParser.ts'
import { scopedDatabaseDocument } from './db/scopedDocument.ts'
import { getScopedDatabaseView } from './db/databaseService.ts'
import type { RequestAuth } from './reqAuth.ts'
import type { TreeNode } from './tree.ts'
import type { FileVersion } from '../shared/file-version.ts'
import type { PublicPageInfo } from '../shared/public-share.ts'

const MAX_TEXT_BYTES = 10 * 1024 * 1024
const MEDIA = /\.(?:png|jpe?g|gif|webp|avif|bmp|svg|mp3|m4a|ogg|oga|wav|flac|mp4|m4v|webm|ogv|mov)$/i
const REPRESENTATIVES = (name: string) => [`_${name}.md`, '_MOC.md', 'MOC.md']

interface PageScope { share: StoredShare; relative: string; path: string }

/** Find the most specific live publication that covers a project-relative path. */
function lookup(projectId: unknown, input: unknown): PageScope {
  if (typeof projectId !== 'string') missing()
  const root = publicProjectRoot(projectId)
  if (!root) missing()
  let requested: string
  try { requested = relativePath(input) } catch { missing() }
  let best: { share: StoredShare; at: string } | null = null
  for (const share of liveShares()) {
    if (share.workspace !== root || !belongsToOwner(share)) continue
    const at = toPosix(path.relative(share.workspace, share.target))
    const covers = requested === at || share.type === 'd' && (at === '' || requested.startsWith(at + '/'))
    if (covers && (!best || at.length > best.at.length)) best = { share, at }
  }
  if (!best) missing()
  return { share: best.share, relative: requested === best.at ? '' : requested.slice(best.at ? best.at.length + 1 : 0), path: requested }
}

function inPage<T>(projectId: unknown, input: unknown, action: (scope: PageScope, auth: RequestAuth) => T): T {
  const scope = lookup(projectId, input)
  return withShare(scope.share, (share, auth) => action({ ...scope, share }, auth))
}

function projectPath(share: StoredShare, target: string): string { return toPosix(path.relative(share.root, target)) }

export function publicPageInfo(projectId: unknown, input: unknown): PublicPageInfo {
  return inPage(projectId, input, ({ share, relative, path: requested }, auth) => {
    const { target } = targetFor(share, auth, relative)
    const directory = fs.statSync(target).isDirectory()
    let entry: string | null = null
    if (directory) {
      for (const name of REPRESENTATIVES(path.basename(target))) {
        try {
          if (fs.statSync(targetFor(share, auth, [relative, name].filter(Boolean).join('/')).target).isFile()) {
            entry = [requested, name].filter(Boolean).join('/'); break
          }
        } catch { /* Try the next representative name. */ }
      }
    }
    return { name: path.basename(target), type: directory ? 'd' : 'f', mode: accessOf(share), path: requested, entry }
  })
}

export function publicPageTree(projectId: unknown, input: unknown): TreeNode[] {
  return inPage(projectId, input, ({ share, relative, path: requested }, auth) =>
    shareChildren(share, auth, relative).map(node => ({ ...node, path: [requested, node.name].filter(Boolean).join('/') })))
}

function editable(share: StoredShare, auth: RequestAuth, target: string, content: string): boolean {
  return accessOf(share) === 'edit' && !hasDatabasePageBinding(content) && fileAccess(auth, share.project, projectPath(share, target)).edit
}

export function publicPageSnapshot(projectId: unknown, input: unknown) {
  return inPage(projectId, input, ({ share, relative, path: requested }, auth) => {
    const { target } = targetFor(share, auth, relative)
    const file = readTextTarget(target)
    const result = { ...file, path: requested, name: path.basename(target), editable: editable(share, auth, target, file.content) }
    const project = share.project === WORKSPACE_PROJECT ? DEFAULT_PROJECT : share.project
    return publicFileSnapshot(target, result, canUse(auth, 'database') && unrestrictedFiles(auth, share.project) ? project : undefined)
  })
}

const databaseIds = (content: string) => [...new Set(documentDatabaseReferences(content).map(ref => ref.databaseId))].sort().join('\n')

/** Save an existing text file in an editable publication; database rows and embedded databases stay unchanged. */
export function writePublicPage(projectId: unknown, input: unknown, content: unknown, baseTag: unknown): { version: FileVersion } {
  if (typeof content !== 'string' || Buffer.byteLength(content) > MAX_TEXT_BYTES || content.includes('\0')) throw new PublicShareError('Invalid document content.')
  if (typeof baseTag !== 'string') throw new PublicShareError('Reload the document before saving.', 409, 'file-conflict')
  return inPage(projectId, input, ({ share, relative }, auth) => {
    const { target } = targetFor(share, auth, relative)
    const current = readTextTarget(target)
    if (!editable(share, auth, target, current.content)) throw new PublicShareError('This public document is read-only.', 403)
    if (current.version.tag !== baseTag) throw new PublicShareError('The document changed. Reload it.', 409, 'file-conflict')
    if (hasDatabasePageBinding(content) || databaseIds(content) !== databaseIds(current.content)) {
      throw new PublicShareError('Databases cannot be added or removed in a public document.', 403)
    }
    const descriptor = fs.openSync(target, fs.constants.O_WRONLY | (fs.constants.O_NOFOLLOW ?? 0))
    try {
      if (!fs.fstatSync(descriptor).isFile()) missing()
      fs.ftruncateSync(descriptor, 0)
      fs.writeSync(descriptor, content, 0, 'utf8')
      return { version: textFileVersion(target, fs.fstatSync(descriptor)) }
    } finally { fs.closeSync(descriptor) }
  })
}

/** Markdown image, link and HTML `src` targets of a document, resolved on disk. */
function referencedTargets(document: string, content: string): Set<string> {
  const targets = new Set<string>()
  for (const match of content.matchAll(/\]\(\s*<?([^)\s>]+)|\bsrc\s*=\s*["']([^"']+)["']/g)) {
    const reference = match[1] ?? match[2]!
    if (/^(?:[a-z][a-z\d+.-]*:|\/|#|\?)/i.test(reference)) continue
    try { targets.add(path.resolve(path.dirname(document), decodeURIComponent(reference.split(/[?#]/, 1)[0]!))) } catch { /* Invalid escapes are not references. */ }
  }
  return targets
}

/** Raw files inside the publication, or media that a published document in it references. */
export function openPublicPageRaw(projectId: unknown, input: unknown, from: unknown): { descriptor: number; name: string; size: number } {
  try {
    return inPage(projectId, input, ({ share, relative }, auth) => openRawTarget(targetFor(share, auth, relative).target))
  } catch (error) {
    if (from === undefined || from === '' || !(error instanceof PublicShareError) || error.status !== 404) throw error
  }
  return inPage(projectId, from, ({ share, relative }, auth) => {
    const document = targetFor(share, auth, relative).target
    if (!/\.md$/i.test(document)) missing()
    let requested: string
    try { requested = relativePath(input) } catch { missing() }
    if (!MEDIA.test(requested)) missing()
    const target = safeTarget(share.workspace, requested)
    if (!within(share.workspace, target) || requested.split('/').some(privateSegment) || !referencedTargets(document, readTextTarget(document).content).has(target)
      || !fileAccess(auth, WORKSPACE_PROJECT, requested).view) missing()
    return openRawTarget(target)
  })
}

/** Read-only snapshot of a database embedded in a published document. */
export async function publicPageDatabase(projectId: unknown, from: unknown, id: unknown) {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) missing()
  try {
    return await inPage(projectId, from, async ({ share, relative }, auth) => {
      const document = targetFor(share, auth, relative).target
      if (!/\.md$/i.test(document) || !canUse(auth, 'database') || !unrestrictedFiles(auth, share.project)) missing()
      const scoped = await scopedDatabaseDocument(auth, share.project, projectPath(share, document), id)
      if (!scoped) missing()
      return getScopedDatabaseView(share.project === WORKSPACE_PROJECT ? DEFAULT_PROJECT : share.project, id, scoped)
    })
  } catch (error) {
    if (error instanceof PublicShareError) throw error
    missing()
  }
}
