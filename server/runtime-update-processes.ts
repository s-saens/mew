import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'
import { claudeCliSpec, findRuntimeExecutable, isNpmAgentRuntime, LEGACY_OPENCODE_NPM_PACKAGE, managedConnectorPath, NPM_CONNECTORS, NPM_RUNTIME_PACKAGES, resolvedSpec, RUNTIMES } from './agentRuntimes.ts'
import { hostScripts } from './agent-host-script.ts'
import { readUpdateProcessImages, type ProcessImage } from './platform/update-process-inventory.ts'

export interface RuntimeUpdateProcess {
  pid: number
  identity: string
  label: string
}

function realPath(file: string | undefined): string | undefined {
  if (!file || !path.isAbsolute(file)) return
  try {
    const real = fs.realpathSync(file)
    return process.platform === 'win32' ? real.toLowerCase() : real
  } catch { /* A process or its installation can disappear during discovery. */ }
}

const interpreter = /^(?:node(?:js)?|bun|python(?:\d+(?:\.\d+)*)?|perl|ruby|(?:ba|da|z|k)?sh|cmd|powershell|pwsh)(?:\.exe)?$/i
const genericLauncher = /^(?:env|npx|npm|pnpm|yarn|uv|uvx|corepack)(?:\.(?:exe|cmd))?$/i

function addCodexNpmBinary(targets: Map<string, string>, launcher: string) {
  // The npm launcher starts a native binary from its own optional platform package.
  if (!launcher.endsWith(path.join('bin', 'codex.js'))) return
  const root = path.dirname(path.dirname(launcher))
  try {
    if (JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).name !== '@openai/codex') return
    const arch = process.arch === 'arm64' ? 'aarch64' : process.arch === 'x64' ? 'x86_64' : null
    const platforms: Partial<Record<NodeJS.Platform, string>> = { linux: 'unknown-linux-musl', android: 'unknown-linux-musl', darwin: 'apple-darwin', win32: 'pc-windows-msvc' }
    const triple = platforms[process.platform]
    if (!arch || !triple) return
    const platform = process.platform === 'android' ? 'linux' : process.platform
    let vendor = path.join(root, 'vendor')
    try { vendor = path.join(path.dirname(createRequire(launcher).resolve(`@openai/codex-${platform}-${process.arch}/package.json`)), 'vendor') } catch { /* Older npm packages bundle vendor directly. */ }
    for (const bin of ['bin', 'codex']) {
      const binary = realPath(path.join(vendor, arch + '-' + triple, bin, process.platform === 'win32' ? 'codex.exe' : 'codex'))
      if (binary) targets.set(binary, 'Codex CLI')
    }
  } catch { /* The launcher may have been replaced between the two reads. */ }
}

/** Legacy OpenCode launchers spawn a native optional dependency from the selected npm package. */
function addOpenCodeBinaries(targets: Map<string, string>, launcher: string, label: string) {
  if (!['opencode', 'opencode.exe'].includes(path.basename(launcher))) return
  const root = path.dirname(path.dirname(launcher))
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    if (![NPM_RUNTIME_PACKAGES.opencode, LEGACY_OPENCODE_NPM_PACKAGE].includes(manifest.name)) return
    const resolve = createRequire(launcher).resolve
    for (const pkg of Object.keys(manifest.optionalDependencies ?? {})) {
      if (!/^(?:@opencode\/cli|opencode)-(?:linux|darwin|windows)-(?:x64|arm64)(?:-baseline)?(?:-musl)?$/.test(pkg)) continue
      try {
        const packageDirectory = path.dirname(resolve(pkg + '/package.json'))
        const binary = realPath(path.join(packageDirectory, 'bin', process.platform === 'win32' ? 'opencode.exe' : 'opencode'))
        if (binary) targets.set(binary, label)
      } catch { /* Optional platform package was not installed. */ }
    }
  } catch { /* The selected launcher can also be a standalone native executable. */ }
}

function addCursorLauncher(targets: Map<string, string>, launcher: string, label: string) {
  const release = path.dirname(launcher), versions = path.dirname(release)
  if (path.basename(versions) !== 'versions' || path.basename(path.dirname(versions)) !== 'cursor-agent') return
  const node = realPath(path.join(release, process.platform === 'win32' ? 'node.exe' : 'node'))
  const entry = realPath(path.join(release, 'index.js'))
  if (node && entry) targets.set(node + '\0' + entry, label)
}

function npmShimEntrypoint(cmd: string, packageName: string): string | undefined {
  // npm's generated .cmd passes an absolute package bin to Node. Never treat cmd.exe as the target.
  const directory = path.dirname(cmd)
  const root = path.basename(directory) === '.bin' ? path.dirname(directory) : path.join(directory, 'node_modules')
  try {
    const pkgRoot = path.join(root, packageName)
    const { name, bin } = JSON.parse(fs.readFileSync(path.join(pkgRoot, 'package.json'), 'utf8'))
    if (name !== packageName) return
    const entry = typeof bin === 'string' ? bin : bin?.[path.basename(cmd, path.extname(cmd))]
    if (typeof entry !== 'string') return
    return realPath(path.resolve(pkgRoot, entry))
  } catch { /* Not an npm package shim. */ }
}

function runtimeTargets(runtime: string): Map<string, string> {
  const targets = new Map<string, string>()
  const entry = RUNTIMES[runtime]
  if (!entry || !Object.hasOwn(RUNTIMES, runtime) || runtime === 'tmux') throw new Error('에이전트 런타임을 확인해 주세요.')
  const spec = resolvedSpec(runtime)
  const connector = runtime === 'codex' || runtime === 'claude' ? NPM_CONNECTORS[runtime] : undefined
  const cli = runtime === 'codex' ? entry.logout?.().cmd : runtime === 'claude' ? claudeCliSpec([]).cmd : undefined
  const label = runtime === 'codex' ? 'Codex' : entry.label
  const add = (command: string | undefined, label: string, packageName?: string) => {
    if (!command) return
    const selected = findRuntimeExecutable(runtime, command)
    const image = realPath(selected ?? undefined)
    if (!image || !selected || [selected, image].some(file => interpreter.test(path.basename(file)) || genericLauncher.test(path.basename(file)))) return
    const target = process.platform === 'win32' && /\.cmd$/i.test(selected) && packageName
      ? npmShimEntrypoint(selected, packageName) ?? (runtime === 'opencode' ? npmShimEntrypoint(selected, LEGACY_OPENCODE_NPM_PACKAGE) : undefined)
      : image
    if (!target) return
    targets.set(target, label)
    if (runtime === 'codex' && label === 'Codex CLI') addCodexNpmBinary(targets, target)
    if (runtime === 'opencode') addOpenCodeBinaries(targets, target, label)
    if (runtime === 'cursor') addCursorLauncher(targets, target, label)
  }
  if (spec) {
    // Prime and configured wrappers can launch a script with a generic interpreter.
    const runner = realPath(findRuntimeExecutable(runtime, spec.cmd) ?? undefined)
    const script = interpreter.test(path.basename(runner ?? '')) && realPath(spec.args[0])
    if (script) targets.set(script, entry.label)
    else add(spec.cmd, connector ? `${label} ACP` : label, connector?.name ?? (isNpmAgentRuntime(runtime) ? NPM_RUNTIME_PACKAGES[runtime] : undefined))
  }
  if (connector && (runtime === 'claude' || runtime === 'codex')) {
    add(connector.bundled, `${label} ACP`, connector.name)
    add(managedConnectorPath(runtime), `${label} ACP`, connector.name)
  }
  add(cli, `${label} CLI`, isNpmAgentRuntime(runtime) ? NPM_RUNTIME_PACKAGES[runtime] : undefined)
  if (runtime === 'prime') add(spec?.env?.MEW_PRIME_AGENT_EXECUTABLE || 'prime-agent', 'Prime CLI')
  return targets
}

/** Match the kernel image or an interpreter's script position. Ordinary arguments can contain arbitrary paths. */
export function classifyRuntimeUpdateProcess(runtime: string, row: ProcessImage, targets: Map<string, string> = runtimeTargets(runtime)): RuntimeUpdateProcess | undefined {
  if (row.pid <= 1 || row.pid === process.pid || !row.start) return
  const executable = realPath(row.executable)
  if (!executable) return
  const script = interpreter.test(path.basename(executable)) ? realPath(row.args[1]) : undefined
  const [,, mode, hostRuntime, tab, cwd] = row.args
  const host = /^(?:node|nodejs)(?:\.exe)?$/i.test(path.basename(executable)) && !!script && hostScripts().some(file => script === realPath(file)) &&
    mode === '--host' && hostRuntime === runtime && /^[a-zA-Z0-9_-]{1,64}$/.test(tab ?? '') && path.isAbsolute(cwd ?? '')
  const entry = row.args[1] === '--use-system-ca' ? realPath(row.args[2]) : script
  const bundled = entry && targets.get(executable + '\0' + entry)
  const label = host ? `Mew ${RUNTIMES[runtime]?.label ?? runtime} · ${path.basename(cwd) || path.parse(cwd).root} · ${tab}`
    : bundled ?? targets.get(executable) ?? (script && targets.get(script))
  if (!label) return
  const identity = crypto.createHash('sha256').update(JSON.stringify([runtime, row.pid, row.start, executable, entry, host])).digest('hex')
  return { pid: row.pid, identity, label }
}

async function discover(runtime: string, targets: Map<string, string>, pid?: number): Promise<RuntimeUpdateProcess[]> {
  try {
    return (await readUpdateProcessImages(pid)).flatMap(row => classifyRuntimeUpdateProcess(runtime, row, targets) ?? [])
  } catch {
    throw new Error('호스트에서 실행 중인 에이전트를 확인할 수 없습니다. 잠시 후 다시 시도하세요.')
  }
}

export function discoverRuntimeUpdateProcesses(runtime: string): Promise<RuntimeUpdateProcess[]> {
  return discover(runtime, runtimeTargets(runtime))
}

export async function stopApprovedUpdateProcesses(
  approved: RuntimeUpdateProcess[], inspect: (pid?: number) => Promise<RuntimeUpdateProcess[]>, signal: (pid: number) => void,
  timeoutMs = 5000,
): Promise<void> {
  const current = async (approved: RuntimeUpdateProcess) => (await inspect(approved.pid)).some(row => row.pid === approved.pid && row.identity === approved.identity)
  const signalled: RuntimeUpdateProcess[] = []
  for (const row of approved) {
    if (!await current(row)) continue
    try { signal(row.pid); signalled.push(row) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw new Error(`${row.label} 프로세스를 종료할 수 없습니다 (PID ${row.pid}).`) }
  }
  const deadline = Date.now() + timeoutMs
  let pending = signalled
  while (pending.length) {
    const alive = new Map((await inspect()).map(row => [row.pid, row.identity]))
    pending = pending.filter(row => alive.get(row.pid) === row.identity)
    if (!pending.length) return
    if (Date.now() >= deadline) throw new Error(`에이전트가 아직 종료되지 않았습니다 (PID ${pending.map(row => row.pid).join(', ')}). 종료 후 다시 시도해 주세요.`)
    await delay(200)
  }
}

export function stopRuntimeUpdateProcesses(runtime: string, approved: RuntimeUpdateProcess[]): Promise<void> {
  const targets = runtimeTargets(runtime)
  return stopApprovedUpdateProcesses(approved, pid => discover(runtime, targets, pid), pid => process.kill(pid, 'SIGTERM'))
}
