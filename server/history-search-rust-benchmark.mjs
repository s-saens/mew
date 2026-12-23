// Empirical benchmark comparing Priority 4: Node Worker vs Full Rust native/history-search.
// Uses the exact same 600-pair Codex+Claude fixture and SHA-256 parity verification as history-index-benchmark.mjs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const rounds = Number(process.env.MEW_HISTORY_BENCH_ROUNDS ?? 15)
const variants = ['node-worker', 'rust-full']

function treeMemory() {
  const result = { rss: 0, pss: 0 }
  const add = (pid) => {
    try {
      const text = fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8')
      result.rss += Number(/^Rss:\s+(\d+)/m.exec(text)[1]) / 1024
      result.pss += Number(/^Pss:\s+(\d+)/m.exec(text)[1]) / 1024
    } catch { /* exited */ }
  }
  add('self')
  for (const task of fs.readdirSync('/proc/self/task')) {
    try {
      const children = fs.readFileSync(`/proc/self/task/${task}/children`, 'utf8').trim()
      for (const pid of children.split(' ').filter(Boolean)) add(pid)
    } catch { /* exited */ }
  }
  return result
}

async function trial(root, variant) {
  const cwd = path.join(root, 'project')
  const codex = path.join(root, 'codex')
  const claude = path.join(root, 'claude')
  Object.assign(process.env, {
    MEW_DATA_DIR: path.join(root, 'data'),
    MEW_WORKSPACE: root,
    CODEX_HOME: codex,
    CLAUDE_CONFIG_DIR: claude,
    MEW_AGENT_CONFIG_DIR: claude,
    MEW_HISTORY_INDEX: 'node',
    MEW_HISTORY_SEARCH_RUST: variant === 'rust-full' ? '1' : '0',
    MEW_WORKLOAD_PROFILE: '0',
    MEW_PERF_LOG: '0',
  })
  delete process.env.MEW_AGENT_ACCOUNT
  fs.mkdirSync(cwd)

  const {
    searchSessionHistory,
    searchLocalSessionHistory,
    closeSessionSearchWorker,
    historySearchBackend,
  } = await import('./agent-session-search-service.ts')
  assert.equal(historySearchBackend(), variant === 'rust-full' ? 'rust' : 'worker')

  const metrics = {}
  const parity = createHash('sha256')
  const lag = monitorEventLoopDelay({ resolution: 5 })
  const observe = () => {
    const { rss, pss } = treeMemory()
    metrics.peakRss = Math.max(metrics.peakRss ?? 0, rss)
    metrics.peakPss = Math.max(metrics.peakPss ?? 0, pss)
    return { rss, pss }
  }
  const measure = async (key, run) => {
    const start = performance.now()
    const value = await run()
    metrics[key] = performance.now() - start
    return value
  }

  const cases = ['codex', 'claude'].map((runtime) => {
    const file =
      runtime === 'codex'
        ? path.join(codex, 'sessions', 'bench.jsonl')
        : path.join(claude, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), 'bench.jsonl')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const line = (entry) => JSON.stringify(entry) + '\n'
    const message = (text, role = 'assistant') =>
      line(
        runtime === 'codex'
          ? { type: 'response_item', payload: { type: 'message', role, content: [{ type: 'output_text', text }] } }
          : { type: role, cwd, message: { content: [{ type: 'text', text }] } },
      )
    const tool = 'x'.repeat(2048)
    const skipped = line(
      runtime === 'codex'
        ? { type: 'response_item', payload: { type: 'function_call_output', output: tool } }
        : { type: 'user', cwd, message: { content: [{ type: 'tool_result', content: tool }] } },
    )
    let body = runtime === 'codex' ? line({ type: 'session_meta', payload: { id: 'bench', cwd } }) : ''
    body += message('History 검색 🚀', 'user')
    for (let i = 0; i < 600; i++) body += skipped + message('fixture message ' + i + ' 본문')
    fs.writeFileSync(file, body + message('firstneedle'))
    return { runtime, file, message }
  })

  lag.enable()
  const monitor = setInterval(observe, 10)
  try {
    await measure('startup', () => searchLocalSessionHistory('codex', cwd))
    for (const { runtime, file, message } of cases) {
      async function search(key, query) {
        const result = await measure(runtime + key, () => searchSessionHistory(runtime, cwd, query, async () => []))
        assert.equal(result.error, undefined)
        assert.equal(result.sessions.length, 1)
        const [row] = result.sessions
        assert.equal(row.runtime, runtime)
        assert.equal(row.sessionId, 'bench')
        assert.equal(row.title, 'History 검색 🚀')
        assert.ok(row.snippet.includes(query))
        parity.update(JSON.stringify({ sessionId: row.sessionId, runtime: row.runtime, title: row.title, snippet: row.snippet, score: row.score }))
      }
      await search('First', 'firstneedle')
      fs.appendFileSync(file, message('appendneedle'))
      await search('Append', 'appendneedle')
      fs.appendFileSync(file, '{broken}\n'.repeat(100) + message('recoverneedle') + '{"partial":')
      await search('Malformed', 'recoverneedle')
      await search('Warm', 'firstneedle')
    }
    await delay(100)
    clearInterval(monitor)
    const settled = observe()
    metrics.settledRss = settled.rss
    metrics.settledPss = settled.pss
    metrics.lag95 = lag.percentile(95) / 1e6
  } finally {
    clearInterval(monitor)
    lag.disable()
    await closeSessionSearchWorker()
  }
  return { metrics, digest: parity.digest('hex') }
}

if (process.argv[2] === '--trial') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-hist-rust-bench-'))
  try {
    console.log(JSON.stringify(await trial(root, process.argv[3])))
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
} else {
  const rows = Object.fromEntries(variants.map((k) => [k, []]))
  let expected
  for (let i = 0; i < rounds; i++) {
    for (let j = 0; j < variants.length; j++) {
      const variant = variants[(i + j) % variants.length]
      const start = performance.now()
      const text = execFileSync(process.execPath, [fileURLToPath(import.meta.url), '--trial', variant], {
        encoding: 'utf8',
        timeout: 30_000,
      })
      const { metrics, digest } = JSON.parse(text.trim())
      metrics.total = performance.now() - start
      expected ??= digest
      assert.equal(digest, expected, `Result parity mismatch on ${variant}`)
      rows[variant].push(metrics)
    }
  }
  const summary = {}
  for (const [v, list] of Object.entries(rows)) {
    summary[v] = {}
    for (const key of Object.keys(list[0])) {
      const sorted = list.map((r) => r[key]).sort((a, b) => a - b)
      summary[v][key] = {
        p50: Number(sorted[Math.ceil(0.5 * sorted.length) - 1].toFixed(2)),
        p95: Number(sorted[Math.ceil(0.95 * sorted.length) - 1].toFixed(2)),
      }
    }
  }
  console.log(JSON.stringify({ node: process.version, rounds, parityVerified: true, summary }, null, 2))
}
