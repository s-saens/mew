import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { HERDR_ADDRESS, isHerdrNameConflict, pickHerdrTerminalName } from './terminal-manager.ts'

test('managed terminal listing accepts base-36 herdr-core addresses', () => {
  for (const address of ['t7', 't24', 't1h', 't2p']) assert.ok(HERDR_ADDRESS.test(address), address)
  for (const address of ['t0', 'mew-t2p', 'T2P', 't2-p']) assert.equal(HERDR_ADDRESS.test(address), false, address)
})

test('pickHerdrTerminalName avoids collisions with any live terminal name', () => {
  const session = 'mewcmd-61470ad0ff50a258'
  const deterministic = `mew-${createHash('sha256').update(session).digest('hex').slice(0, 28)}`
  assert.equal(pickHerdrTerminalName(session, ['mew-other'], () => 'mew-fallback'), deterministic)
  assert.equal(pickHerdrTerminalName(session, [deterministic], () => 'mew-fallback'), 'mew-fallback')
})

test('isHerdrNameConflict detects herdr-core duplicate live terminal name errors', () => {
  assert.equal(isHerdrNameConflict(new Error('a live terminal is already named "mew-90a8720effae75c202d0ea98e1ec"')), true)
  assert.equal(isHerdrNameConflict(new Error('permission denied')), false)
  assert.equal(isHerdrNameConflict('a live terminal is already named "mew-x"'), false)
})
