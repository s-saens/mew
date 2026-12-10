import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const HERDR_CORE_INSTALL_URL_UNIX = 'https://releases.herdr.dev/core/install.sh'
export const HERDR_CORE_INSTALL_URL_WINDOWS = 'https://releases.herdr.dev/core/install.ps1'

const HERDR_MAX_NAME = 32
const HERDR_TERMINAL_ADDRESS = /^t[1-9]/
const HERDR_EXECUTABLE_NAMES = ['herdr-core', 'hc'] as const

export interface HerdrCoreInstallSpec {
  cmd: string
  args: string[]
  env?: Record<string, string | undefined>
}

export function herdrCoreInstallDirectories(
  home = os.homedir(),
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local')
    return [path.join(localAppData, 'Programs', 'herdr-core')]
  }
  return [path.join(home, '.local', 'bin')]
}

function windowsPathExts(env: NodeJS.ProcessEnv): string[] {
  const raw = (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').map(ext => ext.trim()).filter(Boolean)
  const unique = new Set<string>()
  for (const ext of raw) unique.add(ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`)
  return [...unique]
}

export function herdrCoreExecutableCandidates(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home = os.homedir(),
): string[] {
  const pathKey = platform === 'win32'
    ? Object.keys(env).find(key => key.toLowerCase() === 'path') ?? 'PATH'
    : 'PATH'
  const pathDirs = (env[pathKey] ?? '').split(platform === 'win32' ? ';' : ':').filter(Boolean)
  const dirs = [...new Set([...pathDirs, ...herdrCoreInstallDirectories(home, platform, env)])]
  const exts = platform === 'win32' ? windowsPathExts(env) : ['']
  const candidates: string[] = []
  for (const name of HERDR_EXECUTABLE_NAMES) {
    for (const dir of dirs) {
      for (const ext of exts) {
        candidates.push(platform === 'win32' ? path.win32.join(dir, `${name}${ext}`) : path.join(dir, name))
      }
    }
  }
  return candidates
}

export function findHerdrCoreExecutable(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home = os.homedir(),
): string | null {
  for (const candidate of herdrCoreExecutableCandidates(env, platform, home)) {
    try {
      fs.accessSync(candidate, platform === 'win32' ? fs.constants.F_OK : fs.constants.X_OK)
      if (fs.statSync(candidate).isFile()) return candidate
    } catch { /* next candidate */ }
  }
  return null
}

/** Map a Mew terminal session key onto herdr-core's 1..32 char `[a-z0-9_-]` non-address name rules. */
export function herdrTerminalName(session: string): string {
  const body = session.startsWith('mewdirect-') ? `mew-${session.slice('mewdirect-'.length)}` : session
  const cleaned = body.toLowerCase().replace(/[^a-z0-9_-]/g, '')
  if (!cleaned) return 'mew-terminal'
  const guarded = HERDR_TERMINAL_ADDRESS.test(cleaned) ? `mew-${cleaned}` : cleaned
  return guarded.slice(0, HERDR_MAX_NAME)
}

export function herdrCoreInstallSupported(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): boolean {
  if (platform === 'linux' || platform === 'darwin') return arch === 'x64' || arch === 'arm64'
  if (platform === 'win32') return arch === 'x64'
  return false
}

export function herdrCoreInstallSpec(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  home = os.homedir(),
  env: NodeJS.ProcessEnv = process.env,
): HerdrCoreInstallSpec {
  if (!herdrCoreInstallSupported(platform, arch)) {
    throw new Error(`herdr-core installer does not support ${platform}/${arch}`)
  }
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local')
    const systemRoot = env.SystemRoot || 'C:\\Windows'
    const cmd = path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    return {
      cmd,
      args: [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `$ErrorActionPreference = 'Stop'; Invoke-RestMethod '${HERDR_CORE_INSTALL_URL_WINDOWS}' | Invoke-Expression`,
      ],
      env: { LOCALAPPDATA: localAppData },
    }
  }
  return {
    cmd: 'bash',
    args: ['-o', 'pipefail', '-c', `curl -fsSL ${HERDR_CORE_INSTALL_URL_UNIX} | sh`],
  }
}

export function runHerdrCommand(
  executable: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv; timeout?: number; input?: string } = {},
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = execFile(executable, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      timeout: options.timeout ?? 15_000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    }, (error, stdout, stderr) => {
      if (error) reject(error)
      else resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
    })
    if (options.input !== undefined) {
      child.stdin?.on('error', () => {})
      child.stdin?.end(options.input)
    }
  })
}

export async function herdrRequest<Result>(
  executable: string,
  method: string,
  params: Record<string, unknown>,
  env: NodeJS.ProcessEnv,
): Promise<Result> {
  const input = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) + '\n'
  const { stdout } = await runHerdrCommand(executable, ['connect'], { env, input })
  const reply = JSON.parse(stdout) as { result?: Result; error?: { message: string } }
  if (reply.result === undefined) throw new Error(reply.error?.message || `herdr-core request failed: ${method}`)
  return reply.result
}

export async function launchHerdrTerminal(
  executable: string,
  name: string,
  cwd: string,
  argv: string[],
  env: NodeJS.ProcessEnv,
  labels?: Record<string, string>,
): Promise<void> {
  // Core can outlive Mew or have been started by the scheduler. Pass this launch's
  // environment through stdin so argument lists do not contain environment values.
  const inherited = Object.fromEntries(Object.entries(env).filter(([key]) =>
    !key.startsWith('HC_') && !/^(?:TMUX(?:_PANE)?|TERM(?:_PROGRAM(?:_VERSION)?)?|COLORTERM)$/.test(key)))
  await herdrRequest(executable, 'terminal.run', {
    name, cwd, argv, labels, env: inherited, wait: false, rm: true, no_parent: true, outlive_parent: true, no_notify: true,
  }, env)
}

export async function isHerdrTerminalLive(
  executable: string,
  hcName: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<boolean> {
  try {
    const { stdout } = await runHerdrCommand(executable, ['get', '--json', hcName], { env, timeout: 10_000 })
    const parsed = JSON.parse(stdout) as { state?: unknown }
    return parsed?.state === 'live'
  } catch {
    return false
  }
}

export async function ensureHerdrTerminal(
  executable: string,
  hcName: string,
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
  bootstrapArgv?: string[],
): Promise<{ reattached: boolean }> {
  if (await isHerdrTerminalLive(executable, hcName, env)) return { reattached: true }
  try {
    await launchHerdrTerminal(executable, hcName, cwd, bootstrapArgv ?? [], env)
    return { reattached: false }
  } catch (error) {
    if (await isHerdrTerminalLive(executable, hcName, env)) return { reattached: true }
    throw error
  }
}

export async function stopHerdrTerminal(
  executable: string,
  hcName: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  try {
    await runHerdrCommand(executable, ['kill', hcName], { env, timeout: 10_000 })
  } catch { /* already exited or removed */ }
  try {
    await runHerdrCommand(executable, ['rm', hcName], { env, timeout: 10_000 })
  } catch { /* already removed */ }
}
