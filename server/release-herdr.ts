import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)
export const HERDR_CORE_VERSION = '0.1.23'
const digests: Record<string, string> = {
  'linux-x86_64': 'c2779a183d8dae5183e08a3492b7fcb24e95d5da26386428365a884a9c02066d',
  'linux-aarch64': '7ea2d4a3ed1d5b8b93331f72666aabf6e219dc73c1791a84ab4ff4a6ef93483d',
  'macos-x86_64': 'e0fb56a1ed6209bfff082ad78344e2b5847fbe3122db55df355d5bbb4c2a8e33',
  'macos-aarch64': '42627cb9328d181b80aaa82f64e4f404fd7df12f9f8c723269d7208d5ea76d09',
  'windows-x86_64': '453e31fdb4827b087ae0e8e596e73882fe66be0d6c9e9d27afe4a90f8b31d723',
}

export async function installReleaseHerdr(directory: string, temporary: string): Promise<void> {
  const windows = process.platform === 'win32'
  const os = windows ? 'windows' : process.platform === 'darwin' ? 'macos' : process.platform
  // herdr publishes no Windows ARM64 build. Windows 11 on ARM runs the x64 one under emulation.
  const target = `${os}-${windows || process.arch === 'x64' ? 'x86_64' : 'aarch64'}`
  const sha256 = digests[target]
  if (!sha256) throw new Error(`Unsupported herdr-core target: ${target}`)
  const name = `herdr-core-${target}.${windows ? 'zip' : 'tar.gz'}`
  const url = `https://releases.herdr.dev/core/${HERDR_CORE_VERSION}/${name}`
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) })
  if (!response.ok) throw new Error(`herdr-core download failed (${response.status})`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error('herdr-core download checksum mismatch')
  const archive = path.join(temporary, name)
  const extracted = path.join(temporary, 'herdr-core')
  await fs.mkdir(extracted, { recursive: true })
  await fs.writeFile(archive, bytes)
  const binary = windows ? 'herdr-core.exe' : 'herdr-core'
  const tar = windows ? path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
  await exec(tar, ['-xf', archive, '-C', extracted, binary, 'LICENSE', 'THIRD-PARTY-NOTICES', ...(windows ? ['conpty'] : [])], { timeout: 60_000 })
  const bin = path.join(directory, 'bin')
  const notices = path.join(directory, 'notices', 'herdr-core')
  await fs.mkdir(bin, { recursive: true })
  await fs.mkdir(notices, { recursive: true })
  const executable = path.join(bin, binary)
  await fs.copyFile(path.join(extracted, binary), executable)
  if (windows) await fs.cp(path.join(extracted, 'conpty'), path.join(bin, 'conpty'), { recursive: true })
  else await fs.chmod(executable, 0o755)
  if ((await exec(executable, ['--version'])).stdout.trim() !== `hc ${HERDR_CORE_VERSION}`) throw new Error('Bundled herdr-core version mismatch')
  for (const file of ['LICENSE', 'THIRD-PARTY-NOTICES']) {
    await fs.cp(path.join(extracted, file), path.join(notices, file), { recursive: true })
  }
  await fs.writeFile(path.join(notices, 'provenance.json'), JSON.stringify({ version: HERDR_CORE_VERSION, url, sha256 }, null, 2) + '\n')
}
