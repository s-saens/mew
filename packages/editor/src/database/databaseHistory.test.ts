import test from 'node:test'
import assert from 'node:assert/strict'
import { createDatabaseHistory } from './databaseHistory.ts'

test('database history undoes, redoes, branches and drops failed steps', async () => {
  const log: string[] = []
  const history = createDatabaseHistory()
  const step = (name: string) => ({ undo: async () => { log.push(`undo ${name}`) }, redo: async () => { log.push(`redo ${name}`) } })
  history.record(step('a'))
  history.record(step('b'))
  assert.equal(await history.undo(), true)
  assert.equal(await history.undo(), true)
  assert.equal(await history.undo(), false)
  assert.equal(await history.redo(), true)
  history.record(step('c'))
  assert.equal(await history.redo(), false, 'a new edit clears redo')
  assert.deepEqual(log, ['undo b', 'undo a', 'redo a'])
  history.record({ undo: async () => { throw new Error('gone') }, redo: async () => {} })
  await assert.rejects(history.undo(), /gone/)
  assert.equal(await history.undo(), true, 'the failed step is dropped and the next one runs')
  assert.equal(log.at(-1), 'undo c')
})
