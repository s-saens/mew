import { createRequire } from 'node:module'
import type * as Lexer from 'es-module-lexer'
import { parse, parseFragment, serialize, type DefaultTreeAdapterTypes } from 'parse5'
import { PORT_PREVIEW_PREFIX, PORT_PREVIEW_WS_PREFIX } from '../../shared/port-preview.ts'
import { rewritePreviewLocation, previewLocationRuntime } from './location.ts'
import { directPreviewRuntime } from './direct-runtime.ts'
import { previewBase, type PreviewSession } from './session.ts'

// Port preview is optional: load the lexer and its wasm on the first previewed document (docs: process-memory).
let lexer: Promise<typeof Lexer> | null = null
let parseImports: typeof Lexer.parse
function moduleLexer() {
  return lexer ??= (async () => {
    const loaded = createRequire(import.meta.url)('es-module-lexer') as typeof Lexer
    await loaded.init()
    return loaded
  })()
}
const urlAttributes = new Set(['action', 'background', 'cite', 'data', 'formaction', 'href', 'manifest', 'poster', 'src'])
const jsTypes = new Set(['', 'module', 'text/javascript', 'application/javascript', 'text/ecmascript', 'application/ecmascript'])

function resourceUrl(raw: string, target: URL, session: PreviewSession): string {
  if (!raw || raw.startsWith('#') || raw.startsWith(previewBase(session) + '/')) return raw
  // The remote tab already lives at the app's path on its own origin.
  if (session.remote && !/^(?:https?:)?\/\//i.test(raw.trimStart())) return raw
  try {
    const url = new URL(raw, target)
    if (url.origin !== session.origin || url.username || url.password) return raw
    const path = url.pathname + url.search + url.hash
    if (session.remote) return path.startsWith('//') ? '/.' + path : path
    return previewBase(session) + path
  } catch { return raw }
}

function cssUrls(source: string, target: URL, session: PreviewSession): string {
  return source.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (original, quote, url) => {
    const mapped = resourceUrl(url, target, session)
    return mapped === url ? original : 'url(' + quote + mapped + quote + ')'
  })
    .replace(/(@import\s+)(["'])([^"']+)\2/gi, (_all, start, quote, url) => start + quote + resourceUrl(url, target, session) + quote)
}

function moduleUrls(source: string, target: URL, session: PreviewSession): string {
  if (!session.remote) source = rewritePreviewLocation(source)
  let imports: ReturnType<typeof parseImports>[0]
  try { [imports] = parseImports(source) } catch { return source }
  const edits: { start: number; end: number; replacement: string }[] = []
  for (const entry of imports) {
    if (entry.type === 'import-meta') continue
    if (entry.type === 'dynamic' && (!entry.specifier || entry.glob)) {
      if (session.remote) continue
      // Vite and other module loaders compute root-relative URLs at runtime.
      // Separate insertions keep nested import expressions and their options intact.
      edits.push({ start: entry.start, end: entry.start, replacement: '(globalThis.__MEW_PORT_PREVIEW_IMPORT__ ?? (value => value))(' })
      edits.push({ start: entry.end, end: entry.end, replacement: ', ' + JSON.stringify(target.href) + ')' })
      continue
    }
    if (!entry.specifier || !/^(?:[./]|https?:\/\/)/i.test(entry.specifier)) continue
    const rewritten = resourceUrl(entry.specifier, target, session)
    if (rewritten === entry.specifier) continue
    const start = entry.type === 'dynamic' ? entry.start : entry.start - 1
    const end = entry.type === 'dynamic' ? entry.end : entry.end + 1
    edits.push({ start, end, replacement: JSON.stringify(rewritten) })
  }
  for (const { start, end, replacement } of edits.sort((a, b) => b.start - a.start)) {
    source = source.slice(0, start) + replacement + source.slice(end)
  }
  return source
}

async function embedRuntime(target: URL, session: PreviewSession, base?: URL) {
  const cookies = (await session.cookies.getCookies(target.href)).filter(cookie => !cookie.httpOnly)
  const config = JSON.stringify({
    virtualUrl: target.href, resourceBase: base?.href,
    basePath: previewBase(session),
    socketPath: PORT_PREVIEW_WS_PREFIX + '/' + session.token,
    controlPath: PORT_PREVIEW_PREFIX + '/control/' + session.token,
    storagePrefix: session.shortcut ? 'mew-app:' + session.origin + ':' : undefined,
    storage: { local: [...session.storage.local], session: [...session.storage.session] },
    cookies: cookies.map(cookie => [cookie.key, cookie.value]),
  }).replaceAll('<', '\\u003c')
  return parseFragment('<script>(()=>{const c=' + config + ';' + previewLocationRuntime + ';' + directPreviewRuntime + '})();</script>')
}

async function htmlDocument(source: string, target: URL, session: PreviewSession) {
  const document = parse(source)
  const element = (tag: string) => (node: DefaultTreeAdapterTypes.Node): node is DefaultTreeAdapterTypes.Element => 'tagName' in node && node.tagName === tag
  const html = document.childNodes.find(element('html'))
  const head = html?.childNodes.find(element('head'))
  const baseHref = head?.childNodes.find(element('base'))?.attrs.find(attribute => attribute.name === 'href')?.value
  let base: URL | undefined
  if (baseHref) {
    try { base = new URL(baseHref, target) } catch { /* The document URL is the fallback base. */ }
  }
  const resourceBase = base ?? target
  const visit = (node: DefaultTreeAdapterTypes.Node) => {
    if ('tagName' in node) {
      const equiv = node.attrs.find(attribute => attribute.name === 'http-equiv')?.value.toLowerCase()
      if (!session.remote) {
        // Rewriting invalidates hashes, and a nonce policy would block the injected runtime.
        node.attrs = node.attrs.filter(attribute => attribute.name !== 'integrity' && attribute.name !== 'nonce')
        if (node.tagName === 'meta' && equiv === 'content-security-policy') node.attrs = []
      }
      for (const attribute of node.attrs) {
        if (urlAttributes.has(attribute.name)) attribute.value = resourceUrl(attribute.value, node.tagName === 'base' ? target : resourceBase, session)
        else if (attribute.name === 'style') attribute.value = cssUrls(attribute.value, resourceBase, session)
        else if (attribute.name === 'srcset' && !attribute.value.trim().startsWith('data:')) {
          attribute.value = attribute.value.split(',').map(value => value.replace(/^(\s*)(\S+)/, (_match, space, url) => space + resourceUrl(url, resourceBase, session))).join(',')
        } else if (node.tagName === 'meta' && equiv === 'refresh' && attribute.name === 'content') {
          attribute.value = attribute.value.replace(/(url\s*=\s*)(.*)/i, (_match, label, raw) => label + resourceUrl(raw.trim().replace(/^['"]|['"]$/g, ''), resourceBase, session))
        }
      }
      const type = node.attrs.find(attribute => attribute.name === 'type')?.value.toLowerCase() ?? ''
      for (const child of node.childNodes) {
        if (!('value' in child)) continue
        if (node.tagName === 'style') child.value = cssUrls(child.value, resourceBase, session)
        if (node.tagName === 'script' && jsTypes.has(type)) child.value = moduleUrls(child.value, resourceBase, session)
      }
      if ('content' in node) visit(node.content)
    }
    if ('childNodes' in node) node.childNodes.forEach(visit)
  }
  visit(document)
  if (!head) throw new Error('App HTML has no head')
  const bootstrap = session.remote ? parseFragment('<script src="/__mew_preview_runtime.js"></script>') : await embedRuntime(target, session, base)
  for (const script of bootstrap.childNodes) {
    script.parentNode = head
    head.childNodes.unshift(script)
  }
  return serialize(document)
}

export async function previewDocument(body: Buffer, contentType: string, target: URL, session: PreviewSession) {
  parseImports = (await moduleLexer()).parse
  const source = body.toString('utf8')
  if (/html/i.test(contentType)) return htmlDocument(source, target, session)
  if (/css/i.test(contentType)) return cssUrls(source, target, session)
  if (/javascript|ecmascript/i.test(contentType)) {
    return !session.remote && target.pathname.startsWith('/_next/') ? body : moduleUrls(source, target, session)
  }
  return cssUrls(source, target, session).replace(/(\b(?:href|src|action|poster|data)\s*=\s*)(["'])([^"']+)\2/gi,
    (_match, start, quote, url) => start + quote + resourceUrl(url, target, session) + quote)
}
