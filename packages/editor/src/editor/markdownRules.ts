import type MarkdownIt from 'markdown-it'

const configuredParsers = new WeakSet<MarkdownIt>()
export function setupAnnotations(markdown: MarkdownIt) {
  if (configuredParsers.has(markdown)) return
  configuredParsers.add(markdown)
  // An inline rule leaves escaped markers, code spans, and fenced code untouched.
  markdown.inline.ruler.before('emphasis', 'mew_annotation', (state, silent) => {
    if (state.src.charCodeAt(state.pos) !== 94) return false
    const match = /^\^\[([1-9]\d*)\]/.exec(state.src.slice(state.pos))
    if (!match || !Number.isSafeInteger(Number(match[1]))) return false
    if (!silent) {
      const token = state.push('html_inline', '', 0)
      token.content = `<sup data-annotation-number="${match[1]}">${match[1]}</sup>`
    }
    state.pos += match[0].length
    return true
  })
}

const localFileParsers = new WeakSet<MarkdownIt>()
export function setupFileLinks(md: MarkdownIt) {
  if (localFileParsers.has(md)) return
  const validate = md.validateLink.bind(md)
  md.validateLink = href => /^file:\/\/(?:localhost)?\//i.test(href) || validate(href)
  localFileParsers.add(md)
}
