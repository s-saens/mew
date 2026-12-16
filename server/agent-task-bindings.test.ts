import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-task-bindings-'))
process.env.MEW_DATA_DIR = directory
const { readTaskBindings, writeTaskBindings } = await import('./agent-task-bindings.ts')
after(() => fs.rmSync(directory, { recursive: true, force: true }))

test('bindings saved as agent set ids are read as runtime, model and effort', () => {
  fs.writeFileSync(path.join(directory, 'agent-sets.json'), JSON.stringify([{ id: 'old', name: 'Old', role: 'role', runtime: 'claude', modelId: 'opus', thinkingId: 'high', thinkingConfigId: 'effort' }]))
  fs.writeFileSync(path.join(directory, 'agent-task-bindings.json'), JSON.stringify({ assistant: 'old', schedule: 'deleted' }))
  const choice = { runtime: 'claude', modelId: 'opus', thinkingId: 'high', thinkingConfigId: 'effort' }
  assert.deepEqual(readTaskBindings(), { assistant: choice })
  assert.deepEqual(writeTaskBindings({ gitCommit: choice }), { gitCommit: choice })
  assert.deepEqual(readTaskBindings(), { gitCommit: choice })
  assert.throws(() => writeTaskBindings({ gitCommit: { runtime: 'tmux', modelId: '' } }))
})
