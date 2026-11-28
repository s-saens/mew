import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after, type TestContext } from 'node:test'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-native-agent-removal-'))
process.env.MEW_DATA_DIR = path.join(root, 'data')
const { antigravityInstallDir } = await import('./antigravityAcp.ts')
const { RUNTIMES, findRuntimeExecutable, nativeCliInstallSupported } = await import('./agentRuntimes.ts')
const { removeNativeAgentRuntime } = await import('./removeNativeAgentRuntime.ts')
const { execHostFile } = await import('./platform/process.ts')
after(() => fs.rmSync(root, { recursive: true, force: true }))

function write(file: string, content = 'fixture program'): string {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content, { mode: 0o700 })
  return file
}

function withEnv(t: TestContext, name: string, value: string) {
  const previous = process.env[name]
  process.env[name] = value
  t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous })
}

test('Cursor and Prime offer downloads only for targets supplied by their native installers', () => {
  for (const id of ['cursor', 'prime'] as const) {
    for (const os of ['linux', 'darwin'] as const) {
      assert.ok(nativeCliInstallSupported(id, os, 'x64') && nativeCliInstallSupported(id, os, 'arm64'))
      assert.equal(nativeCliInstallSupported(id, os, 'ia32'), false)
    }
    assert.equal(nativeCliInstallSupported(id, 'win32', 'x64'), true)
    assert.equal(nativeCliInstallSupported(id, 'win32', 'arm64'), id === 'cursor')
    assert.equal(nativeCliInstallSupported(id, 'freebsd', 'x64'), false)
  }
})

test('the Antigravity registry removes the pinned release and preserves a selected host override, other versions and accounts', async t => {
  const directory = antigravityInstallDir()
  const command = path.join(directory, 'agy_acp_server.par')
  const harness = path.join(directory, 'localharness_external')
  const external = write(path.join(root, 'external/agy_acp_server.par'))
  const account = write(path.join(root, 'gemini/antigravity-acp/settings.json'))
  const otherVersion = write(path.join(path.dirname(directory), 'older/agy_acp_server.par'))
  withEnv(t, 'MEW_AGENT_ANTIGRAVITY_ACP_CMD', external)
  withEnv(t, 'GEMINI_HOME', path.join(root, 'gemini'))
  write(command)
  write(harness)
  const spec = await RUNTIMES.antigravity.uninstall?.()
  assert.ok(spec)
  await execHostFile(spec.cmd, spec.args, { timeout: 8_000 })
  assert.equal(fs.existsSync(directory), false)
  for (const file of [external, account, otherVersion]) assert.equal(fs.readFileSync(file, 'utf8'), 'fixture program')
  assert.equal(await RUNTIMES.antigravity.uninstall?.(), undefined, 'external executable alone has no removable release')
  write(command)
  write(harness)
  const unknown = write(path.join(directory, 'unrelated'))
  assert.equal(await RUNTIMES.antigravity.uninstall?.(), undefined, 'a mixed directory stays available for reattachment')
  assert.equal(fs.existsSync(unknown), true)
})

test('Unix Cursor removes verified versions and matching public links only', { skip: process.platform === 'win32' }, () => {
  const home = path.join(root, 'cursor-home')
  const versions = path.join(home, '.local/share/cursor-agent/versions')
  const first = path.join(versions, '2026.09.01-abcd123')
  const second = path.join(versions, '2026.09.02-f00abcd')
  const command = path.join(second, 'cursor-agent')
  for (const version of [first, second]) {
    write(path.join(version, 'package.json'), '{"name":"@anysphere/agent-cli-runtime"}')
    write(path.join(version, 'cursor-agent'))
  }
  const foreignVersion = write(path.join(versions, '2026.09.03-cafe456/cursor-agent'))
  const otherCommand = write(path.join(home, '.local/bin/cursor-agent'))
  const account = write(path.join(home, '.cursor/account.json'))
  const alias = path.join(home, '.local/bin/agent')
  fs.symlinkSync(command, alias)
  assert.throws(() => removeNativeAgentRuntime('cursor', otherCommand, home, 'linux'), /설치 위치/)
  removeNativeAgentRuntime('cursor', alias, home, 'linux')
  assert.ok(!fs.existsSync(first) && !fs.existsSync(second))
  assert.equal(fs.lstatSync(alias, { throwIfNoEntry: false }), undefined)
  for (const file of [otherCommand, account, foreignVersion]) assert.equal(fs.existsSync(file), true)
})

test('a linked Cursor versions directory cannot redirect removal to another tree', { skip: process.platform === 'win32' }, () => {
  const home = path.join(root, 'linked-cursor')
  const elsewhere = path.join(root, 'other-installation')
  const relative = '2026.09.02-fed4321/cursor-agent'
  const command = write(path.join(elsewhere, relative))
  write(path.join(path.dirname(command), 'package.json'), '{"name":"@anysphere/agent-cli-runtime"}')
  const versions = path.join(home, '.local/share/cursor-agent/versions')
  const alias = path.join(home, '.local/bin/agent')
  fs.mkdirSync(path.dirname(alias), { recursive: true })
  fs.mkdirSync(path.dirname(versions), { recursive: true })
  fs.symlinkSync(elsewhere, versions, 'dir')
  fs.symlinkSync(path.join(versions, relative), alias)
  assert.throws(() => removeNativeAgentRuntime('cursor', alias, home, 'linux'), /설치 위치/)
  assert.equal(fs.existsSync(command), true)
})

test('Windows Cursor confirms the release and copied launchers before cleaning its private installer directory', t => {
  const home = path.join(root, 'cursor-win')
  const local = path.join(home, 'AppData/Local')
  withEnv(t, 'LOCALAPPDATA', local)
  const install = path.join(local, 'cursor-agent')
  const version = path.join(install, 'versions/2026.10.01-acbd123')
  const launcher = write(path.join(install, 'agent.cmd'), 'official shim')
  write(path.join(version, 'package.json'), '{"name":"@anysphere/agent-cli-runtime"}')
  write(path.join(version, 'cursor-agent.cmd'), 'official shim')
  write(path.join(install, 'cursor-agent.cmd'), 'different tool')
  assert.throws(() => removeNativeAgentRuntime('cursor', launcher, home, 'win32'), /설치 위치/)
  write(path.join(install, 'cursor-agent.cmd'), 'official shim')
  const mixed = write(path.join(install, 'user-note.txt'))
  assert.throws(() => removeNativeAgentRuntime('cursor', launcher, home, 'win32'), /설치 위치/)
  assert.equal(fs.existsSync(mixed), true)
  fs.unlinkSync(mixed)
  write(path.join(install, 'versions/promote-staged.cmd'), '@echo off\nrem cursor-agent\n')
  removeNativeAgentRuntime('cursor', launcher, home, 'win32')
  assert.equal(fs.existsSync(install), false)
})

for (const platform of ['linux', 'win32'] as const) {
  test(`Prime removes its marked native release and original launchers on ${platform}`, t => {
    const home = path.join(root, 'prime-' + platform)
    const prefix = path.join(home, 'private-prefix')
    withEnv(t, 'PRIME_AGENT_RUST_PREFIX', prefix)
    const directory = path.join(prefix, 'share/prime-agent')
    const command = write(path.join(prefix, 'bin/prime-agent'), '# prime-agent — launcher written by install-rust.sh.\nexec "$(dirname "$0")/../share/prime-agent/prime-agent" "$@"')
    const cmd = platform === 'win32' ? write(path.join(prefix, 'bin/prime-agent.cmd'), 'rem prime-agent - launcher written by install-rust.sh.\n"%~dp0..\\share\\prime-agent\\prime-agent.exe" %*') : command
    write(path.join(directory, platform === 'win32' ? 'prime-agent.exe' : 'prime-agent'))
    const marker = path.join(directory, '.prime-agent-install')
    const store = write(path.join(home, '.prime/agent/settings.json'))
    const otherLauncher = write(path.join(home, 'other/prime-agent'))
    assert.throws(() => removeNativeAgentRuntime('prime', cmd, home, platform), /설치 위치/)
    write(marker, 'install-rust.sh channel stable\nversion 0.10.0')
    assert.throws(() => removeNativeAgentRuntime('prime', otherLauncher, home, platform), /설치 위치/)
    removeNativeAgentRuntime('prime', cmd, home, platform)
    for (const file of [directory, cmd, command]) assert.equal(fs.existsSync(file), false)
    for (const file of [otherLauncher, store]) assert.equal(fs.existsSync(file), true)
  })
}

test('the legacy Prime native launcher must link inside its marked release tree', { skip: process.platform === 'win32' }, t => {
  const home = path.join(root, 'prime-legacy')
  const data = path.join(home, 'xdg-data')
  withEnv(t, 'XDG_DATA_HOME', data)
  const directory = path.join(data, 'prime-agent')
  const release = write(path.join(directory, 'releases/0.9/bin/prime-agent'))
  const managed = path.join(directory, 'bin/prime-agent')
  const launcher = path.join(home, '.local/bin/prime-agent')
  fs.mkdirSync(path.dirname(launcher), { recursive: true })
  fs.mkdirSync(path.dirname(managed), { recursive: true })
  fs.symlinkSync(managed, launcher)
  fs.symlinkSync(release, managed)
  write(path.join(directory, '.managed'), 'prime-agent-native-v1\n')
  removeNativeAgentRuntime('prime', launcher, home, 'linux')
  assert.equal(fs.existsSync(directory), false)
  assert.equal(fs.lstatSync(launcher, { throwIfNoEntry: false }), undefined)
})

test('Prime discovers a legacy npm installation, preserves a linked checkout, and uninstalls its verified package', { skip: process.platform === 'win32' }, async t => {
  const home = path.join(root, 'prime-npm')
  const prefix = path.join(home, '.npm-global')
  const directory = path.join(prefix, 'lib/node_modules/prime-agent')
  const checkout = path.join(home, 'source-checkout')
  const file = path.join(directory, 'dist/bundle/cli.js')
  const launcher = path.join(prefix, 'bin/prime-agent')
  const store = write(path.join(home, '.prime/agent/sessions/retained.json'))
  write(file)
  write(path.join(directory, 'package.json'), JSON.stringify({ name: 'prime-agent', version: '0.8.0', bin: { 'prime-agent': './dist/bundle/cli.js' } }))
  fs.mkdirSync(path.dirname(launcher), { recursive: true })
  fs.symlinkSync(file, launcher)
  const pathForNpm = process.env.PATH
  t.mock.method(os, 'homedir', () => home)
  withEnv(t, 'PATH', path.join(home, 'service-bin'))
  withEnv(t, 'PRIME_AGENT_RUST_PREFIX', path.join(home, '.local'))
  withEnv(t, 'MEW_PRIME_AGENT_EXECUTABLE', 'prime-agent')
  withEnv(t, 'npm_config_prefix', prefix)
  assert.equal(findRuntimeExecutable('prime', 'prime-agent'), launcher)
  fs.renameSync(directory, checkout)
  fs.symlinkSync(checkout, directory, 'dir')
  assert.equal(await RUNTIMES.prime.uninstall?.(), undefined)
  assert.equal(fs.existsSync(path.join(checkout, 'dist/bundle/cli.js')), true)
  fs.unlinkSync(directory)
  fs.renameSync(checkout, directory)
  const spec = await RUNTIMES.prime.uninstall?.()
  assert.ok(spec)
  assert.equal(spec.cmd, 'npm')
  assert.deepEqual(spec.args, ['uninstall', '-g', '--prefix', prefix, '--ignore-scripts', 'prime-agent'])
  await execHostFile(spec.cmd, spec.args, { timeout: 15_000, env: {
    ...process.env, ...spec.env, HOME: home, PATH: pathForNpm, npm_config_offline: 'true', npm_config_cache: path.join(home, 'cache'),
  } })
  assert.equal(fs.existsSync(directory), false)
  assert.equal(fs.lstatSync(launcher, { throwIfNoEntry: false }), undefined)
  assert.equal(fs.existsSync(store), true)
})

test('Cursor and Prime run install, physical removal and reinstall through the runtime service', { skip: process.platform === 'win32' || !nativeCliInstallSupported('prime') }, async () => {
  const home = path.join(root, 'service-home')
  const releases = path.join(root, 'fixture-releases')
  const cursor = path.join(releases, 'cursor/.local')
  const prime = path.join(releases, 'prime/.local')
  const version = 'share/cursor-agent/versions/2026.11.22-e9042b2'
  write(path.join(cursor, version, 'package.json'), '{"name":"@anysphere/agent-cli-runtime"}')
  write(path.join(cursor, version, 'cursor-agent'))
  fs.mkdirSync(path.join(cursor, 'bin'))
  for (const alias of ['agent', 'cursor-agent']) fs.symlinkSync('../' + version + '/cursor-agent', path.join(cursor, 'bin', alias))
  write(path.join(prime, 'share/prime-agent/.prime-agent-install'), 'install-rust.sh channel stable\nversion 0.10.0')
  write(path.join(prime, 'share/prime-agent/prime-agent'))
  write(path.join(prime, 'bin/prime-agent'), '# launcher written by install-rust.sh\nexec "$(dirname "$0")/../share/prime-agent/prime-agent" "$@"')
  // Each vendor's download is replaced by a fixture that publishes its verified release layout.
  const tools = path.join(root, 'fixture-tools')
  write(path.join(tools, 'curl'), `#!/bin/sh
case "$*" in
  *https://cursor.com/install) provider=cursor ;;
  *https://app.primeintellect.ai/prime-agent/install.sh) provider=prime ;;
  *) exit 1 ;;
esac
printf 'cp -R "$MEW_FIXTURE_RELEASES/%s/." "$HOME/"\\n' "$provider"
`)
  const runner = write(path.join(root, 'roundtrip.mjs'), `
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { installRuntime, uninstallRuntime, runtimeStatusesAsync } from ${JSON.stringify(import.meta.resolve('./agentRuntimeInstall.ts'))}
for (const [id, file] of [['cursor', process.env.MEW_AGENT_CURSOR_CMD], ['prime', process.env.MEW_PRIME_AGENT_EXECUTABLE]]) {
  assert.equal((await installRuntime(id)).status.installed, true)
  assert.equal((await uninstallRuntime(id)).status.removal, 'uninstalled')
  assert.equal(fs.existsSync(file), false)
  assert.equal((await runtimeStatusesAsync()).find(row => row.id === id).installed, false)
  assert.equal((await installRuntime(id)).status.installed, true)
  assert.equal(fs.existsSync(file), true)
}
`)
  fs.mkdirSync(home, { recursive: true })
  await execHostFile(process.execPath, [runner], { cwd: home, timeout: 15_000, env: {
    ...process.env, HOME: home, PATH: tools + path.delimiter + '/usr/bin:/bin', MEW_DATA_DIR: path.join(home, 'mew'),
    MEW_AGENT_CURSOR_CMD: path.join(home, '.local/bin/agent'), MEW_PRIME_AGENT_EXECUTABLE: path.join(home, '.local/bin/prime-agent'),
    PRIME_AGENT_RUST_PREFIX: path.join(home, '.local'), MEW_FIXTURE_RELEASES: releases,
  } })
})
