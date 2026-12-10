import path from 'node:path'
import { DEFAULT_PROJECT, projectRoot, WORKSPACE_PROJECT } from './paths.ts'
import { catalogFilesWithVisibility, fileCatalogStatus, listCatalogChildren } from './fileCatalog.ts'
import { measureSync } from './perfMarks.ts'
import { compileSearchPattern } from './search-pattern.ts'

export interface FileNameSearchOptions {
  caseSensitive: boolean
  regex?: boolean
  scopes: string[]
  allowed?: (project: string, path: string) => boolean
  showAll: boolean
}

export interface FileNameSearchResult {
  path: string
  project: string
  scope: { id: string; label: string; icon: string }
}

function literalScore(query: string, targetPath: string, caseSensitive: boolean): number | null {
  const target = caseSensitive ? targetPath : targetPath.toLowerCase()
  const needle = caseSensitive ? query : query.toLowerCase()
  const basename = target.slice(target.lastIndexOf('/') + 1)
  if (basename === needle) return 0
  if (basename.startsWith(needle)) return 10 + basename.length - needle.length
  const nameIndex = basename.indexOf(needle)
  if (nameIndex >= 0) return 1_000 + nameIndex
  const pathIndex = target.indexOf(needle)
  return pathIndex >= 0 ? 10_000 + pathIndex : null
}

function fileNameScorer(query: string, caseSensitive: boolean, regex = false): (targetPath: string) => number | null {
  if (regex) {
    const pattern = compileSearchPattern(query, { regex: true, caseSensitive })
    return targetPath => pattern.test(path.posix.basename(targetPath)) ? 0 : pattern.test(targetPath) ? 1 : null
  }
  if (!/[*?]/.test(query)) return targetPath => literalScore(query, targetPath, caseSensitive)
  const pattern = Array.from(caseSensitive ? query : query.toLowerCase())
  const matches = (value: string): boolean => {
    const characters = Array.from(value)
    let index = 0
    let token = 0
    let star = -1
    let retry = 0
    while (index < characters.length) {
      if (pattern[token] === '*') {
        star = token++
        retry = index
      } else if (pattern[token] === '?' || pattern[token] === characters[index]) {
        index++
        token++
      } else if (star !== -1) {
        token = star + 1
        index = ++retry
      } else return false
    }
    while (pattern[token] === '*') token++
    return token === pattern.length
  }
  return targetPath => {
    const target = caseSensitive ? targetPath : targetPath.toLowerCase()
    const basename = target.slice(target.lastIndexOf('/') + 1)
    return matches(basename) ? 0 : matches(target) ? 1 : null
  }
}

export function rankFileNamePaths(
  query: string,
  paths: string[],
  opts: Pick<FileNameSearchOptions, 'caseSensitive' | 'regex'>,
  limit = 50,
): string[] {
  if (!query) return []
  const score = fileNameScorer(query, opts.caseSensitive, opts.regex)
  return measureSync('filename.rank', { candidates: paths.length }, () => paths
    .map((candidate) => ({
      candidate,
      score: score(candidate),
    }))
    .filter((row): row is { candidate: string; score: number } => row.score !== null)
    .sort((a, b) => a.score - b.score || a.candidate.localeCompare(b.candidate))
    .slice(0, limit)
    .map((row) => row.candidate))
}

export async function searchFileNames(query: string, opts: FileNameSearchOptions): Promise<{
  state: 'ready' | 'building' | 'stale'
  version: number
  results: FileNameSearchResult[]
}> {
  const requested = new Set(opts.scopes)
  const all = requested.size === 0
  const includeDocs = all || requested.has('docs')
  const [workspace, docs, workspaceRoot] = await Promise.all([
    catalogFilesWithVisibility(WORKSPACE_PROJECT, { showAll: opts.showAll }),
    includeDocs ? catalogFilesWithVisibility(DEFAULT_PROJECT, { showAll: opts.showAll }) : null,
    listCatalogChildren(WORKSPACE_PROJECT, '', { showAll: opts.showAll }),
  ])
  const visible = (item: FileNameSearchResult) => (item.project === WORKSPACE_PROJECT ? workspace : docs)?.isVisible(item.path) === true
  const subprojects = workspaceRoot.entries.filter((node) => node.type === 'dir' && node.project)
  const rootScope = { id: 'root', label: path.basename(projectRoot(WORKSPACE_PROJECT)), icon: 'i:folder' }
  const candidates: FileNameSearchResult[] = []
  for (const file of workspace.files) {
    const subproject = subprojects.find((node) => file.path.startsWith(`${node.path}/`))
    if (!all && !requested.has('root') && (!subproject || !requested.has(`subproject:${subproject.path}`))) continue
    candidates.push({
      path: file.path,
      project: WORKSPACE_PROJECT,
      scope: subproject
        ? { id: `subproject:${subproject.path}`, label: subproject.name, icon: 'i:folder' }
        : rootScope,
    })
  }
  if (docs) {
    for (const file of docs.files) {
      candidates.push({ path: file.path, project: DEFAULT_PROJECT, scope: { id: 'docs', label: 'Documents', icon: 'i:notes' } })
    }
  }
  const score = fileNameScorer(query, opts.caseSensitive, opts.regex)
  const ranked = measureSync('filename.rank', { candidates: candidates.length }, () => {
    const sorted = candidates
      .map((item) => ({
        item,
        score: score(item.path),
      }))
      .filter((row): row is { item: FileNameSearchResult; score: number } => row.score !== null)
      .sort((a, b) => a.score - b.score || a.item.path.localeCompare(b.item.path) || a.item.project.localeCompare(b.item.project))
    // Visibility and access checks resolve paths on disk, so only check ranked matches until the page is full.
    const page: FileNameSearchResult[] = []
    for (const { item } of sorted) {
      if (page.length === 50) break
      if (visible(item) && (!opts.allowed || opts.allowed(item.project, item.path))) page.push(item)
    }
    return page
  })
  const workspaceStatus = fileCatalogStatus(WORKSPACE_PROJECT)
  const docsStatus = fileCatalogStatus(DEFAULT_PROJECT)
  const state = workspaceStatus.state === 'stale' || docsStatus.state === 'stale'
    ? 'stale'
    : workspaceStatus.state === 'building' || docsStatus.state === 'building' ? 'building' : 'ready'
  return { state, version: Math.max(workspaceStatus.version, docsStatus.version), results: ranked }
}
