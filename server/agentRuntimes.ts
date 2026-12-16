import { newer } from './update-policy.ts'
// 에이전트 런타임 등록표 — 대화형 탭과 예약 작업이 모두 이 표를 본다.
// 탭 표면은 ACP 채팅 또는 공식 CLI의 tmux TUI이며, 실행 명령은 서버에만 둔다.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { terminalBackend } from '../packages/tmux-term/src/server/backends/index.ts'
import { fileURLToPath } from 'node:url'
import { readAgentSetting } from './agentSettings.ts'
import { AGENT_ACCOUNT_ENV, agentSettingsAccount } from './agent-account-settings.ts'
import { antigravityInstallSupported, antigravityLaunchSpec, antigravityRootDir } from './antigravityAcp.ts'
import { cursorInstallDirectories, cursorInstallSpec } from './cursorCliInstall.ts'
import { primeInstallPrefix, primeInstallSpec } from './primeCliInstall.ts'
import { nativeAgentUninstallSpec } from './removeNativeAgentRuntime.ts'
import { DATA_DIR } from './dataDir.ts'
import { externalNpmPackage, ownsNpmRuntime, runtimeNpmPackageRoot } from './npmRuntimeOwnership.ts'
import { standaloneCliUninstallSpec } from './standaloneCliUninstall.ts'
import { hermesInstalledCommands, hermesToolAction, hermesToolEnv } from './hermesTool.ts'
import { selectedRuntimePrompt } from '../shared/selected-runtime-prompt.ts'
export { runtimeNpmPackageRoot }
export { selectedRuntimePrompt } from '../shared/selected-runtime-prompt.ts'

const here = path.dirname(fileURLToPath(import.meta.url))

/** 기본 Claude Code ACP 백엔드 — 버전 고정된 로컬 설치본. `npx @latest`로 띄우지 않는다(ADR 0034). */
const DEFAULT_CLAUDE_ACP_CMD = path.resolve(here, '../node_modules/.bin/claude-agent-acp' + (process.platform === 'win32' ? '.cmd' : ''))
export const DEFAULT_CODEX_ACP_CMD = path.resolve(here, '../node_modules/.bin/codex-acp' + (process.platform === 'win32' ? '.cmd' : ''))
const LOCAL_NODE_MODULES = path.resolve(here, '../node_modules')
const DEFAULT_HOST_CODEX_CLI_CMD = path.join(os.homedir(), '.local/bin/codex')
const PRIME_ADAPTER_CMD = path.resolve(here, 'primeAdapter.ts')
export const NPM_CONNECTORS = {
  claude: { name: '@agentclientprotocol/claude-agent-acp', version: '0.65.0', bundled: DEFAULT_CLAUDE_ACP_CMD },
  codex: { name: '@agentclientprotocol/codex-acp', version: '1.6.0', bundled: DEFAULT_CODEX_ACP_CMD },
} as const
export type ConnectorRuntime = keyof typeof NPM_CONNECTORS
export const NPM_RUNTIME_PACKAGES = {
  claude: '@anthropic-ai/claude-code',
  codex: '@openai/codex',
  kimi: '@moonshot-ai/kimi-code',
  openclaw: 'openclaw',
  opencode: '@opencode/cli',
} as const
export type NpmAgentRuntime = keyof typeof NPM_RUNTIME_PACKAGES
export const LEGACY_OPENCODE_NPM_PACKAGE = 'opencode-ai'
const runtimeCommandNames: Readonly<Record<string, string>> = {
  claude: 'claude', codex: 'codex', cursor: 'agent', hermes: 'hermes',
  kimi: 'kimi', openclaw: 'openclaw', opencode: 'opencode', prime: 'prime-agent',
}

/** ACP가 인증 전에 뜨지 못해도 브라우저 터미널에서 실행할 수 있는 공통 로그인 method id. */
export const RUNTIME_LOGIN_METHOD_ID = 'mew-runtime-login'
export const KIMI_GLOBAL_LOGIN_METHOD_ID = 'mew-kimi-global-login'
export const CLAUDE_CONSOLE_LOGIN_METHOD_ID = 'mew-claude-console-login'

export interface SpawnSpec {
  cmd: string
  args: string[]
  env?: Record<string, string | undefined>
}

export interface RuntimeSkill {
  name: string
  description: string
  path: string
}

/** 브라우저에는 id/name/description/surface만 보내고 실행 spec은 owner/manager 전용 서버 경계 안에 둔다. */
export interface RuntimeLoginSpec extends SpawnSpec {
  id: string
  name: string
  description: string
  label: string
  surface: 'browser' | 'terminal'
  verificationHosts?: string[]
  /** Open the provider verification URL in the user’s browser. */
  browserTarget?: 'external'
  /** 브라우저 승인 뒤 CLI가 돌려받아야 하는 짧은 일회용 입력. */
  browserInput?: 'authorization-code'
  /** 명령이 TUI로 남아도 이 파일이 바뀌면 인증 완료로 본다. 경로는 브라우저에 보내지 않는다. */
  completionFile?: string
  /** 외부 CLI가 자격증명을 쓴 뒤 살아 있는 ACP에 호출해 선택한 인증 방식까지 저장한다. */
  acpMethodId?: string
}

export interface RuntimeAuthentication {
  /** ACP initialize 이전 실패까지 복구하는 런타임 고정 로그인/초기 설정 명령. */
  methods: () => RuntimeLoginSpec[]
  /** 구형 SDK가 terminal `type`/`args`를 지우는 method는 이 GUI 터미널 하나로 치환한다. */
  replaceMethodIds?: string[]
  /** 공급자마다 다른 ACP API-key `_meta` wire shape. */
  apiKeyMeta?: (secret: string) => Record<string, unknown>
}

export interface AgentRuntime {
  id: string
  label: string
  /** 대화형 에이전트 탭의 화면. terminal은 공식 TUI를 전용 tmux에서 그대로 실행한다. */
  surface: 'acp' | 'terminal'
  /** ACP stdio 서버. ACP 채팅 또는 예약 작업에서 쓴다. */
  spec?: () => SpawnSpec
  /** terminal 표면이 탭별 tmux에서 실행할 공식 CLI. */
  terminal?: () => SpawnSpec
  /** Installation checks need only this command, without resolving launch-only host CLI/environment. */
  installationCommand?: () => string
  /** Additional executable required by the registered connector. */
  requiredCommand?: () => string | undefined
  /** 명령을 입력하지 않고 tmux의 기본 셸 자체를 탭 표면으로 쓴다. */
  terminalLaunch?: 'shell'
  /** UI 설치 버튼이 실행하는 고정 명령. 요청 값을 인자에 섞지 않는다. */
  install?: () => SpawnSpec
  /** 설치를 되돌리는 고정 명령. 선언하지 않으면 UI가 임의 파일 삭제를 하지 않는다. */
  uninstall?: () => SpawnSpec | undefined | Promise<SpawnSpec | undefined>
  /** 설치와 별개인 ACP 인증 계약. terminal 표면은 공식 TUI 안의 로그인을 그대로 쓴다. */
  auth: RuntimeAuthentication
  /** 공급자 CLI가 보장하는 비대화형 로그아웃 명령. */
  logout?: () => SpawnSpec
  /** 런타임이 스킬을 해석하는 방법. 없으면 모든 ACP 에이전트가 읽을 수 있는 일반 지시문을 쓴다. */
  skillPrompt?: (skills: RuntimeSkill[]) => string
}

function splitArgs(value: string | undefined, fallback: string[] = []): string[] {
  return value === undefined ? fallback : value.split(' ').filter(Boolean)
}

/** PATH에서 실행 파일을 찾는다. 없으면 null */
export function executableCandidates(name: string, env = process.env, platform = process.platform): string[] {
  const paths = platform === 'win32' ? path.win32 : path.posix
  const extensions = platform === 'win32' && !paths.extname(name) ? (env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';') : ['']
  if (paths.isAbsolute(name)) return extensions.map(extension => name + extension.toLowerCase())
  return (env.PATH || env.Path || '').split(paths.delimiter).filter(Boolean).flatMap(dir => extensions.map(extension => paths.join(dir, name + extension.toLowerCase())))
}
export function findExecutable(name: string): string | null {
  for (const candidate of executableCandidates(name)) {
    try { fs.accessSync(candidate, fs.constants.X_OK); return candidate } catch { /* next candidate */ }
  }
  return null
}

function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

export function isBundledAgentExecutable(candidate: string): boolean {
  return isInside(LOCAL_NODE_MODULES, candidate)
}

export function runtimeNpmPrefix(id: NpmAgentRuntime): string {
  return path.resolve(DATA_DIR, 'runtimes', 'npm', id)
}

export function runtimeNpmBin(id: NpmAgentRuntime): string {
  const prefix = runtimeNpmPrefix(id)
  return process.platform === 'win32' ? prefix : path.join(prefix, 'bin')
}

export function managedConnectorPath(id: ConnectorRuntime): string {
  return path.join(runtimeNpmBin(id), path.basename(NPM_CONNECTORS[id].bundled))
}

function readPackageVersion(packageJsonPath: string): string | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8')) as { version?: unknown }
    return typeof parsed.version === 'string' && parsed.version.trim() ? parsed.version.trim() : null
  } catch {
    return null
  }
}

function bundledConnectorVersion(id: ConnectorRuntime): string | null {
  const pkgPath = path.join(LOCAL_NODE_MODULES, ...NPM_CONNECTORS[id].name.split('/'), 'package.json')
  return readPackageVersion(pkgPath) ?? NPM_CONNECTORS[id].version
}

function managedConnectorVersion(id: ConnectorRuntime): string | null {
  const pkgPath = path.join(runtimeNpmPackageRoot(runtimeNpmPrefix(id)), ...NPM_CONNECTORS[id].name.split('/'), 'package.json')
  return readPackageVersion(pkgPath)
}

function preferManagedConnector(id: ConnectorRuntime): boolean {
  const managedVer = managedConnectorVersion(id)
  if (!managedVer) return false
  const bundledVer = bundledConnectorVersion(id)
  return !bundledVer || newer(bundledVer, managedVer)
}

/** Report the same executable that a new session would launch. */
export function connectorStatusInfo(id: ConnectorRuntime) {
  const { name: packageName, bundled } = NPM_CONNECTORS[id]
  const executable = findRuntimeExecutable(id, runtimeInstallationCommand(id))
  if (!executable) return { packageName, source: 'missing', version: null }
  const matches = (command: string) => executableCandidates(command).some(candidate => path.relative(candidate, executable) === '')
  if (matches(managedConnectorPath(id))) return { packageName, source: 'managed', version: managedConnectorVersion(id) }
  if (matches(bundled)) return { packageName, source: 'bundled', version: bundledConnectorVersion(id) }
  const ext = externalNpmPackage(executable, [packageName])
  const version = ext ? readPackageVersion(path.join(runtimeNpmPackageRoot(ext.prefix), ...ext.name.split('/'), 'package.json')) : null
  return { packageName, source: 'override', version }
}

function connectorCommand(id: ConnectorRuntime): string {
  const override = id === 'claude' ? process.env.MEW_AGENT_CMD || process.env.MEW_AGENT_CLAUDE_CMD : process.env.MEW_AGENT_CODEX_CMD
  return override || NPM_CONNECTORS[id].bundled
}

export function connectorInstallSpec(id: ConnectorRuntime, version = 'latest'): SpawnSpec {
  const { name } = NPM_CONNECTORS[id]
  return {
    cmd: 'npm', args: ['install', '-g', '--prefix', runtimeNpmPrefix(id), `${name}@${version}`, '--no-audit', '--no-fund'],
  }
}

export function connectorUpdateSpec(id: ConnectorRuntime): SpawnSpec {
  return npmAgentInstallSpec(id, runtimeNpmPrefix(id), NPM_CONNECTORS[id].name)
}

export function npmRuntimeInstallerProvides(id: NpmAgentRuntime, command: string, component: 'primary' | 'required' = 'primary'): boolean {
  const samePath = (expected: string) => path.isAbsolute(command) && path.relative(command, expected) === ''
  if ((id === 'claude' || id === 'codex') && component === 'primary') {
    return samePath(NPM_CONNECTORS[id].bundled) || executableCandidates(command).some(candidate => path.relative(candidate, managedConnectorPath(id)) === '')
  }
  const cli = path.join(runtimeNpmBin(id), runtimeCommandNames[id])
  return command === runtimeCommandNames[id] || samePath(cli) || (process.platform === 'win32' && samePath(cli + '.cmd'))
}

export function isNpmAgentRuntime(id: string): id is NpmAgentRuntime {
  return Object.hasOwn(NPM_RUNTIME_PACKAGES, id)
}

export function npmAgentInstallSpec(id: NpmAgentRuntime, prefix?: string, packageName?: string): SpawnSpec {
  const args = [path.join(here, 'installNpmAgentRuntime.ts'), id]
  if (prefix !== undefined || packageName !== undefined) args.push(prefix ?? runtimeNpmPrefix(id))
  if (packageName !== undefined) args.push(packageName)
  return { cmd: process.execPath, args, env: { [AGENT_ACCOUNT_ENV]: agentSettingsAccount() ?? undefined } }
}

export function runtimeNodePath(): string {
  return [...new Set([path.dirname(process.execPath), ...(process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean)])].join(path.delimiter)
}

/** Installation checks and default runtime launch use the same search order. */
export function runtimeExecutableCandidates(id: string, command: string): string[] {
  const candidates = executableCandidates(command)
  if ((id === 'codex' || id === 'claude') && path.isAbsolute(command) && path.relative(command, NPM_CONNECTORS[id].bundled) === '') {
    const managed = executableCandidates(managedConnectorPath(id))
    return preferManagedConnector(id) ? [...managed, ...candidates] : [...candidates, ...managed]
  }
  const isDefault = runtimeCommandNames[id] === command
  const isCursorAlias = id === 'cursor' && command === 'cursor-agent'
  const isUv = id === 'hermes' && command === 'uv'
  if (!isDefault && !isCursorAlias && !isUv) return candidates

  const home = os.homedir()
  const userBin = path.join(home, '.local', 'bin')
  const directories: string[] = []
  if (isNpmAgentRuntime(id)) directories.push(runtimeNpmBin(id))
  // Older Prime releases used npm. Prefer the native launchers when searching outside PATH.
  if (id === 'prime') directories.push(path.join(primeInstallPrefix(home), 'bin'), userBin)
  if (isNpmAgentRuntime(id) || id === 'prime') {
    const npmPrefix = process.env.npm_config_prefix || process.env.NPM_CONFIG_PREFIX
    if (npmPrefix && path.isAbsolute(npmPrefix)) directories.push(process.platform === 'win32' ? npmPrefix : path.join(npmPrefix, 'bin'))
    if (process.platform === 'win32' && process.env.APPDATA) directories.push(path.join(process.env.APPDATA, 'npm'))
    if (process.platform !== 'win32') directories.push(path.join(home, '.npm-global', 'bin'))
  }
  if (id === 'cursor') directories.push(...cursorInstallDirectories(home))
  if (id === 'hermes') {
    if (isDefault) candidates.unshift(...executableCandidates(command, { PATH: hermesToolEnv.UV_TOOL_BIN_DIR }))
    const bin = isUv ? process.env.UV_INSTALL_DIR : process.env.UV_TOOL_BIN_DIR
    if (bin && path.isAbsolute(bin)) directories.push(bin)
    if (isUv) directories.push(path.resolve(DATA_DIR, 'runtimes', 'uv'))
    if (process.env.XDG_BIN_HOME) directories.push(process.env.XDG_BIN_HOME)
    if (process.env.XDG_DATA_HOME) directories.push(path.join(process.env.XDG_DATA_HOME, '..', 'bin'))
  }
  directories.push(userBin)
  const fallback = { ...process.env, PATH: directories.filter(directory => path.isAbsolute(directory)).join(path.delimiter) }
  candidates.push(...executableCandidates(command, fallback))
  if (id === 'cursor' && command === 'agent') candidates.push(...executableCandidates('cursor-agent'), ...executableCandidates('cursor-agent', fallback))
  return [...new Set(candidates)].filter(candidate => id !== 'codex' || !isBundledAgentExecutable(candidate))
}

export function findRuntimeExecutable(id: string, command: string): string | null {
  for (const candidate of runtimeExecutableCandidates(id, command)) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK)
      if (!fs.statSync(candidate).isFile()) continue
      if (id === 'codex' && command === 'codex' && isBundledAgentExecutable(fs.realpathSync(candidate))) continue
      return candidate
    } catch { /* next candidate */ }
  }
  return null
}

/** Mew의 npm 의존성에 딸려 온 CLI를 제외하고 호스트에 설치된 실행 파일만 찾는다. */
function findHostExecutable(name: string): string | null {
  for (const candidate of runtimeExecutableCandidates(name, name)) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK)
      if (!fs.statSync(candidate).isFile()) continue
      const realCandidate = fs.realpathSync(candidate)
      if (isInside(LOCAL_NODE_MODULES, candidate) || isInside(LOCAL_NODE_MODULES, realCandidate)) continue
      return candidate
    } catch {
      /* 다음 디렉터리 */
    }
  }
  return null
}

function configuredCodexCliCommand(): string {
  const configured = process.env.MEW_AGENT_CODEX_CLI_CMD || process.env.CODEX_PATH
  return applySetting({ cmd: '', args: [], env: { CODEX_PATH: configured } }, 'codex').env?.CODEX_PATH || 'codex'
}

/** ACP 엔진과 인증 명령이 함께 쓰는 호스트 Codex. 번들된 transitive CLI로 후퇴하지 않는다. */
function hostCodexCliCommand(): string {
  const command = configuredCodexCliCommand()
  return command === 'codex' ? findRuntimeExecutable('codex', command) || DEFAULT_HOST_CODEX_CLI_CMD : command
}

function resolveRuntimeSpawnSpec<T extends SpawnSpec>(id: string, spec: T): T {
  if (id === 'claude' || id === 'codex') {
    const key = id === 'claude' ? 'CLAUDE_CODE_EXECUTABLE' : 'CODEX_PATH'
    if (spec.env?.[key] === id) {
      const engine = findRuntimeExecutable(id, id)
      if (engine) spec = { ...spec, env: { ...spec.env, [key]: engine } }
    }
  }
  if (spec.cmd !== runtimeCommandNames[id] && !(id === 'cursor' && spec.cmd === 'cursor-agent')) return spec
  const cmd = findRuntimeExecutable(id, spec.cmd) ?? spec.cmd
  if (isNpmAgentRuntime(id) && isInside(runtimeNpmPrefix(id), cmd)) {
    return { ...spec, cmd, env: { PATH: runtimeNodePath(), ...spec.env } }
  }
  return { ...spec, cmd }
}

function selectedNpmCli(id: NpmAgentRuntime): string | null {
  if (id === 'claude') {
    const cli = claudeCliSpec([])
    return cli.args.length === 0 ? findRuntimeExecutable(id, cli.cmd) : null
  }
  return findRuntimeExecutable(id, id === 'codex' ? configuredCodexCliCommand() : runtimeInstallationCommand(id))
}

function npmUninstall(prefix: string, names: string[]): SpawnSpec {
  return { cmd: 'npm', args: ['uninstall', '-g', '--prefix', prefix, '--ignore-scripts', ...names], env: { PATH: runtimeNodePath() } }
}

function externalNpmUninstallSpec(executable: string | null, packages: string[]): SpawnSpec | undefined {
  if (!executable) return
  const real = fs.realpathSync(executable)
  const runtimes = path.resolve(DATA_DIR, 'runtimes')
  if (isBundledAgentExecutable(executable) || isBundledAgentExecutable(real) || isInside(runtimes, executable) || isInside(runtimes, real)) return
  const pkg = externalNpmPackage(executable, packages)
  if (pkg) return npmUninstall(pkg.prefix, [pkg.name])
}

function npmAgentUninstallSpec(id: NpmAgentRuntime): SpawnSpec | undefined {
  const packages: string[] = [NPM_RUNTIME_PACKAGES[id]]
  if (id === 'opencode') packages.push(LEGACY_OPENCODE_NPM_PACKAGE)
  const managed = runtimeNpmPrefix(id)
  if (fs.existsSync(managed)) {
    const expected = path.join(fs.realpathSync(DATA_DIR), path.relative(DATA_DIR, managed))
    if (path.relative(expected, fs.realpathSync(managed)) === '') {
      const candidates = id === 'claude' || id === 'codex' ? [...packages, NPM_CONNECTORS[id].name] : packages
      const owned = candidates.filter(pkg => ownsNpmRuntime(managed, pkg))
      if (owned.length) return npmUninstall(managed, owned)
    }
  }
  const executable = selectedNpmCli(id)
  if (!executable || isInside(managed, executable)) return
  const npm = externalNpmUninstallSpec(executable, packages)
  if (npm) return npm
  if (id === 'claude' || id === 'codex') return standaloneCliUninstallSpec(id, executable)
}

function configuredClaudeCliCommand(): string | undefined {
  const configured = process.env.MEW_AGENT_CLAUDE_CLI_CMD || process.env.CLAUDE_CODE_EXECUTABLE
  return applySetting({ cmd: '', args: [], env: { CLAUDE_CODE_EXECUTABLE: configured } }, 'claude').env?.CLAUDE_CODE_EXECUTABLE
}

function claudeSpawnSpec(): SpawnSpec {
  const cmd = findRuntimeExecutable('claude', connectorCommand('claude')) ?? connectorCommand('claude')
  const args = splitArgs(process.env.MEW_AGENT_ARGS ?? process.env.MEW_AGENT_CLAUDE_ARGS)
  // SDK는 값이 없으면 `sdk-ts`를 남기고, Claude Code는 sdk-* 세션을 `--resume` 목록에서 숨긴다.
  // `cli`는 비대화형에서 `sdk-cli`로 바뀌어 역시 숨겨지므로 Mew 자신의 이름을 쓴다(ADR 0241).
  const env: Record<string, string | undefined> = { CLAUDECODE: undefined, PATH: runtimeNodePath(), CLAUDE_CODE_ENTRYPOINT: 'mew' }
  // CLAUDE_CONFIG_DIR을 넘기면 에이전트가 mew 서버 사용자의 자격증명을 보지 않는다(2단계 준비).
  if (process.env.MEW_AGENT_CONFIG_DIR) env.CLAUDE_CONFIG_DIR = process.env.MEW_AGENT_CONFIG_DIR
  // 어댑터가 번들한 CLI는 어댑터 버전 핀에 묶여 모델 목록이 낡는다(새 모델이 안 보인다).
  // 시스템에 설치된 claude가 있으면 그걸 쓰게 해 모델 목록이 사용자의 설치본을 따라가게 한다.
  const executable = process.env.MEW_AGENT_CLAUDE_CLI_CMD || process.env.CLAUDE_CODE_EXECUTABLE || findHostExecutable('claude')
  if (executable) env.CLAUDE_CODE_EXECUTABLE = executable
  return { cmd, args, env }
}

/** 인증·계정 조회도 ACP와 동일한 공식 CLI 엔진/환경을 사용한다. */
export function claudeCliSpec(args: string[], spec = resolvedSpec('claude')!): SpawnSpec {
  const executable = spec.env?.CLAUDE_CODE_EXECUTABLE
  return executable
    ? { cmd: executable, args, env: spec.env }
    : { cmd: spec.cmd, args: ['--cli', ...args], env: spec.env }
}

function antigravitySpawnSpec(): SpawnSpec {
  const launch = antigravityLaunchSpec()
  return {
    cmd: process.env.MEW_AGENT_ANTIGRAVITY_ACP_CMD || launch.cmd,
    args: splitArgs(process.env.MEW_AGENT_ANTIGRAVITY_ACP_ARGS, launch.args),
    env: { PYTHONUNBUFFERED: '1', BROWSER: 'true' },
  }
}

function tmuxShellSpec(): SpawnSpec {
  // 셸 자체는 tmux의 default-shell 계약으로 고른다. 이 spec은 설치 여부 판정에만 쓴다.
  return { cmd: findExecutable(terminalBackend.binary) || terminalBackend.binary, args: [] }
}

/** Codex — 버전 고정된 로컬 어댑터(@agentclientprotocol/codex-acp). */
function codexSpawnSpec(): SpawnSpec {
  const cmd = findRuntimeExecutable('codex', connectorCommand('codex')) ?? connectorCommand('codex')
  // CLI가 출력한 로그인 주소를 사용자에게 표시한다.
  return {
    cmd,
    args: splitArgs(process.env.MEW_AGENT_CODEX_ARGS),
    env: {
      NO_BROWSER: process.env.NO_BROWSER ?? '1',
      CODEX_PATH: hostCodexCliCommand(),
      PATH: runtimeNodePath(),
    },
  }
}

function hermesSpawnSpec(): SpawnSpec {
  const cmd = process.env.MEW_AGENT_HERMES_CMD || 'hermes'
  return { cmd, args: splitArgs(process.env.MEW_AGENT_HERMES_ARGS, ['acp']) }
}

function kimiSpawnSpec(): SpawnSpec {
  const cmd = process.env.MEW_AGENT_KIMI_CMD || 'kimi'
  return { cmd, args: splitArgs(process.env.MEW_AGENT_KIMI_ARGS, ['acp']) }
}

function openclawSpawnSpec(): SpawnSpec {
  const cmd = process.env.MEW_AGENT_OPENCLAW_CMD || 'openclaw'
  return { cmd, args: splitArgs(process.env.MEW_AGENT_OPENCLAW_ARGS, ['acp']) }
}

function opencodeSpawnSpec(): SpawnSpec {
  const cmd = process.env.MEW_AGENT_OPENCODE_CMD || 'opencode'
  return { cmd, args: splitArgs(process.env.MEW_AGENT_OPENCODE_ARGS, ['acp']) }
}

/** Cursor CLI는 기본 실행 파일 이름이 `agent`다. ACP 진입점이 달라지면 env로 덮어쓴다. */
function cursorSpawnSpec(): SpawnSpec {
  const cmd = process.env.MEW_AGENT_CURSOR_CMD || 'agent'
  return {
    cmd,
    args: splitArgs(process.env.MEW_AGENT_CURSOR_ARGS, ['acp']),
    env: { NO_OPEN_BROWSER: process.env.NO_OPEN_BROWSER ?? '1' },
  }
}

const primeCommand = () => process.env.MEW_PRIME_AGENT_EXECUTABLE || 'prime-agent'

function primeSpawnSpec(): SpawnSpec {
  // Prime ACP에는 session/list·load·모델·mode 계약이 없으므로, mew가 공식 CLI의 RPC를 ACP로 번역한다.
  // `MEW_AGENT_PRIME_CMD`는 예전 로컬 ACP 포크 설정이므로 의도적으로 읽지 않는다.
  const command = primeCommand()
  return {
    cmd: process.execPath,
    args: [PRIME_ADAPTER_CMD, ...splitArgs(process.env.MEW_AGENT_PRIME_ARGS)],
    env: { MEW_PRIME_AGENT_EXECUTABLE: command === 'prime-agent' ? findRuntimeExecutable('prime', command) ?? command : command },
  }
}

function nativeUninstall(id: 'antigravity' | 'cursor' | 'prime') {
  const selected = findRuntimeExecutable(id, runtimeInstallationCommand(id))
  const native = nativeAgentUninstallSpec(id, selected)
  return native ?? (id === 'prime' ? externalNpmUninstallSpec(selected, ['prime-agent']) : undefined)
}

export function nativeCliInstallSupported(id: 'cursor' | 'prime', platform = process.platform, arch = process.arch): boolean {
  if (!['linux', 'darwin', 'win32'].includes(platform)) return false
  return arch === 'x64' || (arch === 'arm64' && (platform !== 'win32' || id === 'cursor'))
}

const login = (
  id: string,
  spec: SpawnSpec,
  args: string[],
  name: string,
  description: string,
  browser?: Required<Pick<RuntimeLoginSpec, 'verificationHosts' | 'browserTarget'>> & Pick<RuntimeLoginSpec, 'browserInput'>,
): RuntimeLoginSpec => ({
  id,
  cmd: spec.cmd,
  args,
  env: spec.env,
  name,
  description,
  label: name,
  surface: browser ? 'browser' : 'terminal',
  ...browser,
})

export const RUNTIMES: Record<string, AgentRuntime> = {
  claude: {
    id: 'claude', label: 'Claude Agent', surface: 'acp', spec: claudeSpawnSpec,
    installationCommand: () => connectorCommand('claude'),
    requiredCommand: configuredClaudeCliCommand,
    install: () => npmAgentInstallSpec('claude'),
    uninstall: () => npmAgentUninstallSpec('claude'),
    logout: () => claudeCliSpec(['auth', 'logout']),
    auth: {
      methods: () => {
        const method = (id: string, kind: '--claudeai' | '--console', name: string, description: string) => {
          const spec = claudeCliSpec(['auth', 'login', kind])
          return login(id, { ...spec, env: { ...spec.env, NO_BROWSER: '1' } }, spec.args, name, description, {
            verificationHosts: ['claude.ai', 'claude.com', 'platform.claude.com', 'console.anthropic.com'],
            browserTarget: 'external',
            browserInput: 'authorization-code',
          })
        }
        return [
          method(RUNTIME_LOGIN_METHOD_ID, '--claudeai', 'Claude 계정으로 로그인', '공식 Claude 로그인에서 본인 계정으로 인증합니다.'),
          method(CLAUDE_CONSOLE_LOGIN_METHOD_ID, '--console', 'Anthropic Console로 로그인', 'API 사용량을 결제하는 Console 계정으로 인증합니다.'),
        ]
      },
      replaceMethodIds: ['claude-login', 'claude-ai-login', 'console-login'],
    },
  },
  codex: {
    id: 'codex', label: 'Codex', surface: 'acp', spec: codexSpawnSpec,
    installationCommand: () => connectorCommand('codex'),
    requiredCommand: configuredCodexCliCommand,
    install: () => npmAgentInstallSpec('codex'),
    uninstall: () => npmAgentUninstallSpec('codex'),
    logout: () => ({ cmd: hostCodexCliCommand(), args: ['logout'] }),
    auth: {
      methods: () => {
        const spec = { cmd: hostCodexCliCommand(), args: [], env: codexSpawnSpec().env }
        const verificationHosts = ['auth.openai.com']
        return [
          login(
            RUNTIME_LOGIN_METHOD_ID, spec, ['login', '--device-auth'],
            'ChatGPT 기기 코드로 로그인',
            'ChatGPT에서 기기 코드 로그인을 허용한 뒤 내 브라우저에서 승인합니다.',
            { verificationHosts, browserTarget: 'external' },
          ),
        ]
      },
      replaceMethodIds: ['chat-gpt-device-code'],
    },
  },
  hermes: {
    id: 'hermes', label: 'Hermes', surface: 'acp', spec: hermesSpawnSpec,
    install: () => ({ cmd: process.execPath, args: [path.join(here, 'installHermes.ts')] }),
    uninstall: () => hermesToolAction('uninstall', findRuntimeExecutable('hermes', runtimeInstallationCommand('hermes')), findRuntimeExecutable('hermes', 'uv')),
    auth: {
      methods: () => [login(RUNTIME_LOGIN_METHOD_ID, hermesSpawnSpec(), ['acp', '--setup'], 'Hermes 로그인/설정', '사용할 모델과 계정을 선택하세요.')],
      replaceMethodIds: ['hermes-setup'],
    },
  },
  kimi: {
    id: 'kimi', label: 'Kimi Code', surface: 'acp', spec: kimiSpawnSpec,
    install: () => npmAgentInstallSpec('kimi'),
    uninstall: () => npmAgentUninstallSpec('kimi'),
    auth: {
      methods: () => [
        login(
          RUNTIME_LOGIN_METHOD_ID,
          kimiSpawnSpec(),
          ['login', '--region', 'mainland-cn'],
          'Kimi Code 로그인 (.com)',
          '내 브라우저에서 Kimi.com 기기 코드 로그인을 완료합니다.',
          { verificationHosts: ['auth.kimi.com', 'kimi.com', 'www.kimi.com'], browserTarget: 'external' },
        ),
        login(
          KIMI_GLOBAL_LOGIN_METHOD_ID,
          kimiSpawnSpec(),
          ['login', '--region', 'global'],
          'Kimi Code 로그인 (.ai)',
          '내 브라우저에서 Kimi.ai 글로벌 기기 코드 로그인을 완료합니다.',
          { verificationHosts: ['auth.kimi.ai', 'kimi.ai', 'www.kimi.ai'], browserTarget: 'external' },
        ),
      ],
      replaceMethodIds: ['login'],
    },
  },
  antigravity: {
    id: 'antigravity', label: 'Antigravity', surface: 'acp', spec: antigravitySpawnSpec,
    install: antigravityInstallSupported() ? () => ({ cmd: process.execPath, args: [path.join(here, 'installAntigravityAcp.ts')] }) : undefined,
    uninstall: () => nativeUninstall('antigravity'),
    auth: { methods: () => [] },
  },
  tmux: {
    id: 'tmux', label: 'tmux 터미널', surface: 'terminal', terminal: tmuxShellSpec, terminalLaunch: 'shell',
    installationCommand: () => terminalBackend.binary,
    auth: { methods: () => [] },
  },
  openclaw: {
    id: 'openclaw', label: 'OpenClaw', surface: 'acp', spec: openclawSpawnSpec,
    install: () => npmAgentInstallSpec('openclaw'),
    uninstall: () => npmAgentUninstallSpec('openclaw'),
    auth: {
      methods: () => [login(RUNTIME_LOGIN_METHOD_ID, openclawSpawnSpec(), ['onboard', '--tui'], 'OpenClaw 로그인/설정', '공급자 인증과 게이트웨이를 대화형으로 설정합니다.')],
    },
  },
  opencode: {
    id: 'opencode', label: 'OpenCode', surface: 'acp', spec: opencodeSpawnSpec,
    install: () => npmAgentInstallSpec('opencode'),
    uninstall: () => npmAgentUninstallSpec('opencode'),
    logout: () => resolveRuntimeSpawnSpec('opencode', { cmd: 'opencode', args: ['auth', 'logout'] }),
    auth: {
      methods: () => [login(RUNTIME_LOGIN_METHOD_ID, opencodeSpawnSpec(), ['auth', 'login'], 'OpenCode 로그인', '사용할 서비스를 선택해 로그인하세요.')],
    },
  },
  cursor: {
    id: 'cursor', label: 'Cursor CLI', surface: 'acp', spec: cursorSpawnSpec,
    install: nativeCliInstallSupported('cursor') ? cursorInstallSpec : undefined,
    uninstall: () => nativeUninstall('cursor'),
    auth: {
      methods: () => [login(
        RUNTIME_LOGIN_METHOD_ID,
        cursorSpawnSpec(),
        ['login'],
        'Cursor CLI 로그인',
        '내 브라우저에서 Cursor 계정으로 로그인합니다.',
        { verificationHosts: ['cursor.com', 'www.cursor.com'], browserTarget: 'external' },
      )],
      replaceMethodIds: ['cursor_login'],
    },
  },
  prime: {
    id: 'prime', label: 'Prime Agent', surface: 'acp', spec: primeSpawnSpec,
    installationCommand: primeCommand,
    install: nativeCliInstallSupported('prime') ? primeInstallSpec : undefined,
    uninstall: () => nativeUninstall('prime'),
    auth: {
      // /login은 Prime Agent TUI의 슬래시 명령이다 — 터미널 팝업에서 대화형으로 공급자를 고른다.
      methods: () => [login(RUNTIME_LOGIN_METHOD_ID, { cmd: primeCommand(), args: [] }, [], 'Prime Agent 로그인/설정', '터미널에서 /login을 입력하세요. 설정을 마치면 터미널을 닫으세요.')],
      replaceMethodIds: ['login'],
    },
  },
}

export const DEFAULT_RUNTIME = 'claude'

export function isRuntime(id: string): boolean {
  return Object.hasOwn(RUNTIMES, id)
}

export function isAcpRuntime(id: string): boolean {
  return typeof RUNTIMES[id]?.spec === 'function'
}

export function acpRuntimeList(): { id: string; label: string }[] {
  return Object.values(RUNTIMES).filter((runtime) => runtime.spec).map(({ id, label }) => ({ id, label }))
}

export function acpSurfaceRuntimeList(): { id: string; label: string }[] {
  return Object.values(RUNTIMES).filter((runtime) => runtime.surface === 'acp').map(({ id, label }) => ({ id, label }))
}

/**
 * 저장된 런타임 설정(agentSettings.ts)을 등록표 spec에 얹는다. 모든 spawn 경로(창·예약 작업·
 * 설치 판정)가 spec() 값을 쓰므로, 설정 화면에서 바꾼 실행 파일·env가 다음 세션부터 곧바로 적용된다.
 * 파일을 못 읽어도 등록표 기본값으로 에이전트는 띄울 수 있어야 하므로 실패는 조용히 무시한다.
 */
function applySetting(base: SpawnSpec, runtime: string): SpawnSpec {
  try {
    const setting = readAgentSetting(runtime)
    if (!setting) return base
    // Saved cmd/extraArgs belonged to the agy TUI. Only explicit ACP env overrides select this server.
    if (runtime === 'antigravity') return { ...base, env: { ...base.env, ...setting.env } }
    // 0117 때 저장한 Claude cmd는 공식 CLI 경로다. ACP 어댑터 명령으로 재해석하지 않는다.
    // TUI 전용 추가 인자는 보존만 하며 ACP에는 넘기지 않는다(0142). 모델/권한은 ACP 설정으로 선택한다.
    if (runtime === 'claude') return {
      ...base,
      env: { ...base.env, ...setting.env, ...(setting.cmd ? { CLAUDE_CODE_EXECUTABLE: setting.cmd } : {}), CLAUDECODE: undefined },
    }
    return {
      // Prime의 cmd override는 폐기된 로컬 ACP 포크 경로다. Prime은 항상 Mew 어댑터 → 공식 CLI를 탄다.
      cmd: runtime === 'prime' ? base.cmd : setting.cmd ?? base.cmd,
      args: [...base.args, ...(setting.extraArgs ?? [])],
      env: { ...base.env, ...setting.env },
    }
  } catch {
    return base
  }
}

/** ACP 등록표 기본값 + 저장된 사용자 설정. terminal 표면의 별도 ACP는 예약 작업용 고정 계약이다. */
export function resolvedSpec(id: string): SpawnSpec | null {
  const entry = RUNTIMES[id]
  if (!entry?.spec) return null
  // terminal 표면의 실행 파일 설정은 공식 CLI에 적용한다. Claude 예약 작업의 ACP 어댑터는 고정한다.
  return entry.surface === 'terminal' ? entry.spec() : resolveRuntimeSpawnSpec(id, applySetting(entry.spec(), id))
}

export function resolvedTerminalSpec(id: string): SpawnSpec | null {
  const entry = RUNTIMES[id]
  if (entry?.surface !== 'terminal' || !entry.terminal) return null
  return applySetting(entry.terminal(), id)
}

/** Resolve only the executable whose presence defines installation, retaining saved command rules. */
export function runtimeInstallationCommand(id: string, { useSavedSettings = true } = {}): string {
  const entry = RUNTIMES[id]
  if (!entry) return ''
  const command = entry.installationCommand?.() ?? (entry.surface === 'terminal' ? entry.terminal?.() : entry.spec?.())?.cmd
  if (command === undefined) return ''
  return useSavedSettings ? applySetting({ cmd: command, args: [] }, id).cmd : command
}

/** Can a fresh install create the missing executable selected by settings or host environment? */
export function runtimeInstallerProvides(id: string, command: string, component: 'primary' | 'required' = 'primary'): boolean {
  if (isNpmAgentRuntime(id)) return npmRuntimeInstallerProvides(id, command, component)
  let installed: string[]
  switch (id) {
    case 'antigravity':
      return runtimeExecutableCandidates(id, command).some(candidate => path.isAbsolute(candidate) && isInside(antigravityRootDir(), candidate))
    case 'hermes':
      installed = hermesInstalledCommands
      break
    case 'cursor': {
      const [directory] = cursorInstallDirectories()
      const extensions = process.platform === 'win32' ? ['.cmd', '.exe', '.ps1'] : ['']
      installed = ['agent', 'cursor-agent'].flatMap(name => extensions.map(extension => path.join(directory, name + extension)))
      break
    }
    case 'prime': {
      const prefix = primeInstallPrefix()
      const windows = process.platform === 'win32'
      installed = [path.join(prefix, 'bin', windows ? 'prime-agent.cmd' : 'prime-agent'),
        path.join(prefix, 'share', 'prime-agent', windows ? 'prime-agent.exe' : 'prime-agent')]
      break
    }
    default:
      return true
  }
  return runtimeExecutableCandidates(id, command).some(candidate => installed.some(file => path.relative(candidate, file) === ''))
}

/** 요청값으로 명령을 만들지 않는다. 등록표에 박힌 로그인 spec만 돌려준다. */
export function runtimeLoginSpec(runtime: string, methodId = RUNTIME_LOGIN_METHOD_ID): RuntimeLoginSpec {
  const entry = RUNTIMES[runtime]
  if (!entry) throw new Error('지원하지 않는 에이전트 런타임입니다')
  const method = entry.auth.methods().find((item) => item.id === methodId)
  if (!method) throw new Error('지원하지 않는 런타임 로그인 방법입니다')
  return resolveRuntimeSpawnSpec(runtime, method)
}

export function isRuntimeLoginMethod(runtime: string, methodId: string): boolean {
  return RUNTIMES[runtime]?.auth.methods().some((item) => item.id === methodId) ?? false
}

function defaultSkillPrompt(skills: RuntimeSkill[]): string {
  const lines = skills.map((skill) => {
    const desc = skill.description ? ` — ${skill.description}` : ''
    return `- ${skill.name}${desc}\n  SKILL.md: ${skill.path}`
  })
  return [
    'Use the following local skill instructions for this request.',
    'For each selected skill, read its SKILL.md before acting and follow that workflow. These skills apply regardless of the agent runtime.',
    ...lines,
  ].join('\n')
}

export function composeRuntimePrompt(runtime: string, text: string, skills: RuntimeSkill[] = []): string {
  if (skills.length === 0) return text
  const makeSkillPrompt = RUNTIMES[runtime]?.skillPrompt ?? defaultSkillPrompt
  const names = encodeURIComponent(JSON.stringify([...new Set(skills.map(skill => skill.name))]))
  const hint = makeSkillPrompt(skills)
  return `<mew-selected-skills version="1" names="${names}" length="${hint.length}">\n${hint}\n</mew-selected-skills>\n\nUser request:\n${text}`
}

export function refreshSelectedRuntimePrompt(runtime: string, prompt: string, currentSkills: RuntimeSkill[]): string {
  const selected = selectedRuntimePrompt(prompt)
  if (!selected) return prompt
  const wanted = new Set(selected.names)
  return composeRuntimePrompt(runtime, selected.text, currentSkills.filter(skill => wanted.has(skill.name)))
}
