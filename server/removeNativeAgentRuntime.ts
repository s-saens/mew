import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { SpawnSpec } from './agentRuntimes.ts'
import { antigravityCurrentPointerPath, antigravityInstalledInfo } from './antigravityAcp.ts'
import { cursorInstallDirectories } from './cursorCliInstall.ts'
import { DATA_DIR } from './dataDir.ts'
import { primeInstallPrefix } from './primeCliInstall.ts'

type NativeRuntime = 'antigravity' | 'cursor' | 'prime'
type Removal = { directories: string[]; launchers: string[] }

const script = fileURLToPath(import.meta.url)
const entry = (file: string) => fs.lstatSync(file, { throwIfNoEntry: false })
const samePath = (left: string, right: string) => path.relative(left, right) === ''

/** Reject links and junctions anywhere between the trusted installation root and the directory. */
function installedDirectory(root: string, directory: string): boolean {
  return !!entry(directory)?.isDirectory() &&
    path.relative(fs.realpathSync(root), fs.realpathSync(directory)) === path.relative(root, directory)
}

function readSmallFile(file: string): string | undefined {
  const info = entry(file)
  if (info?.isFile() && info.size <= 128 * 1024) return fs.readFileSync(file, 'utf8')
}

function isCursorRelease(versions: string, name: string, windows: boolean): boolean {
  if (!/^\d{4}\.\d{2}\.\d{2}-[\da-f]+$/.test(name)) return false
  const directory = path.join(versions, name)
  if (!entry(directory)?.isDirectory()) return false
  const marker = readSmallFile(path.join(directory, 'package.json'))
  if (!marker) return false
  try {
    if (JSON.parse(marker)?.name !== '@anysphere/agent-cli-runtime') return false
  } catch { return false }
  const commands = windows ? ['cursor-agent.cmd', 'cursor-agent.exe'] : ['cursor-agent']
  return commands.some(command => entry(path.join(directory, command))?.isFile())
}

/** The Windows installer copies release launchers, sometimes prepending its staged-update hook. */
function copiedCursorLauncher(file: string, releases: string[]): boolean {
  const info = entry(file)
  if (!info?.isFile() || info.size > 4 * 1024 * 1024) return false
  const ext = path.extname(file)
  const bytes = fs.readFileSync(file)
  return releases.some(directory => {
    const original = path.join(directory, 'cursor-agent' + ext)
    const source = entry(original)
    if (!source?.isFile() || !source.size || source.size > 4 * 1024 * 1024) return false
    const originalBytes = fs.readFileSync(original)
    if (bytes.equals(originalBytes)) return true
    if (ext === '.exe') return false
    const text = bytes.toString('utf8').replaceAll('\r\n', '\n').trimEnd()
    return /^(?:@echo off\nrem |# )cursor-agent-promote-staged\n/.test(text) &&
      text.endsWith(originalBytes.toString('utf8').replaceAll('\r\n', '\n').trimEnd())
  })
}

function cursorRemoval(executable: string, home: string, platform: NodeJS.Platform): Removal | undefined {
  const windows = platform === 'win32'
  const [bin] = cursorInstallDirectories(home, platform)
  const root = windows ? bin : path.join(home, '.local/share/cursor-agent')
  const versions = path.join(root, 'versions')
  if (!installedDirectory(windows ? path.dirname(root) : home, versions)) return
  const contents = fs.readdirSync(versions)
  const releases = contents.filter(name => isCursorRelease(versions, name, windows)).map(name => path.join(versions, name))
  if (!releases.length) return
  if (windows) {
    const files = fs.readdirSync(root).filter(name => name !== 'versions')
    const launchers = files.filter(name => /^(?:cursor-)?agent\.(?:exe|cmd|ps1)$/.test(name)).map(name => path.join(root, name))
    if (!launchers.some(file => samePath(file, executable)) || launchers.length !== files.length ||
        !launchers.every(file => copiedCursorLauncher(file, releases))) return
    // An unrecognized file here must also survive the next run of the vendor's clean installer.
    if (contents.some(name => !releases.includes(path.join(versions, name)) && !(name === 'promote-staged.cmd' &&
      readSmallFile(path.join(versions, name))?.includes('cursor-agent')))) return
    return { directories: [root], launchers: [] }
  }
  if (!installedDirectory(home, bin)) return
  const targets = releases.map(directory => path.join(directory, 'cursor-agent'))
  const launchers = ['agent', 'cursor-agent'].map(name => path.join(bin, name)).filter(file =>
    entry(file)?.isSymbolicLink() && targets.includes(path.resolve(bin, fs.readlinkSync(file))))
  if (![...targets, ...launchers].some(file => samePath(file, executable))) return
  return { directories: releases, launchers }
}

function primeRemoval(executable: string, home: string, platform: NodeJS.Platform): Removal | undefined {
  const prefix = primeInstallPrefix(home)
  const bin = path.join(prefix, 'bin')
  const directory = path.join(prefix, 'share/prime-agent')
  const windows = platform === 'win32'
  const binary = path.join(directory, windows ? 'prime-agent.exe' : 'prime-agent')
  const origin = process.env.PRIME_AGENT_RUST_PREFIX ? prefix : home
  if (path.isAbsolute(prefix) && entry(prefix)?.isDirectory() && installedDirectory(origin, directory) && installedDirectory(origin, bin) &&
      entry(binary)?.isFile() && /^install-rust\.sh channel (?:beta|stable)\r?\nversion \S+/.test(readSmallFile(path.join(directory, '.prime-agent-install')) ?? '')) {
    const launchers = (windows ? ['prime-agent', 'prime-agent.cmd'] : ['prime-agent']).map(name => path.join(bin, name)).filter(file => {
      const text = readSmallFile(file)
      return text?.includes('launcher written by install-rust.sh') && text.replaceAll('\\', '/').includes('../share/prime-agent/prime-agent')
    })
    if ([binary, ...launchers].some(file => samePath(file, executable))) return { directories: [directory], launchers }
  }
  // Older official Unix installations linked the public launcher to a marked, versioned release.
  const data = process.env.XDG_DATA_HOME || path.join(home, '.local/share')
  const legacy = path.join(data, 'prime-agent')
  const launcher = path.join(home, '.local/bin/prime-agent')
  if (windows || !path.isAbsolute(data) || !samePath(executable, launcher) || !installedDirectory(home, path.dirname(launcher)) ||
      !entry(launcher)?.isSymbolicLink() || !installedDirectory(process.env.XDG_DATA_HOME ? data : home, legacy) ||
      readSmallFile(path.join(legacy, '.managed'))?.trim() !== 'prime-agent-native-v1') return
  const managed = path.join(legacy, 'bin/prime-agent')
  if (!entry(managed) || !fs.existsSync(managed)) return
  const actual = fs.realpathSync(launcher)
  const relative = path.relative(path.join(fs.realpathSync(legacy), 'releases'), actual)
  if (relative && !relative.startsWith('..') && !path.isAbsolute(relative) && samePath(actual, fs.realpathSync(managed))) {
    return { directories: [legacy], launchers: [launcher] }
  }
}

function removal(id: NativeRuntime, executable: string, home: string, platform: NodeJS.Platform): Removal | undefined {
  if (id === 'cursor') return executable ? cursorRemoval(executable, home, platform) : undefined
  if (id === 'prime') return executable ? primeRemoval(executable, home, platform) : undefined
  if (id === 'antigravity') {
    const installed = antigravityInstalledInfo(platform)
    if (!installed) return
    if (!installedDirectory(DATA_DIR, installed.dir)) return
    if (installed.legacy) {
      const files = ['agy_acp_server.par', 'localharness_external']
      if (fs.readdirSync(installed.dir).length === files.length &&
          files.every(name => entry(path.join(installed.dir, name))?.isFile())) {
        return { directories: [installed.dir], launchers: [] }
      }
      return
    }
    const manifest = path.join(installed.dir, 'mew-antigravity.json')
    if (!entry(manifest)?.isFile()) return
    const pointer = antigravityCurrentPointerPath(platform)
    const launchers = entry(pointer)?.isFile() ? [pointer] : []
    return { directories: [installed.dir], launchers }
  }
}

export function nativeAgentUninstallSpec(id: NativeRuntime, executable: string | null): SpawnSpec | undefined {
  if (!removal(id, executable ?? '', os.homedir(), process.platform)) return
  return { cmd: process.execPath, args: [script, id, executable ?? ''] }
}

export function removeNativeAgentRuntime(id: NativeRuntime, executable: string, home = os.homedir(), platform = process.platform): void {
  const owned = removal(id, executable, home, platform)
  if (!owned) throw new Error('제거할 런타임의 설치 위치가 변경되었습니다. 설치 상태를 다시 확인하세요.')
  for (const directory of owned.directories) fs.rmSync(directory, { recursive: true, maxRetries: 3 })
  for (const file of owned.launchers) fs.unlinkSync(file)
}

if (process.argv[1] && samePath(process.argv[1], script)) {
  try {
    const [id, executable] = process.argv.slice(2)
    if (id !== 'antigravity' && id !== 'cursor' && id !== 'prime') throw new Error('알 수 없는 에이전트 런타임입니다')
    removeNativeAgentRuntime(id, executable)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
