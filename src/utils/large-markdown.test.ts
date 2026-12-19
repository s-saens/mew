import assert from 'node:assert/strict'
import test from 'node:test'
import { ChangeSet, Text } from '@codemirror/state'
import { largeMarkdown, patchSource } from './large-markdown.ts'

test('only large Markdown qualifies for paged Hotview and incremental Plain edits', () => {
  const text = 'a'.repeat(1_000_000)
  assert.ok(largeMarkdown('a.md', text))
  assert.ok(!largeMarkdown('a.md', text.slice(1)))
  assert.ok(!largeMarkdown('a.svg', text))
})

test('disjoint edits and undo preserve all untouched source including Unicode and fences', () => {
  const source = '# 🐈\n\n~~~\n' + '한글\n'.repeat(100_000) + '~~~\n'
  const doc = Text.of(source.split('\n'))
  const changes = ChangeSet.of([{ from: 2, to: 4, insert: 'a\nb' }, { from: 100, to: 150 }, { from: source.length, insert: 'end' }], doc.length)
  const next = patchSource(source, changes)
  assert.equal(next, changes.apply(doc).toString())
  assert.equal(patchSource(next, changes.invert(doc)), source)
})
