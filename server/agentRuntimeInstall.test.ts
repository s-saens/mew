import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after, mock } from 'node:test'
import { terminalBackend } from '../packages/tmux-term/src/server/backends/index.ts'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-runtime-registry-'))
mock.method(os, 'homedir', () => home)
process.env.MEW_DATA_DIR = path.join(home, 'data')
process.env.XDG_CONFIG_HOME = path.join(home, 'config')
await import('./config.ts')
// Exercise registry defaults independently of the server user's CLI paths and saved settings.
for (const key of Object.keys(process.env)) {
  if (key.startsWith('MEW_AGENT_') || ['MEW_PRIME_AGENT_EXECUTABLE', 'CODEX_PATH', 'CLAUDE_CODE_EXECUTABLE',
    'npm_config_prefix', 'NPM_CONFIG_PREFIX', 'PRIME_AGENT_RUST_PREFIX', 'UV_INSTALL_DIR', 'UV_TOOL_BIN_DIR',
    'XDG_DATA_HOME', 'XDG_BIN_HOME', 'MEW_MULTIPLEXER'].includes(key)) delete process.env[key]
}
process.env.PATH = path.join(home, 'bin')
process.env.APPDATA = path.join(home, 'roaming')
process.env.LOCALAPPDATA = path.join(home, 'local')
const { installRuntime, runtimeStatuses, RuntimeInstallError } = await import('./agentRuntimeInstall.ts')
const { CLAUDE_CONSOLE_LOGIN_METHOD_ID, CODEX_BROWSER_LOGIN_METHOD_ID, KIMI_GLOBAL_LOGIN_METHOD_ID, RUNTIMES, RUNTIME_LOGIN_METHOD_ID, nativeCliInstallSupported, resolvedTerminalSpec, runtimeLoginSpec } = await import('./agentRuntimes.ts')
after(() => { mock.restoreAll(); fs.rmSync(home, { recursive: true, force: true }) })

test('런타임 상태는 서버 등록표 전체를 설치 여부와 함께 내려준다', () => {
  const statuses = runtimeStatuses()
  assert.deepEqual(statuses.map((item) => item.id), Object.keys(RUNTIMES))
  assert.ok(statuses.every((item) => typeof item.installed === 'boolean'))
  assert.deepEqual(statuses.filter(item => item.installable).map(item => item.id), Object.values(RUNTIMES).filter(runtime => runtime.install).map(runtime => runtime.id))
  assert.equal(statuses.find((item) => item.id === 'tmux')?.installable, false)
})

test('등록표에 없는 id로는 설치 명령을 만들 수 없다', async () => {
  await assert.rejects(installRuntime('../anything'), RuntimeInstallError)
})

test('등록된 런타임은 표면별로 공식 CLI 또는 고정 ACP 인증 명령을 가진다', () => {
  const keys = [
    'MEW_AGENT_ARGS', 'MEW_AGENT_CLAUDE_ARGS', 'MEW_AGENT_CODEX_ARGS', 'MEW_AGENT_HERMES_ARGS',
    'MEW_AGENT_CODEX_CLI_CMD', 'CODEX_PATH',
    'MEW_AGENT_KIMI_ARGS', 'MEW_AGENT_ANTIGRAVITY_ARGS', 'MEW_AGENT_OPENCLAW_ARGS',
    'MEW_AGENT_OPENCODE_ARGS', 'MEW_AGENT_CURSOR_ARGS', 'MEW_AGENT_PRIME_ARGS', 'NO_BROWSER', 'NO_OPEN_BROWSER',
  ]
  const saved = new Map(keys.map((key) => [key, process.env[key]]))
  for (const key of keys) delete process.env[key]
  try {
    assert.equal(RUNTIME_LOGIN_METHOD_ID, 'mew-runtime-login')
    assert.deepEqual(Object.keys(RUNTIMES), [
      'claude', 'codex', 'hermes', 'kimi', 'antigravity', 'tmux', 'openclaw', 'opencode', 'cursor', 'prime',
    ])
    assert.equal(RUNTIMES.claude.surface, 'acp')
    assert.equal(resolvedTerminalSpec('claude'), null)
    assert.equal(runtimeLoginSpec('claude').surface, 'browser')
    assert.deepEqual(runtimeLoginSpec('claude').args.slice(-3), ['auth', 'login', '--claudeai'])
    assert.deepEqual(runtimeLoginSpec('claude', CLAUDE_CONSOLE_LOGIN_METHOD_ID).args.slice(-3), ['auth', 'login', '--console'])
    assert.equal(RUNTIMES.antigravity.surface, 'acp')
    assert.equal(resolvedTerminalSpec('antigravity'), null)
    if (RUNTIMES.antigravity.install) assert.equal(path.basename(RUNTIMES.antigravity.install().args[0]), 'installAntigravityAcp.ts')
    assert.equal(RUNTIMES.tmux.surface, 'terminal')
    assert.equal(RUNTIMES.tmux.terminalLaunch, 'shell')
    assert.equal(path.basename(resolvedTerminalSpec('tmux')?.cmd ?? ''), path.basename(terminalBackend.binary))
    assert.deepEqual(runtimeLoginSpec('codex').args, ['login', '--device-auth'])
    assert.deepEqual(runtimeLoginSpec('codex', CODEX_BROWSER_LOGIN_METHOD_ID).args, ['login'])
    const codexCli = RUNTIMES.codex.spec?.().env?.CODEX_PATH
    assert.ok(codexCli && path.isAbsolute(codexCli))
    assert.equal(codexCli.includes('/mew/node_modules/'), false)
    assert.equal(runtimeLoginSpec('codex').cmd, codexCli)
    assert.equal(runtimeLoginSpec('codex', CODEX_BROWSER_LOGIN_METHOD_ID).cmd, codexCli)
    assert.equal(RUNTIMES.codex.logout?.().cmd, codexCli)
    assert.equal(runtimeLoginSpec('codex').surface, 'browser')
    assert.deepEqual(runtimeLoginSpec('codex').verificationHosts, ['auth.openai.com'])
    assert.deepEqual(runtimeLoginSpec('hermes').args, ['acp', '--setup'])
    assert.deepEqual(runtimeLoginSpec('openclaw').args, ['onboard', '--tui'])
    assert.deepEqual(runtimeLoginSpec('opencode').args, ['auth', 'login'])
    assert.deepEqual(runtimeLoginSpec('cursor').args, ['login'])
    assert.equal(runtimeLoginSpec('cursor').surface, 'browser')
    assert.equal(runtimeLoginSpec('hermes').surface, 'terminal')
    assert.equal(RUNTIMES.cursor.spec?.().env?.NO_OPEN_BROWSER, '1')
    // Prime Agent — 공식 인스톨러 + Mew 소유 RPC→ACP 어댑터
    const primeInstall = RUNTIMES.prime.install?.()
    if (nativeCliInstallSupported('prime')) {
      assert.ok(primeInstall?.args.some(arg => /prime-agent\/install\.(sh|ps1)/.test(arg)), '공식 인스톨러 URL을 쓴다')
    } else assert.equal(primeInstall, undefined)
    assert.equal(RUNTIMES.prime.spec?.().cmd, process.execPath)
    assert.equal(path.basename(RUNTIMES.prime.spec?.().args[0] ?? ''), 'primeAdapter.ts')
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test('Kimi device login explicitly requests the region whose links the selected method accepts', () => {
  for (const [method, region, host, otherHost] of [
    [RUNTIME_LOGIN_METHOD_ID, 'mainland-cn', 'www.kimi.com', 'www.kimi.ai'],
    [KIMI_GLOBAL_LOGIN_METHOD_ID, 'global', 'www.kimi.ai', 'www.kimi.com'],
  ]) {
    const spec = runtimeLoginSpec('kimi', method)
    assert.deepEqual(spec.args, ['login', '--region', region])
    assert.equal(spec.surface, 'browser')
    assert.equal(spec.verificationHosts?.includes(host), true)
    assert.equal(spec.verificationHosts?.includes(otherHost), false)
  }
})

test('Codex ACP 엔진과 인증은 같은 호스트 CLI override를 쓴다', () => {
  const previous = process.env.MEW_AGENT_CODEX_CLI_CMD
  process.env.MEW_AGENT_CODEX_CLI_CMD = '/opt/codex/bin/codex'
  try {
    assert.equal(RUNTIMES.codex.spec?.().env?.CODEX_PATH, '/opt/codex/bin/codex')
    assert.equal(runtimeLoginSpec('codex').cmd, '/opt/codex/bin/codex')
    assert.equal(runtimeLoginSpec('codex', CODEX_BROWSER_LOGIN_METHOD_ID).cmd, '/opt/codex/bin/codex')
    assert.equal(RUNTIMES.codex.logout?.().cmd, '/opt/codex/bin/codex')
  } finally {
    if (previous === undefined) delete process.env.MEW_AGENT_CODEX_CLI_CMD
    else process.env.MEW_AGENT_CODEX_CLI_CMD = previous
  }
})

test('Codex 호스트 탐색은 Mew node_modules의 번들 CLI로 후퇴하지 않는다', () => {
  const previous = {
    PATH: process.env.PATH,
    cli: process.env.MEW_AGENT_CODEX_CLI_CMD,
    codexPath: process.env.CODEX_PATH,
  }
  process.env.PATH = path.resolve(import.meta.dirname, '../node_modules/.bin')
  delete process.env.MEW_AGENT_CODEX_CLI_CMD
  delete process.env.CODEX_PATH
  try {
    assert.equal(RUNTIMES.codex.spec?.().env?.CODEX_PATH, path.join(os.homedir(), '.local/bin/codex'))
  } finally {
    if (previous.PATH === undefined) delete process.env.PATH
    else process.env.PATH = previous.PATH
    if (previous.cli === undefined) delete process.env.MEW_AGENT_CODEX_CLI_CMD
    else process.env.MEW_AGENT_CODEX_CLI_CMD = previous.cli
    if (previous.codexPath === undefined) delete process.env.CODEX_PATH
    else process.env.CODEX_PATH = previous.codexPath
  }
})

test('ACP 런타임 인증 방법 id는 각각 고유하고 browser 표면은 host allowlist를 가진다', () => {
  for (const runtime of Object.values(RUNTIMES)) {
    const methods = runtime.auth.methods()
    if (runtime.surface === 'terminal' || runtime.id === 'antigravity') {
      assert.deepEqual(methods, [])
      continue
    }
    assert.ok(methods.length > 0, `${runtime.id}: 인증 방법 없음`)
    assert.equal(new Set(methods.map((method) => method.id)).size, methods.length, `${runtime.id}: 인증 method id 중복`)
    for (const method of methods) {
      assert.ok(method.cmd)
      assert.ok(method.label)
      if (method.surface === 'browser') assert.ok(method.verificationHosts && method.verificationHosts.length > 0)
      else assert.equal(method.verificationHosts, undefined)
    }
  }
})

test('browser sign-in declares the default browser and any host fallback per method', () => {
  const browserMethods = Object.values(RUNTIMES).flatMap((runtime) => runtime.auth.methods()
    .filter((method) => method.surface === 'browser')
    .map(({ id, browserTarget, serverBrowser, browserInput }) => [runtime.id, id, browserTarget, serverBrowser, browserInput]))
  assert.deepEqual(browserMethods, [
    ['claude', RUNTIME_LOGIN_METHOD_ID, 'external', true, 'authorization-code'],
    ['claude', CLAUDE_CONSOLE_LOGIN_METHOD_ID, 'external', true, 'authorization-code'],
    ['codex', RUNTIME_LOGIN_METHOD_ID, 'external', false, undefined],
    ['codex', CODEX_BROWSER_LOGIN_METHOD_ID, 'host', true, undefined],
    ['kimi', RUNTIME_LOGIN_METHOD_ID, 'external', false, undefined],
    ['kimi', KIMI_GLOBAL_LOGIN_METHOD_ID, 'external', false, undefined],
    ['cursor', RUNTIME_LOGIN_METHOD_ID, 'external', false, undefined],
  ])
})
