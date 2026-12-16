import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { historyParser, projectHistory } from './history-projection.ts'

async function collect<T>(rows: AsyncIterable<T>) {
  const result: T[] = []
  for await (const row of rows) result.push(row)
  return result
}

const line = JSON.stringify({ type: 'user', cwd: '/fixture', message: { content: '검색🚀' } })
async function* input() {
  for (let i = 0; i < 257; i++) yield line
  yield 'x'.repeat(1024 * 1024)
  yield 'broken'
}

test('History projects ordered batches and defers oversized and malformed lines', {
  skip: process.platform !== 'linux' || !fs.existsSync(historyParser),
}, async () => {
  const rows = await collect(projectHistory(input(), 'claude'))
  assert.deepEqual(rows.slice(0, 257), Array(257).fill(['/fixture', 'user', '검색🚀']))
  assert.deepEqual(rows.slice(257), ['x'.repeat(1024 * 1024), 'broken'])
})

test('History preserves all original lines on absent, stalled, incompatible or corrupt helpers', {
  skip: process.platform !== 'linux', timeout: 5000,
}, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'history-projection-'))
  const file = path.join(root, 'helper')
  try {
    for (const script of ['', 'exit 1', 'exec sleep 5', 'echo wrong',
      "echo mew-history-v1; read -r header; echo '[2,[]]'",
      "echo mew-history-v1; read -r header; echo broken"]) {
      if (script) fs.writeFileSync(file, '#!/bin/sh\n' + script, { mode: 0o700 })
      assert.deepEqual(await collect(projectHistory(input(), 'claude', file, 100)), await collect(input()))
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
