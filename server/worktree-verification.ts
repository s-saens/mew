import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { changedBetween, headOf, runGit } from './git-worktree-pool.ts'
import type { LandingJob, LandingPolicy } from './worktree-landing-store.ts'

export interface CheckResult {
  ok: boolean
  checks: number
  reason?: 'checks' | 'environment' | 'mutated'
  detail?: string
}

/** Only operator-owned argv. No shell expansion, shared credentials, or inherited Git index. */
export function runIsolated(cwd: string, argv: string[], timeoutMs: number, input = '') {
  return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const env: NodeJS.ProcessEnv = { CI: '1', HOME: path.dirname(cwd), TMPDIR: path.dirname(cwd), MEW_DATA_DIR: path.join(path.dirname(cwd), 'data') }
    for (const key of ['PATH', 'SystemRoot', 'WINDIR', 'PATHEXT', 'LANG']) if (process.env[key]) env[key] = process.env[key]
    const child = spawn(argv[0], argv.slice(1), { cwd, env, detached: process.platform !== 'win32', windowsHide: true })
    let output = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      if (process.platform === 'win32') child.kill()
      else if (child.pid) { try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') } }
    }, timeoutMs)
    child.stdout.setEncoding('utf8').on('data', text => { output = (output + text).slice(-128_000) })
    child.stderr.setEncoding('utf8').on('data', text => { if (!input) output = (output + text).slice(-128_000) })
    child.stdin.on('error', () => {})
    child.stdin.end(input)
    child.on('error', error => { clearTimeout(timer); reject(error) })
    child.on('close', code => { clearTimeout(timer); resolve({ code: timedOut ? null : code, output }) })
  })
}

export function checkPlan(policy: LandingPolicy, files: string[], build?: boolean) {
  if (policy.profile !== 'mew') {
    if (build && !policy.build) throw new Error('Build command unavailable')
    return { setup: policy.setup, checks: [...policy.checks, ...(build && policy.build ? [policy.build] : [])] }
  }
  const node = process.execPath
  const npm = [node, path.resolve(path.dirname(node), process.platform === 'win32'
    ? 'node_modules/npm/bin/npm-cli.js' : '../lib/node_modules/npm/bin/npm-cli.js')]
  const docs = files.length > 0 && files.every(file => /^(?:\.mew\/docs\/|docs\/).*\.md$|^README(?:\.[\w-]+)?\.md$/.test(file))
  const checks: string[][] = [[node, 'server/document-descriptions.ts', '--check', '--all', '--repository'], [node, 'server/document-links.ts', '--all']]
  if (!docs) {
    for (const target of ['node', 'app']) checks.push([node, 'node_modules/typescript/bin/tsc', '-p', `tsconfig.${target}.json`, '--noEmit'])
    checks.push([node, 'node_modules/oxlint/bin/oxlint'], ...(policy.checks.length ? policy.checks : [[...npm, 'test']]))
  }
  if (build) checks.push(policy.build ?? [...npm, 'run', 'build'])
  return { setup: policy.setup ?? [...npm, 'ci', '--ignore-scripts', '--no-audit', '--no-fund'], checks }
}

/** Private object database and checkout. No worktree links back into a writer or the primary repository. */
export async function verifyCandidate(root: string, job: LandingJob, commit: string, policy: LandingPolicy): Promise<CheckResult> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-check-'))
  const cwd = path.join(dir, 'source')
  let checks = 0
  const environment: CheckResult = { ok: false, checks, reason: 'environment' }
  try {
    const files = await changedBetween(root, job.base!, job.candidate!)
    const plan = checkPlan(policy, files, job.build)
    fs.mkdirSync(cwd)
    await runGit(cwd, ['init', '--quiet'])
    await runGit(cwd, ['fetch', '--quiet', '--no-tags', '--depth=1', '--', root, commit])
    await runGit(cwd, ['checkout', '--quiet', '--detach', commit])
    const timeout = policy.timeoutMs ?? 120_000
    if (plan.setup && (await runIsolated(cwd, plan.setup, timeout)).code !== 0) return environment
    const changed = async () => (await headOf(cwd)) !== commit || !!(await runGit(cwd, ['status', '--porcelain', '--untracked-files=all'])).trim()
    if (await changed()) return { ok: false, checks, reason: 'mutated' }
    for (const args of plan.checks) {
      const result = await runIsolated(cwd, args, timeout)
      if (result.code === null) return environment
      if (await changed()) return { ok: false, checks, reason: 'mutated' }
      if (result.code !== 0) return { ok: false, checks, reason: 'checks', detail: result.output.slice(-3000) }
      checks++
    }
    return { ok: checks > 0, checks }
  } catch {
    return environment
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
