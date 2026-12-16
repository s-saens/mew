import './config.ts'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import {
  antigravityCurrentPointerPath,
  readInstalledDir,
  readLegacyInstall,
  antigravityRootDir,
  antigravityVersionDir,
  fetchAntigravityRegistryRelease,
  type AntigravityRelease,
} from './antigravityAcp.ts'
import { execHostFile } from './platform/process.ts'

function isSafeInside(base: string, target: string): boolean {
  const rel = path.relative(path.resolve(base), path.resolve(target))
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

function archiveKind(urlString: string): 'tar.gz' | 'zip' | 'binary' {
  const pathname = new URL(urlString).pathname.toLowerCase()
  if (pathname.endsWith('.tar.gz') || pathname.endsWith('.tgz')) return 'tar.gz'
  if (pathname.endsWith('.zip')) return 'zip'
  return 'binary'
}

function assertSafeArchiveEntries(entries: string[]): void {
  for (const raw of entries) {
    const name = raw.trim()
    if (!name) continue
    if (name.startsWith('/') || name.includes('\\') || /^[A-Za-z]:/.test(name) || name.split('/').includes('..')) {
      throw new Error('안전하지 않은 배포 파일 경로입니다.')
    }
  }
}

async function extractArtifact(
  kind: 'tar.gz' | 'zip' | 'binary',
  artifactPath: string,
  unpackedDir: string,
  relCmd: string,
): Promise<void> {
  if (kind === 'binary') {
    const dest = path.resolve(unpackedDir, relCmd)
    if (!isSafeInside(unpackedDir, dest)) throw new Error('Antigravity ACP 실행 파일 경로가 설치 디렉터리를 벗어났습니다.')
    await fsp.mkdir(path.dirname(dest), { recursive: true, mode: 0o700 })
    await fsp.copyFile(artifactPath, dest)
    return
  }
  if (kind === 'tar.gz') {
    try {
      const { stdout } = await execHostFile('tar', ['-tzf', artifactPath], { maxBuffer: 8 * 1024 * 1024 })
      assertSafeArchiveEntries(stdout.trim().split('\n'))
      await execHostFile('tar', ['-xzf', artifactPath, '-C', unpackedDir], { timeout: 120_000 })
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        throw new Error('Antigravity ACP 설치에 tar가 필요합니다. Mew 호스트에 tar를 설치하고 다시 시도하세요.')
      }
      throw error
    }
    return
  }
  if (process.platform === 'win32') {
    await execHostFile('powershell', [
      '-NoProfile',
      '-Command',
      `Expand-Archive -LiteralPath '${artifactPath.replaceAll("'", "''")}' -DestinationPath '${unpackedDir.replaceAll("'", "''")}' -Force`,
    ], { timeout: 120_000 })
    return
  }
  try {
    const { stdout } = await execHostFile('unzip', ['-Z1', artifactPath], { maxBuffer: 8 * 1024 * 1024 })
    assertSafeArchiveEntries(stdout.trim().split('\n'))
    await execHostFile('unzip', ['-qo', artifactPath, '-d', unpackedDir], { timeout: 120_000 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      throw new Error('Antigravity ACP 설치에 unzip이 필요합니다. Mew 호스트에 unzip을 설치하고 다시 시도하세요.')
    }
    throw error
  }
}

function hasHostCommand(name: string): boolean {
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)
  for (const dir of dirs) {
    try {
      const candidate = path.join(dir, name)
      fs.accessSync(candidate, fs.constants.X_OK)
      if (fs.statSync(candidate).isFile()) return true
    } catch { /* next */ }
  }
  return false
}

function assertExtractorAvailable(kind: 'tar.gz' | 'zip' | 'binary') {
  if (kind === 'tar.gz' && !hasHostCommand('tar')) {
    throw new Error('Antigravity ACP 설치에 tar가 필요합니다. Mew 호스트에 tar를 설치하고 다시 시도하세요.')
  }
  if (kind === 'zip' && process.platform !== 'win32' && !hasHostCommand('unzip')) {
    throw new Error('Antigravity ACP 설치에 unzip이 필요합니다. Mew 호스트에 unzip을 설치하고 다시 시도하세요.')
  }
}

/** Download and install the latest official Antigravity ACP release from the ACP Registry. */
export async function installAntigravityAcp(options: {
  platform?: NodeJS.Platform
  arch?: NodeJS.Architecture
  log?: (line: string) => void
} = {}): Promise<{ version: string; dir: string; cmd: string; args: string[] }> {
  const platform = options.platform ?? process.platform
  const arch = options.arch ?? process.arch
  const log = options.log ?? ((line: string) => console.log(line))

  log('Antigravity 공식 ACP 최신 버전 확인 중…')
  const release: AntigravityRelease = await fetchAntigravityRegistryRelease(platform, arch)

  const kind = archiveKind(release.url)
  assertExtractorAvailable(kind)

  const root = antigravityRootDir()
  const destination = antigravityVersionDir(release.version, platform, arch)
  await fsp.mkdir(root, { recursive: true, mode: 0o700 })

  const staging = await fsp.mkdtemp(path.join(root, '.install-'))
  const artifactExt = kind === 'tar.gz' ? '.tar.gz' : kind === 'zip' ? '.zip' : '.bin'
  const artifact = path.join(staging, `download${artifactExt}`)
  let backup: string | null = null
  const unpacked = path.join(staging, 'unpacked')
  let placed = false
  let activated = false

  try {
    log(`Antigravity 공식 ACP 서버 ${release.version} 다운로드 중…`)
    const response = await fetch(release.url, { redirect: 'error', signal: AbortSignal.timeout(8 * 60_000) })
    if (!response.ok || !response.body) throw new Error(`Antigravity 다운로드 실패: HTTP ${response.status}`)
    const total = Number(response.headers.get('content-length'))
    const hash = createHash('sha256')
    await pipeline(Readable.fromWeb(response.body as never), async function* (source) {
      let received = 0
      let lastReport = 0
      for await (const chunk of source) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        hash.update(buf)
        received += buf.length
        if (Date.now() - lastReport >= 1000) {
          const size = `${(received / 1024 / 1024).toFixed(1)} MiB`
          log(total > 0 ? `다운로드: ${size} / ${(total / 1024 / 1024).toFixed(1)} MiB (${Math.floor(received / total * 100)}%)` : `다운로드: ${size}`)
          lastReport = Date.now()
        }
        yield buf
      }
    }, fs.createWriteStream(artifact, { mode: 0o600 }))

    if (release.sha256) {
      const actual = hash.digest('hex')
      if (actual !== release.sha256) {
        throw new Error(`Antigravity ACP 무결성 검증(SHA-256)에 실패했습니다. (기대: ${release.sha256.slice(0, 12)}…, 실제: ${actual.slice(0, 12)}…)`)
      }
    }

    await fsp.mkdir(unpacked, { mode: 0o700 })
    log('배포 파일 검사 및 압축 해제 중…')
    await extractArtifact(kind, artifact, unpacked, release.cmd)

    log('실행 파일 확인 중…')
    const stagedCmd = path.resolve(unpacked, release.cmd)
    if (!isSafeInside(unpacked, stagedCmd)) throw new Error('공식 ACP 실행 파일 경로가 안전하지 않습니다.')
    const stat = await fsp.lstat(stagedCmd).catch(() => null)
    if (!stat?.isFile()) throw new Error(`공식 ACP 실행 파일이 없습니다: ${release.cmd}`)
    const realUnpacked = await fsp.realpath(unpacked)
    const realCmd = await fsp.realpath(stagedCmd)
    if (!isSafeInside(realUnpacked, realCmd)) throw new Error('공식 ACP 실행 파일이 설치 디렉터리 외부를 가리킵니다.')

    if (platform !== 'win32') {
      await fsp.chmod(stagedCmd, 0o700)
      const harness = path.join(unpacked, 'localharness_external')
      if (fs.existsSync(harness)) await fsp.chmod(harness, 0o700)
    }

    const manifest = {
      version: release.version,
      cmd: release.cmd,
      args: release.args,
      ...(release.sha256 ? { sha256: release.sha256 } : {}),
    }
    await fsp.writeFile(path.join(unpacked, 'mew-antigravity.json'), JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600 })

    // Swap atomically without losing an existing installation if renaming fails.
    if (fs.existsSync(destination)) {
      if (!readInstalledDir(destination)) throw new Error('기존 Antigravity 설치 경로를 확인할 수 없습니다.')
      backup = path.join(root, `.backup-${process.pid}-${Date.now()}`)
      await fsp.rename(destination, backup)
    }
    await fsp.rename(unpacked, destination)
    placed = true

    const pointerPath = antigravityCurrentPointerPath(platform, arch)
    const tempPointer = path.join(staging, 'pointer.json')
    await fsp.writeFile(tempPointer, JSON.stringify({ dirName: path.basename(destination), version: release.version }, null, 2) + '\n', { mode: 0o600 })
    await fsp.rename(tempPointer, pointerPath)
    activated = true

    if (backup) {
      await fsp.rm(backup, { recursive: true, force: true }).catch(() => log('이전 백업을 정리하지 못했습니다.'))
      backup = null
    }

    // Remove older managed versions for this platform/arch after switching the active pointer.
    const legacy = readLegacyInstall(platform, arch)
    const suffix = `-${platform}-${arch}`
    for (const entry of await fsp.readdir(root, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || !entry.name.endsWith(suffix)) continue
      if (entry.name === path.basename(destination)) continue
      const oldDir = path.join(root, entry.name)
      const previous = readInstalledDir(oldDir)
      const ownedLegacy = legacy?.dir === oldDir && await fsp.readdir(oldDir, { withFileTypes: true })
        .then(files => files.length === 2 && files.every(file => file.isFile() && ['agy_acp_server.par', 'localharness_external'].includes(file.name)))
        .catch(() => false)
      if (ownedLegacy || (previous && entry.name === previous.version + suffix)) {
        await fsp.rm(oldDir, { recursive: true, force: true }).catch(() => log('이전 버전을 정리하지 못했습니다.'))
      }
    }

    const installedCmd = path.resolve(destination, release.cmd)
    log(`Antigravity 공식 ACP 서버 ${release.version}을 설치했습니다.`)
    return { version: release.version, dir: destination, cmd: installedCmd, args: release.args }
  } catch (error) {
    if (!activated) {
      if (placed) await fsp.rename(destination, unpacked)
      if (backup) await fsp.rename(backup, destination)
    }
    throw error
  } finally {
    await fsp.rm(staging, { recursive: true, force: true })
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  installAntigravityAcp().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
