import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { controlPath, daemonControl, requestDaemonStream } from '../src/daemon.mjs'
import { launch, runHost } from '../src/launcher.mjs'
import { parseOptions } from '../src/options.mjs'
import { compareSemver, latestPublishedVersion, readCurrentRuntimePointer, resolveLaunchVersion, writeCurrentRuntimePointer } from '../src/runtime.mjs'
import { startupDefinition } from '../src/startup.mjs'

async function makeFixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-self-update-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const workspace = path.join(root, 'workspace')
  const dataDir = path.join(root, 'data')
  const cacheDir = path.join(root, 'runtimes')
  const stateDir = path.join(root, 'state')
  await fs.mkdir(workspace, { recursive: true })
  return { root, workspace, dataDir, cacheDir, stateDir }
}

test('runtime pointer selects the newer version between launcher and self-updated runtime', async t => {
  const { cacheDir } = await makeFixture(t)
  assert.equal(compareSemver('0.2.0', '0.1.9'), 1)
  assert.equal(compareSemver('0.1.9', '0.1.9'), 0)
  assert.equal(compareSemver('0.1.8', '0.1.9'), -1)

  assert.equal(await resolveLaunchVersion({ cliVersion: '0.1.6', cacheDir }), '0.1.6')
  await writeCurrentRuntimePointer(cacheDir, { version: '0.2.0', previousVersion: '0.1.6' })
  assert.equal((await readCurrentRuntimePointer(cacheDir))?.version, '0.2.0')
  assert.equal(await resolveLaunchVersion({ cliVersion: '0.1.6', cacheDir }), '0.2.0')
  assert.equal(await resolveLaunchVersion({ cliVersion: '0.3.0', cacheDir }), '0.3.0')
})

test('supervised launcher self-update stages, swaps host, updates pointer, and records success', async t => {
  const { workspace, dataDir, cacheDir, stateDir } = await makeFixture(t)
  const spawned = []
  const prepared = []
  const children = []

  const forkImpl = (entry, _args, { env }) => {
    const child = new EventEmitter()
    child.connected = true
    child.sent = []
    child.send = msg => {
      child.sent.push(msg)
      if (msg?.type === 'shutdown') { child.connected = false; setImmediate(() => child.emit('exit', 0, null)) }
    }
    child.kill = () => { child.connected = false; setImmediate(() => child.emit('exit', 0, null)) }
    spawned.push({ entry, version: env.MEW_INSTALL_VERSION, supervised: env.MEW_SUPERVISED_UPDATE })
    children.push(child)

    setImmediate(() => {
      if (spawned.length === 1) {
        child.emit('message', { type: 'ready', url: 'http://127.0.0.1:5000' })
        setImmediate(() => {
          child.emit('message', { type: 'mew-update-request', version: '0.2.0', startedAt: 1000 })
        })
      } else {
        child.emit('message', { type: 'ready', url: 'http://127.0.0.1:5000' })
        setImmediate(() => child.emit('exit', 0, null))
      }
    })
    return child
  }

  const exitCode = await launch({
    options: { workspace, dataDir, cacheDir, stateDir, legacyPidfile: path.join(stateDir, 'mew.pid'), port: 0, open: false, installChannel: 'curl' },
    version: '0.1.6',
    target: { platform: 'linux', arch: 'x64', nodeMajor: 24 },
    prepare: async ({ version }) => { prepared.push(version); return path.join(cacheDir, version) },
    prepareDatabase: async () => ({ databaseUrl: 'postgresql://local/mew', stop: async () => {} }),
    host: (runtime, settings, hooks) => runHost(runtime, settings, { ...hooks, forkImpl, log: () => {}, error: () => {} }),
  })

  assert.equal(exitCode, 0)
  assert.deepEqual(prepared, ['0.1.6', '0.2.0'])
  assert.deepEqual(spawned.map(s => s.version), ['0.1.6', '0.2.0'])
  assert.equal(spawned[0].supervised, '1')
  assert.deepEqual(
    children[0].sent.filter(msg => msg?.type !== 'shutdown'),
    [{ type: 'mew-update-result', ok: true, version: '0.2.0', switching: true }],
  )
  if (process.platform === 'win32') {
    assert.ok(children[0].sent.some(msg => msg?.type === 'shutdown'))
  }
  assert.equal((await readCurrentRuntimePointer(cacheDir))?.version, '0.2.0')
  const job = JSON.parse(await fs.readFile(path.join(stateDir, 'update-job.json'), 'utf8'))
  assert.equal(job.state, 'succeeded')
  assert.equal(job.startedAt, 1000)
})

test('supervised self-update staging failure keeps current host running with zero downtime', async t => {
  const { workspace, dataDir, cacheDir, stateDir } = await makeFixture(t)
  const sent = []

  const forkImpl = () => {
    const child = new EventEmitter()
    child.connected = true
    child.send = msg => {
      sent.push(msg)
      if (msg.type === 'mew-update-result') setImmediate(() => child.emit('exit', 0, null))
    }
    child.kill = () => child.emit('exit', 0, null)
    setImmediate(() => {
      child.emit('message', { type: 'ready', url: 'http://127.0.0.1:5000' })
      setImmediate(() => child.emit('message', { type: 'mew-update-request', version: '0.2.0', startedAt: 2000 }))
    })
    return child
  }

  const exitCode = await launch({
    options: { workspace, dataDir, cacheDir, stateDir, legacyPidfile: path.join(stateDir, 'mew.pid'), port: 0, open: false, installChannel: 'curl' },
    version: '0.1.6',
    target: { platform: 'linux', arch: 'x64', nodeMajor: 24 },
    prepare: async ({ version }) => {
      if (version === '0.2.0') throw new Error('checksum mismatch')
      return path.join(cacheDir, version)
    },
    prepareDatabase: async () => ({ databaseUrl: 'postgresql://local/mew', stop: async () => {} }),
    host: (runtime, settings, hooks) => runHost(runtime, settings, { ...hooks, forkImpl, log: () => {}, error: () => {} }),
  })

  assert.equal(exitCode, 0)
  assert.deepEqual(sent, [{ type: 'mew-update-result', ok: false, error: 'checksum mismatch' }])
  assert.equal(await readCurrentRuntimePointer(cacheDir), null)
})

test('supervised self-update automatically rolls back when the new runtime fails before ready', async t => {
  const { workspace, dataDir, cacheDir, stateDir } = await makeFixture(t)
  const versions = []

  const forkImpl = (_entry, _args, { env }) => {
    const child = new EventEmitter()
    child.connected = true
    child.send = msg => {
      if (msg?.type === 'shutdown') { child.connected = false; setImmediate(() => child.emit('exit', 0, null)) }
    }
    child.kill = () => { child.connected = false; setImmediate(() => child.emit('exit', 0, null)) }
    const attempt = versions.push(env.MEW_INSTALL_VERSION)

    setImmediate(() => {
      if (attempt === 1) {
        child.emit('message', { type: 'ready', url: 'http://127.0.0.1:5000' })
        setImmediate(() => child.emit('message', { type: 'mew-update-request', version: '0.2.0', startedAt: 3000 }))
      } else if (attempt === 2) {
        // New runtime crashes before sending ready
        child.emit('exit', 1, null)
      } else {
        // Rolled-back runtime comes back online
        child.emit('message', { type: 'ready', url: 'http://127.0.0.1:5000' })
        setImmediate(() => child.emit('exit', 0, null))
      }
    })
    return child
  }

  const exitCode = await launch({
    options: { workspace, dataDir, cacheDir, stateDir, legacyPidfile: path.join(stateDir, 'mew.pid'), port: 0, open: false, installChannel: 'curl' },
    version: '0.1.6',
    target: { platform: 'linux', arch: 'x64', nodeMajor: 24 },
    prepare: async ({ version }) => path.join(cacheDir, version),
    prepareDatabase: async () => ({ databaseUrl: 'postgresql://local/mew', stop: async () => {} }),
    host: (runtime, settings, hooks) => runHost(runtime, settings, { ...hooks, forkImpl, log: () => {}, error: () => {} }),
  })

  assert.equal(exitCode, 0)
  assert.deepEqual(versions, ['0.1.6', '0.2.0', '0.1.6'])
  assert.equal((await readCurrentRuntimePointer(cacheDir))?.version, '0.1.6')
  const job = JSON.parse(await fs.readFile(path.join(stateDir, 'update-job.json'), 'utf8'))
  assert.equal(job.state, 'failed')
  assert.match(job.message, /rolled back to 0\.1\.6/)
})

test('Windows daemon uses named pipes and Task Scheduler login startup preserves --native-windows', () => {
  const pipe = controlPath({ dataDir: 'C:\\Users\\alice\\AppData\\Local\\Mew\\data' }, { platform: 'win32' })
  assert.match(pipe, /^\\\\\.\\pipe\\mew-control-[0-9a-f]{24}$/)

  const def = startupDefinition({
    entry: 'C:\\Users\\alice\\AppData\\Local\\Mew\\cli\\0.1.6\\bin\\mew.mjs',
    nodePath: 'C:\\Users\\alice\\AppData\\Local\\Mew\\node\\node.exe',
    options: {
      workspace: 'C:\\Users\\alice\\proj',
      dataDir: 'C:\\Users\\alice\\AppData\\Local\\Mew\\data',
      cacheDir: 'C:\\Users\\alice\\AppData\\Local\\Mew\\runtimes',
      port: 5000,
      nativeWindows: true,
      installChannel: 'powershell',
    },
    version: '0.1.6',
  }, { platform: 'win32', env: { SystemRoot: 'C:\\Windows' } })
  assert.equal(def.kind, 'windows-task')
  assert.match(def.name, /^Mew-Native-[0-9a-f]{12}$/)
  const [command, commandArgs] = def.registration[0]
  assert.equal(command, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  const encodedIndex = commandArgs.indexOf('-EncodedCommand')
  assert.ok(encodedIndex >= 0)
  const script = Buffer.from(commandArgs[encodedIndex + 1], 'base64').toString('utf16le')
  assert.match(script, /Register-ScheduledTask/)
  assert.match(script, /--service/)
  assert.match(script, /--native-windows/)
  assert.match(script, /--install-channel/)
  assert.match(script, /powershell/)
})

test('mew update CLI parses action, selects latest matching release, and streams progress from daemon', async t => {
  const { workspace, dataDir, cacheDir, stateDir } = await makeFixture(t)
  const options = parseOptions(['update', '--workspace', workspace, '--data-dir', dataDir, '--cache-dir', cacheDir], { env: {} })
  assert.equal(options.action, 'update')

  const latest = await latestPublishedVersion({
    target: { platform: 'linux', arch: 'x64', nodeMajor: 24 },
    fetchImpl: async () => new Response(JSON.stringify([
      { tag_name: 'v0.2.0', draft: true, assets: [] },
      { tag_name: 'mew-cli-v0.1.17', assets: [
        { name: 'SHA256SUMS', state: 'uploaded' },
        { name: 'mew-cli-standalone.tar.gz', state: 'uploaded' },
        { name: 'mew-runtime-linux-x64.tar.gz', state: 'uploaded' },
      ] },
      { tag_name: 'v0.1.17', assets: [
        { name: 'SHA256SUMS', state: 'uploaded' },
        { name: 'mew-cli-standalone.tar.gz', state: 'uploaded' },
        { name: 'mew-runtime-linux-x64.tar.gz', state: 'uploaded' },
      ] },
      { tag_name: 'v0.1.18', assets: [{ name: 'SHA256SUMS', state: 'uploaded' }] },
    ]), { status: 200 }),
  })
  assert.deepEqual(latest, { version: '0.1.17', tag: 'v0.1.17' })

  const control = daemonControl({ dataDir, stateDir }, { notify: () => {} })
  control.host({ reopen: async () => 'http://127.0.0.1:5000' })
  control.setUpdate(async (version, onProgress) => {
    onProgress({ phase: 'downloading', percent: 50 })
    onProgress({ phase: 'switching', percent: 100 })
    return { ok: true, version, switching: true }
  })
  await control.start()
  t.after(() => control.close())

  const events = []
  const result = await requestDaemonStream({ dataDir, stateDir }, { action: 'update', version: '0.1.17' }, event => events.push(event.progress))
  assert.deepEqual(result, { ok: true, version: '0.1.17', switching: true })
  assert.deepEqual(events, [
    { phase: 'downloading', percent: 50 },
    { phase: 'switching', percent: 100 },
  ])
})
