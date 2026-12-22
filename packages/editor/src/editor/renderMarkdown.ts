import MarkdownIt from 'markdown-it'
// @ts-expect-error The plugin ships no type declarations.
import tasks from 'markdown-it-task-lists'
import { setupAnnotations, setupFileLinks } from './markdownRules.ts'

// Match tiptap-markdown's block renderer. Its DOM normalization and the
// schema-specific hooks still run in the editor, after this string arrives.
export function createMarkdownRenderer() {
  const md = new MarkdownIt({ html: true, breaks: false, linkify: false })
  md.use(tasks)
  setupAnnotations(md)
  setupFileLinks(md)
  const strip = (html: string) => html.length > 1 && html.endsWith('\n') ? html.slice(0, -1) : html
  for (const key of ['hardbreak', 'softbreak', 'fence', 'code_block']) {
    const rule = md.renderer.rules[key]!
    md.renderer.rules[key] = (...args) => strip(rule(...args))
  }
  const render = md.renderer.renderToken.bind(md.renderer)
  md.renderer.renderToken = (...args) => strip(render(...args))
  return (source: string) => md.render(source)
}
