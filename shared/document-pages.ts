import { rewriteMarkdownDestinations } from './markdown-link-destinations.ts'

export type DocumentPageMove = { from: string; to: string; directory?: boolean }
export type DocumentPageMutation = { path: string; moves: DocumentPageMove[]; changed: string[]; relativeOnly?: boolean; removed?: { path: string; directory: boolean } }

export function representativeName(directory: string): string { return `_${directory.split('/').pop()}.md` }
export function representativeNames(directory: string): string[] { return [representativeName(directory), '_MOC.md', 'MOC.md'] }
export function pageRepresentative<T extends { name: string; type: string }>(directory: string, children: readonly T[]): T | undefined {
  for (const name of representativeNames(directory)) { const found = children.find(node => node.type === 'file' && node.name === name); if (found) return found }
}
export function documentPageTarget(file: string): string {
  const parts = file.split('/'), name = parts.pop()!, directory = parts.join('/')
  return name === representativeName(directory) || name === 'MOC.md' || name === '_MOC.md' ? directory : file
}
/** Representative candidates of the page folder that contains `file`; root pages have none. */
export function pageParentCandidates(file: string): string[] {
  const target = documentPageTarget(file), cut = target.lastIndexOf('/')
  if (cut < 0) return []
  const directory = target.slice(0, cut)
  return representativeNames(directory).map(name => `${directory}/${name}`)
}
/** The filename used by /page, including when a child later becomes a folder. */
export function documentPageLinkLabel(path: string): string {
  const target = documentPageTarget(path)
  const name = target.split('/').pop() ?? ''
  return target === path ? name.replace(/\.md$/i, '') : name
}

const titleWords = new Map([
  ['ai', 'AI'], ['api', 'API'], ['cli', 'CLI'], ['db', 'DB'], ['dom', 'DOM'], ['gpu', 'GPU'], ['json', 'JSON'],
  ['mcp', 'MCP'], ['nat', 'NAT'], ['oauth', 'OAuth'], ['os', 'OS'], ['pdf', 'PDF'], ['posix', 'POSIX'], ['rag', 'RAG'],
  ['ui', 'UI'], ['ux', 'UX'], ['wsl', 'WSL'], ['android', 'Android'], ['github', 'GitHub'], ['google', 'Google'],
  ['hotview', 'Hotview'], ['linux', 'Linux'], ['mac', 'Mac'], ['markdown', 'Markdown'], ['mew', 'mew'], ['mewcat', 'Mewpet'], ['mewpet', 'Mewpet'],
  ['postgres', 'Postgres'], ['tmux', 'tmux'], ['windows', 'Windows'],
])
export function documentPageLabel(path: string): string {
  const base = (path.split('/').pop() ?? path).replace(/\.md$/i, '').replace(/^_/, '')
  if (!base || /^_?MOC$/i.test(base)) return ''
  if (!/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(base)) return base
  return base.split(/[-_\s]+/).filter(Boolean).map(part => {
    const lower = part.toLocaleLowerCase('en-US')
    return titleWords.get(lower) ?? lower.replace(/^\p{L}/u, char => char.toLocaleUpperCase('en-US'))
  }).join(' ')
}
export function remapPagePath(path: string, moves: readonly DocumentPageMove[]): string {
  let best: DocumentPageMove | undefined
  for (const move of moves) {
    if (best && best.from.length >= move.from.length) continue
    if (path === move.from || (move.directory && path.startsWith(`${move.from}/`))) best = move
  }
  return best ? best.to + path.slice(best.from.length) : path
}

function normalized(path: string): string {
  const parts: string[] = []
  for (const part of path.split('/')) {
    if (!part || part === '.') continue
    if (part === '..' && parts.length && parts.at(-1) !== '..') parts.pop()
    else parts.push(part)
  }
  return parts.join('/')
}
function relative(from: string, to: string): string {
  const a = normalized(from).split('/').filter(Boolean), b = normalized(to).split('/').filter(Boolean)
  let i = 0; while (i < a.length && a[i] === b[i]) i++
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/') || '.'
}
const parent = (path: string) => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''

/** Rebase link destinations and keep default child-page labels in step with their filenames. */
export function rewritePageLinks(content: string, oldPath: string, newPath: string, moves: readonly DocumentPageMove[], options: { relativeOnly?: boolean } = {}): string {
  const oldDir = parent(oldPath), newDir = parent(newPath)
  if (oldDir === newDir) {
    if (!moves.length) return content
    // A link to a moved file must mention its name (possibly without .md). Escapes
    // and entities can hide that spelling, so leave those documents to the parser.
    if (moves.every(move => !move.directory) && !/%[0-9a-f]{2}|\\|&[#a-z]/i.test(content)
        && !moves.some(move => content.includes(move.from.split('/').at(-1)!.replace(/\.md$/i, '')))) return content
  }
  const page = documentPageTarget(oldPath)
  const childRoot = page === oldPath ? page.replace(/\.md$/i, '') : page
  const rewrite = (href: string, wiki = false, label?: string) => {
    const original = { href, label }
    if (!href || /^(?:[a-z][a-z\d+.-]*:|\/\/|\/api\/|[?#])/i.test(href) || (options.relativeOnly && href.startsWith('/'))) return original
    const split = href.search(/[?#]/), suffix = split < 0 ? '' : href.slice(split), raw = split < 0 ? href : href.slice(0, split)
    let decoded: string; try { decoded = decodeURIComponent(raw.replace(/\\([ !-/:-@[-`{-~])/g, '$1')) } catch { return original }
    const absolute = raw.startsWith('/')
    let target = normalized(absolute ? decoded.slice(1) : `${oldDir}/${decoded}`)
    if (wiki && !absolute) {
      const candidates = [target, `${target}.md`, normalized(decoded), `${normalized(decoded)}.md`]
      const moved = candidates.find(candidate => remapPagePath(candidate, moves) !== candidate)
      if (moved) target = moved
      else if (!decoded.includes('/')) return original // An unchanged vault-wide page name remains valid after moving its source.
    }
    let moved = remapPagePath(target, moves)
    let implicitMarkdownExtension = false
    if (moved === target && !/\.[^/]+$/.test(target)) {
      const candidate = remapPagePath(`${target}.md`, moves)
      if (candidate !== `${target}.md`) {
        moved = candidate
        implicitMarkdownExtension = true
      }
    }
    if (moved === target && (absolute || oldDir === newDir)) return original
    // Moving a whole subtree can leave a relative destination exactly as written.
    if (!absolute && moved === normalized(`${newDir}/${decoded}`)) return original
    let result = absolute ? `/${moved}` : relative(newDir, moved)
    if (raw.startsWith('./') && !result.startsWith('../') && result !== '.') result = './' + result
    if (decoded.endsWith('/') && !result.endsWith('/')) result += '/'
    if (implicitMarkdownExtension && result.endsWith('.md')) result = result.slice(0, -3)
    const isChild = target !== oldPath && (!childRoot || target.startsWith(childRoot + '/'))
    if (label !== undefined && !absolute && isChild && /\.md$/i.test(target) && target !== moved) {
      const oldLabel = documentPageLinkLabel(target), newLabel = documentPageLinkLabel(moved)
      if (oldLabel !== newLabel && label.replace(/\\([!-/:-@[-`{-~])/g, '$1') === oldLabel) {
        // Escape Markdown delimiters so a page name remains literal text in a link.
        label = newLabel.replace(/[\\[\]*_`~<&|]/g, '\\$&')
      }
    }
    const newHref = result.split('/').map(encodeURIComponent).join('/').replace(/[()]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase()) + suffix
    return { href: newHref, label }
  }
  return rewriteMarkdownDestinations(content, rewrite)
}
