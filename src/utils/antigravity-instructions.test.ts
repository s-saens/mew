import assert from 'node:assert/strict'
import test from 'node:test'
import type { AntigravityInstructionsState } from '../../shared/antigravity-instructions.ts'
import { createAntigravityInstructionsSync } from './antigravity-instructions.ts'

test('syncs account Antigravity instructions, migrates legacy cache once, and retries unsaved changes', async () => {
  let server: AntigravityInstructionsState | null = null
  const writes: Array<{ value: AntigravityInstructionsState; initialize: boolean }> = []
  const applied: Array<{ value: boolean | undefined; settled: boolean }> = []
  const errors: unknown[] = []

  const migrated = createAntigravityInstructionsSync(true, {
    read: async () => server,
    write: async (value, initialize) => {
      writes.push({ value, initialize })
      if (!initialize || !server) server = value
      return server
    },
    apply: (value, settled) => applied.push({ value, settled }),
    onError: error => errors.push(error),
  })
  migrated.refresh()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(writes, [{ value: { disableMewInstructions: true }, initialize: true }])
  assert.deepEqual(server, { disableMewInstructions: true })
  assert.deepEqual(applied.at(-1), { value: true, settled: true })
  migrated.dispose()

  let failWrite = true
  const remoteChanged = createAntigravityInstructionsSync(undefined, {
    read: async () => server,
    write: async (value, initialize) => {
      writes.push({ value, initialize })
      if (failWrite) throw new Error('offline')
      server = value
      return server
    },
    apply: (value, settled) => applied.push({ value, settled }),
    onError: error => errors.push(error),
  })
  remoteChanged.refresh()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(applied.at(-1), { value: true, settled: true })

  remoteChanged.save(false)
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(errors.length, 1)
  assert.deepEqual(server, { disableMewInstructions: true })

  failWrite = false
  remoteChanged.refresh()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(server, { disableMewInstructions: false })
  assert.deepEqual(applied.at(-1), { value: false, settled: true })
  remoteChanged.dispose()
})
