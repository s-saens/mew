import assert from 'node:assert/strict'
import test from 'node:test'
import { presenceWithoutSelf } from './presence-without-self.ts'

test('removes only one own color from the focused document', () => {
  const presence = { 'a.md': ['#me', '#other', '#me'], 'b.md': ['#me'] }
  assert.deepEqual(presenceWithoutSelf(presence, 'a.md', '#me'), { 'a.md': ['#other', '#me'], 'b.md': ['#me'] })
  assert.deepEqual(presenceWithoutSelf({ 'a.md': ['#me'] }, 'a.md', '#me'), { 'a.md': [] })
})

test('keeps presence unchanged without a focused own entry', () => {
  const presence = { 'a.md': ['#other'] }
  assert.equal(presenceWithoutSelf(presence, 'a.md', '#me'), presence)
  assert.equal(presenceWithoutSelf(presence, null, '#me'), presence)
})
