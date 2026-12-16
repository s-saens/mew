import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeTaskBindings } from './agent-task-bindings.ts'
import type { AgentChoice } from './agent-choice.ts'

test('task bindings retain choices, clear empty ones, and reject unknown tasks or invalid choices', () => {
  const normalize = (value: unknown) => {
    const choice = value as AgentChoice
    if (!choice.runtime) throw new Error('invalid')
    return choice
  }
  const one = { runtime: 'codex', modelId: '' }
  assert.deepEqual(normalizeTaskBindings({ assistant: one, gitCommit: '', schedule: null }, normalize), { assistant: one })
  assert.throws(() => normalizeTaskBindings({ schedule: {} }, normalize))
  assert.throws(() => normalizeTaskBindings({ arbitrary: one }, normalize))
  assert.throws(() => normalizeTaskBindings([], normalize))
})
