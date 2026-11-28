import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'
import type { SpawnSpec } from './agentRuntimes.ts'

const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-hermes-'))
process.env.MEW_DATA_DIR = path.join(fixture, 'data')
const { installHermes } = await import('./installHermes.ts')
const { hermesToolAction, hermesToolEnv } = await import('./hermesTool.ts')
const { installRuntime, uninstallRuntime } = await import('./agentRuntimeInstall.ts')
const { findRuntimeExecutable } = await import('./agentRuntimes.ts')
after(() => fs.rmSync(fixture, { force: true, recursive: true }))

test('Hermes runs the ACP package installer with the existing uv', async () => {
  const steps: SpawnSpec[] = []
  await installHermes(() => 'fixture-uv', async spec => { steps.push(spec) })
  assert.deepEqual(steps, [{ cmd: 'fixture-uv', args: ['tool', 'install', 'hermes-agent[acp]'], env: hermesToolEnv }])
})

test('private Hermes install, removal, and reinstallation use one uv environment', async t => {
  const windows = process.platform === 'win32'
  const hermes = windows ? 'hermes.exe' : 'hermes'
  const bin = path.join(fixture, 'host bin')
  const uv = path.join(bin, windows ? 'uv.cmd' : 'uv')
  const launcher = path.join(hermesToolEnv.UV_TOOL_BIN_DIR, hermes)
  const hostLauncher = path.join(bin, hermes)
  const profile = path.join(fixture, 'hermes home')
  fs.mkdirSync(bin)
  fs.mkdirSync(profile)
  fs.writeFileSync(path.join(profile, 'config.yaml'), 'account-settings')
  const script = windows ? path.join(bin, 'uv.cjs') : uv
  fs.writeFileSync(script, `#!${process.execPath}
const fs = require('node:fs')
const path = require('node:path')
const tool = path.join(process.env.UV_TOOL_DIR, 'hermes-agent')
const hermes = ${JSON.stringify(hermes)}
const entry = path.join(tool, ${JSON.stringify(windows ? 'Scripts' : 'bin')}, hermes)
const launcher = path.join(process.env.UV_TOOL_BIN_DIR, hermes)
const args = process.argv.slice(2).join(' ')
if (args === 'tool install hermes-agent[acp]') {
  fs.mkdirSync(path.dirname(entry), { recursive: true })
  fs.mkdirSync(path.dirname(launcher), { recursive: true })
  fs.writeFileSync(path.join(tool, 'uv-receipt.toml'), '[tool]\\nentrypoints = [{name = ' + JSON.stringify(hermes) + ', install-path = ' + JSON.stringify(launcher) + '}]')
  fs.writeFileSync(entry, 'installed by uv', { mode: 0o700 })
  if (process.platform === 'win32') fs.copyFileSync(entry, launcher)
  else fs.symlinkSync(entry, launcher)
} else if (args === 'tool uninstall hermes-agent') {
  fs.unlinkSync(launcher)
  fs.rmSync(tool, { recursive: true })
} else process.exitCode = 1
`, { mode: 0o700 })
  if (windows) fs.writeFileSync(uv, `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`)
  const env = { PATH: bin, MEW_AGENT_HERMES_CMD: launcher, HERMES_HOME: profile, UV_TOOL_DIR: path.join(fixture, 'external-tools') }
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key]
    process.env[key] = value
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous })
  }

  assert.equal((await installRuntime('hermes')).status.installed, true)
  fs.writeFileSync(hostLauncher, 'host install', { mode: 0o700 })
  assert.equal(findRuntimeExecutable('hermes', 'hermes'), launcher)
  assert.deepEqual(await hermesToolAction('upgrade', launcher, uv), { cmd: uv, args: ['tool', 'upgrade', 'hermes-agent'], env: hermesToolEnv })
  assert.equal((await uninstallRuntime('hermes')).status.installed, false)
  assert.equal(fs.existsSync(launcher), false)
  assert.equal(fs.existsSync(env.UV_TOOL_DIR), false)
  assert.equal(fs.readFileSync(hostLauncher, 'utf8'), 'host install')
  assert.equal(fs.readFileSync(path.join(profile, 'config.yaml'), 'utf8'), 'account-settings')
  assert.equal((await installRuntime('hermes')).status.installed, true)
  assert.equal(fs.readFileSync(launcher, 'utf8'), 'installed by uv')
  await assert.rejects(hermesToolAction('uninstall', launcher, null), /설치에 사용한 uv/)
  fs.unlinkSync(launcher)
  fs.writeFileSync(launcher, 'replacement', { mode: 0o700 })
  assert.equal((await uninstallRuntime('hermes')).status.removal, 'disconnected')
  assert.equal(fs.readFileSync(launcher, 'utf8'), 'replacement')
})

test('Hermes prepares uv in the Mew data directory when it is missing', async () => {
  const steps: SpawnSpec[] = []
  await installHermes(() => steps.length ? 'managed-uv' : null, async spec => { steps.push(spec) })
  const [bootstrap, install] = steps
  assert.ok(bootstrap.args.join(' ').includes(`https://astral.sh/uv/install.${process.platform === 'win32' ? 'ps1' : 'sh'}`))
  assert.ok(bootstrap.env?.UV_UNMANAGED_INSTALL?.endsWith(path.join('runtimes', 'uv')))
  assert.equal(install.cmd, 'managed-uv')
  await assert.rejects(installHermes(() => null, async () => {}), /uv 설치 후 실행 파일/)
})
