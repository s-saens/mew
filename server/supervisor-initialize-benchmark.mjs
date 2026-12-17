// Isolated Linux ACP handshake. Never start the host listener or send a prompt.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import { registerHooks } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { BUNDLES, currentScript } from './bundle-freshness.mjs'

const adapter = path.resolve(import.meta.dirname, '../node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js')
const example = path.resolve(import.meta.dirname, '../native/supervisor-trial/target/debug/examples/initialize')

async function nodeOwner() {
  process.loadEnvFile = () => {}
  const bundle = currentScript(BUNDLES.host)
  assert.equal(path.basename(bundle), BUNDLES.host.bundle, 'A current host bundle is required')
  const target = pathToFileURL(bundle).href
  // Expose the bundled class in this process only, without writing a modified bundle.
  const hook = registerHooks({ load(url, context, next) {
    if (url !== target) return next(url, context)
    return { shortCircuit: true, format: 'module', source: fs.readFileSync(bundle, 'utf8') + '\nexport { AgentSession }' }
  } })
  const { AgentSession } = await import(target)
  hook.deregister()
  const session = await AgentSession.start('claude', { cmd: process.execPath, args: [adapter] },
    process.cwd(), undefined, undefined, undefined, { deferSessionCreation: true })
  try {
    assert.ok(session.canLoadSession && !session.sessionId)
    console.log('ready')
    await once(process.stdin, 'end')
  } finally { await session.disposeAndWait() }
}

function pss(pid) {
  const rollup = fs.readFileSync('/proc/' + pid + '/smaps_rollup', 'utf8')
  return Number(rollup.match(/^Pss:\s+(\d+)/m)[1]) / 1024
}

async function sample(mode) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-acp-init-'))
  const start = performance.now()
  const node = mode === 'node'
  const child = spawn(node ? process.execPath : example, node
    ? ['--max-semi-space-size=4', import.meta.filename, 'owner'] : [process.execPath, adapter], {
    cwd, detached: true, stdio: ['pipe', 'pipe', 'inherit'],
    env: { MEW_PERF_LOG: '0', PATH: process.env.PATH, HOME: cwd, MEW_WORKSPACE: cwd, MEW_DATA_DIR: path.join(cwd, 'data'), MEW_AGENT_MEMORY_SCOPE: 'off' },
  })
  const closed = once(child, 'close')
  const timeout = setTimeout(() => { if (child.pid) process.kill(-child.pid, 'SIGKILL') }, 15000)
  try {
    const lines = createInterface({ input: child.stdout })
    let ready = false
    for await (const line of lines) {
      if (line === 'ready') { ready = true; break }
    }
    assert.ok(ready)
    const readyMs = performance.now() - start
    await delay(250)
    const children = fs.readFileSync('/proc/' + child.pid + '/task/' + child.pid + '/children', 'utf8').trim()
    assert.match(children, /^\d+$/)
    const result = { readyMs, ownerMiB: pss(child.pid), adapterMiB: pss(children) }
    child.stdin.end()
    assert.equal((await closed)[0], 0)
    return result
  } finally {
    child.stdin.end()
    await closed.finally(() => {
      clearTimeout(timeout)
      fs.rmSync(cwd, { recursive: true, force: true })
    })
  }
}

if (process.argv[2] === 'owner') {
  process.stdin.resume()
  await nodeOwner()
} else {
  assert.equal(process.platform, 'linux')
  const rounds = Number(process.env.MEW_ACP_BENCH_ROUNDS ?? 30)
  assert.ok(Number.isInteger(rounds) && rounds > 0 && rounds <= 100)
  const rows = { node: [], rust: [] }
  for (let i = 0; i < rounds; i++) {
    for (const mode of i % 2 ? ['rust', 'node'] : ['node', 'rust']) rows[mode].push(await sample(mode))
  }
  for (const [mode, samples] of Object.entries(rows)) {
    const metrics = {}
    for (const key of Object.keys(samples[0])) {
      const sorted = samples.map(row => row[key]).sort((a, b) => a - b)
      metrics[key] = [0.5, 0.95].map(q => +sorted[Math.ceil(rounds * q) - 1].toFixed(2))
    }
    console.log(JSON.stringify({ mode, rounds, metrics }))
  }
}
