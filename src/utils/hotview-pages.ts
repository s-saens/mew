export type Page = { from: number; to: number; line: number; heading: number }

// Split only between blocks. Keep separators outside the editable slice so
// Markdown serialization cannot join the last paragraph to the next page.
export function indexHotview(source: string, target = 19_700): Page[] {
  const pages: Page[] = []
  let page = { from: 0, to: 0, line: 0, heading: 0 }
  let line = 0, heading = 0, end = 0
  let fence = ''
  let metadata = /^---\r?\n/.test(source)
  let comment = false
  for (let at = 0; at < source.length; line++) {
    const newline = source.indexOf('\n', at)
    const next = newline < 0 ? source.length : newline + 1
    const text = source.slice(at, newline < 0 ? next : newline).replace(/\r$/, '')
    if (metadata) {
      if (line && /^---\s*$/.test(text)) metadata = false
    } else if (comment) {
      comment = !text.includes('-->')
    } else if (fence) {
      const trimmed = text.trim()
      if (trimmed.startsWith(fence) && !trimmed.split(fence[0]).join('')) fence = ''
    } else if (text.trim()) {
      const blank = at - end >= (source[end] === '\r' ? 3 : 2)
      const newBlock = /^(?:[-+*]\s+|#{1,6}\s+)/.test(text)
      if (at - page.from >= target && end > page.from && (blank || newBlock) && /^\S/.test(text) && !/^---\s*$/.test(text)) {
        pages.push({ ...page, to: end })
        page = { from: at, to: 0, line, heading }
      }
      fence = /^ {0,3}(`{3,}|~{3,})/.exec(text)?.[1] ?? ''
      comment = /^\s*<!--/.test(text) && !text.includes('-->')
      if (/^ {0,3}#{1,6}\s/.test(text)) heading++
    }
    if (text.trim()) end = at + text.length
    at = next
  }
  pages.push({ ...page, to: end || source.length })
  return pages
}

export function replacePage(source: string, pages: Page[], index: number, value: string) {
  const page = pages[index]
  const old = source.slice(page.from, page.to)
  const delta = value.length - old.length
  const lines = (s: string) => s.match(/\n/g)?.length ?? 0
  const headings = (s: string) => s.match(/^ {0,3}#{1,6}\s/gm)?.length ?? 0
  const lineDelta = lines(value) - lines(old)
  const headingDelta = headings(value) - headings(old)
  return {
    source: source.slice(0, page.from) + value + source.slice(page.to),
    pages: pages.map((p, i) => i < index ? p : i === index ? { ...p, to: p.to + delta } : {
      from: p.from + delta, to: p.to + delta, line: p.line + lineDelta, heading: p.heading + headingDelta,
    }),
  }
}
