import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-runtime-status-'))
process.env.MEW_DATA_DIR = temporary
const { installRuntime, runtimeStatusesAsync } = await import('./agentRuntimeInstall.ts')
const { RUNTIMES, runtimeInstallationCommand, runtimeInstallerProvides, runtimeNpmBin } = await import('./agentRuntimes.ts')
const { antigravityCommand } = await import('./antigravityAcp.ts')
const { cursorInstallDirectories } = await import('./cursorCliInstall.ts')
const { hermesInstalledCommands } = await import('./hermesTool.ts')
const { primeInstallPrefix } = await import('./primeCliInstall.ts')
const { writeAgentSetting, deleteAgentSetting } = await import('./agentSettings.ts')
after(() => fs.rmSync(temporary, { recursive: true, force: true }))

test('an invalid saved path for an already-installed runtime points to settings instead of reinstalling', async t => {
  const original = RUNTIMES.kimi.installationCommand
  RUNTIMES.kimi.installationCommand = () => process.execPath
  t.after(() => {
    RUNTIMES.kimi.installationCommand = original
    deleteAgentSetting('kimi')
  })
  writeAgentSetting('kimi', { cmd: path.join(temporary, 'missing-kimi') })
  const status = async () => (await runtimeStatusesAsync()).find(row => row.id === 'kimi')!
  assert.equal((await status()).installed, false)
  assert.equal((await status()).installable, false)
  assert.equal((await status()).installBlocker, 'configured-command')
  await assert.rejects(installRuntime('kimi'), /경로를 수정하거나 비워 주세요/)
  deleteAgentSetting('kimi')
  assert.equal((await status()).installed, true)
  assert.equal((await status()).installBlocker, undefined)
})

test('Codex with a connector can install its default host CLI and reports a missing configured CLI', async t => {
  const original = RUNTIMES.codex.installationCommand
  const originalCli = process.env.MEW_AGENT_CODEX_CLI_CMD
  RUNTIMES.codex.installationCommand = () => process.execPath
  t.after(() => {
    RUNTIMES.codex.installationCommand = original
    if (originalCli === undefined) delete process.env.MEW_AGENT_CODEX_CLI_CMD
    else process.env.MEW_AGENT_CODEX_CLI_CMD = originalCli
  })
  const status = async () => (await runtimeStatusesAsync()).find(row => row.id === 'codex')!
  process.env.MEW_AGENT_CODEX_CLI_CMD = path.join(temporary, 'missing-codex')
  assert.equal((await status()).connectorInstalled, true)
  assert.equal((await status()).installed, false)
  assert.equal((await status()).installable, false)
  assert.equal((await status()).installBlocker, 'configured-command')
  process.env.MEW_AGENT_CODEX_CLI_CMD = path.join(runtimeNpmBin('codex'), process.platform === 'win32' ? 'codex.cmd' : 'codex')
  assert.equal((await status()).installed, false)
  assert.equal((await status()).installable, true)
  process.env.MEW_AGENT_CODEX_CLI_CMD = process.execPath
  assert.equal((await status()).installed, true)
})

test('Claude flags a missing saved engine even with a usable connector', async t => {
  const original = RUNTIMES.claude.installationCommand
  RUNTIMES.claude.installationCommand = () => process.execPath
  t.after(() => {
    RUNTIMES.claude.installationCommand = original
    deleteAgentSetting('claude')
  })
  writeAgentSetting('claude', { cmd: path.join(temporary, 'missing-claude-engine') })
  const status = async () => (await runtimeStatusesAsync()).find(row => row.id === 'claude')!
  const missing = await status()
  assert.equal(missing.connectorInstalled, true)
  assert.equal(missing.cliInstalled, false)
  assert.equal(missing.installBlocker, 'configured-command')
  writeAgentSetting('claude', { cmd: process.execPath })
  assert.equal((await status()).installed, true)
})

test('a missing custom command blocks a first install before any provider installer starts', async t => {
  const missing = path.join(temporary, 'custom', 'missing')
  const overrides = {
    MEW_AGENT_ANTIGRAVITY_ACP_CMD: missing,
    MEW_AGENT_CMD: missing,
    MEW_AGENT_CODEX_CMD: missing,
    MEW_AGENT_HERMES_CMD: missing,
    MEW_AGENT_KIMI_CMD: missing,
    MEW_AGENT_OPENCLAW_CMD: missing,
    MEW_AGENT_OPENCODE_CMD: missing,
    MEW_AGENT_CURSOR_CMD: missing,
    MEW_PRIME_AGENT_EXECUTABLE: missing,
  }
  for (const [key, value] of Object.entries(overrides)) {
    const previous = process.env[key]
    process.env[key] = value
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous })
  }
  const statuses = await runtimeStatusesAsync()
  for (const runtime of Object.values(RUNTIMES).filter(item => item.surface === 'acp' && item.install)) {
    const row = statuses.find(status => status.id === runtime.id)!
    assert.equal(row.installed, false, runtime.id)
    assert.equal(row.installBlocker, 'configured-command', runtime.id)
    assert.equal(row.installable, false, runtime.id)
    const original = runtime.install
    const install = t.mock.fn(() => { throw new Error('unexpected installer') })
    runtime.install = install
    t.after(() => { runtime.install = original })
    await assert.rejects(installRuntime(runtime.id), /경로/)
    assert.equal(install.mock.callCount(), 0)
  }
})

test('explicit provider install destinations remain installable when absent', () => {
  const windows = process.platform === 'win32'
  const npmBin = (id: 'kimi' | 'openclaw' | 'opencode' | 'codex') => path.join(runtimeNpmBin(id), id + (windows ? '.cmd' : ''))
  const defaults = [
    ['hermes', hermesInstalledCommands[0]], ['hermes', hermesInstalledCommands[1]], ['hermes', 'hermes'],
    ['cursor', path.join(cursorInstallDirectories()[0], windows ? 'agent.cmd' : 'agent')], ['cursor', 'cursor-agent'],
    ['prime', path.join(primeInstallPrefix(), 'bin', windows ? 'prime-agent.cmd' : 'prime-agent')],
    ['prime', path.join(primeInstallPrefix(), 'share', 'prime-agent', windows ? 'prime-agent.exe' : 'prime-agent')],
    ['antigravity', antigravityCommand()], ['kimi', npmBin('kimi')], ['openclaw', npmBin('openclaw')], ['opencode', npmBin('opencode')],
  ]
  for (const [id, command] of defaults) assert.equal(runtimeInstallerProvides(id, command), true, command)
  assert.equal(runtimeInstallerProvides('codex', npmBin('codex'), 'required'), true)
  assert.equal(runtimeInstallerProvides('claude', 'no-such-claude', 'required'), false)
})

test('runtime status reads share async PATH probes and never construct launch-only host CLI settings', async t => {
  const previousPath = process.env.PATH
  process.env.PATH = '/fixture/bin:/fixture/windows mount'
  const probes: string[] = []
  let release!: () => void, scanning!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const started = new Promise<void>(resolve => { scanning = resolve })
  const sync = t.mock.method(fs, 'accessSync', () => { throw new Error('synchronous executable probe forbidden') })
  t.mock.method(fs.promises, 'stat', async () => ({ isFile: () => true }))
  t.mock.method(fs.promises, 'access', async (file: fs.PathLike) => {
    probes.push(String(file))
    if (String(file) === '/fixture/bin/hermes') { scanning(); await gate; return }
    if (/claude-agent-acp|codex-acp/.test(String(file))) return
    throw new Error('fixture executable missing')
  })
  try {
    const first = runtimeStatusesAsync(), second = runtimeStatusesAsync()
    await started
    await new Promise<void>(resolve => setImmediate(resolve))
    assert.equal(probes.filter(file => file === '/fixture/bin/hermes').length, 1, 'concurrent calls share each executable lookup')
    release()
    const [a, b] = await Promise.all([first, second])
    assert.deepEqual(a, b)
    assert.deepEqual(a.map(row => row.id), Object.keys(RUNTIMES))
    assert.equal(a.find(row => row.id === 'hermes')?.installed, true)
    assert.equal(a.find(row => row.id === 'cursor')?.installed, false)
    assert.equal(a.find(row => row.id === 'prime')?.installed, false, 'Prime installation checks its real CLI, not the Node adapter')
    assert.equal(sync.mock.callCount(), 0, 'presence reads do not resolve launch-only host binaries synchronously')
  } finally {
    release()
    if (previousPath === undefined) delete process.env.PATH
    else process.env.PATH = previousPath
  }
})

test('changed runtime command settings do not join an obsolete status scan or reuse completed presence results', async t => {
  const oldCommand = path.join(temporary, 'old-hermes'), newCommand = path.join(temporary, 'new-hermes')
  let release!: () => void, scanning!: () => void, newProbes = 0
  const gate = new Promise<void>(resolve => { release = resolve })
  const started = new Promise<void>(resolve => { scanning = resolve })
  t.mock.method(fs.promises, 'stat', async () => ({ isFile: () => true }))
  t.mock.method(fs.promises, 'access', async (file: fs.PathLike) => {
    if (file === oldCommand) { scanning(); await gate; throw new Error('old executable removed') }
    if (file === newCommand) { newProbes++; return }
    throw new Error('fixture executable missing')
  })
  try {
    writeAgentSetting('hermes', { cmd: oldCommand })
    const old = runtimeStatusesAsync()
    await started
    writeAgentSetting('hermes', { cmd: newCommand })
    assert.equal(runtimeInstallationCommand('hermes'), newCommand)
    assert.equal((await runtimeStatusesAsync()).find(row => row.id === 'hermes')?.installed, true)
    release()
    assert.equal((await old).find(row => row.id === 'hermes')?.installed, false)
    assert.equal((await runtimeStatusesAsync()).find(row => row.id === 'hermes')?.installed, true)
    assert.equal(newProbes, 2, 'completed presence reads remain fresh for externally installed or removed tools')
  } finally { release(); deleteAgentSetting('hermes') }
})
