import test from 'node:test'
import assert from 'node:assert/strict'
import { indexHotview, replacePage } from './hotview-pages.ts'
import { pageSource } from '../../packages/editor/src/editor/page-source.ts'

test('page boundaries preserve metadata, CRLF, fenced code, comments and tables', () => {
  const blocks = ['---\nname: data\n\nfoo: 1\n---', '~~~md\n\n# literal\n~~~', '<!--\n\n# literal\n-->', '| a |\n|---|\n| b |', '# End']
  for (const eol of ['\n', '\r\n']) {
    const parts = blocks.map(block => block.replaceAll('\n', eol))
    const source = parts.join(eol + eol) + eol
    const pages = indexHotview(source, 1)
    assert.deepEqual(pages.map(p => source.slice(p.from, p.to)), parts)
    assert.equal(pages.at(-1)?.heading, 0)
    const updated = replacePage(source, pages, 1, 'short')
    const last = updated.pages.at(-1)!
    assert.equal(updated.source, source.replace(parts[1], 'short'))
    assert.equal(updated.source.slice(last.from, last.to), '# End')
    assert.equal(last.line, updated.source.slice(0, last.from).split('\n').length - 1)
  }
})

test('bound the first page of a long list and preserve untouched source on a heading edit', () => {
  const text = '- item\n'.repeat(300000)
  const pages = indexHotview(text)
  assert.ok(pages[0].to >= 19_699 && pages[0].to < 19_707)
  assert.equal(pages.length, 107)
  const raw = '# A\n\n| a |\n|---|\n| b |'
  const rendered = '# A\n\n| a |\n| --- |\n| b |'
  assert.equal(pageSource(raw, rendered, '# x' + rendered.slice(2)), raw.replace('A', 'xA'))
  assert.equal(pageSource(raw, rendered, rendered.replace('b', 'c')), rendered.replace('b', 'c'))
})
