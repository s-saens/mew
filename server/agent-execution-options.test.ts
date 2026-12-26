import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_AGENT_EXECUTION_OPTIONS,
  agentExecutionOptionsLine,
  agentExecutionOptionsText,
  isAgentExecutionOptions,
} from '../shared/agent-execution-options.ts'

test('execution options default off and validate exact boolean build/deploy objects', () => {
  assert.deepEqual(DEFAULT_AGENT_EXECUTION_OPTIONS, { build: false, deploy: false })
  assert.equal(isAgentExecutionOptions({ build: false, deploy: false }), true)
  assert.equal(isAgentExecutionOptions({ build: true, deploy: false }), true)
  assert.equal(isAgentExecutionOptions({ build: false, deploy: true }), true)
  for (const invalid of [null, undefined, [], {}, { build: true }, { build: 'true', deploy: false }, { build: true, deploy: false, extra: 1 }]) {
    assert.equal(isAgentExecutionOptions(invalid), false)
  }
})

test('execution option prompt text reflects build and deploy selections while keeping server lifecycle separate', () => {
  const buildOn = agentExecutionOptionsLine({ build: true, deploy: false })
  assert.match(buildOn, /Build on:/)
  assert.match(buildOn, /Deploy off:/)
  assert.match(buildOn, /launcher\/server lifecycle/)

  const deployOn = agentExecutionOptionsText({ build: false, deploy: true })
  assert.match(deployOn, /Build is off\./)
  assert.match(deployOn, /Deployment is on\./)
  assert.match(deployOn, /Mew launcher and server start, stop, or restart/)
})
