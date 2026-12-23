// Empirical benchmark comparing Priority 3: Serial Node vs Parallel Node vs Rust native/search-indexer.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const files = Number(process.env.MEW_SEARCH_BENCH_FILES ?? 500)
const rounds = Number(process.env.MEW_SEARCH_BENCH_ROUNDS ?? 15)
const modes = ['serial', 'node-parallel', 'rust']

function treeMemory() {
  let rss = 0, pss = 0
  const add = (pid) => {
    try {
      const text = fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8')
      rss += Number(/^Rss:\s+(\d+)/m.exec(text)[1]) / 1024
      pss += Number(/^Pss:\s+(\d+)/m.exec(text)[1]) / 1024
    } catch { /* exited */ }
  }
  add('self')
  for (const task of fs.readdirSync('/proc/self/task')) {
    try {
      const children = fs.readFileSync(`/proc/self/task/${task}/children`, 'utf8').trim()
      for (const pid of children.split(' ').filter(Boolean)) add(pid)
    } catch { /* exited */ }
  }
  return { rssMiB: rss, pssMiB: pss }
}

async function runTrial(root, modeName) {
  process.loadEnvFile = () => {}
  const project = 'fixture'
  const directory = path.join(root, project)
  process.env.MEW_WORKSPACE = root
  process.env.MEW_DATA_DIR = path.join(root, 'data')
  process.env.MEW_SEARCH_INDEX_ENABLED = '1'
  process.env.MEW_SEARCH_PARALLEL_INDEX = modeName === 'node-parallel' ? '1' : '0'
  process.env.MEW_SEARCH_INDEX_RUST = modeName === 'rust' ? '1' : '0'
  process.env.MEW_PERF_LOG = '0'
  process.env.MEW_WORKLOAD_PROFILE = '1'

  const index = await import('./searchCatalog.ts')
  const { workload } = await import('./workload-profile.ts')
  const paths = Array.from({ length: files }, (_, i) => `file-${i}.txt`)

  fs.mkdirSync(directory)
  for (const file of paths) {
    const match = file === paths[4] || file === paths.at(-1)
    fs.writeFileSync(
      path.join(directory, file),
      'ordinary search row with no relevant term\n'.repeat(12) +
        (match ? '😀 unique value workspace phrase\n' : ''),
    )
  }

  const result = {}
  const lag = monitorEventLoopDelay({ resolution: 5 })
  lag.enable()

  const build = async (name) => {
    index.resetSearchIndex()
    const before = { ...workload.index }
    const start = performance.now()
    index.ensureSearchIndex(project, paths)
    assert.equal(await index.waitForSearchIndex(project), 'ready')
    result[`${name}Ms`] = performance.now() - start
    result[`${name}Reads`] = workload.index.reads - before.reads
    assert.deepEqual(index.exactSearchCandidates(project, 'workspace phrase').paths, [paths[4], paths.at(-1)])
  }

  await build('cold')
  await build('unchanged')
  const edits = paths.slice(0, Math.ceil(files / 100))
  for (const file of edits) fs.appendFileSync(path.join(directory, file), 'updated fixture row\n')
  await build('churn')
  assert.deepEqual([result.coldReads, result.unchangedReads, result.churnReads], [files, 0, edits.length])
  assert.deepEqual(index.exactSearchCandidates(project, 'updated fixture').paths, edits)

  lag.disable()
  result.loopP95Ms = lag.percentile(95) / 1e6
  await delay(50)
  const mem = treeMemory()
  result.rssMiB = mem.rssMiB
  result.pssMiB = mem.pssMiB
  index.resetSearchIndex()
  return result
}

if (process.argv[2] === '--trial') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-search-idx-bench-'))
  try {
    console.log(JSON.stringify(await runTrial(root, process.argv[3])))
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
} else {
  const rows = Object.fromEntries(modes.map((m) => [m, []]))
  for (let i = 0; i < rounds; i++) {
    for (let j = 0; j < modes.length; j++) {
      const m = modes[(i + j) % modes.length]
      const out = execFileSync(process.execPath, [fileURLToPath(import.meta.url), '--trial', m], {
        encoding: 'utf8',
        timeout: 60_000,
      })
      rows[m].push(JSON.parse(out.trim().split('\n')[0]))
    }
  }
  const summary = {}
  for (const [m, list] of Object.entries(rows)) {
    summary[m] = {}
    for (const key of Object.keys(list[0])) {
      const sorted = list.map((r) => r[key]).sort((a, b) => a - b)
      summary[m][key] = {
        p50: Number(sorted[Math.ceil(0.5 * sorted.length) - 1].toFixed(2)),
        p95: Number(sorted[Math.ceil(0.95 * sorted.length) - 1].toFixed(2)),
      }
    }
  }
  console.log(JSON.stringify({ node: process.version, files, rounds, summary }, null, 2))
}
