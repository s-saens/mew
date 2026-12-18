import test from 'node:test'
import assert from 'node:assert/strict'
import { moveRowId, orderRows } from './database-row-order.ts'

test('moveRowId places a row before another or at the end', () => {
  assert.deepEqual(moveRowId(['a', 'b', 'c'], 'c', 'a'), ['c', 'a', 'b'])
  assert.deepEqual(moveRowId(['a', 'b', 'c'], 'a', 'c'), ['b', 'a', 'c'])
  assert.deepEqual(moveRowId(['a', 'b', 'c'], 'a', null), ['b', 'c', 'a'])
  assert.deepEqual(moveRowId(['a', 'b'], 'x', null), ['a', 'b'])
  assert.deepEqual(moveRowId(['a', 'b'], 'a', 'x'), ['a', 'b'])
})

test('orderRows follows the id order, renumbers pos and keeps unknown rows last', () => {
  const rows = [{ id: 'a', pos: 0 }, { id: 'b', pos: 1 }, { id: 'n', pos: 2 }, { id: 'c', pos: 3 }]
  assert.deepEqual(orderRows(rows, ['c', 'a', 'b']), [{ id: 'c', pos: 0 }, { id: 'a', pos: 1 }, { id: 'b', pos: 2 }, { id: 'n', pos: 3 }])
})
