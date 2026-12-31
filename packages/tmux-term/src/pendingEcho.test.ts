import test from 'node:test'
import assert from 'node:assert/strict'
import { remainingEcho } from './pendingEcho.ts'

test('echoed characters leave the pending text as the cursor passes them', () => {
  assert.equal(remainingEcho('한글', 0), '한글')
  assert.equal(remainingEcho('한글', 2), '글')
  assert.equal(remainingEcho('한 글', 3), '글')
  assert.equal(remainingEcho('한글', 4), '')
  // 줄 끝에 한 칸이 남아 넓은 글자가 다음 줄로 넘어간 경우
  assert.equal(remainingEcho('한글', 3), '글')
})

test('unexpected cursor movement discards the pending text', () => {
  assert.equal(remainingEcho('한글', -4), '')
  assert.equal(remainingEcho('한글', 1), '')
})
