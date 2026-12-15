import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import { isNodeAdapter, withAdapterHeapLimit } from './adapter-heap.ts'

test('Node adapters start with a capped young generation that their children do not inherit', () => {
  const nodeOptions = withAdapterHeapLimit('--no-warnings')
  assert.equal(withAdapterHeapLimit(nodeOptions), nodeOptions, 'adding the limit twice changes nothing')
  // The child reports V8's limit and the environment it would pass on to its own children.
  const report = execFileSync(process.execPath, ['-e', `
    const v8 = require('node:v8')
    console.log(JSON.stringify({ env: process.env.NODE_OPTIONS ?? null,
      newSpace: v8.getHeapSpaceStatistics().find(space => space.space_name === 'new_space').space_size }))
  `], { env: { ...process.env, NODE_OPTIONS: nodeOptions }, encoding: 'utf8' })
  const { env, newSpace } = JSON.parse(report)
  assert.equal(env, '--no-warnings')
  assert.ok(newSpace <= 8 * 1024 * 1024, `new space ${newSpace} exceeds two 4 MB semispaces`)
  assert.equal(isNodeAdapter('/x/node_modules/.bin/claude-agent-acp'), true)
  assert.equal(isNodeAdapter('C:\\x\\codex-acp.cmd'), true)
  assert.equal(isNodeAdapter('/usr/bin/kimi'), false)
})
