import fs from 'node:fs/promises'
import path from 'node:path'
import { unrestrictedFiles } from '../access-policy.ts'
import { DEFAULT_PROJECT, projectRoot, resolveProjectPath, WORKSPACE_PROJECT, workspacePaths } from '../paths.ts'
import { withinPath } from '../platform/common/paths.ts'
import type { RequestAuth } from '../reqAuth.ts'
import { documentDatabaseReferences } from './documentReferenceParser.ts'

export interface ScopedDatabaseDocument {
  project: string
  fileRoot: string
  alternateFileRoot?: string
}

/** A Wiki document can also be opened from Files. Check access to both roots before accepting that alias. */
export async function scopedDatabaseDocument(auth: RequestAuth, project: string, relative: unknown, id: string, write = false): Promise<ScopedDatabaseDocument | null> {
  if (typeof relative !== 'string' || path.isAbsolute(relative) || !/\.md$/i.test(relative)) return null
  try {
    const root = await fs.realpath(projectRoot(project))
    const file = await fs.realpath(resolveProjectPath(project, relative))
    if (!withinPath(workspacePaths.root, root) || !withinPath(root, file) || !(await fs.stat(file)).isFile()) return null
    const source = await fs.readFile(file, 'utf8')
    if (!documentDatabaseReferences(source, write).some(ref => ref.databaseId === id.toLowerCase())) return null

    const document: ScopedDatabaseDocument = { project, fileRoot: root }
    if (project === DEFAULT_PROJECT && unrestrictedFiles(auth, WORKSPACE_PROJECT, write)) {
      document.alternateFileRoot = workspacePaths.root
    } else if (project === WORKSPACE_PROJECT) {
      const docsRoot = await fs.realpath(workspacePaths.docsRoot).catch(() => null)
      if (docsRoot && withinPath(root, docsRoot) && withinPath(docsRoot, file) && unrestrictedFiles(auth, DEFAULT_PROJECT, write)) {
        document.alternateFileRoot = docsRoot
      }
    }
    return document
  } catch {
    return null
  }
}
