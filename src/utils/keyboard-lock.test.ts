import test from 'node:test'
import assert from 'node:assert/strict'
import { APP_KEYBOARD_KEYS } from './keyboard-lock.ts'

test('workspace keyboard lock leaves function keys available', () => {
  for (let index = 1; index <= 12; index++) {
    assert.equal(APP_KEYBOARD_KEYS.includes(`F${index}`), false)
  }
})
