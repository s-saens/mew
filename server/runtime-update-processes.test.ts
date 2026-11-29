import { strict as assert } from 'node:assert'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { classifyRuntimeUpdateProcess, discoverRuntimeUpdateProcesses, stopApprovedUpdateProcesses, stopRuntimeUpdateProcesses, type RuntimeUpdateProcess } from './runtime-update-processes.ts'
import { type ProcessImage, windowsProcessArguments } from './platform/update-process-inventory.ts'

test('update process review selects exact installed images, verified script entries and Mew supervisors', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-update-processes-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const file = (relative: string) => {
    const target = path.join(root, relative)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, '')
    const real = fs.realpathSync(target)
    return process.platform === 'win32' ? real.toLowerCase() : real
  }
  const cli = file('standalone/releases/current/bin/codex'), daemon = file('app-server-daemon/releases/current/bin/codex')
  const adapter = file('bundled connector/index.js'), decoyHost = file('other/server/agentHost.ts')
  const targets = new Map([[cli, 'Codex CLI'], [adapter, 'Codex ACP']])
  const image = (executable: string, args: string[], start = '88'): ProcessImage => ({ pid: process.pid + 20, start, executable, args })
  const classify = (row: ProcessImage) => classifyRuntimeUpdateProcess('codex', row, targets)
  assert.equal(classify(image(cli, ['codex', 'app-server']))?.label, 'Codex CLI')
  assert.equal(classify(image(daemon, ['codex', 'app-server', 'daemon'])), undefined)
  assert.equal(classify(image(process.execPath, ['node', adapter]))?.label, 'Codex ACP')
  assert.equal(classify(image(process.execPath, ['node', decoyHost, cli, adapter])), undefined)
  const host = path.join(import.meta.dirname, 'agentHost.ts')
  const olderNode = file('node-22/bin/' + (process.platform === 'win32' ? 'node.exe' : 'node'))
  for (const node of [process.execPath, olderNode]) {
    assert.equal(classify(image(node, ['node', host, '--host', 'codex', 'tab-1', root]))?.label, `Mew Codex · ${path.basename(root)} · tab-1`)
  }
  assert.equal(classify(image(process.execPath, ['node', host, '--host', 'claude', 'tab-1', root])), undefined)
  assert.equal(classify(image(process.execPath, ['node', decoyHost, '--host', 'codex', 'tab-1', root])), undefined)
  assert.equal(classify(image(process.execPath, ['node', '-e', adapter])), undefined)
  assert.notEqual(classify(image(cli, ['codex'], '88'))?.identity, classify(image(cli, ['codex'], '89'))?.identity)
})

test('Cursor exec launcher verifies the selected release Node and index.js together; OpenCode finds its installed npm binary', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-update-launchers-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const fixture = (name: string, contents = '') => {
    const file = path.join(root, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, contents, { mode: 0o755 })
    return file
  }
  const configure = (key: string, value: string) => {
    const previous = process.env[key]
    process.env[key] = value
    t.after(() => {
      if (previous === undefined) delete process.env[key]
      else process.env[key] = previous
    })
  }
  const release = 'cursor-agent/versions/selected/'
  const launcher = fixture(release + 'cursor-agent')
  const node = fixture(release + (process.platform === 'win32' ? 'node.exe' : 'node')), entry = fixture(release + 'index.js')
  const image = (executable: string, args: string[]): ProcessImage => ({ pid: process.pid + 1, start: '123', executable, args })
  configure('MEW_AGENT_CURSOR_CMD', launcher)
  for (const flags of [[], ['--use-system-ca']]) {
    assert.ok(classifyRuntimeUpdateProcess('cursor', image(node, [launcher, ...flags, entry, 'acp'])))
    assert.equal(classifyRuntimeUpdateProcess('cursor', image(process.execPath, [launcher, ...flags, entry])), undefined)
    assert.equal(classifyRuntimeUpdateProcess('cursor', image(node, [launcher, ...flags, fixture('other/index.js')])), undefined)
  }
  const pkg = 'node_modules/opencode-ai/'
  const cli = fixture(pkg + 'bin/opencode')
  fixture(pkg + 'package.json', JSON.stringify({ name: 'opencode-ai', optionalDependencies: { 'opencode-linux-x64': '1.2.0' } }))
  fixture('node_modules/opencode-linux-x64/package.json', JSON.stringify({ name: 'opencode-linux-x64' }))
  const native = fixture('node_modules/opencode-linux-x64/bin/' + (process.platform === 'win32' ? 'opencode.exe' : 'opencode'))
  configure('MEW_AGENT_OPENCODE_CMD', cli)
  assert.ok(classifyRuntimeUpdateProcess('opencode', image(native, [native, 'acp'])))
  assert.equal(classifyRuntimeUpdateProcess('opencode', image(fixture('other/bin/opencode'), [native, 'acp'])), undefined)
})

test('only confirmed identities are signalled and PID reuse during shutdown does not trigger further signals', async () => {
  const row = (pid: number, identity: string): RuntimeUpdateProcess => ({ pid, identity, label: 'Codex CLI' })
  const approved = [row(77, 'original'), row(78, 'already-gone'), row(79, 'reused')]
  const running = new Map([[77, approved[0]], [79, row(79, 'different')], [80, row(80, 'new')]])
  const signalled: number[] = []
  await stopApprovedUpdateProcesses(approved, async pid => pid === undefined ? [...running.values()] : running.has(pid) ? [running.get(pid)!] : [], pid => {
    signalled.push(pid)
    running.set(pid, row(pid, 'replacement'))
  }, 0)
  assert.deepEqual(signalled, [77])
  await assert.rejects(stopApprovedUpdateProcesses([running.get(80)!], async () => [running.get(80)!], () => {}, 0), /PID 80/)
})

test('Windows process arguments keep quoted script paths and escaped quotes within their arguments', () => {
  assert.deepEqual(windowsProcessArguments(String.raw`"C:\Program Files\node.exe" "C:\My Agent\index.js" --host codex`), [String.raw`C:\Program Files\node.exe`, String.raw`C:\My Agent\index.js`, '--host', 'codex'])
  assert.deepEqual(windowsProcessArguments(String.raw`node task.js "text \"quoted\" with spaces" ""`), ['node', 'task.js', 'text "quoted" with spaces', ''])
})

test('OS inventory and confirmed stop affect only the selected test-owned process', { skip: !['linux', 'darwin'].includes(process.platform), timeout: 20_000 }, async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-prime-update-'))
  const binary = path.join(directory, 'prime-agent'), unrelated = path.join(directory, 'other', 'prime-agent')
  fs.mkdirSync(path.dirname(unrelated))
  for (const name of [binary, unrelated]) fs.copyFileSync('/bin/sleep', name)
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  const oldCli = process.env.MEW_PRIME_AGENT_EXECUTABLE
  process.env.MEW_PRIME_AGENT_EXECUTABLE = binary
  t.after(() => {
    if (oldCli === undefined) delete process.env.MEW_PRIME_AGENT_EXECUTABLE
    else process.env.MEW_PRIME_AGENT_EXECUTABLE = oldCli
  })
  const launch = async (command: string) => {
    const child = spawn(command, ['60'], { stdio: 'ignore' })
    const exited = once(child, 'exit')
    t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill(); await exited })
    await once(child, 'spawn')
    return { child, exited }
  }
  const selected = await launch(binary), keep = await launch(binary), other = await launch(unrelated)
  const candidates = await discoverRuntimeUpdateProcesses('prime')
  const approved = candidates.filter(row => row.pid === selected.child.pid)
  assert.equal(approved.length, 1)
  assert.ok(candidates.some(row => row.pid === keep.child.pid))
  assert.ok(!candidates.some(row => row.pid === other.child.pid))
  await stopRuntimeUpdateProcesses('prime', approved)
  assert.deepEqual(await selected.exited, [null, 'SIGTERM'])
  assert.equal(keep.child.signalCode, null)
  assert.equal(other.child.signalCode, null)
})
