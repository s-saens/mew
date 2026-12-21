import test from 'node:test'
import assert from 'node:assert/strict'
import { HERDR_ADDRESS } from './terminal-manager.ts'

test('managed terminal listing accepts base-36 herdr-core addresses', () => {
  for (const address of ['t7', 't24', 't1h', 't2p']) assert.ok(HERDR_ADDRESS.test(address), address)
  for (const address of ['t0', 'mew-t2p', 'T2P', 't2-p']) assert.equal(HERDR_ADDRESS.test(address), false, address)
})
