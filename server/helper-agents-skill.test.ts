import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { PACKAGE_SKILLS } from './skill-library.ts'
import { isolateHerdr } from './terminal-herdr-fixture.ts'

const exec = promisify(execFile)

// Reports status the way Claude Code and Codex do (OSC 7501): idle while it starts, then one turn per message.
const FAKE_AGENT = `#!/bin/sh
report() { printf '\\033]7501;state=%s:app=fake\\033\\\\' "$1"; }
answer() { report working; sleep 0.3; echo "ANSWER $1"; report done; }
report idle; sleep 0.3
answer "$1"
while IFS= read -r line; do answer "$line"; done
`

test('the commands in the helper-agents skill run a helper in the terminals Mew itself uses', async t => {
  const isolated = isolateHerdr(t)
  if (!isolated) return
  const { hc, directory, env } = isolated
  const agent = path.join(directory, 'agent')
  fs.writeFileSync(agent, FAKE_AGENT, { mode: 0o755 })

  const skill = fs.readFileSync(path.join(PACKAGE_SKILLS, 'helper-agents', 'SKILL.md'), 'utf8')
  const blocks = [...skill.matchAll(/^```sh\n([\s\S]*?)^```$/gm)].map(match => match[1])
  assert.equal(blocks.length, 4, 'start, wait, follow up, finish')
  const [start, wait, followUp, finish] = blocks
  assert.match(start, / claude "/)

  // Mew gives agents MEW_HC_SESSION only, so the commands have to select the session themselves.
  const agentEnv: NodeJS.ProcessEnv = { ...env, PATH: `${path.dirname(hc)}${path.delimiter}${env.PATH}` }
  delete agentEnv.HC_SESSION
  const run = async (script: string) => (await exec('sh', ['-ec', script], { cwd: directory, env: agentEnv, timeout: 30_000 })).stdout
  const terminals = async () => JSON.parse((await exec(hc, ['ls'], { env })).stdout).terminals as Array<{ name: string }>

  await run(start.replace(' claude "', ` ${agent} "`))
  assert.deepEqual((await terminals()).map(terminal => terminal.name), ['review'], 'the helper is in the session Mew opens terminals in')

  // The first wait can end while the helper is still starting: idle, with no turn yet.
  let output = await run(wait)
  for (let attempt = 0; attempt < 20 && output.includes('"turn":0'); attempt++) output = await run(`sleep 0.5\n${wait}`)
  assert.match(output, /"status":"done"[\s\S]*ANSWER Review the uncommitted changes/)

  output = await run(followUp)
  assert.match(output, /"status":"done"[\s\S]*ANSWER Check your second finding/)

  await run(finish)
  assert.deepEqual(await terminals(), [])
})
