import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { revealClaudeSession } from './claude-session-visibility.ts'
import { resolvedSpec } from './agentRuntimes.ts'

test('hidden Claude sessions become listable in place, with a backup', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-claude-visibility-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'session.jsonl'), backups = path.join(dir, 'backup')
  const quoted = JSON.stringify({ entrypoint: 'cli', text: '"entrypoint":"sdk-ts"' })
  const original = `{"entrypoint":"sdk-ts","text":"한글"}\n${quoted}\n{"entrypoint":"sdk-ts"}\n`
  fs.writeFileSync(file, original)
  fs.utimesSync(file, 1000, 1000)

  assert.equal(revealClaudeSession(file, backups, false), 2)
  assert.equal(fs.readFileSync(file, 'utf8'), original, 'dry run does not write')

  assert.equal(revealClaudeSession(file, backups, true), 2)
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(lines.map(line => line.entrypoint), ['mew', 'cli', 'mew'])
  assert.equal(lines[1].text, '"entrypoint":"sdk-ts"', 'conversation text is untouched')
  assert.equal(fs.statSync(file).size, Buffer.byteLength(original))
  assert.equal(fs.statSync(file).mtimeMs, 1_000_000)
  assert.equal(fs.readFileSync(path.join(backups, 'session.jsonl'), 'utf8'), original)
  assert.equal(revealClaudeSession(file, backups, true), 0, 'running again is a no-op')
})

test('Claude is spawned with an entrypoint the resume picker lists', () => {
  assert.equal(resolvedSpec('claude')!.env!.CLAUDE_CODE_ENTRYPOINT, 'mew')
})
