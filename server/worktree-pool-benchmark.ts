/**
 * Time until a checkout is ready for an agent: a plain `git worktree add` that links node_modules, the pool's first
 * slot, and a reused slot.
 *
 * Run: node server/worktree-pool-benchmark.ts [repository]
 * Works in a temporary directory, on a generated repository or on a clone of the one given.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'
import { acquireWorktreeSlot, releaseWorktreeSlot } from './git-worktree-pool.ts'

const TRACKED_FILES = 1_000
const PACKAGES = 350
const RUNS = 15

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-worktree-bench-')))
const repo = path.join(base, 'repo')
const source = process.argv[2]

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-C', cwd, ...args], { stdio: ['ignore', 'ignore', 'pipe'] })
}

function write(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}

function createRepository(): void {
  if (source) git(base, 'clone', '--quiet', '--depth', '1', pathToFileURL(path.resolve(source)).href, repo)
  else generateRepository()
  write(path.join(repo, '.env'), 'MODE=bench\n')
  for (let i = 0; i < PACKAGES; i++) write(path.join(repo, `node_modules/pkg-${i}/package.json`), `{ "name": "pkg-${i}" }\n`)
}

function generateRepository(): void {
  write(path.join(repo, '.gitignore'), 'node_modules/\n.env\n/.worktrees/\n')
  write(path.join(repo, 'package.json'), '{ "name": "bench" }\n')
  write(path.join(repo, 'package-lock.json'), '{ "name": "bench", "lockfileVersion": 3 }\n')
  for (let i = 0; i < TRACKED_FILES; i++) write(path.join(repo, `src/mod-${Math.floor(i / 20)}/file-${i}.ts`), `export const ID_${i} = ${i}\n`.repeat(24))
  git(repo, 'init', '--quiet', '-b', 'main')
  git(repo, 'config', 'user.name', 'Mew Bench')
  git(repo, 'config', 'user.email', 'bench@example.test')
  git(repo, 'add', '.')
  git(repo, 'commit', '--quiet', '-m', 'Initial commit')
}

function summarize(values: number[]): { medianMs: number; minMs: number; maxMs: number } {
  const sorted = values.map(value => Math.round(value)).sort((a, b) => a - b)
  return { medianMs: sorted[sorted.length >> 1], minMs: sorted[0], maxMs: sorted[sorted.length - 1] }
}

async function acquire(tabId: string): Promise<{ ms: number; slotId: string }> {
  const started = performance.now()
  const { slot } = await acquireWorktreeSlot(repo, { mode: 'isolated', tabId })
  return { ms: performance.now() - started, slotId: slot!.slotId }
}

try {
  createRepository()
  const trackedFiles = execFileSync('git', ['-C', repo, 'ls-files'], { encoding: 'utf8' }).trim().split('\n').length
  const plain: number[] = []
  const first: number[] = []
  const reused: number[] = []
  // Interleaved, so a busy moment on the machine does not favor one side.
  for (let i = 0; i < RUNS; i++) {
    const tree = path.join(base, `plain-${i}`)
    const started = performance.now()
    git(repo, 'worktree', 'add', '--quiet', '-b', `plain/${i}`, tree, 'HEAD')
    fs.copyFileSync(path.join(repo, '.env'), path.join(tree, '.env'))
    fs.symlinkSync(path.join(repo, 'node_modules'), path.join(tree, 'node_modules'), 'junction')
    plain.push(performance.now() - started)
    git(repo, 'worktree', 'remove', '--force', tree)

    const created = await acquire(`first-${i}`)
    first.push(created.ms)
    await releaseWorktreeSlot(repo, created.slotId, { force: true, remove: true })
  }
  await releaseWorktreeSlot(repo, (await acquire('warm-up')).slotId, { force: true })
  for (let i = 0; i < RUNS; i++) {
    const slot = await acquire(`reused-${i}`)
    reused.push(slot.ms)
    await releaseWorktreeSlot(repo, slot.slotId, { force: true })
  }
  console.log(JSON.stringify({
    environment: { platform: process.platform, release: os.release(), node: process.version, cpus: os.cpus().length },
    fixture: { trackedFiles, packages: PACKAGES, runs: RUNS },
    plainWorktreeWithLinkedPackages: summarize(plain),
    firstSlot: summarize(first),
    reusedSlot: summarize(reused),
  }, null, 2))
} finally {
  fs.rmSync(base, { recursive: true, force: true })
}
