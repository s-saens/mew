import { execHostFile, spawnHostProcess, stopProcessGroup } from './platform/process.ts'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { RUNTIMES, findRuntimeExecutable, isBundledAgentExecutable, runtimeExecutableCandidates, runtimeInstallationCommand, runtimeInstallerProvides, type AgentRuntime, type SpawnSpec } from './agentRuntimes.ts'
import type { AgentRuntimeStatus as RuntimeStatus, RuntimeRemoval, RuntimeRemovalPreview } from '../shared/agent-runtime-status.ts'
import { assertRuntimeEnabled, runtimeRemovals, setRuntimeRemoval } from './runtimeRemovalState.ts'
export type { AgentRuntimeStatus as RuntimeStatus } from '../shared/agent-runtime-status.ts'

const run = execHostFile
const installations = new Map<string, RuntimeInstallation>()
let statusVersion = 0
type RuntimePresence = { installed: boolean; configuredCommandMissing: boolean; connectorInstalled?: boolean; cliInstalled?: boolean }
let pendingStatus: { key: string; work: Promise<RuntimePresence[]> } | undefined

type RuntimeInstallResult = { status: RuntimeStatus; output: string }
type RuntimeInstallation = {
  action: 'install' | 'uninstall'
  attempt: string
  progress: NonNullable<RuntimeStatus['installation']>
  result?: RuntimeInstallResult
  error?: RuntimeInstallError
}

function executableExists(runtimeId: string, command: string): boolean {
  return !!findRuntimeExecutable(runtimeId, command)
}

export function runtimeStatuses(): RuntimeStatus[] {
  const removed = runtimeRemovals()
  return Object.values(RUNTIMES).map(runtime => runtimeStatus(runtime, readRuntimePresence(runtime), removed[runtime.id]))
}

function runtimeComponents(runtime: AgentRuntime) {
  const primary = runtimeInstallationCommand(runtime.id)
  const cli = runtime.requiredCommand?.()
  return {
    primary, cli,
    connector: runtime.requiredCommand !== undefined,
    providesPrimary: runtimeInstallerProvides(runtime.id, primary),
    providesCli: !cli || runtimeInstallerProvides(runtime.id, cli, 'required'),
  }
}

function runtimePresence(components: ReturnType<typeof runtimeComponents>, primaryInstalled: boolean, cliInstalled?: boolean): RuntimePresence {
  return {
    installed: primaryInstalled && cliInstalled !== false,
    configuredCommandMissing: (!primaryInstalled && !components.providesPrimary) || (cliInstalled === false && !components.providesCli),
    connectorInstalled: components.connector ? primaryInstalled : undefined,
    cliInstalled,
  }
}

function readRuntimePresence(runtime: AgentRuntime): RuntimePresence {
  const components = runtimeComponents(runtime)
  return runtimePresence(components, executableExists(runtime.id, components.primary),
    components.cli ? executableExists(runtime.id, components.cli) : undefined)
}

function runtimeStatus(runtime: AgentRuntime, { installed, configuredCommandMissing, connectorInstalled, cliInstalled }: RuntimePresence, removal?: RuntimeRemoval): RuntimeStatus {
  const operation = installations.get(runtime.id)
  const running = operation?.progress.state === 'running'
  const installBlocker = configuredCommandMissing && runtime.install ? 'configured-command' : undefined
  return {
    id: runtime.id,
    label: runtime.label,
    surface: runtime.surface,
    installed: installed && !removal,
    connectorInstalled,
    cliInstalled,
    removal,
    installing: running,
    removing: running && operation.action === 'uninstall' || undefined,
    installation: operation?.action === 'install' ? operation.progress : undefined,
    installable: (runtime.install !== undefined || (!!removal && installed)) && !installBlocker,
    installBlocker,
    uninstallable: runtime.uninstall !== undefined,
    logoutable: runtime.logout !== undefined,
  }
}

/** Keep slow PATH mounts off the HTTP event loop and share simultaneous presence checks. */
export async function runtimeStatusesAsync(): Promise<RuntimeStatus[]> {
  const runtimes = Object.values(RUNTIMES)
  const commands = runtimes.map(runtime => {
    const candidates = (command: string) => runtimeExecutableCandidates(runtime.id, command)
    const components = runtimeComponents(runtime)
    return {
      components,
      primary: candidates(components.primary),
      required: components.cli ? candidates(components.cli) : undefined,
      excludeBundled: runtime.id === 'codex' && components.cli === 'codex',
    }
  })
  const key = JSON.stringify([statusVersion, runtimes.map(runtime => runtime.id), commands])
  if (pendingStatus?.key !== key) {
    const checks = new Map<string, Promise<boolean>>()
    const exists = (candidates: string[], excludeBundled = false): Promise<boolean> => {
      const key = JSON.stringify([candidates, excludeBundled])
      let check = checks.get(key)
      if (!check) {
        check = (async () => {
          for (const candidate of candidates) {
            try {
              await fs.promises.access(candidate, fs.constants.X_OK)
              if (excludeBundled && isBundledAgentExecutable(await fs.promises.realpath(candidate))) continue
              if ((await fs.promises.stat(candidate)).isFile()) return true
            } catch { /* next candidate */ }
          }
          return false
        })()
        checks.set(key, check)
      }
      return check
    }
    const work = Promise.all(commands.map(async ({ components, primary, required, excludeBundled }) => {
      const [primaryInstalled, cliInstalled] = await Promise.all([exists(primary), required ? exists(required, excludeBundled) : undefined])
      return runtimePresence(components, primaryInstalled, cliInstalled)
    }))
    pendingStatus = { key, work }
  }
  const pending = pendingStatus
  try {
    const results = await pending.work
    const removed = runtimeRemovals()
    return results.map((presence, index) => runtimeStatus(runtimes[index], presence, removed[runtimes[index].id]))
  } finally { if (pendingStatus === pending) pendingStatus = undefined }
}

export class RuntimeInstallError extends Error {}

/** 등록표의 고정 명령만 실행한다. runtime id 외의 인자는 HTTP에서 받지 않는다. */
export async function installRuntime(id: string, background = false): Promise<RuntimeInstallResult & { attempt?: string }> {
  const runtime = Object.hasOwn(RUNTIMES, id) ? RUNTIMES[id] : undefined
  if (!runtime) throw new RuntimeInstallError('알 수 없는 에이전트 런타임입니다')
  if (installations.get(id)?.progress.state === 'running') throw new RuntimeInstallError('이 런타임을 설치하고 있습니다')
  const presence = readRuntimePresence(runtime)
  const removal = runtimeRemovals()[id]
  const before = runtimeStatus(runtime, presence, removal)
  if (before.installed) return { status: before, output: '이미 설치되어 있습니다.' }
  if (removal && presence.installed) {
    setRuntimeRemoval(id, undefined)
    installations.delete(id)
    statusVersion++
    return { status: runtimeStatus(runtime, presence), output: '기존 실행 파일을 Mew에 다시 연결했습니다.' }
  }
  if (before.installBlocker) throw new RuntimeInstallError('지정한 실행 파일을 찾지 못했습니다. 런타임 설정이나 호스트 환경 변수에서 경로를 수정하거나 비워 주세요.')
  if (!runtime.install) throw new RuntimeInstallError('자동 설치를 지원하지 않는 런타임입니다')

  const installer = runtime.install
  return startRuntimeAction(runtime, before, 'install', background, async onOutput => {
    await streamInstaller(installer(), onOutput)
    return undefined
  })
}

export function runtimeInstallResult(id: string, attempt: string): RuntimeInstallResult | null {
  const installation = installations.get(id)
  if (!installation || installation.attempt !== attempt) return null
  if (installation.error) throw installation.error
  return installation.result ?? { status: runtimeStatus(RUNTIMES[id], { installed: false, configuredCommandMissing: false }, runtimeRemovals()[id]), output: '' }
}

function startRuntimeAction(
  runtime: AgentRuntime, before: RuntimeStatus, action: RuntimeInstallation['action'], background: boolean,
  execute: (onOutput: (text: string) => void) => Promise<RuntimeRemoval | undefined>,
): Promise<RuntimeInstallResult & { attempt?: string }> {
  const operation: RuntimeInstallation = { action, attempt: randomUUID(), progress: { state: 'running', output: '' } }
  const { progress } = operation
  installations.set(runtime.id, operation)
  statusVersion++
  const status = { ...before, installing: true, removing: action === 'uninstall' || undefined, installation: action === 'install' ? { ...progress } : undefined }
  const completion = (async () => {
    try {
      const removal = await execute(text => { progress.output = (progress.output + text).slice(-12_000) })
      const presence = readRuntimePresence(runtime)
      if (!removal && !presence.installed) throw new Error('설치는 끝났지만 실행 파일을 찾지 못했습니다. 런타임 설정의 경로와 Mew 서버의 PATH를 확인하세요.')
      setRuntimeRemoval(runtime.id, removal)
      progress.state = 'succeeded'
      operation.result = { status: runtimeStatus(runtime, presence, removal), output: progress.output.trim() }
      return operation.result
    } catch (err) {
      progress.state = 'failed'
      const detail = err instanceof Error ? err.message : String(err)
      progress.output = [progress.output.trimEnd(), detail].filter(Boolean).join('\n').slice(-12_000)
      operation.error = new RuntimeInstallError(progress.output)
      throw operation.error
    } finally { statusVersion++ }
  })()
  if (!background) return completion
  void completion.catch(() => { /* The result endpoint reports this attempt's error. */ })
  return Promise.resolve({ status, output: '', attempt: operation.attempt })
}

async function streamInstaller(spec: SpawnSpec, onOutput: (text: string) => void): Promise<void> {
  const child = spawnHostProcess(spec.cmd, spec.args, {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: { ...process.env, ...spec.env },
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout?.setEncoding('utf8').on('data', onOutput)
  child.stderr?.setEncoding('utf8').on('data', onOutput)
  await new Promise<void>((resolve, reject) => {
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      if (child.pid) stopProcessGroup(child.pid, 'SIGKILL')
    }, 10 * 60_000)
    child.once('error', error => { clearTimeout(timer); reject(error) })
    child.once('close', (code, signal) => {
      clearTimeout(timer)
      if (timedOut) reject(new Error('런타임 설치 시간이 초과되었습니다.'))
      else if (code === 0) resolve()
      else reject(new Error(`런타임 설치 명령 실패 (${signal ?? code})`))
    })
  })
}

function removableRuntime(id: string) {
  const runtime = Object.hasOwn(RUNTIMES, id) ? RUNTIMES[id] : undefined
  if (!runtime) throw new RuntimeInstallError('알 수 없는 에이전트 런타임입니다')
  if (!runtime.uninstall) throw new RuntimeInstallError('이 런타임은 안전한 자동 제거를 지원하지 않습니다')
  if (installations.get(id)?.progress.state === 'running') throw new RuntimeInstallError('이 런타임을 설치 또는 제거하고 있습니다')
  return { runtime, uninstall: runtime.uninstall }
}

function previewFor(id: string, spec?: SpawnSpec): RuntimeRemovalPreview {
  return { removesFiles: !!spec, revision: createHash('sha256').update(JSON.stringify([id, spec])).digest('hex') }
}

export async function previewRuntimeRemoval(id: string): Promise<RuntimeRemovalPreview> {
  const { uninstall } = removableRuntime(id)
  return previewFor(id, runtimeRemovals()[id] ? undefined : await uninstall())
}

export async function uninstallRuntime(id: string, {
  revision, background = false, beforeRemovingFiles,
}: { revision?: string; background?: boolean; beforeRemovingFiles?: (runtime: AgentRuntime) => Promise<void> } = {}): Promise<RuntimeInstallResult & { attempt?: string }> {
  const { runtime, uninstall } = removableRuntime(id)
  const previous = runtimeRemovals()[id]
  const before = runtimeStatus(runtime, readRuntimePresence(runtime), previous)
  if (previous) return { status: before, output: '' }

  return startRuntimeAction(runtime, before, 'uninstall', background, async onOutput => {
    const spec = await uninstall()
    const target = previewFor(id, spec).revision
    if (revision !== undefined && target !== revision) {
      throw new RuntimeInstallError('삭제 대상이 변경되었습니다. 삭제 버튼을 눌러 대상을 다시 확인하세요.')
    }
    if (!spec) return 'disconnected'
    if (beforeRemovingFiles) {
      await beforeRemovingFiles(runtime)
      if (target !== previewFor(id, await uninstall()).revision) throw new RuntimeInstallError('삭제 대상이 변경되었습니다. 삭제 버튼을 눌러 대상을 다시 확인하세요.')
    }
    try {
      const result = await run(spec.cmd, spec.args, { cwd: path.resolve(import.meta.dirname, '..'), env: { ...process.env, ...spec.env }, timeout: 10 * 60_000, maxBuffer: 2 * 1024 * 1024 })
      onOutput(`${result.stdout}\n${result.stderr}`)
    } catch (err) {
      const detail = err as Error & { stdout?: string; stderr?: string }
      throw new RuntimeInstallError(`${detail.stdout ?? ''}\n${detail.stderr ?? ''}`.trim().slice(-12_000) || detail.message)
    }
    return 'uninstalled'
  })
}

/** API 키·토큰은 다루지 않고, 공급자 CLI가 선언한 로그아웃 명령만 실행한다. */
export async function logoutRuntime(id: string): Promise<{ output: string }> {
  const runtime = RUNTIMES[id]
  if (!runtime?.logout) throw new RuntimeInstallError('이 런타임은 자동 로그아웃을 지원하지 않습니다')
  const spec = runtime.logout()
  try {
    assertRuntimeEnabled(id)
    const result = await run(spec.cmd, spec.args, { cwd: path.resolve(import.meta.dirname, '..'), env: { ...process.env, ...spec.env }, timeout: 60_000, maxBuffer: 256 * 1024 })
    return { output: `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim().slice(-12_000) }
  } catch (err) {
    const detail = err as Error & { stdout?: string; stderr?: string }
    throw new RuntimeInstallError(`${detail.stdout ?? ''}\n${detail.stderr ?? ''}`.trim().slice(-12_000) || detail.message)
  }
}
