import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after, type TestContext } from 'node:test'

const fixtures = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-runtime-providers-'))
process.env.MEW_DATA_DIR = path.join(fixtures, 'data')
const {
  DEFAULT_CODEX_ACP_CMD, LEGACY_OPENCODE_NPM_PACKAGE, RUNTIMES,
  executableCandidates, findRuntimeExecutable, npmAgentInstallSpec, resolvedSpec, runtimeInstallationCommand,
  runtimeLoginSpec, runtimeNpmBin, runtimeNpmPackageRoot, runtimeNpmPrefix,
} = await import('./agentRuntimes.ts')
const { cursorInstallDirectories, cursorInstallSpec, cursorUpdateSpec } = await import('./cursorCliInstall.ts')
const { execHostFile } = await import('./platform/process.ts')
const { installRuntime, uninstallRuntime } = await import('./agentRuntimeInstall.ts')
const { connectorInstallSteps, installNpmAgentRuntime } = await import('./installNpmAgentRuntime.ts')
after(() => fs.rmSync(fixtures, { recursive: true, force: true }))

function isolatedPath(t: TestContext, directory: string) {
  const previousPath = process.env.PATH
  process.env.PATH = directory
  t.after(() => {
    if (previousPath === undefined) delete process.env.PATH
    else process.env.PATH = previousPath
  })
}

test('managed npm executable is usable with a service PATH containing a broken entry', async t => {
  const serviceBin = path.join(fixtures, 'system bin')
  isolatedPath(t, serviceBin)
  const unusable = executableCandidates('kimi')[0]
  fs.mkdirSync(unusable, { recursive: true })
  const bin = runtimeNpmBin('kimi')
  fs.mkdirSync(bin, { recursive: true })
  const command = executableCandidates('kimi', { PATH: bin })[0]
  fs.writeFileSync(command, 'fixture', { mode: 0o700 })

  assert.equal(runtimeInstallationCommand('kimi'), 'kimi')
  assert.equal(findRuntimeExecutable('kimi', 'kimi'), command)
  assert.equal(resolvedSpec('kimi')?.cmd, command)
  assert.equal(runtimeLoginSpec('kimi').cmd, command)
  assert.equal(resolvedSpec('kimi')?.env?.PATH?.split(path.delimiter)[0], path.dirname(process.execPath))
  assert.equal(await RUNTIMES.kimi.uninstall?.(), undefined, 'a bare executable has no npm package to remove')
  assert.notEqual(runtimeNpmPrefix('kimi'), runtimeNpmPrefix('opencode'))
  assert.equal(runtimeNpmPackageRoot(runtimeNpmPrefix('kimi')), path.join(runtimeNpmPrefix('kimi'), ...(process.platform === 'win32' ? [] : ['lib']), 'node_modules'))
})

test('Hermes removal checks that uv owns the selected executable', { skip: process.platform === 'win32' }, async t => {
  const root = path.join(fixtures, 'hermes-removal')
  const tools = path.join(root, 'uv-tools')
  const packageDir = path.join(tools, 'hermes-agent')
  const managedEntry = path.join(packageDir, 'bin', 'hermes')
  const sourceEntry = path.join(root, 'source', 'hermes')
  const bin = path.join(root, 'bin')
  const launcher = path.join(bin, 'hermes')
  const acp = path.join(bin, 'hermes-acp')
  const acpEntry = path.join(packageDir, 'bin', 'hermes-acp')
  const removeMarker = path.join(root, 'removed')
  fs.mkdirSync(path.dirname(managedEntry), { recursive: true })
  fs.mkdirSync(path.dirname(sourceEntry), { recursive: true })
  fs.mkdirSync(bin, { recursive: true })
  fs.writeFileSync(managedEntry, 'managed', { mode: 0o700 })
  fs.writeFileSync(acpEntry, 'managed ACP', { mode: 0o700 })
  fs.symlinkSync(acpEntry, acp)
  fs.writeFileSync(sourceEntry, 'source', { mode: 0o700 })
  const entrypoints = [launcher, acp].map(file => `{name = ${JSON.stringify(path.basename(file))}, install-path = ${JSON.stringify(file)}}`)
  fs.writeFileSync(path.join(packageDir, 'uv-receipt.toml'), '[tool]\nentrypoints = [' + entrypoints.join(', ') + ']')
  fs.writeFileSync(path.join(bin, 'uv'), `#!${process.execPath}
const fs = require('node:fs')
const args = process.argv.slice(2).join(' ')
if (args === 'tool dir') console.log(${JSON.stringify(tools)})
else if (args === 'tool dir --bin') console.log(${JSON.stringify(bin)})
else if (args === 'tool uninstall hermes-agent') {
  fs.unlinkSync(${JSON.stringify(launcher)})
  fs.unlinkSync(${JSON.stringify(acp)})
  fs.rmSync(${JSON.stringify(packageDir)}, { recursive: true })
  fs.writeFileSync(${JSON.stringify(removeMarker)}, '')
}
else process.exitCode = 1
`, { mode: 0o700 })
  isolatedPath(t, bin)
  const previous = process.env.MEW_AGENT_HERMES_CMD
  process.env.MEW_AGENT_HERMES_CMD = launcher
  t.after(() => {
    if (previous === undefined) delete process.env.MEW_AGENT_HERMES_CMD
    else process.env.MEW_AGENT_HERMES_CMD = previous
  })

  fs.symlinkSync(sourceEntry, launcher)
  assert.equal((await uninstallRuntime('hermes')).status.installed, false)
  assert.equal(fs.existsSync(removeMarker), false, 'removing a source installation from Mew preserves other uv installations')
  assert.equal((await installRuntime('hermes')).status.installed, true)
  assert.equal(fs.readFileSync(launcher, 'utf8'), 'source')
  fs.unlinkSync(launcher)
  fs.symlinkSync(managedEntry, launcher)
  fs.unlinkSync(acp)
  fs.writeFileSync(acp, 'unrelated ACP command')
  assert.equal((await uninstallRuntime('hermes')).status.removal, 'disconnected')
  assert.equal(fs.readFileSync(acp, 'utf8'), 'unrelated ACP command')
  await installRuntime('hermes')
  fs.unlinkSync(acp)
  fs.symlinkSync(acpEntry, acp)
  await uninstallRuntime('hermes')
  assert.equal(fs.existsSync(removeMarker), true)
  assert.equal(fs.readFileSync(sourceEntry, 'utf8'), 'source')
})

test('Codex repair installs only missing default host and adapter components', t => {
  for (const key of ['CODEX_PATH', 'MEW_AGENT_CODEX_CLI_CMD', 'MEW_AGENT_CODEX_CMD']) {
    const value = process.env[key]
    delete process.env[key]
    t.after(() => { if (value !== undefined) process.env[key] = value })
  }
  const managedBin = runtimeNpmBin('codex')
  const host = executableCandidates('codex', { PATH: managedBin })[0]
  const existing = new Set<string>([DEFAULT_CODEX_ACP_CMD])
  t.mock.method(fs, 'accessSync', (file: fs.PathLike) => {
    if (!existing.has(String(file))) throw new Error('fixture executable missing')
  })
  t.mock.method(fs, 'statSync', () => ({ isFile: () => true }))
  t.mock.method(fs, 'realpathSync', (file: fs.PathLike) => String(file))
  isolatedPath(t, path.join(fixtures, 'codex-path'))

  assert.deepEqual(connectorInstallSteps('codex'), { host: true })
  existing.add(host)
  assert.deepEqual(connectorInstallSteps('codex'), { host: false })
  assert.equal(resolvedSpec('codex')?.env?.CODEX_PATH, host)
  assert.equal(runtimeLoginSpec('codex').cmd, host)
  existing.delete(DEFAULT_CODEX_ACP_CMD)
  const repair = connectorInstallSteps('codex')
  assert.equal(repair.host, false)
  assert.deepEqual(repair.connector?.args, ['install', '-g', '--prefix', runtimeNpmPrefix('codex'), '@agentclientprotocol/codex-acp@latest', '--no-audit', '--no-fund'])
  const privateAdapter = path.join(managedBin, path.basename(DEFAULT_CODEX_ACP_CMD))
  existing.add(privateAdapter)
  assert.deepEqual(connectorInstallSteps('codex'), { host: false })
  assert.equal(resolvedSpec('codex')?.cmd, privateAdapter)
})

test('npm update command retains the selected package and prefix and rejects mismatched packages', async () => {
  const prefix = path.join(fixtures, 'original npm prefix')
  const spec = npmAgentInstallSpec('opencode', prefix, LEGACY_OPENCODE_NPM_PACKAGE)
  assert.equal(spec.cmd, process.execPath)
  assert.deepEqual(spec.args.slice(1), ['opencode', prefix, 'opencode-ai'])
  await assert.rejects(installNpmAgentRuntime('opencode', prefix, 'unregistered-name'), /등록되지 않은/)
})

test('the native Cursor installer preserves existing files and allows a clean retry', t => {
  const original = process.env.LOCALAPPDATA
  process.env.LOCALAPPDATA = path.join(fixtures, 'local-app-data')
  t.after(() => {
    if (original === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = original
  })
  const [root] = cursorInstallDirectories(fixtures, 'win32')
  const versionDirectory = path.join(root, 'versions')
  assert.match(cursorInstallSpec(fixtures, 'win32').args.at(-1) ?? '', /install\?win32=true/)
  fs.mkdirSync(versionDirectory, { recursive: true })
  assert.doesNotThrow(() => cursorInstallSpec(fixtures, 'win32'))
  const existing = path.join(versionDirectory, 'existing-asset')
  fs.writeFileSync(existing, 'preserve me')
  assert.throws(() => cursorInstallSpec(fixtures, 'win32'), /기존 Cursor 설치를 보존/)
  assert.equal(fs.readFileSync(existing, 'utf8'), 'preserve me')
})

test('the standard Unix Cursor update uses the public installer and reports download failures', { skip: process.platform === 'win32' }, async () => {
  const home = path.join(fixtures, 'cursor-home')
  const bin = path.join(home, '.local', 'bin')
  const alias = path.join(bin, 'agent')
  const target = path.join(home, '.local', 'share', 'cursor-agent', 'versions', 'old', 'cursor-agent')
  fs.mkdirSync(bin, { recursive: true })
  fs.symlinkSync(target, alias)
  const spec = cursorUpdateSpec(alias, home)
  assert.deepEqual(spec, cursorInstallSpec(home))
  assert.deepEqual(cursorUpdateSpec(target, home), { cmd: target, args: ['update'] })
  fs.writeFileSync(path.join(bin, 'curl'), '#!/bin/sh\nexit 22\n', { mode: 0o700 })
  await assert.rejects(execHostFile(spec.cmd, spec.args, {
    env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}` }, timeout: 5000,
  }), { code: 22 })
  fs.writeFileSync(path.join(bin, 'cursor-agent'), 'unrelated program')
  assert.throws(() => cursorUpdateSpec(alias, home), /다른 실행 파일/)
})
