import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import readline from 'node:readline/promises'
import { controlPath, requestDaemon } from './daemon.mjs'
import { postgresDirectory } from './postgres.mjs'
import { runStartupCommand, startupDefinition, unregisterAutoStart } from './startup.mjs'

const POSIX_BOOTSTRAP_MARKER = 'mew-bootstrap-v1'
const WINDOWS_BOOTSTRAP_MARKER = 'mew-powershell-v1'
const POSIX_WRAPPER_MARKER = '# Mew bootstrap launcher'
const WINDOWS_WRAPPER_MARKER = '@rem Mew PowerShell bootstrap launcher'
const SHELL_PROFILE_BLOCK = /(?:^|\r?\n)# Mew CLI\r?\ncase ":\$\{PATH\}:" in\r?\n  \*:[^\r\n]+:\*\) ;;\r?\n  \*\) export PATH=[^\r\n]+:"\$PATH" ;;\r?\nesac(?=\r?\n|$)/g

const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const psLiteral = text => `'${String(text).replaceAll("'", "''")}'`
const encodedPowerShell = script => ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]

function powershellExecutable(env = process.env) {
  return path.win32.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

async function lstatOrNull(target) {
  try { return await fs.lstat(target) }
  catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null; throw error }
}

async function readSecondLine(file) {
  try {
    const content = await fs.readFile(file, 'utf8')
    return content.split(/\r?\n/, 3)[1] ?? ''
  } catch { return '' }
}

function normalizeForContainment(value, platform) {
  const resolved = path.resolve(value)
  return platform === 'win32' ? resolved.replaceAll('/', '\\').toLowerCase() : resolved
}

function isInsideOrEqual(candidate, root, platform) {
  if (!candidate || !root) return false
  const a = normalizeForContainment(candidate, platform)
  const b = normalizeForContainment(root, platform)
  if (a === b) return true
  const sep = platform === 'win32' ? '\\' : path.sep
  return a.startsWith(b.endsWith(sep) ? b : b + sep)
}

function isSafeRemovalTarget(target, { home, env, platform }) {
  if (!target || typeof target !== 'string') return false
  const resolved = path.resolve(target)
  const parsed = path.parse(resolved)
  if (resolved === parsed.root) return false
  const forbidden = [
    home,
    env.LOCALAPPDATA,
    env.XDG_DATA_HOME,
    env.XDG_CONFIG_HOME,
    env.XDG_STATE_HOME,
    env.XDG_CACHE_HOME,
    env.MEW_INSTALL_BIN_DIR,
  ].filter(Boolean).map(item => normalizeForContainment(item, platform))
  return !forbidden.includes(normalizeForContainment(resolved, platform))
}

function resolvePlatformLocations(platform, env, home) {
  if (platform === 'win32') {
    const base = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local')
    const root = path.join(base, 'mew')
    return {
      root,
      config: path.join(root, 'config'),
      data: path.join(root, 'data'),
      cache: path.join(root, 'cache'),
      state: path.join(root, 'state'),
    }
  }
  const base = (key, fallback) => env[key] && path.isAbsolute(env[key]) ? env[key] : path.join(home, fallback)
  return {
    root: null,
    config: path.join(base('XDG_CONFIG_HOME', '.config'), 'mew'),
    data: path.join(base('XDG_DATA_HOME', '.local/share'), 'mew'),
    cache: path.join(base('XDG_CACHE_HOME', '.cache'), 'mew'),
    state: path.join(base('XDG_STATE_HOME', '.local/state'), 'mew'),
  }
}

export function stripShellProfilePathBlock(content) {
  const source = String(content)
  const updated = source.replace(SHELL_PROFILE_BLOCK, '')
  if (updated === source) return { content: source, changed: false }
  const normalized = updated.replace(/^\r?\n/, '')
  return { content: normalized, changed: true }
}

export function isMewFishConfig(content) {
  const lines = String(content).split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  if (lines.length < 2 || lines[0] !== '# Mew CLI') return false
  return lines.slice(1).every(line => line.startsWith('fish_add_path '))
}

export function removeWindowsPathEntry(currentPath, directory) {
  const normalize = value => String(value).trim().replace(/[\\/]+$/, '').toLowerCase()
  const target = normalize(directory)
  const entries = []
  let changed = false
  if (currentPath) {
    for (const part of String(currentPath).split(';')) {
      const trimmed = part.trim()
      if (!trimmed) continue
      if (normalize(trimmed) === target) { changed = true; continue }
      entries.push(trimmed)
    }
  }
  return { path: entries.join(';'), changed }
}

export function windowsRemoveUserPathScript(directory) {
  return [
    "$ErrorActionPreference = 'Stop'",
    `$target = [Environment]::ExpandEnvironmentVariables(${psLiteral(directory)}).Trim().TrimEnd('\\', '/')`,
    "$current = [Environment]::GetEnvironmentVariable('Path', 'User')",
    'if ($null -eq $current -or !$current.Trim()) { exit 0 }',
    "$entries = New-Object 'System.Collections.Generic.List[string]'",
    '$changed = $false',
    "foreach ($part in ($current -split ';')) {",
    '  $trimmed = $part.Trim()',
    '  if (!$trimmed) { continue }',
    "  $candidate = [Environment]::ExpandEnvironmentVariables($trimmed).TrimEnd('\\', '/')",
    '  if ($candidate -ieq $target) { $changed = $true; continue }',
    '  $entries.Add($trimmed)',
    '}',
    'if ($changed) {',
    "  [Environment]::SetEnvironmentVariable('Path', ($entries -join ';'), 'User')",
    '}',
  ].join('\n')
}

export function windowsScheduledCommandsTaskName(dataDir) {
  return `mew-${createHash('sha256').update(path.win32.resolve(dataDir).toLowerCase()).digest('hex').slice(0, 24)}`
}

export function windowsUnregisterScheduledCommandsScript(dataDir) {
  const name = windowsScheduledCommandsTaskName(dataDir)
  return [
    "$ErrorActionPreference = 'Stop'",
    `if (Get-ScheduledTask -TaskName ${psLiteral(name)} -ErrorAction SilentlyContinue) {`,
    `  Unregister-ScheduledTask -TaskName ${psLiteral(name)} -Confirm:$false`,
    '}',
  ].join('\n')
}

export function windowsDeferredDeleteScript(pid, bootstrapRoot, targets) {
  const list = targets.map(psLiteral).join(', ')
  return [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `$parentPid = ${Number(pid)}`,
    `$root = ${psLiteral(bootstrapRoot)}`,
    "$marker = Join-Path $root '.mew-bootstrap'",
    "if (!(Test-Path -LiteralPath $marker) -or [IO.File]::ReadAllText($marker).Trim() -cne 'mew-powershell-v1') { exit 0 }",
    'Wait-Process -Id $parentPid -Timeout 15 -ErrorAction SilentlyContinue',
    `$targets = @(${list})`,
    'for ($attempt = 0; $attempt -lt 50; $attempt++) {',
    '  $remaining = $false',
    '  foreach ($item in $targets) {',
    '    if (Test-Path -LiteralPath $item) {',
    '      Remove-Item -LiteralPath $item -Recurse -Force -ErrorAction SilentlyContinue',
    '      if (Test-Path -LiteralPath $item) { $remaining = $true }',
    '    }',
    '  }',
    '  if (!$remaining) { break }',
    '  Start-Sleep -Milliseconds 200',
    '}',
  ].join('\n')
}

async function detectBootstrap(platform, env, home) {
  const expectedMarker = platform === 'win32' ? WINDOWS_BOOTSTRAP_MARKER : POSIX_BOOTSTRAP_MARKER
  const root = platform === 'win32'
    ? path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'mew-bootstrap')
    : (env.MEW_INSTALL_DIR && path.isAbsolute(env.MEW_INSTALL_DIR)
      ? env.MEW_INSTALL_DIR
      : path.join(env.XDG_DATA_HOME && path.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : path.join(home, '.local', 'share'), 'mew-bootstrap'))
  const stat = await lstatOrNull(root)
  if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) {
    return { root, verified: false, removeWholeDir: false, children: [], preservedWrappers: [] }
  }
  const markerPath = path.join(root, '.mew-bootstrap')
  const markerStat = await lstatOrNull(markerPath)
  if (!markerStat || markerStat.isSymbolicLink() || !markerStat.isFile()) {
    return { root, verified: false, removeWholeDir: false, children: [], preservedWrappers: [] }
  }
  const marker = (await fs.readFile(markerPath, 'utf8')).trim()
  if (marker !== expectedMarker) {
    return { root, verified: false, removeWholeDir: false, children: [], preservedWrappers: [] }
  }
  if (platform !== 'win32') {
    return { root, verified: true, removeWholeDir: true, children: [root], preservedWrappers: [] }
  }
  const preservedWrappers = []
  const aliasPath = path.join(root, 'mew.cmd')
  const aliasStat = await lstatOrNull(aliasPath)
  let removeWholeDir = true
  if (aliasStat) {
    const isOurAlias = !aliasStat.isSymbolicLink() && aliasStat.isFile() && (await readSecondLine(aliasPath)) === WINDOWS_WRAPPER_MARKER
    if (!isOurAlias) {
      removeWholeDir = false
      preservedWrappers.push(aliasPath)
    }
  }
  const children = removeWholeDir
    ? [root]
    : ['mew-ide.cmd', 'node', 'cli', '.install-lock', '.mew-bootstrap']
      .map(name => path.join(root, name))
  return { root, verified: true, removeWholeDir, children, preservedWrappers }
}

async function detectPosixWrappers(env, home) {
  const binDir = env.MEW_INSTALL_BIN_DIR && path.isAbsolute(env.MEW_INSTALL_BIN_DIR)
    ? env.MEW_INSTALL_BIN_DIR
    : path.join(home, '.local', 'bin')
  const wrappers = []
  const preserved = []
  for (const name of ['mew', 'mew-ide']) {
    const candidate = path.join(binDir, name)
    const stat = await lstatOrNull(candidate)
    if (!stat) continue
    if (!stat.isSymbolicLink() && stat.isFile() && (await readSecondLine(candidate)) === POSIX_WRAPPER_MARKER) {
      wrappers.push(candidate)
    } else {
      preserved.push(candidate)
    }
  }
  return { binDir, wrappers, preserved }
}

async function detectShellProfiles(env, home) {
  const profiles = []
  for (const name of ['.zshrc', '.bashrc', '.bash_profile', '.profile']) {
    const file = path.join(home, name)
    const stat = await lstatOrNull(file)
    if (!stat || stat.isSymbolicLink() || !stat.isFile()) continue
    const content = await fs.readFile(file, 'utf8')
    if (stripShellProfilePathBlock(content).changed) profiles.push({ path: file, kind: 'posix-rc' })
  }
  const configBase = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(home, '.config')
  const fishFile = path.join(configBase, 'fish', 'conf.d', 'mew.fish')
  const fishStat = await lstatOrNull(fishFile)
  if (fishStat && !fishStat.isSymbolicLink() && fishStat.isFile()) {
    const content = await fs.readFile(fishFile, 'utf8')
    if (isMewFishConfig(content)) profiles.push({ path: fishFile, kind: 'fish' })
  }
  return profiles
}

async function existingRegularPaths(candidates, guard) {
  const found = []
  const seen = new Set()
  for (const candidate of candidates) {
    if (!candidate) continue
    const resolved = path.resolve(candidate)
    const key = guard.platform === 'win32' ? resolved.toLowerCase() : resolved
    if (seen.has(key)) continue
    seen.add(key)
    if (!isSafeRemovalTarget(resolved, guard)) continue
    const stat = await lstatOrNull(resolved)
    if (!stat || stat.isSymbolicLink()) continue
    found.push(resolved)
  }
  return found
}

export async function planRemoval(options, {
  env = process.env,
  platform = process.platform,
  home = os.homedir(),
  kernel = os.release(),
  user = (() => { try { return os.userInfo().username } catch { return env.USER || env.USERNAME || 'user' } })(),
  execPath = process.execPath,
  packageRoot = '',
  entry = '',
  version = '0.0.0',
} = {}) {
  const locations = resolvePlatformLocations(platform, env, home)
  const guard = { home, env, platform }
  const dataDir = path.resolve(options.dataDir)
  const cacheDir = path.resolve(options.cacheDir)
  const stateDir = path.resolve(options.stateDir || locations.state)
  const installationDir = `${dataDir}.installation`
  const postgresDir = postgresDirectory(dataDir)

  let autostart = null
  try {
    const def = startupDefinition(
      { entry: entry || path.join(packageRoot || '.', 'bin', 'mew.mjs'), nodePath: execPath, options, version },
      { platform, env, home, kernel, user },
    )
    const exists = def.path ? Boolean(await lstatOrNull(def.path)) : true
    autostart = { kind: def.kind, name: def.name, path: def.path || null, exists }
  } catch {
    autostart = null
  }

  const bootstrap = await detectBootstrap(platform, env, home)
  const posixWrappers = platform === 'win32'
    ? { binDir: null, wrappers: [], preserved: bootstrap.preservedWrappers }
    : await detectPosixWrappers(env, home)
  const shellProfiles = platform === 'win32' ? [] : await detectShellProfiles(env, home)
  const runtimePaths = await existingRegularPaths([installationDir, cacheDir], guard)
  const dataPaths = await existingRegularPaths(
    [dataDir, postgresDir, locations.config, stateDir, locations.cache],
    guard,
  )

  const controlSocket = platform === 'win32' ? null : controlPath({ dataDir, stateDir }, { platform, env })
  const shortControlSocket = controlSocket && !isInsideOrEqual(controlSocket, stateDir, platform)
    ? ((await lstatOrNull(controlSocket)) ? controlSocket : null)
    : null

  const deferred = platform === 'win32' && bootstrap.verified && (
    isInsideOrEqual(execPath, bootstrap.root, platform) ||
    isInsideOrEqual(packageRoot, bootstrap.root, platform)
  )

  return {
    platform,
    keepData: Boolean(options.keepData),
    workspace: options.workspace,
    autostart,
    windowsScheduledTask: platform === 'win32' ? windowsScheduledCommandsTaskName(dataDir) : null,
    windowsUserPath: platform === 'win32' ? bootstrap.root : null,
    bootstrap,
    wrappers: posixWrappers.wrappers,
    preservedWrappers: posixWrappers.preserved,
    shellProfiles,
    runtimePaths,
    shortControlSocket,
    dataPaths,
    cleanupEmptyParent: platform === 'win32' && !options.keepData ? locations.root : null,
    deferred,
    postgresDir,
  }
}

export function formatRemovalPlan(plan) {
  const lines = []
  lines.push(plan.keepData
    ? 'Mew removal plan (keeping accounts, conversations, configuration, and local database):'
    : 'Mew removal plan (full removal):')
  lines.push('  - Stop running Mew server (if running)')
  if (plan.autostart?.exists) {
    lines.push(`  - Unregister login startup (${plan.autostart.kind}: ${plan.autostart.name})`)
  }
  if (plan.windowsScheduledTask) {
    lines.push(`  - Unregister Windows scheduled command task (if present: ${plan.windowsScheduledTask})`)
  }
  for (const item of plan.runtimePaths) lines.push(`  - Remove runtime/install files: ${item}`)
  if (plan.bootstrap.verified) {
    const suffix = plan.deferred ? ' (after exit)' : ''
    for (const item of plan.bootstrap.children) lines.push(`  - Remove bootstrap installation: ${item}${suffix}`)
  }
  for (const wrapper of plan.wrappers) lines.push(`  - Remove launcher: ${wrapper}`)
  for (const profile of plan.shellProfiles) {
    lines.push(profile.kind === 'fish'
      ? `  - Remove fish PATH config: ${profile.path}`
      : `  - Remove Mew PATH entry from: ${profile.path}`)
  }
  if (plan.windowsUserPath) {
    lines.push(`  - Remove from Windows User Path (if present): ${plan.windowsUserPath}`)
  }
  if (plan.shortControlSocket) {
    lines.push(`  - Remove control socket: ${plan.shortControlSocket}`)
  }
  if (plan.keepData) {
    if (plan.dataPaths.length) {
      lines.push('Preserved (--keep-data):')
      for (const item of plan.dataPaths) lines.push(`  - Keep: ${item}`)
    }
  } else if (plan.dataPaths.length) {
    lines.push('Data to delete (accounts, conversations, config, local Postgres, logs):')
    for (const item of plan.dataPaths) lines.push(`  - Delete: ${item}`)
  }
  if (plan.preservedWrappers.length) {
    for (const item of plan.preservedWrappers) lines.push(`  - Preserving unrelated command: ${item}`)
  }
  lines.push('User workspace folders are never deleted.')
  return lines.join('\n')
}

export async function confirmRemoval(plan, {
  yes = false,
  dryRun = false,
  stdin = process.stdin,
  stdout = process.stdout,
} = {}) {
  if (dryRun) return { proceed: false, reason: 'dry-run' }
  if (yes) return { proceed: true, reason: 'yes' }
  if (!stdin?.isTTY) {
    const hint = plan.keepData ? 'mew remove --keep-data --yes' : 'mew remove --yes'
    const error = new Error(`Refusing to remove Mew without confirmation in a non-interactive terminal. Preview with "mew remove --dry-run" or confirm with "${hint}".`)
    error.exitCode = 1
    throw error
  }
  const prompt = plan.keepData
    ? 'Remove Mew binaries, launchers, and login startup (data will be kept)? [y/N] '
    : 'Remove Mew and delete accounts, conversations, config, and local database? [y/N] '
  const rl = readline.createInterface({ input: stdin, output: stdout })
  try {
    const answer = await rl.question(prompt)
    return { proceed: /^y(?:es)?$/i.test(answer.trim()), reason: 'prompt' }
  } finally {
    rl.close()
  }
}

async function stopRunningDaemon(options, { request = requestDaemon, platform = process.platform, env = process.env, waitMs = 10_000, pollMs = 100 } = {}) {
  let response = null
  try {
    response = await request(options, 'stop', { platform, env })
  } catch {
    return false
  }
  if (!response) return false
  const deadline = Date.now() + waitMs
  while (Date.now() < deadline) {
    await delay(pollMs)
    try {
      const status = await request(options, 'status', { platform, env, timeout: 1000 })
      if (!status) return true
    } catch {
      return true
    }
  }
  return true
}

async function stopManagedPostgresIfAlive(postgresDir, {
  platform = process.platform,
  alive = pid => { try { process.kill(pid, 0); return true } catch (error) { return error.code !== 'ESRCH' } },
  signal = (pid, sig) => process.kill(pid, sig),
  waitMs = 5_000,
} = {}) {
  if (platform === 'win32') return false
  const cluster = path.join(postgresDir, 'cluster')
  const pidfile = path.join(cluster, 'postmaster.pid')
  const stat = await lstatOrNull(pidfile)
  if (!stat || stat.isSymbolicLink() || !stat.isFile()) return false
  const lines = (await fs.readFile(pidfile, 'utf8')).split(/\r?\n/)
  const pid = Number(lines[0])
  if (!Number.isSafeInteger(pid) || pid < 1 || !lines[1] || path.resolve(lines[1]) !== path.resolve(cluster)) return false
  if (!alive(pid)) return false
  try { signal(pid, 'SIGINT') } catch { return false }
  const deadline = Date.now() + waitMs
  while (Date.now() < deadline) {
    if (!alive(pid)) return true
    await delay(100)
  }
  return true
}

function defaultScheduleDeferredDelete(bootstrapRoot, targets, { env = process.env, pid = process.pid } = {}) {
  const script = windowsDeferredDeleteScript(pid, bootstrapRoot, targets)
  const child = spawn(powershellExecutable(env), ['-WindowStyle', 'Hidden', ...encodedPowerShell(script)], {
    cwd: os.tmpdir(),
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
  })
  child.unref()
}

async function assertNoLiveDataLock(dataDir, alive = pid => {
  try { process.kill(pid, 0); return true } catch (error) { return error.code !== 'ESRCH' }
}) {
  for (const name of ['server.lock', 'cli-host.lock']) {
    const file = path.join(dataDir, name)
    const stat = await lstatOrNull(file)
    if (!stat || stat.isSymbolicLink() || !stat.isFile()) continue
    try {
      const parsed = JSON.parse(await fs.readFile(file, 'utf8'))
      if (Number.isSafeInteger(parsed?.pid) && parsed.pid > 0 && parsed.pid !== process.pid && alive(parsed.pid)) {
        const error = new Error(`Refusing to delete ${dataDir}: another Mew process (pid ${parsed.pid}) still holds ${name}. Stop it first and retry.`)
        error.exitCode = 1
        throw error
      }
    } catch (error) {
      if (error?.exitCode === 1) throw error
    }
  }
}

export async function removeMew(options, {
  packageRoot = '',
  entry = '',
  version = '0.0.0',
  env = process.env,
  platform = process.platform,
  home = os.homedir(),
  kernel = os.release(),
  user,
  execPath = process.execPath,
  uid = process.getuid?.(),
  stdin = process.stdin,
  stdout = process.stdout,
  log = console.log,
  warn = console.warn,
  request = requestDaemon,
  run = runStartupCommand,
  unregister = unregisterAutoStart,
  scheduleDeferredDelete = defaultScheduleDeferredDelete,
  alive,
  signal,
  waitMs = 10_000,
  pollMs = 100,
} = {}) {
  const plan = await planRemoval(options, { env, platform, home, kernel, user, execPath, packageRoot, entry, version })
  log(formatRemovalPlan(plan))

  if (options.dryRun) {
    log('Dry run complete. No files were changed.')
    return { removed: false, dryRun: true, plan }
  }

  const confirmation = await confirmRemoval(plan, { yes: options.yes, dryRun: options.dryRun, stdin, stdout })
  if (!confirmation.proceed) {
    log('Removal cancelled. No files were changed.')
    return { removed: false, cancelled: true, plan }
  }

  await stopRunningDaemon(options, { request, platform, env, waitMs, pollMs })
  if (!plan.keepData) {
    await assertNoLiveDataLock(path.resolve(options.dataDir), alive)
    await stopManagedPostgresIfAlive(plan.postgresDir, { platform, alive, signal })
  }

  if (plan.autostart?.exists) {
    const config = { entry: entry || path.join(packageRoot || '.', 'bin', 'mew.mjs'), nodePath: execPath, options, version }
    try {
      await unregister(config, { run, unload: platform === 'darwin', uid, platform, env, home, kernel, user })
    } catch (error) {
      if (plan.autostart.path) {
        await fs.rm(plan.autostart.path, { force: true }).catch(() => {})
      }
      warn(`[mew] Warning: could not fully unregister login startup (${error.message}).`)
    }
  }

  if (plan.windowsScheduledTask) {
    try {
      await run(powershellExecutable(env), encodedPowerShell(windowsUnregisterScheduledCommandsScript(options.dataDir)))
    } catch (error) {
      warn(`[mew] Warning: could not unregister Windows scheduled command task (${error.message}).`)
    }
  }

  for (const item of plan.runtimePaths) {
    await fs.rm(item, { recursive: true, force: true })
  }

  if (plan.shortControlSocket) {
    await fs.rm(plan.shortControlSocket, { force: true })
    await fs.rmdir(path.dirname(plan.shortControlSocket)).catch(() => {})
  }

  if (!plan.keepData) {
    for (const item of plan.dataPaths) {
      await fs.rm(item, { recursive: true, force: true })
    }
    if (plan.cleanupEmptyParent) {
      await fs.rmdir(plan.cleanupEmptyParent).catch(() => {})
    }
  }

  for (const wrapper of plan.wrappers) {
    await fs.rm(wrapper, { force: true })
  }

  let pathModified = false
  for (const profile of plan.shellProfiles) {
    if (profile.kind === 'fish') {
      await fs.rm(profile.path, { force: true })
      pathModified = true
    } else {
      const current = await fs.readFile(profile.path, 'utf8')
      const stripped = stripShellProfilePathBlock(current)
      if (stripped.changed) {
        await fs.writeFile(profile.path, stripped.content)
        pathModified = true
      }
    }
  }

  if (plan.windowsUserPath) {
    try {
      await run(powershellExecutable(env), encodedPowerShell(windowsRemoveUserPathScript(plan.windowsUserPath)))
      pathModified = true
    } catch (error) {
      warn(`[mew] Warning: could not update Windows User Path (${error.message}).`)
    }
  }

  if (plan.bootstrap.verified) {
    if (plan.deferred) {
      scheduleDeferredDelete(plan.bootstrap.root, plan.bootstrap.children, { env })
    } else {
      for (const item of plan.bootstrap.children) {
        await fs.rm(item, { recursive: true, force: true })
      }
    }
  }

  log(plan.keepData
    ? 'Mew binaries, launchers, and login startup were removed. Your accounts, conversations, and configuration were preserved.'
    : 'Mew was completely removed. Your workspace folders were not touched.')
  if (pathModified) {
    log('Open a new terminal to refresh your PATH.')
  }
  return { removed: true, dryRun: false, cancelled: false, plan }
}
