import crypto from 'node:crypto'
import {
  AGENT_TERMINAL_SESSION_PREFIX,
  createDirectTerminal,
  directTerminalNames,
  ensureHerdrTerminal,
  findHerdrCoreExecutable,
  herdrCoreInstallSpec,
  herdrCoreInstallSupported,
  herdrTerminalName,
  managedHerdrEnv,
  stopDirectTerminal,
  type DirectTerminalKind,
  type TmuxManager,
} from '@mew/tmux-term/server'
import { findExecutable, RUNTIMES, resolvedTerminalSpec } from './agentRuntimes.ts'
import { spawnSpecCommand } from './spawnSpecCommand.ts'
import { agentGitEnv } from './agent-git-identity.ts'
import { workspaceContext } from './paths.ts'
import { execHostFile } from './platform/process.ts'
import { terminalGitBootstrap } from './terminal-git-bootstrap.ts'
import type { WorkspaceScope } from '../shared/workspace-scope.ts'

export { AGENT_TERMINAL_SESSION_PREFIX }
const TAB_ID = /^[A-Za-z0-9_-]{1,64}$/
const INSTALL_TIMEOUT_MS = 5 * 60_000
const installingBackends = new Set<string>()

export class AgentTerminalError extends Error {}
export type AgentTerminalIdentity = WorkspaceScope & { account: string }
export interface TerminalBackendInfo {
  id: string
  label: string
  installed: boolean
  installable?: boolean
  installing?: boolean
}
type TerminalOptions = { allowLegacy?: boolean }
export function isDirectTerminal(runtime: string): runtime is DirectTerminalKind {
  return runtime === 'shell' || runtime === 'zellij' || runtime === 'screen' || runtime === 'hc'
}
export function isShellTerminal(runtime: string): boolean { return runtime === 'tmux' || isDirectTerminal(runtime) }

export function terminalBackends(): TerminalBackendInfo[] {
  const hcInstalled = !!findHerdrCoreExecutable()
  return [
    {
      id: 'hc',
      label: 'herdr-core (hc)',
      installed: hcInstalled,
      installable: !hcInstalled && herdrCoreInstallSupported() ? true : undefined,
      installing: installingBackends.has('hc') || undefined,
    },
    { id: 'shell', label: 'Terminal', installed: true },
    { id: 'zellij', label: 'Zellij', installed: !!findExecutable('zellij') },
    { id: 'screen', label: 'GNU Screen', installed: !!findExecutable('screen') },
  ]
}

/** Run only the fixed official installer for allowlisted terminal backends. */
export async function installTerminalBackend(id: string): Promise<{ backends: TerminalBackendInfo[]; output: string }> {
  if (id !== 'hc') throw new AgentTerminalError('자동 설치를 지원하지 않는 터미널 백엔드입니다')
  if (installingBackends.has(id)) throw new AgentTerminalError('이 터미널 백엔드를 설치하고 있습니다')
  if (findHerdrCoreExecutable()) return { backends: terminalBackends(), output: '이미 설치되어 있습니다.' }
  if (!herdrCoreInstallSupported()) throw new AgentTerminalError('현재 OS 또는 아키텍처에서는 herdr-core 자동 설치를 지원하지 않습니다')

  const spec = herdrCoreInstallSpec()
  installingBackends.add(id)
  try {
    const result = await execHostFile(spec.cmd, spec.args, {
      env: spec.env ? { ...process.env, ...spec.env } : process.env,
      timeout: INSTALL_TIMEOUT_MS,
      maxBuffer: 1024 * 1024,
    })
    const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim()
    if (!findHerdrCoreExecutable()) {
      throw new AgentTerminalError(output ? `설치는 끝났지만 herdr-core 실행 파일을 찾지 못했습니다.\n${output}` : '설치는 끝났지만 herdr-core 실행 파일을 찾지 못했습니다.')
    }
    return { backends: terminalBackends(), output }
  } catch (error) {
    if (error instanceof AgentTerminalError) throw error
    const detail = error as { stdout?: string; stderr?: string; message?: string }
    const output = [detail.stderr, detail.stdout].filter(Boolean).join('\n').trim()
    throw new AgentTerminalError(output || detail.message || 'herdr-core 설치에 실패했습니다')
  } finally {
    installingBackends.delete(id)
  }
}

function selectedSession(names: Set<string>, runtime: string, tab: string, identity: AgentTerminalIdentity | undefined, options: TerminalOptions): string {
  const qualified = agentTerminalSessionName(runtime, tab, identity)
  const legacy = agentTerminalSessionName(runtime, tab)
  return !names.has(qualified) && options.allowLegacy && names.has(legacy) ? legacy : qualified
}

/** Server-derived hashes keep terminal names valid and explicit workspace identities separate. */
export function agentTerminalSessionName(runtime: string, tab: string, identity?: AgentTerminalIdentity): string {
  if (!TAB_ID.test(tab)) throw new AgentTerminalError('에이전트 탭 id가 올바르지 않습니다')
  const key = identity ? JSON.stringify([identity.account, identity.projectPath, identity.workspacePath, runtime, tab]) : `${runtime}\0${tab}`
  const digest = crypto.createHash('sha256').update(key).digest('hex').slice(0, 24)
  return `${AGENT_TERMINAL_SESSION_PREFIX}${digest}`
}

export async function startAgentTerminal(
  manager: TmuxManager,
  runtime: string,
  tab: string,
  cwd: string,
  identity?: AgentTerminalIdentity,
  options: TerminalOptions = {},
): Promise<{ session: string }> {
  if (isDirectTerminal(runtime)) {
    const hcExecutable = runtime === 'hc' ? findHerdrCoreExecutable() : null
    if (runtime === 'hc' ? !hcExecutable : !terminalBackends().find(item => item.id === runtime)?.installed) {
      throw new AgentTerminalError(`${runtime} is not installed`)
    }
    const names = new Set(directTerminalNames())
    const qualified = directSessionName(runtime, tab, identity)
    const legacy = directSessionName(runtime, tab)
    const session = !names.has(qualified) && options.allowLegacy && names.has(legacy) ? legacy : qualified
    const account = identity?.account ?? workspaceContext.getStore()?.account
    if (runtime === 'hc') {
      if (!names.has(session)) {
        const bootstrap = account ? terminalGitBootstrap(agentGitEnv(process.env, account)) : undefined
        const env = managedHerdrEnv()
        let reattached = false
        try {
          ({ reattached } = await ensureHerdrTerminal(hcExecutable!, herdrTerminalName(session), cwd, env, bootstrap?.argv))
          if (reattached) bootstrap?.cleanup()
          createDirectTerminal(session, runtime, cwd, env, undefined, { command: hcExecutable!, reattached })
        } catch (error) {
          bootstrap?.cleanup()
          throw error
        }
      }
      return { session }
    }
    const env = !names.has(session) && account ? agentGitEnv(process.env, account) : process.env
    createDirectTerminal(session, runtime, cwd, env)
    return { session }
  }
  const entry = RUNTIMES[runtime]
  const spec = resolvedTerminalSpec(runtime)
  if (entry?.surface !== 'terminal' || !spec) throw new AgentTerminalError('터미널형 에이전트 런타임이 아닙니다')
  const names = new Set((await manager.list()).map(item => item.name))
  const session = selectedSession(names, runtime, tab, identity, options)
  const running = names.has(session)
  if (!running) {
    const account = identity?.account ?? workspaceContext.getStore()?.account
    if (entry.terminalLaunch === 'shell' && account) {
      const bootstrap = terminalGitBootstrap(agentGitEnv(process.env, account))
      try { await manager.startCommand(session, bootstrap.command, cwd) } catch (error) {
        bootstrap.cleanup()
        throw error
      }
    }
    else if (entry.terminalLaunch === 'shell') await manager.create(session, cwd)
    else await manager.runCommand(session, spawnSpecCommand(spec), cwd)
  }
  return { session }
}

export async function stopAgentTerminal(manager: TmuxManager, runtime: string, tab: string, identity?: AgentTerminalIdentity, options: TerminalOptions = {}): Promise<void> {
  if (isDirectTerminal(runtime)) {
    const names = new Set(directTerminalNames())
    const qualified = directSessionName(runtime, tab, identity)
    const legacy = directSessionName(runtime, tab)
    const session = !names.has(qualified) && options.allowLegacy && names.has(legacy) ? legacy : qualified
    await stopDirectTerminal(session, runtime, runtime === 'hc' ? { command: findHerdrCoreExecutable() ?? undefined, env: managedHerdrEnv() } : undefined)

    return
  }
  if (RUNTIMES[runtime]?.surface !== 'terminal') throw new AgentTerminalError('터미널형 에이전트 런타임이 아닙니다')
  const names = new Set((await manager.list()).map(item => item.name))
  const session = selectedSession(names, runtime, tab, identity, options)
  if (names.has(session)) await manager.kill(session)

}

function directSessionName(runtime: DirectTerminalKind, tab: string, identity?: AgentTerminalIdentity): string {
  return `mewdirect-${agentTerminalSessionName(runtime, tab, identity).slice(AGENT_TERMINAL_SESSION_PREFIX.length)}`
}
