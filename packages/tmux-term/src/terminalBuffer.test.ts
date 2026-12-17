import test from 'node:test'
import assert from 'node:assert/strict'
import { serializeTerminalBuffer, type TerminalBufferLike, type TerminalBufferLineLike } from './terminalBuffer.ts'

function makeBuffer(rows: Array<{ text: string; isWrapped?: boolean }>): TerminalBufferLike {
  const lines: TerminalBufferLineLike[] = rows.map(row => ({
    isWrapped: Boolean(row.isWrapped),
    translateToString(trimRight = false) {
      return trimRight ? row.text.trimEnd() : row.text
    },
  }))
  return {
    length: lines.length,
    getLine: y => lines[y],
  }
}

test('serializeTerminalBuffer joins scrollback and visible lines and trims trailing empty rows', () => {
  const buffer = makeBuffer([
    { text: '$ echo hello   ' },
    { text: 'hello   ' },
    { text: '' },
    { text: '$ ls   ' },
    { text: '   ' },
    { text: '' },
  ])
  assert.equal(serializeTerminalBuffer(buffer), '$ echo hello\nhello\n\n$ ls')
})

test('serializeTerminalBuffer rejoins soft-wrapped rows without losing boundary spaces', () => {
  const buffer = makeBuffer([
    { text: 'https://example.com/path/ ' },
    { text: 'continued-segment', isWrapped: true },
    { text: '/end   ', isWrapped: true },
    { text: 'next line  ' },
  ])
  assert.equal(
    serializeTerminalBuffer(buffer),
    'https://example.com/path/ continued-segment/end\nnext line',
  )
})

test('serializeTerminalBuffer returns empty string for blank buffer', () => {
  const buffer = makeBuffer([{ text: '   ' }, { text: '' }])
  assert.equal(serializeTerminalBuffer(buffer), '')
})
