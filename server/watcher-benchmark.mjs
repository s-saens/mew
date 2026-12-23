// Empirical benchmark comparing Priority 2: Node fs.watch vs Rust native/fs-watcher.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const rounds = Number(process.env.MEW_WATCHER_BENCH_ROUNDS ?? 15)
const variants = ['node', 'rust']
const NATIVE_BIN = fileURLToPath(new URL('../native/fs-watcher/mew-fs-watcher', import.meta.url))

function treeMemory(childPid) {
  let rss = 0, pss = 0
  for (const pid of ['self', ...(childPid ? [String(childPid)] : [])]) {
    try {
      const text = fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8')
      rss += Number(/^Rss:\s+(\d+)/m.exec(text)[1]) / 1024
      pss += Number(/^Pss:\s+(\d+)/m.exec(text)[1]) / 1024
    } catch { /* exited */ }
  }
  return { rssMiB: rss, pssMiB: pss }
}

function buildFixture(root) {
  for (let i = 0; i < 150; i++) {
    fs.mkdirSync(path.join(root, 'src', `mod-${i}`, 'sub'), { recursive: true })
  }
  // Excluded heavy subtrees that must never be watched.
  for (let i = 0; i < 300; i++) {
    fs.mkdirSync(path.join(root, 'node_modules', `pkg-${i}`), { recursive: true })
  }
  for (let i = 0; i < 100; i++) {
    fs.mkdirSync(path.join(root, 'build', `out-${i}`), { recursive: true })
  }
}

async function runTrial(variant) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-watch-bench-'))
  buildFixture(root)
  const lag = monitorEventLoopDelay({ resolution: 5 })
  lag.enable()

  try {
    if (variant === 'node') {
      const { collectWatchDirsAsync } = await import('./watcher.ts')
      const t0 = performance.now()
      const dirs = await collectWatchDirsAsync(root, new Set(['dist', 'node_modules', '.git']))
      const scanMs = performance.now() - t0
      assert.equal(dirs.length, 302) // root + src + 150*2

      const watchers = []
      let batchResolve
      let timer = null
      let eventCount = 0
      const batchDone = new Promise((res) => { batchResolve = res })
      const t1 = performance.now()
      for (const dir of dirs) {
        watchers.push(fs.watch(dir, () => {
          eventCount++
          if (timer) clearTimeout(timer)
          timer = setTimeout(() => batchResolve(), 100)
        }))
      }
      const setupMs = performance.now() - t1

      // Burst 100 writes across watched directories.
      const t2 = performance.now()
      for (let i = 0; i < 100; i++) {
        fs.writeFileSync(path.join(root, 'src', `mod-${i}`, 'sub', 'burst.ts'), `export const v = ${i}\n`)
      }
      await batchDone
      const burstMs = performance.now() - t2
      assert.ok(eventCount >= 100)

      await delay(50)
      const mem = treeMemory(null)
      for (const w of watchers) w.close()
      lag.disable()
      return {
        scanMs,
        setupMs,
        burstMs,
        nodeWatchHandles: dirs.length,
        loopP95Ms: lag.percentile(95) / 1e6,
        rssMiB: mem.rssMiB,
        pssMiB: mem.pssMiB,
      }
    } else {
      const t0 = performance.now()
      const scanned = JSON.parse(execFileSync(NATIVE_BIN, ['scan', '--root', root, '--ignore', 'dist'], { encoding: 'utf8' }))
      const scanMs = performance.now() - t0
      assert.equal(scanned.length, 302)

      const t1 = performance.now()
      const proc = spawn(NATIVE_BIN, ['watch', '--root', root, '--ignore', 'dist', '--debounce-ms', '100'], {
        stdio: ['pipe', 'pipe', 'ignore'],
      })
      const rl = readline.createInterface({ input: proc.stdout })
      let readyResolve, batchResolve
      const readyP = new Promise((r) => { readyResolve = r })
      const batchP = new Promise((r) => { batchResolve = r })
      let watchedDirs = 0
      rl.on('line', (line) => {
        const msg = JSON.parse(line)
        if (msg.type === 'ready') {
          watchedDirs = msg.watchedDirs
          readyResolve()
        } else if (msg.type === 'batch' && (msg.content?.length ?? 0) >= 100) {
          batchResolve()
        }
      })
      await readyP
      const setupMs = performance.now() - t1
      assert.equal(watchedDirs, 302)

      const t2 = performance.now()
      for (let i = 0; i < 100; i++) {
        fs.writeFileSync(path.join(root, 'src', `mod-${i}`, 'sub', 'burst.ts'), `export const v = ${i}\n`)
      }
      await batchP
      const burstMs = performance.now() - t2

      await delay(50)
      const mem = treeMemory(proc.pid)
      rl.close()
      proc.stdin.end()
      proc.kill()
      lag.disable()
      return {
        scanMs,
        setupMs,
        burstMs,
        nodeWatchHandles: 0,
        loopP95Ms: lag.percentile(95) / 1e6,
        rssMiB: mem.rssMiB,
        pssMiB: mem.pssMiB,
      }
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

if (process.argv[2] === '--trial') {
  console.log(JSON.stringify(await runTrial(process.argv[3])))
} else {
  const rows = Object.fromEntries(variants.map((v) => [v, []]))
  for (let i = 0; i < rounds; i++) {
    for (let j = 0; j < variants.length; j++) {
      const v = variants[(i + j) % variants.length]
      const out = execFileSync(process.execPath, [fileURLToPath(import.meta.url), '--trial', v], {
        encoding: 'utf8',
        timeout: 30_000,
      })
      rows[v].push(JSON.parse(out.trim()))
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
  console.log(JSON.stringify({ node: process.version, rounds, summary }, null, 2))
}
