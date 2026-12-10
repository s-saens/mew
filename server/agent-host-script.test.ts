import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { agentHostScript, HOST_BUNDLE, HOST_INPUTS, HOST_SOURCE, isHostScriptName } from './agent-host-script.ts'

test('the agent host runs the bundle only while it is newer than every input', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-host-script-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = (name: string) => path.join(dir, name)
  const at = (name: string, seconds: number) => fs.utimesSync(file(name), seconds, seconds)
  fs.writeFileSync(file(HOST_SOURCE), '')
  assert.equal(agentHostScript(dir), file(HOST_SOURCE), 'no bundle')

  fs.writeFileSync(file(HOST_BUNDLE), '')
  fs.writeFileSync(file(HOST_INPUTS), JSON.stringify([HOST_SOURCE]))
  at(HOST_SOURCE, 1000)
  at(HOST_BUNDLE, 2000)
  assert.equal(agentHostScript(dir), file(HOST_BUNDLE))

  at(HOST_SOURCE, 3000)
  assert.equal(agentHostScript(dir), file(HOST_SOURCE), 'edited source')

  fs.writeFileSync(file(HOST_INPUTS), JSON.stringify(['removed.ts']))
  assert.equal(agentHostScript(dir), file(HOST_SOURCE), 'removed input')
  assert.equal(isHostScriptName(file(HOST_BUNDLE)), true)
  assert.equal(isHostScriptName(file('other.mjs')), false)
})
