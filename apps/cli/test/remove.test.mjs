import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { PassThrough } from 'node:stream'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { parseOptions } from '../src/options.mjs'
import { daemonControl } from '../src/daemon.mjs'
import {
  isMewFishConfig,
  planRemoval,
  removeMew,
  removeWindowsPathEntry,
  stripShellProfilePathBlock,
  windowsDeferredDeleteScript,
  windowsRemoveUserPathScript,
  windowsScheduledCommandsTaskName,
} from '../src/remove.mjs'

const exec = promisify(execFile)
const posix = { skip: process.platform === 'win32' }
const exists = async target => {
  try { await fs.lstat(target); return true }
  catch (error) { if (error.code === 'ENOENT') return false; throw error }
}

async function createPosixFixture(t, {
  withBootstrap = true,
  bootstrapMarker = 'mew-bootstrap-v1',
  unrelatedMewWrapper = false,
  platform = 'linux',
  kernel = '6.6.0-linux',
} = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-remove-posix-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const home = path.join(dir, 'home')
  const workspace = path.join(dir, 'my-workspace')
  const dataDir = path.join(home, '.local/share/mew')
  const cacheDir = `${dataDir}.runtimes`
  const installDir = `${dataDir}.installation`
  const postgresDir = `${dataDir}.postgres`
  const configDir = path.join(home, '.config/mew')
  const stateDir = path.join(home, '.local/state/mew')
  const xdgCacheDir = path.join(home, '.cache/mew')
  const bootstrapDir = path.join(home, '.local/share/mew-bootstrap')
  const binDir = path.join(home, '.local/bin')
  const fishDir = path.join(home, '.config/fish/conf.d')

  for (const folder of [
    home, workspace, dataDir, cacheDir, installDir, path.join(postgresDir, 'cluster'),
    configDir, stateDir, xdgCacheDir, binDir, fishDir,
  ]) {
    await fs.mkdir(folder, { recursive: true })
  }
  await fs.writeFile(path.join(workspace, 'project.txt'), 'keep my project\n')
  await fs.writeFile(path.join(dataDir, 'accounts.json'), '{"users":[]}\n')
  await fs.writeFile(path.join(cacheDir, 'runtime.txt'), 'runtime\n')
  await fs.writeFile(path.join(installDir, 'settings.env'), 'MEW_TEAM_PORT=5000\n')
  await fs.writeFile(path.join(postgresDir, 'installation.json'), '{"version":1}\n')
  await fs.writeFile(path.join(configDir, 'config.env'), 'MEW_TEAM_PORT=5000\n')
  await fs.writeFile(path.join(stateDir, 'mew.log'), 'started\n')
  await fs.writeFile(path.join(xdgCacheDir, 'cache.bin'), 'cached\n')

  if (withBootstrap) {
    await fs.mkdir(path.join(bootstrapDir, 'node/bin'), { recursive: true })
    await fs.writeFile(path.join(bootstrapDir, '.mew-bootstrap'), `${bootstrapMarker}\n`)
    await fs.writeFile(path.join(bootstrapDir, 'node/bin/node'), '#!/bin/sh\n')
  }

  await fs.writeFile(path.join(binDir, 'mew-ide'), '#!/bin/sh\n# Mew bootstrap launcher\nexec echo ok\n', { mode: 0o700 })
  if (unrelatedMewWrapper) {
    await fs.writeFile(path.join(binDir, 'mew'), '#!/bin/sh\n# Other tool\nexec echo other\n', { mode: 0o700 })
  } else {
    await fs.writeFile(path.join(binDir, 'mew'), '#!/bin/sh\n# Mew bootstrap launcher\nexec echo ok\n', { mode: 0o700 })
  }

  await fs.writeFile(
    path.join(home, '.zshrc'),
    'export EDITOR=vim\n\n# Mew CLI\ncase ":${PATH}:" in\n  *:"$HOME/.local/bin":*) ;;\n  *) export PATH="$HOME/.local/bin":"$PATH" ;;\nesac\nexport FOO=bar\n',
  )
  await fs.writeFile(path.join(fishDir, 'mew.fish'), '# Mew CLI\nfish_add_path -g "$HOME/.local/bin"\n')

  const env = {
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_DATA_HOME: path.join(home, '.local/share'),
    XDG_STATE_HOME: path.join(home, '.local/state'),
    XDG_CACHE_HOME: path.join(home, '.cache'),
    MEW_INSTALL_DIR: bootstrapDir,
    MEW_INSTALL_BIN_DIR: binDir,
    WSL_DISTRO_NAME: /microsoft/i.test(kernel) ? 'Ubuntu' : '',
  }
  const options = parseOptions(['remove'], { cwd: workspace, env, home, platform })
  return {
    dir, home, workspace, dataDir, cacheDir, installDir, postgresDir,
    configDir, stateDir, xdgCacheDir, bootstrapDir, binDir, fishDir, env, options, platform, kernel,
  }
}

test('parseOptions supports remove, uninstall alias, and removal flags while rejecting invalid combinations', () => {
  const cwd = os.tmpdir()
  const removed = parseOptions(['remove', '--keep-data', '-y', '--dry-run'], { cwd })
  assert.equal(removed.action, 'remove')
  assert.equal(removed.keepData, true)
  assert.equal(removed.yes, true)
  assert.equal(removed.dryRun, true)

  const uninstalled = parseOptions(['uninstall', '--yes'], { cwd })
  assert.equal(uninstalled.action, 'remove')
  assert.equal(uninstalled.yes, true)
  assert.equal(uninstalled.keepData, false)

  // Missing workspace path is allowed for remove (same as stop/status/disable-autostart)
  const missingWorkspace = parseOptions(['remove', '--workspace', path.join(cwd, 'does-not-exist-mew-ws')], { cwd })
  assert.equal(missingWorkspace.action, 'remove')

  assert.throws(() => parseOptions(['start', '--keep-data'], { cwd }), /only be used with remove or uninstall/)
  assert.throws(() => parseOptions(['stop', '--yes'], { cwd }), /only be used with remove or uninstall/)
  assert.throws(() => parseOptions(['status', '--dry-run'], { cwd }), /only be used with remove or uninstall/)
})

test('stripShellProfilePathBlock and removeWindowsPathEntry remove only Mew entries', () => {
  const rc = [
    'export PATH="/custom:$PATH"',
    '# Mew CLI',
    'case ":${PATH}:" in',
    '  *:"$HOME/.local/bin":*) ;;',
    '  *) export PATH="$HOME/.local/bin":"$PATH" ;;',
    'esac',
    'alias ll="ls -la"',
    '',
  ].join('\n')
  const stripped = stripShellProfilePathBlock(rc)
  assert.equal(stripped.changed, true)
  assert.equal(stripped.content, 'export PATH="/custom:$PATH"\nalias ll="ls -la"\n')
  assert.equal(stripShellProfilePathBlock(stripped.content).changed, false)

  assert.equal(isMewFishConfig('# Mew CLI\nfish_add_path -g "/tmp/bin"\n'), true)
  assert.equal(isMewFishConfig('# Mew CLI\nfish_add_path -g "/tmp/bin"\nset -gx CUSTOM 1\n'), false)

  const winPath = removeWindowsPathEntry('C:\\Tools;C:\\Users\\Me\\AppData\\Local\\mew-bootstrap\\;C:\\Windows\\System32', 'c:\\users\\me\\appdata\\local\\mew-bootstrap')
  assert.equal(winPath.changed, true)
  assert.equal(winPath.path, 'C:\\Tools;C:\\Windows\\System32')
})

test('full POSIX removal stops daemon, unregisters startup, removes data/program/wrappers/PATH, and preserves workspace and unrelated files', posix, async t => {
  const f = await createPosixFixture(t, { unrelatedMewWrapper: true })
  let stoppedByControl = false
  const control = daemonControl(f.options, {
    shutdown: () => {
      stoppedByControl = true
      void control.close()
    },
  })
  await control.start()
  t.after(() => control.close())

  // Create systemd unit so plan detects autostart
  const planBefore = await planRemoval(f.options, { env: f.env, platform: 'linux', home: f.home, kernel: f.kernel, user: 'tester' })
  await fs.mkdir(path.dirname(planBefore.autostart.path), { recursive: true })
  await fs.writeFile(planBefore.autostart.path, '[Unit]\nDescription=Mew workspace\n')

  const calls = []
  const logs = []
  const result = await removeMew({ ...f.options, yes: true }, {
    env: f.env,
    platform: 'linux',
    home: f.home,
    kernel: f.kernel,
    user: 'tester',
    log: line => logs.push(line),
    warn: line => logs.push(line),
    run: async (cmd, args) => { calls.push([cmd, args]); return { code: 0, stdout: '', stderr: '' } },
    waitMs: 3000,
    pollMs: 25,
  })

  assert.equal(result.removed, true)
  assert.equal(stoppedByControl, true)
  assert.ok(calls.some(([cmd, args]) => cmd === 'systemctl' && args.includes('disable')))
  assert.ok(calls.some(([cmd, args]) => cmd === 'systemctl' && args.includes('daemon-reload')))
  assert.equal(await exists(planBefore.autostart.path), false)
  for (const gone of [f.dataDir, f.cacheDir, f.installDir, f.postgresDir, f.configDir, f.stateDir, f.xdgCacheDir, f.bootstrapDir, path.join(f.binDir, 'mew-ide'), path.join(f.fishDir, 'mew.fish')]) {
    assert.equal(await exists(gone), false, `expected removed: ${gone}`)
  }
  // Unrelated mew wrapper and user workspace MUST be preserved!
  assert.equal(await exists(path.join(f.binDir, 'mew')), true)
  assert.equal(await fs.readFile(path.join(f.workspace, 'project.txt'), 'utf8'), 'keep my project\n')
  const zshrc = await fs.readFile(path.join(f.home, '.zshrc'), 'utf8')
  assert.equal(zshrc, 'export EDITOR=vim\n\nexport FOO=bar\n')
  assert.ok(logs.some(line => line.includes('Mew was completely removed.')))
})

test('--keep-data removes program/runtime/wrappers/PATH/autostart while preserving accounts, Postgres, config, and workspace', posix, async t => {
  const f = await createPosixFixture(t, { platform: 'darwin', kernel: '24.0.0' })
  const planBefore = await planRemoval(f.options, { env: f.env, platform: 'darwin', home: f.home, kernel: f.kernel, user: 'tester' })
  await fs.mkdir(path.dirname(planBefore.autostart.path), { recursive: true })
  await fs.writeFile(planBefore.autostart.path, '<plist/>')

  const calls = []
  const result = await removeMew({ ...f.options, keepData: true, yes: true }, {
    env: f.env,
    platform: 'darwin',
    home: f.home,
    kernel: f.kernel,
    user: 'tester',
    uid: 501,
    log: () => {},
    warn: () => {},
    request: async () => null,
    run: async (cmd, args) => { calls.push([cmd, args]); return { code: 0, stdout: '', stderr: '' } },
  })

  assert.equal(result.removed, true)
  assert.ok(calls.some(([cmd, args]) => cmd === 'launchctl' && args[0] === 'bootout' && args[1].startsWith('gui/501/run.mew.workspace.')))
  assert.equal(await exists(planBefore.autostart.path), false)
  // Removed
  for (const gone of [f.cacheDir, f.installDir, f.bootstrapDir, path.join(f.binDir, 'mew'), path.join(f.binDir, 'mew-ide'), path.join(f.fishDir, 'mew.fish')]) {
    assert.equal(await exists(gone), false, `expected removed: ${gone}`)
  }
  // Preserved
  for (const kept of [f.dataDir, f.postgresDir, f.configDir, f.stateDir, f.xdgCacheDir, path.join(f.workspace, 'project.txt')]) {
    assert.equal(await exists(kept), true, `expected preserved: ${kept}`)
  }
})

test('safety confirmation guards dry-run, non-TTY without --yes, and interactive cancel vs confirm', posix, async t => {
  const f = await createPosixFixture(t)
  // 1. --dry-run changes nothing
  const dry = await removeMew({ ...f.options, dryRun: true }, {
    env: f.env, platform: 'linux', home: f.home, kernel: f.kernel, user: 'tester',
    log: () => {}, request: async () => null,
  })
  assert.equal(dry.dryRun, true)
  assert.equal(dry.removed, false)
  assert.equal(await exists(f.dataDir), true)
  assert.equal(await exists(f.bootstrapDir), true)

  // 2. Non-TTY without --yes refuses
  const nonTty = new PassThrough()
  nonTty.isTTY = false
  await assert.rejects(
    removeMew(f.options, {
      env: f.env, platform: 'linux', home: f.home, kernel: f.kernel, user: 'tester',
      stdin: nonTty, stdout: new PassThrough(), log: () => {}, request: async () => null,
    }),
    /non-interactive terminal/,
  )
  assert.equal(await exists(f.dataDir), true)

  // 3. Interactive TTY answering 'n' cancels
  const ttyNo = new PassThrough()
  ttyNo.isTTY = true
  ttyNo.end('n\n')
  const cancelled = await removeMew(f.options, {
    env: f.env, platform: 'linux', home: f.home, kernel: f.kernel, user: 'tester',
    stdin: ttyNo, stdout: new PassThrough(), log: () => {}, request: async () => null,
  })
  assert.equal(cancelled.cancelled, true)
  assert.equal(cancelled.removed, false)
  assert.equal(await exists(f.dataDir), true)

  // 4. Interactive TTY answering 'y' removes
  const ttyYes = new PassThrough()
  ttyYes.isTTY = true
  ttyYes.end('y\n')
  const confirmed = await removeMew(f.options, {
    env: f.env, platform: 'linux', home: f.home, kernel: f.kernel, user: 'tester',
    stdin: ttyYes, stdout: new PassThrough(), log: () => {}, request: async () => null,
    run: async () => ({ code: 0, stdout: '', stderr: '' }),
  })
  assert.equal(confirmed.removed, true)
  assert.equal(await exists(f.dataDir), false)
  assert.equal(await exists(f.workspace), true)
})

test('unmarked bootstrap directory is preserved instead of deleted', posix, async t => {
  const f = await createPosixFixture(t, { bootstrapMarker: 'unrelated-marker' })
  await removeMew({ ...f.options, yes: true }, {
    env: f.env, platform: 'linux', home: f.home, kernel: f.kernel, user: 'tester',
    log: () => {}, request: async () => null, run: async () => ({ code: 0, stdout: '', stderr: '' }),
  })
  assert.equal(await exists(f.bootstrapDir), true)
})

test('Windows native removal cleans scheduled tasks, User Path, data dirs, and schedules deferred self-deletion while preserving unrelated mew.cmd', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-remove-win-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const localAppData = path.join(dir, 'LocalAppData')
  const home = path.join(dir, 'UserHome')
  const workspace = path.join(dir, 'workspace')
  const mewRoot = path.join(localAppData, 'mew')
  const dataDir = path.join(mewRoot, 'data')
  const cacheDir = `${dataDir}.runtimes`
  const installDir = `${dataDir}.installation`
  const configDir = path.join(mewRoot, 'config')
  const stateDir = path.join(mewRoot, 'state')
  const appCacheDir = path.join(mewRoot, 'cache')
  const bootstrapDir = path.join(localAppData, 'mew-bootstrap')
  const fakeNode = path.join(bootstrapDir, 'node', 'node-v24.21.0-x64.exe')

  for (const folder of [home, workspace, dataDir, cacheDir, installDir, configDir, stateDir, appCacheDir, path.dirname(fakeNode)]) {
    await fs.mkdir(folder, { recursive: true })
  }
  await fs.writeFile(path.join(workspace, 'code.ts'), 'export {}\n')
  await fs.writeFile(path.join(dataDir, 'accounts.json'), '{}')
  await fs.writeFile(path.join(configDir, 'config.env'), 'MEW_TEAM_PORT=5000\n')
  await fs.writeFile(path.join(bootstrapDir, '.mew-bootstrap'), 'mew-powershell-v1\r\n')
  await fs.writeFile(path.join(bootstrapDir, 'mew-ide.cmd'), '@echo off\r\n@rem Mew PowerShell bootstrap launcher\r\n')
  await fs.writeFile(path.join(bootstrapDir, 'mew.cmd'), '@echo off\r\n@rem Unrelated custom tool\r\n')
  await fs.writeFile(fakeNode, 'binary')

  const env = { LOCALAPPDATA: localAppData, SystemRoot: 'C:\\Windows', USERNAME: 'tester' }
  const options = {
    action: 'remove',
    workspace,
    dataDir,
    cacheDir,
    stateDir,
    keepData: false,
    yes: true,
    dryRun: false,
    nativeWindows: true,
    port: 5000,
  }

  const psScripts = []
  const deferredCalls = []
  const result = await removeMew(options, {
    env,
    platform: 'win32',
    home,
    execPath: fakeNode,
    packageRoot: path.join(bootstrapDir, 'cli', '0.1.8'),
    log: () => {},
    warn: () => {},
    request: async () => null,
    run: async (cmd, args) => {
      const encodedIndex = args.indexOf('-EncodedCommand')
      const decoded = encodedIndex >= 0 ? Buffer.from(args[encodedIndex + 1], 'base64').toString('utf16le') : ''
      psScripts.push({ cmd, decoded })
      return { code: 0, stdout: '', stderr: '' }
    },
    scheduleDeferredDelete: (root, targets) => deferredCalls.push({ root, targets }),
  })

  assert.equal(result.removed, true)
  assert.equal(result.plan.deferred, true)
  assert.equal(result.plan.bootstrap.removeWholeDir, false)
  assert.deepEqual(result.plan.preservedWrappers, [path.join(bootstrapDir, 'mew.cmd')])
  assert.equal(deferredCalls.length, 1)
  assert.equal(deferredCalls[0].root, bootstrapDir)
  assert.ok(!deferredCalls[0].targets.includes(bootstrapDir))
  assert.ok(deferredCalls[0].targets.includes(path.join(bootstrapDir, 'mew-ide.cmd')))
  assert.equal(deferredCalls[0].targets.at(-1), path.join(bootstrapDir, '.mew-bootstrap'))

  // Verify PowerShell scripts: autostart task + scheduled commands task + User Path cleanup
  const cronTask = windowsScheduledCommandsTaskName(dataDir)
  assert.ok(psScripts.some(item => item.decoded.includes('Mew-Native-') && item.decoded.includes('Unregister-ScheduledTask')))
  assert.ok(psScripts.some(item => item.decoded.includes(cronTask) && item.decoded.includes('Unregister-ScheduledTask')))
  assert.ok(psScripts.some(item => item.decoded.includes("GetEnvironmentVariable('Path', 'User')")))

  // Data, config, state, cache, and empty parent mew dir are gone; workspace is intact
  for (const gone of [dataDir, cacheDir, installDir, configDir, stateDir, appCacheDir, mewRoot]) {
    assert.equal(await exists(gone), false, `expected removed: ${gone}`)
  }
  assert.equal(await exists(path.join(workspace, 'code.ts')), true)

  // Verify generated helper scripts contain safety marker check and Wait-Process
  const deferredScript = windowsDeferredDeleteScript(4321, bootstrapDir, deferredCalls[0].targets)
  assert.match(deferredScript, /mew-powershell-v1/)
  assert.match(deferredScript, /\$parentPid = 4321/)
  assert.match(deferredScript, /Wait-Process -Id \$parentPid/)
  assert.match(windowsRemoveUserPathScript(bootstrapDir), /SetEnvironmentVariable\('Path'/)
})

test('Termux and source ./mew remove/uninstall supports --dry-run, non-TTY guard, --keep-data, and full removal', posix, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-termux-remove-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const home = path.join(dir, 'home')
  const prefix = path.join(dir, 'usr')
  const bin = path.join(prefix, 'bin')
  const optDir = path.join(home, '.local/opt')
  const installCurrent = path.join(optDir, 'mew-termux-0.1.8')
  const installOld = path.join(optDir, 'mew-termux-0.1.7')
  const installUnrelated = path.join(optDir, 'mew-termux-custom')
  const configDir = path.join(home, '.config/mew')
  const dataDir = path.join(home, '.local/share/mew')
  const stateDir = path.join(home, '.local/state/mew')
  const cacheDir = path.join(home, '.cache/mew')
  const workspace = path.join(dir, 'projects')

  for (const folder of [bin, installCurrent, installOld, installUnrelated, configDir, dataDir, path.join(stateDir, 'postgres'), cacheDir, workspace]) {
    await fs.mkdir(folder, { recursive: true })
  }
  await fs.copyFile(new URL('../../../mew', import.meta.url), path.join(installCurrent, 'mew'))
  await fs.chmod(path.join(installCurrent, 'mew'), 0o755)
  await fs.writeFile(path.join(installCurrent, '.mew-termux-source'), 'checksum-1\n')
  await fs.writeFile(path.join(installOld, '.mew-termux-source'), 'checksum-0\n')
  await fs.writeFile(path.join(installUnrelated, 'keep.txt'), 'not-mew\n')
  await fs.writeFile(path.join(configDir, 'config.env'), `MEW_WORKSPACE=${workspace}\nMEW_TEAM_PORT=5000\n`)
  await fs.writeFile(path.join(dataDir, 'accounts.json'), '{}')
  await fs.writeFile(path.join(stateDir, 'postgres', 'PG_VERSION'), '18\n')
  await fs.writeFile(path.join(cacheDir, 'tmp'), '1')
  await fs.writeFile(path.join(workspace, 'note.md'), 'do not delete\n')

  const wrapperBody = `#!/bin/bash\n# Mew Termux launcher\nexec /bin/bash "${path.join(installCurrent, 'mew')}" "$@"\n`
  await fs.writeFile(path.join(bin, 'mew'), wrapperBody, { mode: 0o755 })
  await fs.writeFile(path.join(bin, 'mew-ide'), '#!/bin/bash\n# Unrelated command\n', { mode: 0o755 })

  const env = {
    PATH: process.env.PATH || '/usr/bin:/bin',
    HOME: home,
    PREFIX: prefix,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_DATA_HOME: path.join(home, '.local/share'),
    XDG_STATE_HOME: path.join(home, '.local/state'),
    XDG_CACHE_HOME: path.join(home, '.cache'),
  }
  const runMew = args => exec(path.join(bin, 'mew'), args, { cwd: dir, env })

  // 1. Dry run
  const dry = await runMew(['remove', '--dry-run'])
  assert.match(dry.stdout, /Dry run complete/)
  assert.match(dry.stdout, /User workspace folders are never deleted/)
  assert.equal(await exists(installCurrent), true)
  assert.equal(await exists(dataDir), true)

  // 2. Non-TTY refusal without --yes
  await assert.rejects(runMew(['remove']), error => /non-interactive terminal/.test(error.stderr))
  assert.equal(await exists(installCurrent), true)

  // 3. --keep-data removes Termux install dirs & verified wrapper, preserves data & unrelated wrapper & unmarked dir
  await runMew(['remove', '--keep-data', '--yes'])
  assert.equal(await exists(installCurrent), false)
  assert.equal(await exists(installOld), false)
  assert.equal(await exists(path.join(bin, 'mew')), false)
  assert.equal(await exists(path.join(bin, 'mew-ide')), true)
  assert.equal(await exists(installUnrelated), true)
  assert.equal(await exists(dataDir), true)
  assert.equal(await exists(configDir), true)
  assert.equal(await exists(stateDir), true)

  // 4. Recreate source clone (without .mew-termux-source) and run `uninstall --yes`: removes data, preserves source repo & workspace
  const repoClone = path.join(dir, 'repo-clone')
  await fs.mkdir(repoClone, { recursive: true })
  await fs.copyFile(new URL('../../../mew', import.meta.url), path.join(repoClone, 'mew'))
  await fs.chmod(path.join(repoClone, 'mew'), 0o755)
  const full = await exec(path.join(repoClone, 'mew'), ['uninstall', '--yes'], { cwd: dir, env })
  assert.match(full.stdout, /Source repository preserved/)
  assert.equal(await exists(repoClone), true)
  assert.equal(await exists(dataDir), false)
  assert.equal(await exists(configDir), false)
  assert.equal(await exists(stateDir), false)
  assert.equal(await exists(cacheDir), false)
  assert.equal(await exists(path.join(workspace, 'note.md')), true)
})

test('live server.lock prevents deleting dataDir in both CLI and ./mew remove', posix, async t => {
  const f = await createPosixFixture(t)
  await fs.writeFile(path.join(f.dataDir, 'server.lock'), JSON.stringify({ pid: 999999, token: 'tok' }))
  await assert.rejects(
    removeMew({ ...f.options, yes: true }, {
      env: f.env, platform: 'linux', home: f.home, kernel: f.kernel, user: 'tester',
      log: () => {}, request: async () => null, alive: pid => pid === 999999,
    }),
    /still holds server\.lock/,
  )
  assert.equal(await exists(f.dataDir), true)

  // Also test ./mew remove refusing when server.lock holds current test process PID
  const repoClone = path.join(f.dir, 'repo-lock-test')
  await fs.mkdir(repoClone, { recursive: true })
  await fs.copyFile(new URL('../../../mew', import.meta.url), path.join(repoClone, 'mew'))
  await fs.chmod(path.join(repoClone, 'mew'), 0o755)
  await fs.writeFile(path.join(f.dataDir, 'server.lock'), JSON.stringify({ pid: process.pid, token: 'tok' }))
  const cleanEnv = {
    PATH: process.env.PATH || '/usr/bin:/bin',
    HOME: f.home,
    XDG_CONFIG_HOME: f.env.XDG_CONFIG_HOME,
    XDG_DATA_HOME: f.env.XDG_DATA_HOME,
    XDG_STATE_HOME: f.env.XDG_STATE_HOME,
    XDG_CACHE_HOME: f.env.XDG_CACHE_HOME,
  }
  await assert.rejects(
    exec(path.join(repoClone, 'mew'), ['remove', '--yes'], { cwd: f.dir, env: cleanEnv }),
    error => /still holds server\.lock/.test(error.stderr),
  )
  assert.equal(await exists(f.dataDir), true)
})
