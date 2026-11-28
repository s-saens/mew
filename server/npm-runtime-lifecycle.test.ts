import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import test, { after, type TestContext } from 'node:test'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-npm-lifecycle-'))
process.env.MEW_DATA_DIR = path.join(root, 'data')
const { RUNTIMES, findExecutable, resolvedSpec, runtimeNpmBin, runtimeNpmPrefix } = await import('./agentRuntimes.ts')
const { ownsNpmRuntime, runtimeNpmPackageRoot } = await import('./npmRuntimeOwnership.ts')
const { connectorInstallSteps, installNpmAgentRuntime } = await import('./installNpmAgentRuntime.ts')
const { installRuntime, uninstallRuntime } = await import('./agentRuntimeInstall.ts')
const { execHostFile } = await import('./platform/process.ts')
const { openClawInstallSpec } = await import('./installOpenClaw.ts')
const { writeAgentSetting } = await import('./agentSettings.ts')
const { AGENT_ACCOUNT_ENV, runWithAgentAccount } = await import('./agent-account-settings.ts')
after(() => fs.rmSync(root, { recursive: true, force: true }))

function setEnv(t: TestContext, name: string, value: string) {
  const previous = process.env[name]
  process.env[name] = value
  t.after(() => {
    if (previous === undefined) delete process.env[name]
    else process.env[name] = previous
  })
}

function installFixture(prefix: string, name: string, alias: string, platform = process.platform) {
  const directory = path.join(runtimeNpmPackageRoot(prefix, platform), name)
  const entry = 'bin/cli.js'
  const target = path.join(directory, entry)
  const bin = platform === 'win32' ? prefix : path.join(prefix, 'bin')
  const launcher = path.join(bin, alias + (platform === 'win32' ? '.cmd' : ''))
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.mkdirSync(bin, { recursive: true })
  fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name, version: '1.0.0', bin: { [alias]: entry } }))
  fs.writeFileSync(target, '#!/usr/bin/env node\n', { mode: 0o755 })
  if (platform === 'win32') {
    const relative = path.relative(prefix, target).replaceAll('/', '\\')
    fs.writeFileSync(launcher, `@"%dp0%\\${relative}" %*\r\n`, { mode: 0o755 })
  } else fs.symlinkSync(target, launcher)
  return { directory, launcher, target }
}

test('Codex removes its private CLI and connector before a selected global npm CLI', { skip: process.platform === 'win32' }, async t => {
  const managed = runtimeNpmPrefix('codex')
  const cli = installFixture(managed, '@openai/codex', 'codex')
  const connector = installFixture(managed, '@agentclientprotocol/codex-acp', 'codex-acp')
  const external = path.join(root, 'alternate npm prefix')
  const globalCli = installFixture(external, '@openai/codex', 'codex')
  setEnv(t, 'MEW_AGENT_CODEX_CLI_CMD', globalCli.launcher)
  const account = path.join(root, 'provider-account')
  fs.writeFileSync(account, 'preserve')

  const remove = async (prefix: string, packages: string[]) => {
    const spec = await RUNTIMES.codex.uninstall!()
    assert.ok(spec)
    assert.deepEqual(spec.args, ['uninstall', '-g', '--prefix', prefix, '--ignore-scripts', ...packages])
    await execHostFile(spec.cmd, spec.args, {
      env: { ...process.env, ...spec.env, npm_config_cache: path.join(root, 'npm-cache'), npm_config_offline: 'true' },
    })
  }
  await remove(managed, ['@openai/codex', '@agentclientprotocol/codex-acp'])
  assert.equal(fs.existsSync(cli.directory) || fs.existsSync(connector.directory), false)
  assert.equal(fs.existsSync(cli.launcher) || fs.existsSync(connector.launcher), false)
  assert.equal(fs.existsSync(globalCli.target), true)
  await remove(external, ['@openai/codex'])
  assert.equal(fs.existsSync(globalCli.launcher) || fs.existsSync(globalCli.directory), false)
  assert.equal(fs.readFileSync(account, 'utf8'), 'preserve')
})

test('only the npm package that owns the selected global launcher can be removed', { skip: process.platform === 'win32' }, async t => {
  const host = path.join(root, 'host')
  const entries = [
    ['claude', '@anthropic-ai/claude-code', 'MEW_AGENT_CLAUDE_CLI_CMD'],
    ['kimi', '@moonshot-ai/kimi-code', 'MEW_AGENT_KIMI_CMD'],
    ['openclaw', 'openclaw', 'MEW_AGENT_OPENCLAW_CMD'],
    ['opencode', 'opencode-ai', 'MEW_AGENT_OPENCODE_CMD'],
  ] as const
  for (const [id, name, variable] of entries) {
    const installed = installFixture(host, name, id)
    const alias = path.join(root, 'path-alias-' + id)
    fs.symlinkSync(installed.launcher, alias)
    setEnv(t, variable, alias)
    const spec = await RUNTIMES[id].uninstall!()
    assert.deepEqual(spec?.args, ['uninstall', '-g', '--prefix', host, '--ignore-scripts', name])
    fs.unlinkSync(installed.launcher)
    fs.writeFileSync(installed.launcher, 'custom executable', { mode: 0o700 })
    assert.equal(await RUNTIMES[id].uninstall!(), undefined)
    assert.equal(fs.existsSync(installed.target), true)
  }
})

test('a Windows npm shim must match the entry in the installed manifest, including its sibling launchers', () => {
  for (const name of ['@opencode/cli', 'opencode-ai']) {
    const prefix = path.join(root, 'windows', name)
    const pkg = installFixture(prefix, name, 'opencode', 'win32')
    assert.equal(ownsNpmRuntime(prefix, name, pkg.launcher, 'win32'), true)
    fs.writeFileSync(path.join(prefix, 'opencode.ps1'), 'Write-Host "custom"')
    assert.equal(ownsNpmRuntime(prefix, name, pkg.launcher, 'win32'), false)
  }
})

test('npm lifecycle operations do not follow a redirected private runtime prefix', { skip: process.platform === 'win32' }, async t => {
  const prefix = runtimeNpmPrefix('openclaw')
  const external = installFixture(path.join(root, 'outside'), 'openclaw', 'openclaw')
  fs.mkdirSync(path.dirname(prefix), { recursive: true })
  fs.symlinkSync(path.join(root, 'outside'), prefix)
  t.after(() => fs.unlinkSync(prefix))
  const pathInPrefix = path.join(runtimeNpmBin('openclaw'), 'openclaw')
  setEnv(t, 'MEW_AGENT_OPENCLAW_CMD', pathInPrefix)
  assert.equal(await RUNTIMES.openclaw.uninstall!(), undefined)
  await assert.rejects(installNpmAgentRuntime('openclaw'), /다른 디렉터리를 가리킵니다/)
  assert.equal(fs.existsSync(external.target), true)
})

test('Claude repair and Codex host selection use the initiating account settings', async () => {
  const account = 'fixture@example.test'
  await runWithAgentAccount(account, async () => {
    const missing = path.join(root, 'unknown-cli')
    writeAgentSetting('claude', { cmd: missing })
    assert.equal(RUNTIMES.claude.requiredCommand?.(), missing)
    assert.throws(() => connectorInstallSteps('claude'), /CLI를 실행할 수 없습니다/)
    const repair = RUNTIMES.claude.install!()
    assert.equal(repair.env?.[AGENT_ACCOUNT_ENV], account)
    await assert.rejects(execHostFile(repair.cmd, repair.args, {
      env: { ...process.env, ...repair.env, npm_config_offline: 'true' },
    }), (error: Error & { stderr?: string }) => /CLI를 실행할 수 없습니다/.test(error.stderr ?? ''))

    writeAgentSetting('claude', { cmd: path.join(runtimeNpmBin('claude'), 'claude') })
    assert.equal(connectorInstallSteps('claude').host, true)
    writeAgentSetting('codex', { env: { CODEX_PATH: process.execPath } })
    assert.equal(RUNTIMES.codex.requiredCommand?.(), process.execPath)
    assert.equal(resolvedSpec('codex')?.env?.CODEX_PATH, process.execPath)
    assert.equal(RUNTIMES.codex.logout?.().cmd, process.execPath)
  })
})

test('npm runtimes install, remove and reinstall private packages through the runtime API', { skip: process.platform === 'win32' }, async t => {
  const area = fs.mkdtempSync(path.join(root, 'offline-'))
  const npm = fs.realpathSync(findExecutable('npm')!)
  const bin = path.join(area, 'bin')
  fs.mkdirSync(bin)
  setEnv(t, 'npm_config_cache', path.join(area, 'cache'))
  setEnv(t, 'npm_config_offline', 'true')
  setEnv(t, 'npm_config_userconfig', path.join(area, 'empty-npmrc'))
  const archives: Record<string, string> = {}
  for (const [name, version, alias] of [
    ['@agentclientprotocol/claude-agent-acp', '0.65.0', 'claude-agent-acp'],
    ['@agentclientprotocol/codex-acp', '1.6.0', 'codex-acp'],
    ['@openai/codex', '0.0.1', 'codex'],
    ['@moonshot-ai/kimi-code', '0.0.1', 'kimi'],
    ['openclaw', '0.0.1', 'openclaw'],
    ['@opencode/cli', '0.0.1', 'opencode'],
  ]) {
    const src = path.join(area, alias)
    fs.mkdirSync(src)
    fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify({ name, version, bin: { [alias]: 'cli.js' } }))
    fs.writeFileSync(path.join(src, 'cli.js'), '#!/usr/bin/env node\n', { mode: 0o755 })
    const { stdout } = await execHostFile(npm, ['pack', '--json', '--pack-destination', area], { cwd: src })
    archives[name + '@' + (alias.endsWith('-acp') ? version : 'latest')] = path.join(area, JSON.parse(stdout)[0].filename)
  }
  // Run real npm with local tarballs wherever the worker would request a registered package.
  fs.writeFileSync(path.join(bin, 'npm'), `#!${process.execPath}
const files = ${JSON.stringify(archives)}
const args = process.argv.slice(2).map(arg => files[arg] || arg)
const child = require('node:child_process').spawnSync(${JSON.stringify(npm)}, args, { stdio: 'inherit' })
process.exitCode = child.status ?? 1
`, { mode: 0o755 })
  let compatibleNode: string | undefined
  try {
    const prepared = await openClawInstallSpec({ prefix: runtimeNpmPrefix('openclaw') })
    compatibleNode = path.join(prepared.env!.PATH!.split(path.delimiter)[0], 'node')
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes('OpenClaw 설치에는 Node.js')) throw error
  }
  fs.symlinkSync(compatibleNode ?? process.execPath, path.join(bin, 'node'))
  const preload = path.join(area, 'private-node.mjs')
  fs.writeFileSync(preload, 'process.execPath = ' + JSON.stringify(path.join(bin, 'node')))
  setEnv(t, 'NODE_OPTIONS', '--import=' + pathToFileURL(preload).href)
  setEnv(t, 'MEW_AGENT_CLAUDE_CLI_CMD', '')
  setEnv(t, 'CLAUDE_CODE_EXECUTABLE', '')
  setEnv(t, 'MEW_AGENT_CODEX_CLI_CMD', path.join(runtimeNpmBin('codex'), 'codex'))

  for (const [id, variable, alias] of [
    ['claude', 'MEW_AGENT_CMD', 'claude-agent-acp'],
    ['codex', 'MEW_AGENT_CODEX_CMD', 'codex-acp'],
    ['kimi', 'MEW_AGENT_KIMI_CMD', 'kimi'],
    ['openclaw', 'MEW_AGENT_OPENCLAW_CMD', 'openclaw'],
    ['opencode', 'MEW_AGENT_OPENCODE_CMD', 'opencode'],
  ] as const) {
    const skip = id === 'openclaw' && !compatibleNode ? 'requires a compatible installed Node.js' : false
    await t.test(id, { skip }, async t => {
      const executable = path.join(runtimeNpmBin(id), alias)
      setEnv(t, variable, executable)
      assert.equal((await installRuntime(id)).status.installed, true)
      assert.equal(fs.existsSync(executable), true)
      assert.equal((await uninstallRuntime(id)).status.installed, false)
      assert.equal(fs.existsSync(executable), false)
      if (id === 'codex') assert.equal(fs.existsSync(process.env.MEW_AGENT_CODEX_CLI_CMD!), false)
      assert.equal((await installRuntime(id)).status.installed, true)
      assert.equal(resolvedSpec(id)?.cmd, executable)
    })
  }
})
