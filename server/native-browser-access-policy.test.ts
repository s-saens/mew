import './test-isolated-data.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { defaultCapabilities, normalizeFeatureOverrides } from '../shared/access-policy.ts'
import { canUse } from './access-policy.ts'

test('retired browser grants are ignored for every account and never restore access', () => {
  for (const role of ['owner', 'manager', 'member', 'guest'] as const) {
    assert.equal('nativeBrowser' in defaultCapabilities(role), false)
    assert.equal(canUse({ role, email: 'account@example.test', mustChangePassword: false }, 'nativeBrowser'), false)
  }
  assert.deepEqual(normalizeFeatureOverrides({ browser: true, desktop: true, nativeBrowser: true, portPreview: true, terminal: false }), { terminal: false })
})
