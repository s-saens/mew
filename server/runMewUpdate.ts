import './config.ts'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { latestMewReleaseInfo, packagedMewInstall } from './mewReleaseUpdate.ts'
import { MEW_APP_ROOT, readMewUpdateJob, writeMewUpdateJob, type MewUpdateProgress } from './mewUpdate.ts'

const REPOSITORY = 's-saens/mew'

type CommandResult = { code: number; message: string | null }

function runCommand(command: string, args: string[], cwd: string, onLine?: (line: string) => void): Promise<CommandResult> {
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, MEW_NODE: process.execPath, PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH ?? ''}` },
    stdio: ['inherit', 'pipe', 'pipe'],
  })
  let outputTail = ''
  const remember = (chunk: Buffer) => {
    const text = chunk.toString()
    process.stdout.write(text)
    outputTail = `${outputTail}${text}`.slice(-8_000)
    if (onLine) {
      for (const line of text.split(/\r?\n/)) if (line.trim()) onLine(line.trim())
    }
  }
  child.stdout.on('data', remember)
  child.stderr.on('data', remember)
  return new Promise((resolve) => {
    child.once('error', (err) => resolve({ code: 1, message: err.message }))
    child.once('close', (code, signal) => resolve({
      code: code ?? 1,
      message: code === 0
        ? null
        : outputTail.trim() || (signal ? `업데이트가 ${signal} 신호로 종료되었습니다` : `업데이트 명령이 코드 ${code ?? 1}로 실패했습니다`),
    }))
  })
}

async function downloadFile(url: string, destination: string, onProgress?: (progress: MewUpdateProgress) => void): Promise<string> {
  const response = await fetch(url, { headers: { 'User-Agent': 'mew-termux-update' }, signal: AbortSignal.timeout(5 * 60_000) })
  if (!response.ok || !response.body) throw new Error(`다운로드 실패 (${response.status}): ${url}`)
  const rawLength = response.headers.get('content-length')
  const totalBytes = rawLength && /^\d+$/.test(rawLength) && Number(rawLength) > 0 ? Number(rawLength) : null
  onProgress?.({ phase: 'downloading', percent: totalBytes ? 0 : null, downloadedBytes: 0, totalBytes })
  const reader = response.body.getReader()
  const hash = crypto.createHash('sha256')
  const fd = fs.openSync(destination, 'w', 0o600)
  let bytes = 0
  let lastEmit = Date.now()
  let lastPercent = -1
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value) {
        fs.writeSync(fd, value)
        hash.update(value)
        bytes += value.byteLength
        const now = Date.now()
        const percent = totalBytes ? Math.min(100, Math.round((bytes / totalBytes) * 100)) : null
        if (onProgress && (now - lastEmit >= 150 || (percent !== null && percent !== lastPercent))) {
          lastEmit = now
          if (percent !== null) lastPercent = percent
          onProgress({ phase: 'downloading', percent, downloadedBytes: bytes, totalBytes })
        }
      }
    }
  } finally {
    fs.closeSync(fd)
  }
  onProgress?.({ phase: 'verifying', percent: 100, downloadedBytes: bytes, totalBytes: totalBytes ?? bytes })
  return hash.digest('hex')
}

function parseChecksum(sums: string, filename: string): string {
  for (const rawLine of sums.split(/\r?\n/)) {
    const match = rawLine.trim().match(/^([0-9a-f]{64})\s+\*?(\S+)$/i)
    if (match && match[2] === filename) return match[1].toLowerCase()
  }
  throw new Error(`SHA256SUMS에서 ${filename} 체크섬을 찾을 수 없습니다.`)
}

function writeLauncher(launcherPath: string, targetDir: string): void {
  const script = `#!/data/data/com.termux/files/usr/bin/env bash\nexec ${JSON.stringify(path.join(targetDir, 'mew'))} "$@"\n`
  const temp = `${launcherPath}.tmp-${process.pid}`
  fs.writeFileSync(temp, script, { encoding: 'utf8', mode: 0o755 })
  fs.renameSync(temp, launcherPath)
}

async function runTermuxReleaseUpdate(reportProgress: (progress: MewUpdateProgress) => void): Promise<CommandResult> {
  reportProgress({ phase: 'checking', percent: 0 })
  const { version, tag } = await latestMewReleaseInfo('termux')
  const home = process.env.HOME || os.homedir()
  const prefix = process.env.PREFIX || '/data/data/com.termux/files/usr'
  const optDir = path.join(home, '.local', 'opt')
  const targetDir = path.join(optDir, `mew-termux-${version}`)
  const launcherPath = path.join(prefix, 'bin', 'mew')
  fs.mkdirSync(optDir, { recursive: true, mode: 0o700 })

  const baseUrl = `https://github.com/${REPOSITORY}/releases/download/${tag}`
  const sumsResponse = await fetch(`${baseUrl}/SHA256SUMS`, { headers: { 'User-Agent': 'mew-termux-update' }, signal: AbortSignal.timeout(30_000) })
  if (!sumsResponse.ok) throw new Error(`SHA256SUMS 조회 실패 (${sumsResponse.status})`)
  const expectedChecksum = parseChecksum(await sumsResponse.text(), 'mew-source.tar.gz')

  const existingChecksum = fs.existsSync(path.join(targetDir, '.mew-termux-source'))
    ? fs.readFileSync(path.join(targetDir, '.mew-termux-source'), 'utf8').trim()
    : ''

  if (existingChecksum !== expectedChecksum) {
    const work = fs.mkdtempSync(path.join(optDir, '.mew-update-'))
    try {
      const archive = path.join(work, 'mew-source.tar.gz')
      const stage = path.join(work, 'stage')
      fs.mkdirSync(stage, { mode: 0o700 })
      process.stdout.write(`[mew] Downloading Mew ${version} source archive (${tag})...\n`)
      const actualChecksum = await downloadFile(`${baseUrl}/mew-source.tar.gz`, archive, reportProgress)
      if (actualChecksum !== expectedChecksum) {
        throw new Error(`mew-source.tar.gz 체크섬이 일치하지 않습니다 (${actualChecksum} != ${expectedChecksum})`)
      }
      reportProgress({ phase: 'extracting', percent: null })
      const extract = await runCommand('tar', ['-xzf', archive, '-C', stage, '--strip-components=1'], work)
      if (extract.code !== 0) return extract
      fs.writeFileSync(path.join(stage, '.mew-termux-source'), `${expectedChecksum}\n`, 'utf8')
      fs.writeFileSync(path.join(stage, '.mew-install-version'), `${version}\n`, 'utf8')
      if (fs.existsSync(targetDir)) fs.rmSync(targetDir, { recursive: true, force: true })
      fs.renameSync(stage, targetDir)
    } finally {
      fs.rmSync(work, { recursive: true, force: true })
    }
  }

  process.stdout.write(`[mew] Installing dependencies and building Mew ${version}...\n`)
  reportProgress({ phase: 'installing', percent: null })
  const install = await runCommand('npm', ['ci', '--no-audit', '--no-fund'], targetDir)
  if (install.code !== 0) return install
  reportProgress({ phase: 'building', percent: null })
  const build = await runCommand('npm', ['run', 'build'], targetDir)
  if (build.code !== 0) return build

  const previousLauncher = fs.existsSync(launcherPath) ? fs.readFileSync(launcherPath, 'utf8') : null
  process.stdout.write(`[mew] Switching Termux installation to Mew ${version}...\n`)
  reportProgress({ phase: 'restarting', percent: 100 })
  await runCommand('bash', [path.join(MEW_APP_ROOT, 'mew'), 'stop'], MEW_APP_ROOT)
  try {
    writeLauncher(launcherPath, targetDir)
    const start = await runCommand('bash', [path.join(targetDir, 'mew'), 'start'], targetDir)
    if (start.code !== 0) throw new Error(start.message || `Mew ${version} 시작에 실패했습니다.`)
    return { code: 0, message: null }
  } catch (error) {
    process.stdout.write(`[mew] Mew ${version} failed to start; rolling back to previous version...\n`)
    if (previousLauncher !== null) {
      const temp = `${launcherPath}.rollback-${process.pid}`
      fs.writeFileSync(temp, previousLauncher, { encoding: 'utf8', mode: 0o755 })
      fs.renameSync(temp, launcherPath)
    }
    await runCommand('bash', [path.join(MEW_APP_ROOT, 'mew'), 'start'], MEW_APP_ROOT)
    const detail = error instanceof Error ? error.message : String(error)
    return { code: 1, message: `Mew ${version} 시작에 실패하여 이전 버전으로 자동 롤백했습니다. (${detail})` }
  }
}

const startedAt = readMewUpdateJob()?.startedAt ?? Date.now()
const reportProgress = (progress: MewUpdateProgress) => {
  writeMewUpdateJob({ state: 'running', startedAt, finishedAt: null, message: null, workerPid: process.pid, progress })
}
reportProgress({ phase: 'checking', percent: 0 })

let result: CommandResult
try {
  result = packagedMewInstall(MEW_APP_ROOT)?.channel === 'termux'
    ? await runTermuxReleaseUpdate(reportProgress)
    : await runCommand('bash', [path.join(MEW_APP_ROOT, 'mew'), 'update'], MEW_APP_ROOT, (line) => {
      const lower = line.toLowerCase()
      if (lower.includes('installing dependencies')) reportProgress({ phase: 'installing', percent: 35 })
      else if (lower.includes('building...')) reportProgress({ phase: 'building', percent: 70 })
      else if (lower.includes('restarting...')) reportProgress({ phase: 'restarting', percent: 95 })
    })
} catch (error) {
  result = { code: 1, message: error instanceof Error ? error.message : String(error) }
}

writeMewUpdateJob({
  state: result.code === 0 ? 'succeeded' : 'failed',
  startedAt,
  finishedAt: Date.now(),
  message: result.message,
  workerPid: process.pid,
  progress: result.code === 0 ? { phase: 'restarting', percent: 100 } : null,
})
process.stdout.write(`\n[mew] 업데이트 ${result.code === 0 ? '완료' : '실패 — 위 출력을 확인해 주세요.'}\n`)
process.exitCode = result.code
