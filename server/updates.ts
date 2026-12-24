import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { execHostFile as exec } from './platform/process.ts'
import { userProcessCommands } from './platform/identity.ts'
import { terminalBackend } from '../packages/tmux-term/src/server/backends/index.ts'
import { MEW_APP_ROOT, isReleaseDistribution, releaseUpdateMessage } from './mewUpdate.ts'
import {
  claudeCliSpec, connectorStatusInfo, connectorUpdateSpec, findExecutable, findRuntimeExecutable, isNpmAgentRuntime,
  LEGACY_OPENCODE_NPM_PACKAGE, NPM_RUNTIME_PACKAGES, npmAgentInstallSpec, resolvedSpec, RUNTIMES, runtimeNpmBin,
  runtimeNpmPackageRoot, runtimeNpmPrefix, type SpawnSpec,
} from './agentRuntimes.ts'
import { antigravityInstalledInfo, fetchAntigravityRegistryRelease } from './antigravityAcp.ts'
import { CURSOR_INSTALL_URL, cursorUpdateSpec } from './cursorCliInstall.ts'
import { hermesToolAction } from './hermesTool.ts'
import { codexStandaloneRoot } from './standaloneCliUninstall.ts'
import { runtimeRemovals } from './runtimeRemovalState.ts'
import { runtimeStatusesAsync } from './agentRuntimeInstall.ts'
import { prepareRuntimeUpdates } from './runtime-update-review.ts'
import { discoverRuntimeUpdateProcesses } from './runtime-update-processes.ts'
import { agentProcessRunning, newer, primeReleaseUrl, primeReleaseVersion } from './update-policy.ts'
import type { UpdateItem, UpdateJob, UpdatesStatus } from '../shared/updates.ts'
import { createTerminalManager, type TmuxManager } from '@mew/tmux-term/server'
import {
  addPreparingRuntimeUpdates, mergeUpdateQueues, readAllUpdateQueues, readUpdateQueue,
  removePreparingRuntimeUpdates, replaceUpdateSession, updateSessionName, updateWorkerCommand,
  writeUpdateQueue, type StoredUpdateQueue,
} from './updateSessions.ts'
export { newer } from './update-policy.ts'

export type UpdateCandidate = UpdateItem & { command?: SpawnSpec; lookup?: () => Promise<string>; installPrefix?: string }
let catalog: UpdateCandidate[] = []
let checkedAt = 0
let checking: Promise<UpdatesStatus> | null = null
let checkedDuringUpdate = false
const startingLanes = new Set<string>()
const queueRunning = () => readAllUpdateQueues().some(queue => queue.job.running)
const laneRunning = (lane: string) => startingLanes.has(lane) || Boolean(readUpdateQueue(lane)?.job.running)
const updateTmux = createTerminalManager({ cwd: MEW_APP_ROOT })
const message = (error: unknown) => error instanceof Error ? error.message : String(error)
async function output(cmd: string, args: string[]) {
  const result = await exec(cmd, args, { cwd: MEW_APP_ROOT, timeout: 15_000, maxBuffer: 4 * 1024 * 1024 })
  return result.stdout.trim()
}
async function remoteJson(url: string): Promise<any> {
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { 'User-Agent': 'mew-update-check' } })
  if (!response.ok) throw new Error(`버전 조회 실패 (${response.status})`)
  return response.json()
}
async function npmLatest(name: string): Promise<string> {
  const data = await remoteJson(`https://registry.npmjs.org/${encodeURIComponent(name)}/latest`)
  if (typeof data.version !== 'string') throw new Error('최신 버전을 읽지 못했습니다')
  return data.version
}
async function codexStandaloneLatest(): Promise<string> {
  const versionAt = async (url: string) => {
    const data = await remoteJson(url)
    const version = typeof data.tag_name === 'string' && data.tag_name.match(/^rust-v(\d+\.\d+\.\d+)$/)?.[1]
    if (!version) throw new Error('Codex 최신 안정 버전을 읽지 못했습니다')
    return version
  }
  try { return await versionAt('https://releases.openai.com/codex/channels/latest') }
  catch { return versionAt('https://api.github.com/repos/openai/codex/releases/latest') }
}
async function primeLatest(): Promise<string> {
  if (process.env.PRIME_AGENT_VERSION) return primeReleaseVersion(process.env.PRIME_AGENT_VERSION)
  const installer = await fetch('https://app.primeintellect.ai/prime-agent/install.sh', { signal: AbortSignal.timeout(15_000) })
  if (!installer.ok) throw new Error(`Prime 배포 조회 실패 (${installer.status})`)
  const url = primeReleaseUrl(await installer.text(), process.env.PRIME_AGENT_DOWNLOAD_BASE_URL, process.env.PRIME_AGENT_RELEASE_CHANNEL || 'stable')
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) })
  if (!response.ok) throw new Error(`Prime 버전 조회 실패 (${response.status})`)
  return primeReleaseVersion(await response.text())
}

export async function assertAgentIdle(row: Pick<UpdateCandidate, 'category' | 'id' | 'label'>, action: 'update' | 'uninstall' = 'update') {
  if (row.category !== 'agent') return
  const runtime = row.id.split(':')[1]
  if (action === 'update') {
    if ((await discoverRuntimeUpdateProcesses(runtime)).length) {
      throw new Error(`${row.label} 실행 중입니다. 프로세스를 확인한 뒤 업데이트를 다시 시도해 주세요.`)
    }
    return
  }
  const spec = runtime === 'prime' ? { cmd: process.env.MEW_PRIME_AGENT_EXECUTABLE || 'prime-agent' } : resolvedSpec(runtime)
  const cli = runtime === 'claude' ? claudeCliSpec([]).cmd : runtime === 'codex' ? RUNTIMES.codex.logout!().cmd : null
  const commands = [spec?.cmd, cli].filter((cmd): cmd is string => !!cmd && cmd !== process.execPath)
  for (const command of [...commands]) {
    const executable = findRuntimeExecutable(runtime, command) ?? command
    commands.push(executable)
    try { commands.push(fs.realpathSync(executable)) } catch { /* Keep the executable path. */ }
  }
  // Inspect all processes owned by the server user, including detached hosts and terminal CLIs.
  const processes = await userProcessCommands().catch(() => {
    throw new Error('호스트에서 실행 중인 에이전트를 확인할 수 없습니다. 잠시 후 다시 시도하세요.')
  })
  if (agentProcessRunning(processes, runtime, commands)) {
    throw new Error(`${row.label} 실행 중입니다. 에이전트를 종료한 뒤 삭제해 주세요`)
  }
}

function item(id: string, label: string, category: UpdateItem['category'], current: string | null): UpdateCandidate {
  return { id, label, category, current, latest: null, available: false, canUpdate: false, error: null }
}
const npmAgents: Record<string, string[]> = {
  ...Object.fromEntries(Object.entries(NPM_RUNTIME_PACKAGES).map(([id, pkg]) => [id, [pkg]])),
  opencode: [NPM_RUNTIME_PACKAGES.opencode, LEGACY_OPENCODE_NPM_PACKAGE],
  claude: ['@anthropic-ai/claude-code'],
}

function inDirectory(directory: string, file: string): boolean {
  const relative = path.relative(directory, file)
  return !!relative && !relative.startsWith('..') && !path.isAbsolute(relative)
}

function isPackageExecutable(root: string, pkg: string, executable: string): boolean {
  try {
    return inDirectory(fs.realpathSync(path.join(root, pkg)), fs.realpathSync(executable))
  } catch { return false }
}

function managedNpmPackage(id: string, executable: string): { pkg: string; version: string; prefix: string } | undefined {
  if (!isNpmAgentRuntime(id) || !inDirectory(runtimeNpmBin(id), executable)) return
  const prefix = runtimeNpmPrefix(id)
  const root = runtimeNpmPackageRoot(prefix)
  for (const pkg of npmAgents[id] ?? []) {
    if (process.platform !== 'win32' && !isPackageExecutable(root, pkg, executable)) continue
    try {
      const { version } = JSON.parse(fs.readFileSync(path.join(root, pkg, 'package.json'), 'utf8'))
      if (typeof version === 'string') return { pkg, version, prefix }
    } catch { /* Missing package metadata. */ }
  }
}

function npmAgentUpdateSpec(id: string, pkg: string, prefix: string): SpawnSpec {
  if (isNpmAgentRuntime(id)) return npmAgentInstallSpec(id, prefix, pkg)
  return { cmd: 'npm', args: ['install', '-g', '--prefix', prefix, `${pkg}@latest`, '--no-audit', '--no-fund'] }
}

async function agents(): Promise<UpdateCandidate[]> {
  let globals: Record<string, { version?: string }> = {}
  try { globals = JSON.parse(await output('npm', ['ls', '-g', '--depth=0', '--json'])).dependencies ?? {} } catch { /* Non-npm installations remain visible. */ }
  let globalRoot: string | null = null
  try { globalRoot = await output('npm', ['root', '-g']) } catch { /* Unmanaged installations are not rewritten. */ }
  const globalPrefix = globalRoot && path.isAbsolute(globalRoot)
    ? path.resolve(globalRoot, process.platform === 'win32' ? '..' : '../..') : null
  const npmInstallation = (id: string, executable: string) => {
    const managed = managedNpmPackage(id, executable)
    if (managed) return managed
    if (!globalRoot || !globalPrefix) return
    for (const pkg of npmAgents[id] ?? []) {
      const version = globals[pkg]?.version
      if (version && isPackageExecutable(globalRoot, pkg, executable)) return { pkg, version, prefix: globalPrefix }
    }
  }
  const rows: UpdateCandidate[] = []
  for (const status of (await runtimeStatusesAsync()).filter(row => row.installed && row.id !== 'tmux')) {
    if (status.id === 'claude' || status.id === 'codex') {
      const info = connectorStatusInfo(status.id)
      const row = item(`agent:${status.id}`, status.id === 'claude' ? 'Claude ACP' : 'Codex ACP', 'agent', info.version)
      row.lookup = () => npmLatest(info.packageName)
      if (info.source === 'override') {
        row.error = '직접 지정한 ACP 연결 프로그램은 자동 업데이트를 지원하지 않습니다'
      } else if (!findExecutable('npm')) {
        row.error = 'npm을 찾지 못해 ACP 연결 프로그램을 자동으로 업데이트할 수 없습니다'
      } else {
        row.command = connectorUpdateSpec(status.id)
        row.installPrefix = runtimeNpmPrefix(status.id)
      }
      rows.push(row)
      continue
    }
    if (status.id === 'antigravity') {
      const installed = antigravityInstalledInfo()
      const spec = resolvedSpec('antigravity')
      const isManaged = Boolean(installed && spec?.cmd && path.relative(spec.cmd, installed.cmd) === '')
      let current: string | null = isManaged ? installed!.version : null
      if (!current && spec?.cmd) {
        const exe = findRuntimeExecutable('antigravity', spec.cmd)
        if (exe) {
          try { current = (await output(exe, ['--version'])).match(/\d+\.\d+(?:\.\d+)?(?:-[\w.-]+)?/)?.[0] ?? null } catch { /* unknown */ }
        }
      }
      const row = item('agent:antigravity', 'Antigravity ACP', 'agent', current)
      row.lookup = async () => (await fetchAntigravityRegistryRelease()).version
      if (!isManaged) {
        row.error = '직접 지정한 Antigravity 실행 파일은 자동 업데이트를 지원하지 않습니다'
      } else if (!RUNTIMES.antigravity.install) {
        row.error = '현재 플랫폼에서는 Antigravity ACP 자동 업데이트를 지원하지 않습니다'
      } else {
        row.command = RUNTIMES.antigravity.install()
      }
      rows.push(row)
      continue
    }
    const spec = status.id === 'prime' ? { cmd: process.env.MEW_PRIME_AGENT_EXECUTABLE || 'prime-agent', args: [] } : resolvedSpec(status.id)
    if (!spec) continue
    const executable = findRuntimeExecutable(status.id, spec.cmd)
    if (!executable) continue
    let current: string | null = null
    const npm = npmAgents[status.id] && npmInstallation(status.id, executable)
    try { current = npm?.version ?? (await output(executable, ['--version'])).match(/\d+\.\d+(?:\.\d+)?(?:-[\w.-]+)?/)?.[0] ?? null } catch { /* Show unknown instead of guessing. */ }
    const row = item(`agent:${status.id}`, status.label, 'agent', current)
    if (status.id === 'prime') {
      row.lookup = primeLatest
      row.command = { cmd: executable, args: ['update'] }
    } else if (npmAgents[status.id]) {
      const pkg = npm?.pkg ?? npmAgents[status.id][0]
      row.lookup = () => npmLatest(pkg)
      if (npm) { row.command = npmAgentUpdateSpec(status.id, pkg, npm.prefix); row.installPrefix = npm.prefix }
      else row.error = '설치 경로를 자동으로 업데이트할 수 없습니다'
    } else if (status.id === 'hermes') {
      row.lookup = async () => (await remoteJson('https://pypi.org/pypi/hermes-agent/json')).info.version
      try {
        row.command = await hermesToolAction('upgrade', executable, findRuntimeExecutable('hermes', 'uv'))
        if (!row.command) row.error = '현재 Hermes 설치에 사용한 도구에서 업데이트해 주세요'
      } catch (error) { row.error = message(error) }
    } else if (status.id === 'cursor') {
      row.lookup = async () => {
        const response = await fetch(CURSOR_INSTALL_URL, { signal: AbortSignal.timeout(15_000) })
        if (!response.ok) throw new Error('Cursor 버전 조회 실패')
        const version = (await response.text()).match(/downloads\.cursor\.com\/[^/]+\/([^/]+)\//)?.[1]
        if (!version) throw new Error('Cursor 최신 버전을 읽지 못했습니다')
        return version
      }
      try { row.command = cursorUpdateSpec(executable) }
      catch (error) { row.error = message(error) }
    } else row.error = '공식 최신 버전 조회를 지원하지 않습니다'
    rows.push(row)
  }
  const removed = runtimeRemovals()
  for (const id of ['claude', 'codex']) {
    if (removed[id]) continue
    const [pkg] = npmAgents[id]
    const cli = id === 'codex' ? { cmd: RUNTIMES.codex.logout!().cmd, args: [] } : claudeCliSpec([])
    const command = cli.cmd
    const executable = findExecutable(command)
    if (!executable) continue
    const npm = npmInstallation(id, executable)
    let current: string | null = npm?.version ?? null
    try { current ??= (await output(executable, [...cli.args, '--version'])).match(/\d+\.\d+\.\d+(?:-[\w.-]+)?/)?.[0] ?? null } catch { /* Unknown */ }
    const row = item(`cli:${id}`, id === 'claude' ? 'Claude Code CLI' : 'Codex CLI', 'agent', current)
    row.lookup = () => npmLatest(pkg)
    if (npm) { row.command = npmAgentUpdateSpec(id, pkg, npm.prefix); row.installPrefix = npm.prefix }
    else if (id === 'claude' && cli.args.length === 0) row.command = { cmd: command, args: ['update'] }
    else if (id === 'codex' && codexStandaloneRoot(executable)) {
      row.lookup = codexStandaloneLatest
      try {
        await output(executable, ['update', '--help'])
        row.command = { cmd: executable, args: ['update'] }
      } catch { row.error = '현재 Codex CLI에서 자동 업데이트를 지원하지 않습니다' }
    } else row.error = '설치 경로를 자동으로 업데이트할 수 없습니다'
    rows.push(row)
  }
  for (const [id, packages] of Object.entries(npmAgents)) {
    if (removed[id]) continue
    const pkg = packages.find(pkg => globals[pkg]?.version)
    if (!pkg || !globalPrefix || id === 'claude' || id === 'codex' || rows.some(row => row.id === `agent:${id}`)) continue
    const row = item(`agent:${id}`, RUNTIMES[id]?.label ?? pkg, 'agent', globals[pkg].version!)
    row.lookup = () => npmLatest(pkg)
    row.command = npmAgentUpdateSpec(id, pkg, globalPrefix)
    row.installPrefix = globalPrefix
    rows.push(row)
  }
  return rows
}
async function systems(): Promise<UpdateCandidate[]> {
  const rows: UpdateCandidate[] = []
  const commands: [string, string[]][] = [['node', ['--version']], ['npm', ['--version']], ['git', ['--version']], ['tmux', ['-V']], ['python3', ['--version']], ['uv', ['--version']], ['cargo', ['--version']], ['rustc', ['--version']], ['docker', ['--version']], ['make', ['--version']], ['gcc', ['--version']], ['g++', ['--version']]]
  for (const [cmd, args] of commands) {
    const executable = cmd === 'tmux' ? terminalBackend.binary : cmd
    if (!findExecutable(executable)) continue
    let current: string | null = null
    try { current = (await output(executable, args)).match(/\d+\.\d+(?:\.\d+)?/)?.[0] ?? null } catch { /* unknown */ }
    const row = item(`system:${cmd}`, cmd === 'node' ? 'Node.js' : cmd, 'system', current)
    if (cmd === 'tmux' && isReleaseDistribution()) {
      row.error = releaseUpdateMessage()
      rows.push(row)
      continue
    }
    if (cmd === 'npm') { row.lookup = () => npmLatest('npm'); row.command = { cmd: 'npm', args: ['install', '-g', 'npm@latest'] } }
    else if (cmd === 'uv') {
      row.lookup = async () => (await remoteJson('https://api.github.com/repos/astral-sh/uv/releases/latest')).tag_name.replace(/^v/, '')
      row.command = { cmd: 'uv', args: ['self', 'update'] }
    } else if ((cmd === 'rustc' || cmd === 'cargo') && findExecutable('rustup')) {
      row.lookup = async () => {
        const response = await fetch('https://static.rust-lang.org/dist/channel-rust-stable.toml', { signal: AbortSignal.timeout(15_000) })
        if (!response.ok) throw new Error('Rust 버전 조회 실패')
        const version = (await response.text()).match(/\[pkg\.rust\]\s+version = "([^" ]+)/)?.[1]
        if (!version) throw new Error('Rust 최신 버전을 읽지 못했습니다')
        return version
      }
      row.command = { cmd: 'rustup', args: ['update', 'stable'] }
    } else if (cmd === 'node') {
      row.lookup = async () => { const releases = await remoteJson('https://nodejs.org/dist/index.json'); return releases.find((release: any) => release.lts)?.version.replace(/^v/, '') }
      row.error = 'Node 설치 관리 도구에서 업데이트해 주세요'
    } else if (findExecutable('brew')) {
      const formula = cmd === 'python3' ? 'python' : cmd === 'rustc' || cmd === 'cargo' ? 'rust' : cmd
      row.lookup = async () => { const data = JSON.parse(await output('brew', ['info', '--json=v2', formula])); return data.formulae[0].versions.stable }
      row.command = { cmd: 'brew', args: ['upgrade', formula] }
    } else if (findExecutable('apt-cache')) {
      const pkg = cmd === 'docker' ? 'docker-ce' : cmd
      row.lookup = async () => {
        const policy = await output('apt-cache', ['policy', pkg])
        const installed = policy.match(/Installed:\s+(\S+)/)?.[1]
        const latest = policy.match(/Candidate:\s+(\S+)/)?.[1]
        if (!latest || latest === '(none)' || !installed || installed === '(none)') throw new Error('패키지 관리자가 설치한 도구가 아닙니다')
        row.current = installed
        return latest
      }
      row.error = '배포판 패키지 목록 기준입니다. 시스템 패키지 관리자에서 업데이트해 주세요'
    } else row.error = '설치 관리 도구에서 업데이트해 주세요'
    rows.push(row)
  }
  return rows
}
export function updateLaneKey(row: Pick<UpdateCandidate, 'id' | 'category' | 'lane'>): string {
  if (row.lane) return row.lane
  return row.category === 'agent' ? `runtime:${row.id.split(':')[1]}` : 'system'
}

export function assignUpdateLanes(rows: UpdateCandidate[]): void {
  const runtimesByPrefix = new Map<string, Set<string>>()
  for (const row of rows) {
    if (row.category !== 'agent' || !row.installPrefix) continue
    const normalized = path.resolve(row.installPrefix)
    let set = runtimesByPrefix.get(normalized)
    if (!set) { set = new Set(); runtimesByPrefix.set(normalized, set) }
    set.add(row.id.split(':')[1])
  }
  for (const row of rows) {
    if (row.category !== 'agent') { row.lane = 'system'; continue }
    const normalized = row.installPrefix ? path.resolve(row.installPrefix) : null
    if (normalized && (runtimesByPrefix.get(normalized)?.size ?? 0) > 1) {
      row.lane = `prefix:${crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 16)}`
    } else {
      row.lane = `runtime:${row.id.split(':')[1]}`
    }
  }
}

export function groupUpdateLanes(rows: UpdateCandidate[]): Map<string, UpdateCandidate[]> {
  assignUpdateLanes(rows.filter(row => !row.lane))
  const lanes = new Map<string, UpdateCandidate[]>()
  for (const row of rows) {
    const key = updateLaneKey(row)
    let group = lanes.get(key)
    if (!group) { group = []; lanes.set(key, group) }
    group.push(row)
  }
  return lanes
}

async function snapshot(): Promise<UpdatesStatus> {
  const queues = readAllUpdateQueues()
  const { job, sessions: storedSessions } = mergeUpdateQueues(queues)
  const sessions = queues.length ? new Set((await updateTmux.list()).map(row => row.name)) : new Set<string>()
  const removed = runtimeRemovals()
  return {
    items: catalog
      .filter(row => row.category !== 'agent' || !removed[row.id.split(':')[1]])
      .map(({ command: _command, lookup: _lookup, installPrefix: _prefix, ...row }) => ({
        ...row,
        session: storedSessions[row.id] && sessions.has(storedSessions[row.id]) ? storedSessions[row.id] : null,
      })),
    checkedAt,
    job: {
      ...job,
      items: job.items.map(entry => ({ ...entry, session: entry.session && sessions.has(entry.session) ? entry.session : null })),
    },
  }
}
export async function updatesStatus(refresh = false): Promise<UpdatesStatus> {
  if (checking) return checking
  const running = queueRunning()
  if (checkedDuringUpdate && !running) { checkedAt = 0; checkedDuringUpdate = false }
  if (running && catalog.length || checkedAt && !refresh) return snapshot()
  checking = (async () => {
    const [agentRows, systemRows] = await Promise.all([agents(), systems()])
    const rows = [...agentRows, ...systemRows]
    assignUpdateLanes(rows)
    let next = 0
    await Promise.all(Array.from({ length: 8 }, async () => {
      while (next < rows.length) {
        const row = rows[next++]
        if (!row.lookup) continue
        try {
          row.latest = await row.lookup()
          row.available = newer(row.current, row.latest)
          if (row.id.startsWith('system:') && row.error?.startsWith('배포판') && row.current && row.latest) {
            try { await exec('dpkg', ['--compare-versions', row.latest, 'gt', row.current], { timeout: 5000 }); row.available = true }
            catch { row.available = false }
          }
          row.canUpdate = row.available && !!row.command
        } catch (error) { row.error = message(error) }
      }
    }))
    catalog = rows
    checkedAt = Date.now()
    checkedDuringUpdate = running || queueRunning()
    return snapshot()
  })().finally(() => { checking = null })
  return checking
}
export function updatesRunning(): boolean { return startingLanes.size > 0 || queueRunning() }
export async function startUpdates(ids: unknown, manager: TmuxManager = updateTmux, account = '', processConfirmation?: unknown): Promise<UpdatesStatus> {
  if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string')) throw new Error('업데이트 항목이 필요합니다')
  await updatesStatus(true)
  const selected = selectUpdates(catalog, ids)
  const lanes = groupUpdateLanes(selected)
  for (const lane of lanes.keys()) {
    if (laneRunning(lane)) throw new Error('이미 업데이트 중입니다')
  }
  const claimedLanes = [...lanes.keys()]
  for (const lane of claimedLanes) startingLanes.add(lane)
  const agentRows = selected.filter(row => row.category === 'agent')
  const agentRuntimes = [...new Set(agentRows.map(row => row.id.split(':')[1]))]
  try {
    if (agentRuntimes.length) {
      const installing = (await runtimeStatusesAsync()).some(row => row.installing && agentRuntimes.includes(row.id))
      if (installing) throw new Error('에이전트 설치 작업이 끝난 뒤 업데이트해 주세요')
      addPreparingRuntimeUpdates(agentRuntimes)
      await prepareRuntimeUpdates(agentRows, account, processConfirmation)
    }
    for (const lane of claimedLanes) {
      if (readUpdateQueue(lane)?.job.running) throw new Error('이미 업데이트 중입니다')
    }
    const prepared: { lane: string; session: string; queue: StoredUpdateQueue }[] = []
    const now = Date.now()
    for (const [lane, laneRows] of lanes) {
      const session = updateSessionName(laneRows.map(row => row.id), lane)
      const queue: StoredUpdateQueue = {
        lane,
        job: { running: true, items: laneRows.map(row => ({ id: row.id, state: 'queued' as const, error: null, session })) },
        startedAt: now, workerPid: null,
        selected: laneRows.map(row => ({ id: row.id, label: row.label, category: row.category, command: row.command! })),
        sessions: Object.fromEntries(laneRows.map(row => [row.id, session])),
      }
      writeUpdateQueue(queue, lane)
      prepared.push({ lane, session, queue })
    }
    const workerScript = path.join(MEW_APP_ROOT, 'server/runUpdates.ts')
    const results = await Promise.allSettled(prepared.map(async ({ lane, session, queue }) => {
      try {
        await replaceUpdateSession(manager, session, updateWorkerCommand(workerScript, lane), MEW_APP_ROOT)
      } catch (error) {
        queue.job.running = false
        queue.job.items = queue.job.items.map(entry => ({ ...entry, state: 'failed', error: message(error) }))
        writeUpdateQueue(queue, lane)
        throw error
      }
    }))
    const failures = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected')
    if (failures.length === results.length) throw failures[0].reason
    checkedAt = 0
    return snapshot()
  } finally {
    removePreparingRuntimeUpdates(agentRuntimes)
    for (const lane of claimedLanes) startingLanes.delete(lane)
  }
}
export function selectUpdates(catalog: UpdateCandidate[], ids: unknown): UpdateCandidate[] {
  if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string')) throw new Error('업데이트 항목이 필요합니다')
  if (isReleaseDistribution() && ids.includes('system:tmux')) throw new Error(releaseUpdateMessage())
  const selected = [...new Set(ids as string[])].map(id => catalog.find(row => row.id === id))
  if (selected.some(row => !row?.canUpdate || !row.command || row.id.startsWith('npm:') || row.category === 'dependency')) throw new Error('업데이트할 수 없는 항목입니다. 버전을 다시 확인해 주세요')
  return selected as UpdateCandidate[]
}
export async function runUpdateQueue(selected: Pick<UpdateCandidate, 'id' | 'command'>[], job: UpdateJob, run: (spec: SpawnSpec) => Promise<void>, changed: () => void = () => {}) {
  try {
    for (const row of selected) {
      const entry = job.items.find(entry => entry.id === row.id)!
      entry.state = 'running'
      changed()
      try { await run(row.command!); entry.state = 'succeeded' }
      catch (error) { entry.state = 'failed'; entry.error = message(error).slice(-2000) }
      changed()
    }
  } finally { job.running = false; changed() }
}
