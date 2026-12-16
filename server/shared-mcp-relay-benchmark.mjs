// Linux-only, isolated, synthetic comparison. No provider or user registry.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { BUNDLES } from './bundle-freshness.mjs'
import { SHARED_RELAY_BINARY } from './shared-mcp-relay.ts'

assert.equal(process.platform, 'linux')
const tickMs = 1000 / Number(execFileSync('getconf', ['CLK_TCK']))
const rounds = Number(process.env.MEW_RELAY_BENCH_ROUNDS ?? 30)
assert.ok(Number.isInteger(rounds) && rounds > 0 && rounds <= 100)
const variants = ['node', 'rust', 'direct']
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-relay-bench-'))
process.loadEnvFile = () => {}
process.env.MEW_WORKSPACE = root
process.env.MEW_DATA_DIR = path.join(root, 'data')
const { sharedMcpServers } = await import('./shared-mcp.ts')
const direct = { command: process.execPath, args: ['fixture.cjs'], cwd: root }
const fixture = `
  const send = data => console.log(JSON.stringify({ jsonrpc: '2.0', ...data }))
  require('node:readline').createInterface({input: process.stdin}).on('line', line => {
    const { id, method, params, result } = JSON.parse(line)
    if (method === 'initialize') send({id, result:{protocolVersion:params.protocolVersion, pid:process.pid}})
    if (method === 'notifications/initialized') send({id:1, method:'roots/list'})
    if (result) send({method:'notifications/tools/list_changed'})
    if (method === 'tools/list') send({id, result:{tools:[{name:'fixture',description:'도구🚀',inputSchema:{type:'object'}}]}})
  })`

// The driver spawns one variant at a time. Reaped child ticks include the
// compatibility probe, bootstrap, local fixture and shutdown.
function childCpuMs() {
  const stat = fs.readFileSync('/proc/self/stat', 'utf8')
  const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
  return (Number(fields[13]) + Number(fields[14])) * tickMs
}

// The relay has at most one child. Samples can miss short transitions.
function sample(pid) {
  const snapshot = { rss: 0, pss: 0 }
  const children = fs.readFileSync('/proc/' + pid + '/task/' + pid + '/children', 'utf8').trim()
  for (const id of [pid, ...children.split(' ').filter(Boolean)]) {
    const prefix = '/proc/' + id
    const memory = fs.readFileSync(prefix + '/smaps_rollup', 'utf8')
    snapshot.rss += Number(/^Rss:\s+(\d+)/m.exec(memory)[1]) / 1024
    snapshot.pss += Number(/^Pss:\s+(\d+)/m.exec(memory)[1]) / 1024
  }
  return snapshot
}

async function trial(variant) {
  process.env.MEW_SHARED_MCP_RUST = variant === 'rust' ? '1' : '0'
  const lag = monitorEventLoopDelay({ resolution: 5 })
  lag.enable()
  await delay(6)
  const before = childCpuMs()
  const start = performance.now()
  const binding = variant === 'direct' ? direct : sharedMcpServers(root)[0]
  if (variant !== 'direct') {
    assert.equal(path.basename(binding.args[0]), BUNDLES.sharedMcp.bundle)
    assert.equal(binding.command, variant === 'rust' ? SHARED_RELAY_BINARY : process.execPath)
  }
  const child = spawn(binding.command, binding.args, { cwd: root })
  const closed = once(child, 'close')
  const timeout = setTimeout(() => child.kill(), 10000)
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const read = async () => JSON.parse((await lines.next()).value)
  const send = message => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
  let peakRss = 0, peakPss = 0
  const observe = () => {
    const snapshot = sample(child.pid)
    peakRss = Math.max(peakRss, snapshot.rss)
    peakPss = Math.max(peakPss, snapshot.pss)
    return snapshot
  }
  const monitor = setInterval(() => {
    try { observe() } catch { /* a sampled process exited */ }
  }, 5)
  try {
    const protocolVersion = '2025-11-25'
    send({ id: 1, method: 'initialize', params: { protocolVersion } })
    const initialized = await read()
    const startup = performance.now() - start
    assert.equal(initialized.result.protocolVersion, protocolVersion)
    if (variant === 'rust') assert.equal(fs.readlinkSync('/proc/' + child.pid + '/exe'), SHARED_RELAY_BINARY)
    send({ method: 'notifications/initialized' })
    assert.deepEqual(await read(), { jsonrpc: '2.0', id: 1, method: 'roots/list' })
    send({ id: 1, result: { roots: [] } })
    assert.equal((await read()).method, 'notifications/tools/list_changed')
    async function list(id) {
      send({ id, method: 'tools/list' })
      assert.deepEqual(await read(), { jsonrpc: '2.0', id, result: { tools: [{ name: 'fixture', description: '도구🚀', inputSchema: { type: 'object' } }] } })
    }
    await list(2)
    const first = performance.now() - start
    clearInterval(monitor)
    const warm = performance.now()
    for (let i = 3; i < 103; i++) await list(i)
    const warm100 = performance.now() - warm
    observe()
    await delay(100)
    const { rss, pss } = observe()
    const shutdown = performance.now()
    child.stdin.end()
    assert.equal((await closed)[0], 0)
    const end = performance.now()
    const cpu = childCpuMs() - before
    return { startup, first, warm100, shutdown: end - shutdown, total: end - start, cpu, lag95: lag.percentile(95) / 1e6, peakRss, peakPss, rss, pss }
  } finally {
    lag.disable()
    clearInterval(monitor)
    clearTimeout(timeout)
    if (child.exitCode === null) child.kill()
  }
}

try {
  fs.writeFileSync(path.join(root, 'fixture.cjs'), fixture)
  fs.writeFileSync(path.join(root, 'servers.json'), JSON.stringify({ mcpServers: { fixture: direct } }))
  const rows = { node: [], rust: [], direct: [] }
  for (let i = 0; i < rounds; i++) {
    for (let j = 0; j < variants.length; j++) {
      const variant = variants[(i + j) % variants.length]
      rows[variant].push(await trial(variant))
    }
  }
  for (const [variant, trials] of Object.entries(rows)) {
    const metrics = {}
    for (const key of Object.keys(trials[0])) {
      const values = trials.map(row => row[key]).sort((a, b) => a - b)
      metrics[key] = [0.5, 0.95].map(q => +values[Math.ceil(q * rounds) - 1].toFixed(2))
    }
    console.log(JSON.stringify({ variant, rounds, metrics }))
  }
} finally { fs.rmSync(root, { recursive: true, force: true }) }
