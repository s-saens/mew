import { GFM, parser } from '@lezer/markdown'
import { parseFragment, type DefaultTreeAdapterMap } from 'parse5'

type Rewrite = (href: string, wiki?: boolean, label?: string) => { href: string; label?: string }
type Edit = { from: number; to: number; text: string }

const wikiLink = /\[\[([^\]\n|]+)(?:\|[^\]\n]*)?\]\]/y
// Markdown destinations can spell a filename with an HTML character reference.
function markdownHref(source: string): string {
  return source.replace(/&(?:#[0-9]+|#x[0-9a-f]+|[a-z][a-z0-9]+);/gi, entity => {
    const [node] = parseFragment(entity).childNodes
    return node && 'value' in node ? node.value : entity
  })
}

const markdown = parser.configure([GFM, {
  defineNodes: ['WikiLink'],
  parseInline: [{
    name: 'WikiLink', before: 'Link',
    parse(context, char, position) {
      if (char !== 91 || context.char(position + 1) !== 91 || context.char(position - 1) === 33) return -1
      wikiLink.lastIndex = position - context.offset
      const match = wikiLink.exec(context.text)
      return match ? context.addElement(context.elt('WikiLink', position, position + match[0].length)) : -1
    },
  }],
}])

function mediaEdits(html: string, offset: number, rewrite: Rewrite, edits: Edit[]) {
  if (!/<(?:img|audio|video|source)\b/i.test(html)) return
  const visit = (node: DefaultTreeAdapterMap['node']) => {
    if ('tagName' in node) {
      if (/^(?:pre|code|script|style|textarea|template)$/.test(node.tagName)) return
      if (/^(?:img|audio|video|source)$/.test(node.tagName)) {
        const attribute = node.attrs.find(attr => attr.name === 'src')
        const location = node.sourceCodeLocation?.attrs?.src
        if (attribute && location) {
          const href = rewrite(attribute.value).href
          if (href !== attribute.value) {
            const raw = html.slice(location.startOffset, location.endOffset)
            const prefix = /^src\s*=\s*(["']?)/i.exec(raw)!
            const quote = prefix[1]
            let text = href.replaceAll('&', '&amp;')
            if (quote === '"') text = text.replaceAll('"', '&quot;')
            if (quote === "'") text = text.replaceAll("'", '&#39;')
            edits.push({ from: offset + location.startOffset + prefix[0].length, to: offset + location.endOffset - quote.length, text })
          }
        }
      }
    }
    if ('childNodes' in node) node.childNodes.forEach(visit)
  }
  visit(parseFragment(html, { sourceCodeLocationInfo: true }))
}

/** Change only destination spans, retaining the document's original Markdown and HTML. */
export function rewriteMarkdownDestinations(content: string, rewrite: Rewrite): string {
  if (!content.includes('[') && !/<(?:img|audio|video|source)\b/i.test(content)) return content
  const header = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(content)?.[0] ?? ''
  const body = content.slice(header.length)
  const edits: Edit[] = []
  markdown.parse(body).iterate({ enter(node) {
    if (node.name === 'HTMLTag' || node.name === 'HTMLBlock') {
      mediaEdits(body.slice(node.from, node.to), node.from, rewrite, edits)
    } else if (node.name === 'WikiLink') {
      const from = node.from + 2
      const href = body.slice(from, node.to - 2).split('|', 1)[0]
      const result = rewrite(href, true)
      if (result.href !== href) edits.push({ from, to: from + href.length, text: result.href })
    } else if (node.name === 'Link' || node.name === 'Image' || node.name === 'LinkReference') {
      const url = node.node.getChild('URL')
      if (!url) return
      const angled = body[url.from] === '<'
      const from = url.from + Number(angled), to = url.to - Number(angled)
      const href = markdownHref(body.slice(from, to))
      const [open, close] = node.name === 'Link' ? node.node.getChildren('LinkMark') : []
      const label = close && body.slice(open.to, close.from)
      const result = rewrite(href, false, label)
      if (result.href !== href) edits.push({ from, to, text: result.href })
      if (result.label !== undefined && result.label !== label) edits.push({ from: open.to, to: close.from, text: result.label })
    }
  } })
  if (!edits.length) return content
  let start = 0
  const chunks = [header]
  for (const edit of edits.sort((a, b) => a.from - b.from)) {
    chunks.push(body.slice(start, edit.from), edit.text)
    start = edit.to
  }
  return chunks.join('') + body.slice(start)
}
