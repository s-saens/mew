import fs from 'node:fs'
import path from 'node:path'
import { newer } from './update-policy.ts'

type ReleaseChannel = 'curl' | 'powershell' | 'windows' | 'termux' | 'container'
export type MewInstallChannel = 'git' | ReleaseChannel | 'unknown'
type PackagedInstall = { channel: ReleaseChannel | 'unknown'; version: string | null }

const REPOSITORY = 's-saens/mew'
const RELEASES_URL = `https://api.github.com/repos/${REPOSITORY}/releases`
const RELEASE_PAGE = `https://github.com/${REPOSITORY}/releases/tag`
const STABLE_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?$/

const releaseTagPrefixes: Record<ReleaseChannel, readonly string[]> = {
  curl: ['v', 'mew-cli-v'],
  powershell: ['v', 'mew-cli-v'],
  windows: ['mew-windows-v'],
  termux: ['v', 'mew-termux-v'],
  container: ['v'],
}

function versionFrom(value: unknown): string | null {
  return typeof value === 'string' && VERSION.test(value) ? value : null
}

function readVersion(root: string, filename: string): string | null {
  try {
    return versionFrom(fs.readFileSync(path.join(root, filename), 'utf8').trim())
  } catch {
    return null
  }
}

function readRuntimeManifestVersion(root: string): string | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(root, 'mew-runtime.json'), 'utf8')) as { version?: unknown }
    return versionFrom(parsed?.version)
  } catch {
    return null
  }
}

export function packagedMewInstall(root: string, env = process.env): PackagedInstall | null {
  if (env.MEW_DISTRIBUTION === 'release' || fs.existsSync(path.join(root, 'mew-runtime.json'))) {
    const channel = env.MEW_INSTALL_CHANNEL
    const normalized = channel === 'curl' || channel === 'powershell' || channel === 'windows' || channel === 'container'
      ? channel
      : 'unknown'
    return {
      channel: normalized,
      version: versionFrom(env.MEW_INSTALL_VERSION) ?? readRuntimeManifestVersion(root),
    }
  }
  if (fs.existsSync(path.join(root, '.mew-termux-source'))) {
    return { channel: 'termux', version: readVersion(root, '.mew-install-version') }
  }
  return null
}

function requiredAssets(channel: ReleaseChannel, platform: string, arch: string): string[] {
  switch (channel) {
    case 'curl': return ['install.sh', 'SHA256SUMS', 'mew-cli-standalone.tar.gz', `mew-runtime-${platform}-${arch}.tar.gz`]
    case 'powershell': return ['install.ps1', 'SHA256SUMS', 'mew-cli-standalone.tar.gz', 'mew-runtime-win32-x64.tar.gz']
    case 'windows': return ['mew-windows-setup-x64.exe', 'mew-windows-setup-x64.exe.sha256']
    case 'termux': return ['install-termux.sh', 'mew-source.tar.gz']
    case 'container': return ['SHA256SUMS', `mew-runtime-linux-${arch === 'arm64' ? 'arm64' : 'x64'}.tar.gz`]
  }
}

type GitHubRelease = {
  tag_name?: unknown
  draft?: boolean
  prerelease?: boolean
  assets?: Array<{ name: string; state: string }>
}

type ReleaseMatch = { version: string; tag: string; preferred: boolean }

function matchReleaseTag(tagName: unknown, channel: ReleaseChannel): ReleaseMatch | null {
  if (typeof tagName !== 'string') return null
  const prefixes = releaseTagPrefixes[channel]
  for (let index = 0; index < prefixes.length; index++) {
    const prefix = prefixes[index]
    if (!tagName.startsWith(prefix)) continue
    const version = tagName.slice(prefix.length)
    if (STABLE_VERSION.test(version)) return { version, tag: tagName, preferred: index === 0 }
  }
  return null
}

function latestGitHubMatch(releases: GitHubRelease[], channel: ReleaseChannel, assets: string[], latest: ReleaseMatch | null) {
  for (const release of releases) {
    if (release.draft || (release.prerelease && channel !== 'termux')) continue
    const match = matchReleaseTag(release.tag_name, channel)
    if (!match) continue
    const uploaded = new Set(release.assets?.filter(asset => asset.state === 'uploaded').map(asset => asset.name))
    if (!assets.every(asset => uploaded.has(asset))) continue
    if (!latest || newer(latest.version, match.version) || (latest.version === match.version && match.preferred && !latest.preferred)) {
      latest = match
    }
  }
  return latest
}

export async function latestMewReleaseInfo(
  channel: ReleaseChannel,
  { fetchRelease = fetch, platform = String(process.platform), arch = String(process.arch) } = {},
): Promise<{ version: string; tag: string }> {
  const signal = AbortSignal.timeout(15_000)
  const request = async (url: string) => {
    const response = await fetchRelease(url, { signal, headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'mew-update-check',
    } })
    if (!response.ok) throw new Error(`버전 조회 실패 (${response.status})`)
    return response
  }
  const required = requiredAssets(channel, platform, arch)
  let latest: ReleaseMatch | null = null
  for (let page = 1; ; page++) {
    const response = await request(`${RELEASES_URL}?per_page=100&page=${page}`)
    const releases: unknown = await response.json()
    if (!Array.isArray(releases)) break
    latest = latestGitHubMatch(releases, channel, required, latest)
    if (!response.headers.get('link')?.includes('rel="next"')) {
      if (latest) return { version: latest.version, tag: latest.tag }
      break
    }
  }
  throw new Error('이 설치 방식의 최신 배포 버전을 찾지 못했습니다.')
}

export async function latestMewRelease(
  channel: ReleaseChannel,
  options: { fetchRelease?: typeof fetch; platform?: string; arch?: string } = {},
): Promise<string> {
  return (await latestMewReleaseInfo(channel, options)).version
}

// Reuse the result during status polling and share concurrent browser refreshes.
type CheckedRelease = { version: string; tag: string }
const checks = new Map<ReleaseChannel, { latest?: CheckedRelease; pending?: Promise<CheckedRelease> }>()
async function checkedVersion(channel: ReleaseChannel, refresh: boolean): Promise<CheckedRelease> {
  const previous = checks.get(channel)
  if (previous?.pending) return previous.pending
  if (!refresh && previous?.latest) return previous.latest
  const pending = latestMewReleaseInfo(channel)
  checks.set(channel, { pending })
  try {
    const latest = await pending
    checks.set(channel, { latest })
    return latest
  } catch (error) {
    checks.delete(channel)
    throw error
  }
}

export const ORIGINAL_INSTALLER_MESSAGE = '실행 중인 Mew를 중지한 뒤 처음 설치할 때 사용한 설치기(install.sh 또는 install.ps1)를 다시 실행하세요.'
export const CONTAINER_UPDATE_MESSAGE = '새 컨테이너 이미지를 받아 다시 생성하세요: docker compose pull && docker compose up -d (또는 docker pull ghcr.io/s-saens/mew:latest)'

function updateInstruction(channel: ReleaseChannel): string {
  if (channel === 'container') return CONTAINER_UPDATE_MESSAGE
  if (channel === 'powershell') return 'mew-ide stop으로 Mew를 중지한 뒤 릴리스 페이지의 install.ps1을 PowerShell에서 실행하세요.'
  if (channel === 'windows') return '릴리스 페이지에서 mew-windows-setup-x64.exe를 실행하세요. Mew가 실행 중이었다면 Windows에 다시 로그인한 뒤 Mew를 여세요.'
  if (channel === 'termux') return 'mew stop을 실행한 뒤 릴리스 페이지의 install-termux.sh를 실행하세요.'
  return 'mew-ide stop으로 Mew를 중지한 뒤 릴리스 페이지의 install.sh를 실행하세요.'
}

export function releaseUpdateInstructionFor(root: string, env = process.env): string {
  const install = packagedMewInstall(root, env)
  if (install?.channel === 'container') return CONTAINER_UPDATE_MESSAGE
  return ORIGINAL_INSTALLER_MESSAGE
}

export async function packagedMewUpdate(install: PackagedInstall, refresh: boolean) {
  const { channel, version } = install
  const base = {
    installChannel: channel,
    currentVersion: version,
    latestVersion: null as string | null,
    updateInstruction: null as string | null,
    updateUrl: null as string | null,
    supported: false,
    available: false,
    error: null as string | null,
  }
  if (channel === 'unknown' || !version) {
    const instruction = channel === 'termux'
      ? 'mew stop을 실행한 뒤 사용하던 Termux 설치 스크립트로 업데이트하세요.'
      : channel === 'powershell' || channel === 'container' ? updateInstruction(channel) : ORIGINAL_INSTALLER_MESSAGE
    return { ...base, error: '이 설치의 업데이트 정보를 확인할 수 없습니다.', updateInstruction: instruction }
  }
  try {
    const latest = await checkedVersion(channel, refresh)
    const available = newer(version, latest.version)
    return {
      ...base, supported: true, available,
      latestVersion: latest.version,
      updateInstruction: available ? updateInstruction(channel) : null,
      updateUrl: available && latest.tag ? `${RELEASE_PAGE}/${latest.tag}` : null,
    }
  } catch (error) {
    return { ...base, supported: true, error: error instanceof Error ? error.message : String(error) }
  }
}
