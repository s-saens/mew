import test from 'node:test'
import assert from 'node:assert/strict'
import { panelModelState, splitModelVariant, modelVariantId, claudeModelName, usesCompositeEffort, MODEL_EFFORT_CONFIG_ID } from '../../shared/codex-models.ts'

test('Codex panel groups efforts without removing meaningful model name qualifiers', () => {
  const models = { currentModelId: 'astra[high]', availableModels: [
    { modelId: 'astra[low]', name: 'Astra (low)' },
    { modelId: 'astra[high]', name: 'Astra (high)' },
    { modelId: 'special[medium]', name: 'Special (preview) (medium)' },
    { modelId: 'plain', name: 'Plain (preview)' },
  ] }
  assert.deepEqual(panelModelState('codex', models), {
    currentModelId: 'astra', availableModels: [
      { modelId: 'astra', name: 'Astra' },
      { modelId: 'special', name: 'Special (preview)' },
      { modelId: 'plain', name: 'Plain (preview)' },
    ],
  })
  assert.equal(panelModelState('claude', models), models)
  assert.equal(panelModelState('codex', null), null)
})


test('Antigravity groups advertised effort labels while preserving opaque execution IDs and qualifiers', () => {
  const availableModels = [
    { modelId: 'gemini-pro-high', name: 'Gemini Pro (High)' },
    { modelId: 'oauth-unrelated-id', name: 'Gemini Pro (Low)' },
    { modelId: 'flash-med', name: 'Flash (preview) (Medium)' },
    { modelId: 'plain-high', name: 'Plain (preview)' },
  ]
  assert.deepEqual(panelModelState('antigravity', { currentModelId: 'oauth-unrelated-id', availableModels }), {
    currentModelId: 'Gemini Pro', availableModels: [
      { modelId: 'Gemini Pro', name: 'Gemini Pro' },
      { modelId: 'Flash (preview)', name: 'Flash (preview)' },
      { modelId: 'plain-high', name: 'Plain (preview)' },
    ],
  })
  assert.deepEqual(splitModelVariant('antigravity', 'missing', availableModels), { model: 'missing', effort: null })
  assert.equal(modelVariantId('antigravity', availableModels, 'Gemini Pro', 'low'), 'oauth-unrelated-id')
  assert.equal(modelVariantId('antigravity', availableModels, 'Gemini Pro', 'medium'), undefined)
})

test('usesCompositeEffort disables composite fallback when Antigravity advertises native thinking', () => {
  assert.equal(usesCompositeEffort('codex', null), true)
  assert.equal(usesCompositeEffort('codex', { configId: 'reasoning_effort' }), true)
  assert.equal(usesCompositeEffort('antigravity', null), true)
  assert.equal(usesCompositeEffort('antigravity', { configId: MODEL_EFFORT_CONFIG_ID }), true)
  assert.equal(usesCompositeEffort('antigravity', { configId: 'thought_level' }), false)
  assert.equal(usesCompositeEffort('claude', { configId: 'effort' }), false)
})

test('Claude alias labels gain the version advertised in the description', () => {
  assert.equal(claudeModelName('Opus', 'Opus 5.5 · Most capable for complex work'), 'Opus 5.5')
  assert.equal(claudeModelName('Sonnet (1M context)', 'Sonnet 5 for long sessions · Billed as extra usage'), 'Sonnet 5 (1M context)')
  assert.equal(claudeModelName('Default (recommended)', 'Use the default model (currently Opus 5.5) · $5/$25 per Mtok'), 'Default (recommended) · Opus 5.5')
  assert.equal(claudeModelName('Opus 5.5', 'Opus 5.5 · Most capable'), 'Opus 5.5')
  assert.equal(claudeModelName('Custom', 'Custom model · $1 per Mtok'), 'Custom')
  assert.equal(claudeModelName('Haiku', null), 'Haiku')
})
