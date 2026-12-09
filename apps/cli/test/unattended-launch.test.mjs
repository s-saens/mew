import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { launch, runtimeEnvironment } from '../src/launcher.mjs'
import { parseOptions } from '../src/options.mjs'
import { acquireDataLock } from '../src/lock.mjs'

for (const failed of ['none', 'database', 'host']) test(`unattended launch database lifecycle: ${failed}`, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-launch-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const trace = [], options = { workspace: root, dataDir: path.join(root, 'accounts'), port: 0, legacyPidfile: path.join(root, 'none'), service: true, installChannel: 'curl' }
  const operation = launch({ options, version: '0.1.0', target: {},
    control: { start: async () => trace.push('control'), close: async () => trace.push('close') },
    prepare: async () => { trace.push('runtime'); return root },
    prepareDatabase: async () => {
      trace.push('database')
      if (failed === 'database') throw new Error('database failed')
      return { databaseUrl: 'postgres://managed/mew', stop: async () => trace.push('stop') }
    },
    host: async (_runtime, settings) => {
      trace.push('host'); assert.equal(settings.databaseUrl, 'postgres://managed/mew')
      const env = runtimeEnvironment(root, settings, { MEW_INSTALL_CHANNEL: 'npm', MEW_INSTALL_VERSION: '99.0.0' })
      assert.equal(env.MEW_INSTALL_CHANNEL, 'curl')
      assert.equal(env.MEW_INSTALL_VERSION, '0.1.0')
      if (failed === 'host') throw new Error('host failed')
      return 0
    },
  })
  if (failed === 'none') assert.equal(await operation, 0)
  else await assert.rejects(operation, new RegExp(failed + ' failed'))
  assert.deepEqual(trace, failed === 'database' ? ['control','runtime','database','close'] : ['control','runtime','database','host','stop','close'])
  const unlock = await acquireDataLock(options.dataDir)
  await unlock()
})

test('unattended defaults preserve external database settings and separate durable files from account data', () => {
  const options = parseOptions([], { env: { DATABASE_URL: 'postgres://external/mew' }, cwd: process.cwd() })
  assert.equal(options.databaseUrl, 'postgres://external/mew')
  assert.equal(options.autostart, true)
  assert.equal(options.service, false)
  assert.equal(options.cacheDir.startsWith(options.dataDir + path.sep), false)
  assert.equal(parseOptions(['--service']).open, false)
  assert.equal(parseOptions(['--service']).autostart, false)
  assert.equal(parseOptions(['--installer']).foreground, true)
  const missing = path.join(os.tmpdir(), `mew-missing-${Date.now()}-${Math.random().toString(16).slice(2)}`)
  assert.throws(() => parseOptions(['--service', '--workspace', missing]), error => error.exitCode === 78)
  for (const action of ['stop', 'status', 'disable-autostart']) {
    assert.equal(parseOptions([action, '--workspace', missing]).action, action)
  }
})

test('native Windows requires x64 Node and supports daemon and autostart actions', () => {
  const windows = { platform: 'win32', arch: 'x64' }
  const args = ['--native-windows']
  const options = parseOptions(args, windows)
  assert.equal(options.nativeWindows, true)
  assert.equal(options.foreground, false)
  assert.equal(options.autostart, true)
  assert.equal(parseOptions([], windows).nativeWindows, undefined)
  assert.throws(() => parseOptions(args, { ...windows, arch: 'arm64' }), /requires Windows with x64/)
  assert.throws(() => parseOptions(args, { ...windows, platform: 'linux' }), /requires Windows with x64/)
  assert.throws(() => parseOptions(['--installer', ...args], windows), /cannot be combined/)
  for (const action of ['stop', 'status', 'disable-autostart']) {
    assert.equal(parseOptions([...args, action], windows).action, action)
    assert.equal(parseOptions([action, ...args], windows).action, action)
  }
  const service = parseOptions(['--service', ...args], windows)
  assert.equal(service.service, true)
  assert.equal(service.nativeWindows, true)
  assert.equal(service.foreground, true)
  assert.equal(service.autostart, false)
})

for (const databaseUrl of ['', 'postgresql://localhost/mew']) {
  test(`native Windows launch provisions no managed database (external URL: ${Boolean(databaseUrl)})`, async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-native-launch-'))
    t.after(() => fs.rm(root, { recursive: true, force: true }))
    const options = {
      workspace: root, dataDir: path.join(root, 'accounts'), legacyPidfile: path.join(root, 'none'),
      port: 0, nativeWindows: true, databaseUrl,
    }
    const calls = []
    const result = await launch({
      options, version: '0.1.6', target: { platform: 'win32', arch: 'x64', nodeMajor: 24 },
      prepare: async () => root,
      prepareDatabase: async (_runtime, database) => {
        assert.equal(database.databaseUrl, databaseUrl)
        calls.push('external')
        return { databaseUrl, stop: async () => {} }
      },
      host: async (_runtime, settings) => {
        assert.equal(runtimeEnvironment(root, settings, {}).DATABASE_URL, databaseUrl)
        return 0
      },
    })
    assert.equal(result, 0)
    assert.deepEqual(calls, databaseUrl ? ['external'] : [])
  })
}
