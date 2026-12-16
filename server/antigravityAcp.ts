import { newer } from './update-policy.ts'
import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR } from './dataDir.ts'

// Official ACP Registry manifest for Google's Antigravity ACP distribution.
export const ANTIGRAVITY_REGISTRY_URL = 'https://raw.githubusercontent.com/agentclientprotocol/registry/main/antigravity-acp/agent.json'
// Legacy 1.1.1 version kept for recognizing pre-existing installations on disk.
export const ANTIGRAVITY_ACP_VERSION = '1.1.1'

const SEMVER_RE = /^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/
const SHA256_RE = /^[0-9a-f]{64}$/i
const TRUSTED_DOWNLOAD_HOSTS = new Set(['edgedl.me.gvt1.com', 'dl.google.com', 'storage.googleapis.com'])
const REGISTRY_TARGETS: Readonly<Record<string, string>> = {
  'linux-x64': 'linux-x86_64',
  'linux-arm64': 'linux-aarch64',
  'darwin-x64': 'darwin-x86_64',
  'darwin-arm64': 'darwin-aarch64',
  'win32-x64': 'windows-x86_64',
  'win32-arm64': 'windows-aarch64',
}

export interface AntigravityRelease {
  version: string
  url: string
  cmd: string
  args: string[]
  sha256?: string
}

export interface InstalledAntigravity {
  version: string
  dir: string
  cmd: string
  args: string[]
  legacy?: boolean
}

type InstalledManifest = {
  version: string
  cmd: string
  args: string[]
  sha256?: string
}

function normalizeRelativeCmd(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim().replaceAll('\\', '/')
  if (!trimmed || trimmed.startsWith('/') || /^[A-Za-z]:/.test(trimmed)) return null
  const normalized = path.posix.normalize(trimmed)
  if (!normalized || normalized === '.' || normalized === '..' || normalized.startsWith('../')) return null
  return normalized
}

function validateArchiveUrl(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('Antigravity ACP 매니페스트에 다운로드 URL이 없습니다.')
  let url: URL
  try { url = new URL(raw) }
  catch { throw new Error('Antigravity ACP 다운로드 URL 형식이 올바르지 않습니다.') }
  if (url.username || url.password) throw new Error('Antigravity ACP 다운로드 URL에 자격 증명을 포함할 수 없습니다.')
  if (url.protocol !== 'https:' || url.port || !TRUSTED_DOWNLOAD_HOSTS.has(url.hostname) ||
      (url.hostname === 'storage.googleapis.com' && !url.pathname.startsWith('/antigravity-public/'))) {
    throw new Error(`신뢰할 수 없는 Antigravity ACP 다운로드 호스트입니다: ${url.hostname}`)
  }
  return url.toString()
}

export function antigravityTargetKey(platform = process.platform, arch = process.arch): string | null {
  return REGISTRY_TARGETS[`${platform}-${arch}`] ?? null
}

export function antigravityInstallSupported(platform = process.platform, arch = process.arch): boolean {
  return antigravityTargetKey(platform, arch) !== null
}

export function parseAntigravityRegistryManifest(
  raw: unknown,
  platform = process.platform,
  arch = process.arch,
): AntigravityRelease {
  const targetKey = antigravityTargetKey(platform, arch)
  if (!targetKey) throw new Error(`Antigravity ACP 공식 배포본이 없는 플랫폼입니다: ${platform}/${arch}`)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Antigravity ACP 매니페스트 형식이 올바르지 않습니다.')
  }
  const record = raw as Record<string, unknown>
  const version = typeof record.version === 'string' ? record.version.trim() : ''
  if (!SEMVER_RE.test(version)) throw new Error(`Antigravity ACP 버전 형식이 올바르지 않습니다: ${version || '(없음)'}`)

  const distribution = record.distribution as Record<string, unknown> | undefined
  const binary = distribution?.binary as Record<string, unknown> | undefined
  const entry = binary?.[targetKey] as Record<string, unknown> | undefined
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new Error(`Antigravity ACP 매니페스트에 ${targetKey} 배포본이 없습니다.`)
  }
  const url = validateArchiveUrl(entry.archive)
  const cmd = normalizeRelativeCmd(entry.cmd)
  if (!cmd) throw new Error('Antigravity ACP 매니페스트의 실행 파일 경로가 올바르지 않습니다.')
  const args = entry.args === undefined
    ? []
    : Array.isArray(entry.args) && entry.args.every(arg => typeof arg === 'string')
      ? [...entry.args]
      : (() => { throw new Error('Antigravity ACP 매니페스트의 인자 목록이 올바르지 않습니다.') })()
  const sha256 = typeof entry.sha256 === 'string' && entry.sha256.trim() ? entry.sha256.trim().toLowerCase() : undefined
  if (entry.sha256 !== undefined && (!sha256 || !SHA256_RE.test(sha256))) throw new Error('Antigravity ACP 매니페스트의 SHA-256 형식이 올바르지 않습니다.')

  return { version, url, cmd, args, ...(sha256 ? { sha256 } : {}) }
}

export async function fetchAntigravityRegistryRelease(
  platform = process.platform,
  arch = process.arch,
): Promise<AntigravityRelease> {
  const response = await fetch(ANTIGRAVITY_REGISTRY_URL, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) throw new Error(`Antigravity ACP 레지스트리 조회 실패 (${response.status})`)
  const data = await response.json()
  return parseAntigravityRegistryManifest(data, platform, arch)
}

export function antigravityRootDir() {
  return path.join(DATA_DIR, 'runtimes', 'antigravity-acp')
}

export function antigravityCurrentPointerPath(platform = process.platform, arch = process.arch) {
  return path.join(antigravityRootDir(), `current-${platform}-${arch}.json`)
}

export function antigravityVersionDir(version: string, platform = process.platform, arch = process.arch) {
  return path.join(antigravityRootDir(), `${version}-${platform}-${arch}`)
}

function isSafeInside(base: string, target: string): boolean {
  const rel = path.relative(path.resolve(base), path.resolve(target))
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

export function readInstalledDir(dir: string): InstalledAntigravity | null {
  try {
    if (!fs.lstatSync(dir).isDirectory()) return null
    const manifestPath = path.join(dir, 'mew-antigravity.json')
    if (!fs.existsSync(manifestPath)) return null
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Partial<InstalledManifest>
    if (typeof parsed.version !== 'string' || !SEMVER_RE.test(parsed.version)) return null
    const relCmd = normalizeRelativeCmd(parsed.cmd)
    if (!relCmd) return null
    const cmd = path.resolve(dir, relCmd)
    if (!isSafeInside(dir, cmd)) return null
    if (!fs.existsSync(cmd) || !fs.statSync(cmd).isFile()) return null
    const realDir = fs.realpathSync(dir)
    const realCmd = fs.realpathSync(cmd)
    if (!isSafeInside(realDir, realCmd)) return null
    const args = Array.isArray(parsed.args) && parsed.args.every(arg => typeof arg === 'string') ? parsed.args : []
    return { version: parsed.version, dir, cmd, args }
  } catch {
    return null
  }
}

export function readLegacyInstall(platform = process.platform, arch = process.arch): InstalledAntigravity | null {
  const dir = antigravityVersionDir(ANTIGRAVITY_ACP_VERSION, platform, arch)
  const cmd = path.join(dir, 'agy_acp_server.par')
  try {
    if (!fs.lstatSync(dir).isDirectory() || !fs.lstatSync(cmd).isFile()) return null
    return {
      version: ANTIGRAVITY_ACP_VERSION,
      dir,
      cmd,
      args: platform === 'linux' ? ['--uid='] : [],
      legacy: true,
    }
  } catch {
    return null
  }
}

export function antigravityInstalledInfo(platform = process.platform, arch = process.arch): InstalledAntigravity | null {
  const root = antigravityRootDir()
  const pointerPath = antigravityCurrentPointerPath(platform, arch)
  try {
    if (fs.existsSync(pointerPath)) {
      const pointer = JSON.parse(fs.readFileSync(pointerPath, 'utf8')) as { dirName?: unknown }
      if (typeof pointer.dirName === 'string' && pointer.dirName && !pointer.dirName.includes('/') && !pointer.dirName.includes('\\') && !pointer.dirName.includes('..')) {
        const candidateDir = path.join(root, pointer.dirName)
        if (isSafeInside(root, candidateDir)) {
          const info = readInstalledDir(candidateDir)
          if (info) return info
        }
      }
    }
  } catch { /* fall through to directory scan */ }

  const suffix = `-${platform}-${arch}`
  let best: InstalledAntigravity | null = null
  try {
    if (fs.existsSync(root)) {
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (!entry.isDirectory() || !entry.name.endsWith(suffix)) continue
        const info = readInstalledDir(path.join(root, entry.name))
        if (info && (!best || newer(best.version, info.version))) best = info
      }
    }
  } catch { /* ignore scan errors */ }
  if (best) return best
  return readLegacyInstall(platform, arch)
}

export function antigravityInstallDir(platform = process.platform, arch = process.arch) {
  return antigravityInstalledInfo(platform, arch)?.dir ?? antigravityVersionDir(ANTIGRAVITY_ACP_VERSION, platform, arch)
}

export function antigravityCommand(platform = process.platform, arch = process.arch) {
  const installed = antigravityInstalledInfo(platform, arch)
  if (installed) return installed.cmd
  return path.join(antigravityVersionDir(ANTIGRAVITY_ACP_VERSION, platform, arch), platform === 'win32' ? 'antigravity.exe' : 'agy_acp_server.par')
}

export function antigravityLaunchSpec(platform = process.platform, arch = process.arch): { cmd: string; args: string[] } {
  const installed = antigravityInstalledInfo(platform, arch)
  if (installed) return { cmd: installed.cmd, args: installed.args }
  return { cmd: antigravityCommand(platform, arch), args: platform === 'linux' ? ['--uid='] : [] }
}

/** Antigravity can report a failed turn as a final text notice followed by end_turn. */
export function antigravityQuotaNotice(text: string): string | null {
  if (typeof text !== 'string' || !text) return null
  const trimmed = text.trim()
  const line = trimmed.slice(trimmed.lastIndexOf('\n') + 1).trim()
  const notice = /^(?:⚠️?\s*(?:API error(?: \(attempt \d+\))?:\s*)?)?RESOURCE_EXHAUSTED \(code 429\):\s*|^⚠️?\s*/i.exec(line)
  if (!notice && line !== trimmed) return null
  const message = line.slice(notice?.[0].length ?? 0)
  const quota = /^(?:usage limit reached|individual quota reached|you have exhausted your quota on this model)(?:[.!]|$)/i.exec(message)
  return quota && (notice || quota[0] === message) ? line : null
}

/** OAuth URLs stay in transient auth events; never copy stderr into transcripts or logs. */
export function antigravityAuthUrl(line: string): string | null {
  if (typeof line !== 'string' || !line) return null
  for (const raw of line.match(/https:\/\/[^\s<>"']+/g) ?? []) {
    try {
      const url = new URL(raw)
      if (url.hostname === 'accounts.google.com' && !url.username && !url.password && !url.port
        && /^\/(?:o\/oauth2\/|o\/oauth2$)/.test(url.pathname)) return url.toString()
    } catch { /* Ignore malformed stderr URLs. */ }
  }
  return null
}
