import fs from 'node:fs'
import path from 'node:path'
import { accessRevision, fileAccess, unrestrictedFiles } from './access-policy.ts'
import type { RequestAuth } from './reqAuth.ts'
import type { ScanTotals } from './workload-profile.ts'
import { projectRoot, resolveProjectPath } from './paths.ts'
import { DOWNLOAD_EXTENSIONS, MEDIA_EXTENSIONS, type TreeNode } from './tree.ts'
import { compileSearchPattern, nonEmptySearchMatches } from './search-pattern.ts'

// 프로젝트 전체(파일 내용) 검색 — Ctrl+Shift+F. 트리(가시성·게스트 필터를 이미 거친 것)에서
// 텍스트 파일만 골라 줄 단위로 훑는다. rg 대신 Node로 도는 이유는 tree.ts가 정한 노출 규칙과
// 게스트 접근 필터를 그대로 재사용하기 위해서다 (레포 규모에선 충분히 빠르다).

export interface SearchMatch {
  /** 1부터 시작하는 줄번호 */
  line: number
  /** 줄 안에서의 매치 시작 문자 오프셋(0부터) */
  column: number
  /** 미리보기용 줄 텍스트(과도하게 길면 잘라낸다) */
  text: string
  /** 미리보기 text 안에서의 UTF-16 오프셋. column은 원문 줄 기준이다. */
  matchStart: number
  matchEnd: number
  /** hover 문맥. 강조 오프셋은 각 text 기준이며 매치가 있는 줄에만 둔다. */
  context?: SearchContextLine[]
}

export interface SearchContextLine {
  line: number
  text: string
  matchStart?: number
  matchEnd?: number
}

export interface SearchFileResult {
  path: string
  matches: SearchMatch[]
}

export interface SearchOptions {
  regex: boolean
  caseSensitive: boolean
}

const MAX_FILES = 4000
const MAX_TOTAL_MATCHES = 2000
const MAX_MATCHES_PER_FILE = 300
const MAX_LINE_LEN = 400
const CONTEXT_LINES = 3
const CONTEXT_WORDS = 10

function matchPreview(line: string, start: number, end: number): Pick<SearchMatch, 'text' | 'matchStart' | 'matchEnd'> {
  const from = line.length > MAX_LINE_LEN ? Math.max(0, start - 24) : 0
  const to = Math.min(line.length, from + MAX_LINE_LEN)
  const prefix = from > 0 ? '…' : ''
  return {
    text: prefix + line.slice(from, to) + (to < line.length ? '…' : ''),
    matchStart: prefix.length + start - from,
    matchEnd: prefix.length + Math.min(end, to) - from,
  }
}

function contextPreview(line: string, start: number, end: number): Pick<SearchMatch, 'text' | 'matchStart' | 'matchEnd'> {
  const beforeStart = Math.max(0, start - MAX_LINE_LEN)
  const afterEnd = Math.min(line.length, end + MAX_LINE_LEN)
  const beforeWords = [...line.slice(beforeStart, start).matchAll(/\S+/gu)]
  const afterWords = [...line.slice(end, afterEnd).matchAll(/\S+/gu)]
  let from = beforeWords.length > CONTEXT_WORDS
    ? beforeStart + beforeWords[beforeWords.length - CONTEXT_WORDS].index
    : beforeStart
  let to = afterWords.length > CONTEXT_WORDS
    ? end + afterWords[CONTEXT_WORDS - 1].index + afterWords[CONTEXT_WORDS - 1][0].length
    : afterEnd

  if (to - from > MAX_LINE_LEN) {
    const matchLength = Math.min(end - start, MAX_LINE_LEN)
    const remaining = MAX_LINE_LEN - matchLength
    let before = Math.min(start - from, Math.floor(remaining / 2))
    const after = Math.min(to - end, remaining - before)
    before = Math.min(start - from, remaining - after)
    from = start - before
    to = start + matchLength + after
  }
  // 생략 위치가 유니코드 보조 평면 문자의 UTF-16 쌍을 나누지 않게 한다.
  if (from > 0 && isSurrogateBoundary(line, from)) from++
  if (to < line.length && isSurrogateBoundary(line, to)) to--
  const prefix = from > 0 ? '…' : ''
  return {
    text: prefix + line.slice(from, to) + (to < line.length ? '…' : ''),
    matchStart: prefix.length + start - from,
    matchEnd: prefix.length + Math.min(end, to) - from,
  }
}

function isSurrogateBoundary(line: string, offset: number): boolean {
  const before = line.charCodeAt(offset - 1)
  const after = line.charCodeAt(offset)
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff
}

function searchMatch(lines: string[], lineIndex: number, start: number, end: number): SearchMatch {
  const context: SearchContextLine[] = []
  for (let index = Math.max(0, lineIndex - CONTEXT_LINES); index <= Math.min(lines.length - 1, lineIndex + CONTEXT_LINES); index++) {
    if (index === lineIndex) {
      context.push({ line: index + 1, ...contextPreview(lines[index], start, end) })
    } else {
      const anchor = Math.min(start, lines[index].length)
      context.push({ line: index + 1, text: contextPreview(lines[index], anchor, anchor).text })
    }
  }
  return { line: lineIndex + 1, column: start, ...matchPreview(lines[lineIndex], start, end), context }
}

/** 트리에서 검색 가능한 텍스트 파일의 상대경로만 평탄화한다 — 미디어·다운로드(바이너리)는 제외 */
export function flattenTextFiles(nodes: TreeNode[], out: string[] = []): string[] {
  for (const node of nodes) {
    if (node.type === 'dir') {
      if (node.children) flattenTextFiles(node.children, out)
    } else {
      const ext = path.extname(node.name).toLowerCase()
      if (MEDIA_EXTENSIONS.has(ext) || DOWNLOAD_EXTENSIONS.has(ext)) continue
      out.push(node.path)
    }
  }
  return out
}

function searchPath(project: string, rel: string, profile?: ScanTotals) {
  if (!profile) return resolveProjectPath(project, rel)
  const started = performance.now()
  try { return resolveProjectPath(project, rel) }
  finally { profile.resolveMs += performance.now() - started }
}

export function searchInProject(
  project: string,
  relPaths: string[],
  query: string,
  opts: SearchOptions,
  profile?: ScanTotals,
): { results: SearchFileResult[]; truncated: boolean } {
  if (!query) return { results: [], truncated: false }
  const regex = compileSearchPattern(query, opts)
  if (profile) profile.scans++
  const results: SearchFileResult[] = []
  let total = 0
  let truncated = relPaths.length > MAX_FILES

  for (const rel of relPaths.slice(0, MAX_FILES)) {
    if (total >= MAX_TOTAL_MATCHES) {
      truncated = true
      break
    }
    let started = 0
    let content: string
    try {
      const file = searchPath(project, rel, profile)
      if (profile) { started = performance.now(); profile.reads++ }
      content = fs.readFileSync(file, 'utf-8')
    } catch {
      continue
    } finally {
      if (profile && started) profile.readMs += performance.now() - started
    }
    // NUL 바이트가 있으면 바이너리로 보고 건너뛴다
    if (content.includes('\u0000')) continue

    const matching = profile ? performance.now() : 0
    const lines = content.split('\n')
    const matches: SearchMatch[] = []
    for (let li = 0; li < lines.length && matches.length < MAX_MATCHES_PER_FILE; li++) {
      const line = lines[li]
      for (const m of nonEmptySearchMatches(regex, line)) {
        matches.push(searchMatch(lines, li, m.index, m.index + m[0].length))
        total++
        if (matches.length >= MAX_MATCHES_PER_FILE || total >= MAX_TOTAL_MATCHES) break
      }
      if (total >= MAX_TOTAL_MATCHES) {
        truncated = true
        break
      }
    }
    if (profile) profile.matchMs += performance.now() - matching
    if (matches.length) results.push({ path: rel, matches })
  }
  return { results, truncated }
}

/** Applies only to already scoped paths. A policy edit invalidates the unrestricted shortcut. */
export function searchReadAhead(auth: RequestAuth, project: string) {
  const revision = accessRevision()
  const open = unrestrictedFiles(auth, project)
  const check = (rel: string) => fileAccess(auth, project, rel).view
  const root = fs.realpathSync.native(projectRoot(project))
  return { root, canRead: (rel: string) => (open && revision === accessRevision()) || check(rel), check }
}

// Read at most three small files ahead. Never defer authorization or resolution
// to a later turn, and consume the promises in catalog order even on read errors.
const READ_WINDOW = 4
const PREFETCH_BYTES = 256 * 1024

function startRead(project: string, rel: string, ahead: boolean, profile?: ScanTotals, prefetch?: ReturnType<typeof searchReadAhead>) {
  try {
    const file = searchPath(project, rel, profile)
    // The catalog skips symlinks. Do not follow a replacement outside the selected scope.
    if (prefetch && fs.realpathSync.native(file) !== path.resolve(prefetch.root, rel)) return Promise.resolve(undefined)
    if (ahead) {
      const stat = fs.statSync(file)
      if (!stat.isFile() || stat.size > PREFETCH_BYTES) return null
    }
    const started = profile ? performance.now() : 0
    const read = fs.promises.readFile(file, 'utf-8').catch(() => undefined)
    if (!profile) return read
    profile.reads++
    return read.finally(() => { profile.readMs += performance.now() - started })
  } catch { return Promise.resolve(undefined) }
}

/** Send matching files in catalog order. Only opt-in fallback scans read ahead. */
export async function searchInProjectProgressively(
  project: string,
  relPaths: string[],
  query: string,
  opts: SearchOptions,
  onResult: (result: SearchFileResult) => void,
  shouldStop: () => boolean = () => false,
  profile?: ScanTotals,
  prefetch?: ReturnType<typeof searchReadAhead>,
): Promise<{ truncated: boolean }> {
  const regex = compileSearchPattern(query, opts)
  if (profile) profile.scans++
  let total = 0
  let truncated = relPaths.length > MAX_FILES
  const files = relPaths.slice(0, MAX_FILES)
  const pending: Promise<string | undefined>[] = []
  for (const [index, rel] of files.entries()) {
    if (shouldStop()) break
    if (total >= MAX_TOTAL_MATCHES) { truncated = true; break }
    if (prefetch && pending.length === 0 && !prefetch.canRead(rel)) continue
    const current = pending.shift() ?? startRead(project, rel, false, profile, prefetch)
    if (prefetch) {
      for (let next = index + pending.length + 1; next < Math.min(index + READ_WINDOW, files.length); next++) {
        if (shouldStop() || !prefetch.canRead(files[next])) break
        const read = startRead(project, files[next], true, profile, prefetch)
        if (!read) break
        pending.push(read)
      }
    }
    const content = await current
    if (shouldStop()) break
    if (content == null || content.includes('\u0000')) continue
    if (prefetch && !prefetch.canRead(rel)) continue
    const matching = profile ? performance.now() : 0
    const lines = content.split('\n')
    const matches: SearchMatch[] = []
    for (const [lineIndex, line] of lines.entries()) {
      if (matches.length >= MAX_MATCHES_PER_FILE) break
      for (const match of nonEmptySearchMatches(regex, line)) {
        matches.push(searchMatch(lines, lineIndex, match.index, match.index + match[0].length))
        total++
        if (matches.length >= MAX_MATCHES_PER_FILE || total >= MAX_TOTAL_MATCHES) break
      }
      if (total >= MAX_TOTAL_MATCHES) { truncated = true; break }
    }
    if (profile) profile.matchMs += performance.now() - matching
    if (matches.length) onResult({ path: rel, matches })
    // 수천 파일 탐색 중에도 다른 요청·SSE flush가 끼어들 수 있게 양보한다.
    if (index % 12 === 11) {
      const yielding = profile ? performance.now() : 0
      await new Promise<void>((resolve) => setImmediate(resolve))
      if (profile) profile.yieldMs += performance.now() - yielding
    }
  }
  return { truncated }
}

/** 한 파일 안의 모든 매치를 치환한 새 내용과 치환 건수를 돌려준다 (디스크 쓰기는 호출자가 담당).
 * 기본 와일드카드 모드는 치환 문자열을 그대로 사용하고, 정규식 모드는 캡처 그룹을 확장한다. */
export function replaceInFile(
  project: string,
  relPath: string,
  query: string,
  replace: string,
  opts: SearchOptions,
): { content: string; count: number } {
  const abs = resolveProjectPath(project, relPath)
  const content = fs.readFileSync(abs, 'utf-8')
  const regex = compileSearchPattern(query, opts)
  let count = 0
  let offset = 0
  const chunks: string[] = []
  for (const match of nonEmptySearchMatches(regex, content)) {
    count++
    chunks.push(content.slice(offset, match.index), opts.regex ? expandSearchReplacement(replace, match) : replace)
    offset = match.index + match[0].length
  }
  chunks.push(content.slice(offset))
  return { content: chunks.join(''), count }
}

/** Preserve the existing per-match $ substitutions without evaluating the user pattern a second time. */
function expandSearchReplacement(replacement: string, match: RegExpExecArray): string {
  return replacement.replace(/\$(\$|&|`|'|[1-9]\d?|<[^>]*>)/g, (token, reference: string) => {
    if (reference === '$') return '$'
    if (reference === '&') return match[0]
    if (reference === '`' || reference === "'") return ''
    if (reference.startsWith('<')) return match.groups ? match.groups[reference.slice(1, -1)] ?? '' : token
    const group = Number(reference)
    if (group < match.length) return match[group] ?? ''
    const first = Number(reference[0])
    return reference.length === 2 && first < match.length ? (match[first] ?? '') + reference[1] : token
  })
}
