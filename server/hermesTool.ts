import fs from 'node:fs/promises'
import path from 'node:path'
import { parse, TomlError } from 'smol-toml'
import type { SpawnSpec } from './agentRuntimes.ts'
import { DATA_DIR } from './dataDir.ts'
import { execHostFile } from './platform/process.ts'

const root = path.resolve(DATA_DIR, 'runtimes', 'hermes')
export const hermesToolEnv = {
  UV_TOOL_DIR: path.join(root, 'tools'),
  UV_TOOL_BIN_DIR: path.join(root, 'bin'),
}
const windows = process.platform === 'win32'
const name = windows ? 'hermes.exe' : 'hermes'
function hermesToolEntry(tools: string) {
  return path.join(tools, 'hermes-agent', windows ? 'Scripts' : 'bin', name)
}
export const hermesInstalledCommands = [path.join(hermesToolEnv.UV_TOOL_BIN_DIR, name), hermesToolEntry(hermesToolEnv.UV_TOOL_DIR)]

function inside(directory: string, file: string): boolean {
  const relative = path.relative(directory, file)
  return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)
}

/** The data directory itself can be relocated. Keep the managed uv tree inside it. */
export async function canUseHermesToolDirs(): Promise<boolean> {
  for (const directory of [path.dirname(root), root, hermesToolEnv.UV_TOOL_DIR, hermesToolEnv.UV_TOOL_BIN_DIR, path.join(hermesToolEnv.UV_TOOL_DIR, 'hermes-agent')]) {
    try {
      if (!(await fs.lstat(directory)).isDirectory()) return false
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  return true
}

async function uvDirectory(uv: string, bin = false): Promise<string | undefined> {
  const { stdout } = await execHostFile(uv, bin ? ['tool', 'dir', '--bin'] : ['tool', 'dir'], { timeout: 5000, maxBuffer: 16 * 1024 })
  const directory = stdout.trim()
  return path.isAbsolute(directory) ? directory : undefined
}

async function ownsHermesExecutable(tools: string, executable: string, bin: () => Promise<string | undefined>) {
  const pkg = path.join(tools, 'hermes-agent')
  const entry = hermesToolEntry(tools)
  const receipt = path.join(pkg, 'uv-receipt.toml')
  try {
    if (!(await fs.lstat(pkg)).isDirectory() || !(await fs.lstat(receipt)).isFile()) return false
    const [actual, expected, packageDir] = await Promise.all([fs.realpath(executable), fs.realpath(entry), fs.realpath(pkg)])
    if (!inside(packageDir, expected)) return false
    const sameEntry = path.relative(actual, expected) === ''
    if (!sameEntry && !windows) return false
    const directory = await bin()
    if (!directory || (!sameEntry && path.relative(path.join(directory, name), executable) !== '')) return false
    const { tool } = parse(await fs.readFile(receipt, 'utf8')) as { tool?: { entrypoints?: Record<string, string>[] } }
    if (!Array.isArray(tool?.entrypoints)) return false
    let primary = false
    // uv removes all recorded launchers, including one replaced since installation.
    for (const record of tool.entrypoints) {
      const file = record?.['install-path']
      if (typeof file !== 'string' || !path.isAbsolute(file) || path.relative(path.dirname(file), directory) !== '') return false
      const alias = path.basename(file)
      if (record.name !== alias && !(windows && record.name + '.exe' === alias)) return false
      if (alias === name) primary = true
      let state
      try { state = await fs.lstat(file) } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
        throw error
      }
      const [launcher, source] = await Promise.all([fs.realpath(file), fs.realpath(path.join(path.dirname(entry), alias))])
      if (!inside(packageDir, source)) return false
      if (path.relative(launcher, source) === '') continue
      // uv copies launchers to its bin directory on Windows.
      if (!windows || !state.isFile() || !(await fs.readFile(launcher)).equals(await fs.readFile(source))) return false
    }
    return primary
  } catch (error) {
    if (error instanceof TomlError || (error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

/** Use the tool directory that owns the selected launcher for both updates and removal. */
export async function hermesToolAction(action: 'upgrade' | 'uninstall', executable: string | null, uv: string | null): Promise<SpawnSpec | undefined> {
  if (!executable) return
  const args = ['tool', action, 'hermes-agent']
  if (await canUseHermesToolDirs() && await ownsHermesExecutable(hermesToolEnv.UV_TOOL_DIR, executable, async () => hermesToolEnv.UV_TOOL_BIN_DIR)) {
    if (!uv) throw new Error('Hermes 도구를 관리하려면 설치에 사용한 uv가 필요합니다.')
    return { cmd: uv, args, env: hermesToolEnv }
  }
  if (inside(root, executable) || !uv) return
  const tools = await uvDirectory(uv).catch(error => {
    if (['EACCES', 'EPERM'].includes(error.code)) throw error
    return undefined
  })
  if (tools && await ownsHermesExecutable(tools, executable, () => uvDirectory(uv, true))) return { cmd: uv, args }
}
