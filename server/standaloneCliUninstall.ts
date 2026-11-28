import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { SpawnSpec } from './agentRuntimes.ts'

type Cli = 'claude' | 'codex'
const script = fileURLToPath(import.meta.url)
const version = /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/

// Both the launcher's target and the installer's current selection must identify the same release.
export function codexStandaloneRoot(executable: string): string | undefined {
  try {
    const real = fs.realpathSync(executable)
    if (real === executable || !/^codex(?:\.exe)?$/.test(path.basename(real))) return
    const binaryDir = path.dirname(real)
    const release = path.basename(binaryDir) === 'bin' ? path.dirname(binaryDir) : binaryDir
    const releases = path.dirname(release)
    const root = path.dirname(releases)
    if (path.basename(releases) !== 'releases' || path.basename(root) !== 'standalone' || path.basename(path.dirname(root)) !== 'packages') return
    if (fs.realpathSync(path.join(root, 'current', path.relative(release, real))) === real) return root
  } catch (error) {
    if (!missing(error)) throw error
  }
}

function missing(error: unknown): boolean {
  return ['ENOENT', 'ENOTDIR', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')
}

function isCodexRelease(directory: string): boolean {
  const manifest = path.join(directory, 'codex-package.json')
  if (!fs.lstatSync(manifest, { throwIfNoEntry: false })?.isFile()) return false
  try {
    const { variant, version: release, target, entrypoint } = JSON.parse(fs.readFileSync(manifest, 'utf8'))
    return variant === 'codex' && version.test(release) && path.basename(directory) === release + '-' + target &&
      entrypoint === 'bin/codex' && fs.lstatSync(path.join(directory, 'bin')).isDirectory() &&
      fs.lstatSync(path.join(directory, entrypoint)).isFile()
  } catch (error) {
    if (error instanceof SyntaxError || missing(error)) return false
    throw error
  }
}

function removalFiles(id: Cli, executable: string) {
  const home = fs.realpathSync(os.homedir())
  const bin = path.join(home, '.local', 'bin')
  if (path.basename(executable) !== id || fs.realpathSync(path.dirname(executable)) !== bin ||
      !fs.lstatSync(executable).isSymbolicLink()) return
  const real = fs.realpathSync(executable)
  if (id === 'claude') {
    const versions = path.join(home, '.local', 'share', 'claude', 'versions')
    if (path.dirname(real) !== versions || !version.test(path.basename(real))) return
    return fs.readdirSync(versions, { withFileTypes: true })
      .filter(entry => entry.isFile() && version.test(entry.name))
      .map(entry => path.join(versions, entry.name))
  }

  const root = codexStandaloneRoot(executable)
  if (root !== path.join(home, '.codex', 'packages', 'standalone')) return
  const releases = path.join(root, 'releases')
  const current = path.join(root, 'current')
  if (!fs.lstatSync(current).isSymbolicLink()) return
  const packages = fs.readdirSync(releases, { withFileTypes: true })
    .filter(entry => entry.isDirectory()).map(entry => path.join(releases, entry.name)).filter(isCodexRelease)
  if (!packages.includes(fs.realpathSync(current))) return
  const metadata = ['auto-update-version', 'selection-history', 'install.lock']
    .map(name => path.join(root, name)).filter(file => fs.lstatSync(file, { throwIfNoEntry: false })?.isFile())
  return [...packages, ...metadata, current]
}

export function standaloneCliUninstallSpec(id: Cli, executable: string | null | undefined): SpawnSpec | undefined {
  if (!executable || !path.isAbsolute(executable)) return
  try {
    if (removalFiles(id, executable)) return { cmd: process.execPath, args: [script, id, executable] }
  } catch (error) {
    if (!missing(error)) throw error
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === script) {
  const [, , id, executable] = process.argv
  try {
    const files = (id === 'claude' || id === 'codex') && executable && removalFiles(id, executable)
    if (!files) throw new Error('CLI 설치 위치가 변경되었습니다. 런타임 상태를 다시 확인하세요.')
    for (const file of files) fs.rmSync(file, { recursive: true })
    fs.unlinkSync(executable)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
