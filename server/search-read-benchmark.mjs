// Isolated Node comparison for phase 1. The parent alternates fresh processes.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { setTimeout as delay } from 'node:timers/promises'

const files = Number(process.env.MEW_SEARCH_BENCH_FILES ?? 500)
const rounds = Number(process.env.MEW_SEARCH_BENCH_ROUNDS ?? 30)
assert.ok(Number.isInteger(files) && files >= 100 && files <= 4000)
assert.ok(Number.isInteger(rounds) && rounds >= 1 && rounds <= 100)

async function trial(root, modeName) {
  process.loadEnvFile = () => {}
  const project = 'fixture'
  const directory = path.join(root, project)
  process.env.MEW_WORKSPACE = root
  process.env.MEW_DATA_DIR = path.join(root, 'data')
  process.env.MEW_SEARCH_INDEX_ENABLED = '1'
  process.env.MEW_SEARCH_PARALLEL_INDEX = modeName === 'index' || modeName === 'parallel' ? '1' : '0'
  process.env.MEW_PERF_LOG = '0'
  process.env.MEW_WORKLOAD_PROFILE = '1'
  const { searchInProjectProgressively, searchInProject, searchReadAhead } = await import('./search.ts')
  const index = await import('./searchCatalog.ts')
  const { workload } = await import('./workload-profile.ts')
  const paths = Array.from({ length: files }, (_, i) => 'file-' + i + '.txt')
  const auth = { role: 'owner', email: 'fixture@example.org', mustChangePassword: false }
  const result = {}
  const measure = async (name, run) => {
    const cpu = process.cpuUsage()
    const start = performance.now()
    let first
    await run(() => { first ??= performance.now() - start })
    result[name + 'Ms'] = performance.now() - start
    if (first !== undefined) result[name + 'FirstMs'] = first
    const used = process.cpuUsage(cpu)
    result[name + 'CpuMs'] = (used.user + used.system) / 1000
  }

  fs.mkdirSync(directory)
  for (const file of paths) {
    const match = file === paths[4] || file === paths.at(-1)
    fs.writeFileSync(path.join(directory, file), 'ordinary search row with no relevant term\n'.repeat(12)
      + (match ? '😀 unique value workspace phrase\n' : ''))
  }

  const lag = monitorEventLoopDelay({ resolution: 5 })
  lag.enable()
  const build = async name => {
    index.resetSearchIndex()
    const before = { ...workload.index }
    await measure(name, async () => {
      index.ensureSearchIndex(project, paths)
      assert.equal(await index.waitForSearchIndex(project), 'ready')
    })
    for (const key of ['statMs', 'lookupMs', 'readMs', 'writeMs', 'reads']) {
      result[name + '_' + key] = workload.index[key] - before[key]
    }
    assert.deepEqual(index.exactSearchCandidates(project, 'workspace phrase').paths, [paths[4], paths.at(-1)])
  }
  await build('cold')
  await build('unchanged')
  const edits = paths.slice(0, Math.ceil(files / 100))
  for (const file of edits) fs.appendFileSync(path.join(directory, file), 'updated fixture row\n')
  await build('churn')
  assert.deepEqual([result.cold_reads, result.unchanged_reads, result.churn_reads], [files, 0, edits.length])
  assert.deepEqual(index.exactSearchCandidates(project, 'updated fixture').paths, edits)

  for (const [name, query, caseSensitive] of [['literal', 'workspace phrase', true], ['wildcard', 'unique*workspace phrase', false]]) {
    const opts = { caseSensitive, regex: false }
    const expected = searchInProject(project, [paths[4], paths.at(-1)], query, opts)
    for (const mode of ['fallback', 'indexed']) {
      const results = []
      let scan
      await measure(name + '_' + mode, async first => {
        const selected = mode === 'indexed' ? index.exactSearchCandidates(project, 'workspace phrase', new Set(paths)).paths : paths
        const ahead = (modeName === 'reads' || modeName === 'parallel') && mode === 'fallback' ? searchReadAhead(auth, project) : undefined
        scan = await searchInProjectProgressively(project, selected, query, opts, file => {
          if (ahead) assert.ok(ahead.check(file.path))
          first()
          results.push(file)
        }, undefined, undefined, ahead)
      })
      assert.deepEqual({ ...scan, results }, expected)
    }
  }
  index.resetSearchIndex()
  lag.disable()
  result.loopP95Ms = lag.percentile(95) / 1e6
  await delay(100)
  result.peakRssMiB = process.resourceUsage().maxRSS / 1024
  result.settledRssMiB = process.memoryUsage.rss() / 2 ** 20
  if (process.platform === 'linux') {
    result.settledPssMiB = Number(fs.readFileSync('/proc/self/smaps_rollup', 'utf8').match(/^Pss:\s+(\d+)/m)[1]) / 1024
  }
  return result
}

function summarize(samples) {
  return Object.fromEntries(Object.keys(samples[0]).map(key => {
    const values = samples.map(row => row[key]).sort((a, b) => a - b)
    const percentile = p => Number(values[Math.ceil(values.length * p) - 1].toFixed(3))
    return [key, { p50: percentile(0.5), p95: percentile(0.95) }]
  }))
}

if (process.argv[2] === 'trial') {
  console.log(JSON.stringify(await trial(process.argv[3], process.argv[4])))
} else {
  const samples = { serial: [], index: [], reads: [], parallel: [] }
  for (let i = 0; i < rounds; i++) {
    const modes = Object.keys(samples)
    const offset = i % modes.length
    for (const mode of [...modes.slice(offset), ...modes.slice(0, offset)]) {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-search-read-'))
      try {
        const start = performance.now()
        const output = execFileSync(process.execPath, [import.meta.filename, 'trial', root, mode], { encoding: 'utf8', timeout: 120_000 })
        samples[mode].push({ ...JSON.parse(output.split('\n')[0]), processMs: performance.now() - start })
      } finally { fs.rmSync(root, { recursive: true, force: true }) }
    }
  }
  console.log(JSON.stringify({ node: process.version, files, rounds, ...Object.fromEntries(Object.entries(samples).map(([mode, rows]) => [mode, summarize(rows)])) }, null, 2))
}
