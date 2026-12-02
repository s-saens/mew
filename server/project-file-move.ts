import { isUtf8 } from 'node:buffer'
import fs from 'node:fs'
import path from 'node:path'
import { remapPagePath, rewritePageLinks, type DocumentPageMutation } from '../shared/document-pages.ts'
import { ConflictError, renamePath } from './documents.ts'
import { createProjectPathResolver, UnsafePathError, workspacePaths, WORKSPACE_PROJECT } from './paths.ts'
import { isTreeExcludedSegment } from './tree.ts'
import type { ExternalMove } from './fsBrowse.ts'
import { withinPath } from './platform/common/paths.ts'

const excluded = new Set(['.git', 'dist', 'build', '.next', '.venv', 'venv', 'archives'])

/** Walk real project files. The configured Documents folder can be under a hidden parent. */
function* markdownFiles(directory: string, relative: string, docsDir: string, resolve: (rel: string) => string): Generator<string> {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true })
  } catch (error) {
    if (['EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) return
    throw error
  }
  for (const entry of entries) {
    if (isTreeExcludedSegment(entry.name) || excluded.has(entry.name)) continue
    const rel = relative ? relative + '/' + entry.name : entry.name
    if (entry.isFile() && /\.md$/i.test(entry.name)) {
      yield rel
    } else if (entry.isDirectory()) {
      if (entry.name === 'temp' && path.posix.basename(relative) === '.mew') continue
      if (entry.name.startsWith('.') && entry.name !== '.mew' && docsDir !== rel && !docsDir.startsWith(rel + '/')) continue
      let child: string
      try { child = resolve(rel) } catch (error) { if (error instanceof UnsafePathError) continue; throw error }
      yield* markdownFiles(child, rel, docsDir, resolve)
    }
  }
}

/** Move the entry and repair editable Markdown bodies as one synchronous filesystem operation. */
export function moveProjectFile(project: string, source: string, destination: string, mayEdit: (rel: string) => boolean, transfer?: ExternalMove): DocumentPageMutation {
  const resolve = createProjectPathResolver(project)
  const root = resolve('')
  const relative = (absolute: string) => path.relative(root, absolute).split(path.sep).join('/')
  const from = relative(resolve(source)), to = relative(resolve(destination))
  if (!from || !to || to.startsWith(from + '/')) throw new ConflictError('프로젝트 루트 또는 자신의 하위 경로로 이동할 수 없습니다')
  const entry = fs.lstatSync(resolve(from), { throwIfNoEntry: false })
  if (!entry) throw new ConflictError(`존재하지 않는 경로입니다: ${from}`)
  if (fs.lstatSync(resolve(to), { throwIfNoEntry: false })) throw new ConflictError(`이미 존재하는 경로입니다: ${to}`)
  const moves = [{ from, to, directory: entry.isDirectory() }]
  const edits: { next: string; before: string; after: string }[] = []
  for (const file of markdownFiles(root, '', relative(workspacePaths.docsRoot), resolve)) {
    const next = remapPagePath(file, moves)
    if (!mayEdit(file) || (next !== file && !mayEdit(next))) continue
    const absolute = resolve(file)
    let bytes: Buffer
    try { bytes = fs.readFileSync(absolute) } catch (error) {
      if (['EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) continue
      throw error
    }
    if (!isUtf8(bytes) || bytes.includes(0)) continue
    const before = bytes.toString('utf8')
    const after = rewritePageLinks(before, file, next, moves, { relativeOnly: true })
    if (before !== after) edits.push({ next, before, after })
  }

  if (transfer) transfer(resolve(from), resolve(to))
  else renamePath(project, from, to)
  const written: typeof edits = []
  try {
    for (const edit of edits) {
      const file = resolve(edit.next)
      if (fs.readFileSync(file, 'utf8') !== edit.before) throw new ConflictError(`문서가 변경되었습니다: ${edit.next}`)
      written.push(edit)
      fs.writeFileSync(file, edit.after)
    }
  } catch (error) {
    const failures: unknown[] = []
    for (const edit of written.reverse()) {
      try {
        const file = resolve(edit.next)
        if (fs.readFileSync(file, 'utf8') !== edit.before) fs.writeFileSync(file, edit.before)
      } catch (restoreError) { failures.push(restoreError) }
    }
    const undoMove = transfer ?? fs.renameSync
    try { undoMove(resolve(to), resolve(from)) } catch (restoreError) { failures.push(restoreError) }
    if (failures.length) throw new AggregateError([error, ...failures], '파일 이동 중 일부 문서를 복원하지 못했습니다')
    throw error
  }
  return { path: to, moves, changed: [...new Set([from, to, ...edits.map(edit => edit.next)])], relativeOnly: true }
}

/** The server browser also handles OS-only locations. Repair links for project-visible moves. */
export function moveServerFile(source: string, destination: string, transfer: ExternalMove, mayEdit: (rel: string) => boolean) {
  const root = workspacePaths.root
  if (withinPath(root, source) && withinPath(root, destination)) {
    const from = path.relative(root, source).split(path.sep).join('/')
    const to = path.relative(root, destination).split(path.sep).join('/')
    if (from && to && ![from, to].some(rel => rel.split('/').some(isTreeExcludedSegment)) && mayEdit(from) && mayEdit(to)) {
      return moveProjectFile(WORKSPACE_PROJECT, from, to, mayEdit, transfer)
    }
  }
  transfer(source, destination)
}
