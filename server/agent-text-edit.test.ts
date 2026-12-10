import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

test('checked replacements compose unrelated edits and reject stale, ambiguous and unsafe targets', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-text-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  process.env.MEW_WORKSPACE = path.join(dir, 'project')
  process.env.MEW_DATA_DIR = path.join(dir, 'data')
  fs.mkdirSync(process.env.MEW_WORKSPACE)
  const { editAgentText } = await import('./agent-text-edit.ts')
  const auth = { role: 'owner' as const, email: 'owner@test.local', mustChangePassword: false }
  const edit = (expected: string, replacement: string, rel = 'a.ts') => editAgentText(auth, rel, expected, replacement)
  const file = path.join(process.env.MEW_WORKSPACE, 'a.ts')
  fs.writeFileSync(file, '\uFEFFone\r\ntwo\r\n')
  edit('one', 'three')
  edit('two', 'four')
  assert.throws(() => edit('one', 'lost'), /CONFLICT/)
  assert.throws(() => edit('\r\n', 'lost'), /CONFLICT/)
  assert.throws(() => edit('four', 'bad', '../project/a.ts'))
  assert.equal(fs.readFileSync(file, 'utf8'), '\uFEFFthree\r\nfour\r\n')
  fs.writeFileSync(file, Buffer.from([255, 65]))
  assert.throws(() => edit('A', 'B'))
})
