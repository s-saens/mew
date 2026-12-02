import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import { execFile, spawn } from 'node:child_process'
import { promisify, stripVTControlCharacters } from 'node:util'
import { randomUUID } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { spawnHostProcess, stopProcessGroup, execHostFile } from './platform/process.ts'

const enabled = process.platform === 'win32' && process.env.MEW_TEST_WINDOWS_NATIVE === '1'
const execute = promisify(execFile)
test('Windows job host preserves Unicode and literal argv and contains detached descendants', { skip: !enabled }, async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-win-job-'))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  const args = ['한글😀', 'a & b | % ^ !', 'a"b', 'C:\\trailing\\', "O'Brien"]
  const result = await execHostFile(process.execPath, ['-e', 'process.stdout.write(JSON.stringify(process.argv.slice(1)))', ...args], { timeout: 5000 })
  assert.deepEqual(JSON.parse(result.stdout), args)
  const script = `const {spawn}=require('node:child_process'); const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{detached:true,stdio:'ignore'}); console.log(JSON.stringify({parent:process.pid,child:c.pid})); setInterval(()=>{},1000)`
  const child = spawnHostProcess(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'pipe'] })
  const data = await once(child.stdout!, 'data')
  const pids = JSON.parse(data[0].toString())
  const closed = once(child, 'close')
  child.kill('SIGKILL'); await closed
  for (const pid of [pids.parent, pids.child]) {
    let alive = true
    for (let i = 0; i < 50; i++) {
      try { process.kill(pid, 0) } catch { alive = false; break }
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    if (alive) stopProcessGroup(pid)
    assert.equal(alive, false)
  }
})

test('Windows npm cmd shims preserve shell metacharacters as arguments', { skip: !enabled }, async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mew win shim '))
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  const bin = path.join(directory, 'node_modules', '.bin')
  fs.mkdirSync(bin, { recursive: true })
  const report = path.join(directory, 'node_modules', 'report.js')
  fs.writeFileSync(report, 'process.stdout.write(JSON.stringify(process.argv.slice(2)))')
  const shim = path.join(bin, 'fixture.cmd')
  fs.writeFileSync(shim, `@echo off\r\n"${process.execPath}" "%~dp0\\..\\report.js" %*\r\n`)
  const args = ['한글😀', 'a & b | % ^ !', 'a"b', 'C:\\trailing\\']
  const result = await execHostFile(shim, args, { timeout: 5000 })
  assert.deepEqual(JSON.parse(result.stdout), args)
})

test('Windows job owner stops its child when the non-detached parent abruptly exits', { skip: !enabled, timeout: 15000 }, async t => {
  const fixture = fileURLToPath(new URL('./platform/process.ts', import.meta.url))
  const script = `import {spawnHostProcess} from ${JSON.stringify(pathToFileURL(fixture).href)}; const c=spawnHostProcess(process.execPath,['-e','console.log(process.pid); setInterval(()=>{},1000)'],{stdio:['ignore','pipe','ignore']}); c.stdout.on('data',d=>process.stdout.write(d)); setInterval(()=>{},1000)`
  const parent = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'pipe'] })
  t.after(() => { if (parent.exitCode === null) parent.kill('SIGKILL') })
  const pid = Number((await once(parent.stdout!, 'data'))[0].toString().trim())
  const closed = once(parent, 'close'); parent.kill('SIGKILL'); await closed
  let alive = true
  for (let i = 0; i < 100; i++) {
    try { process.kill(pid, 0) } catch { alive = false; break }
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  if (alive) stopProcessGroup(pid)
  assert.equal(alive, false)
})

test('Windows psmux persists, accepts terminal input, captures Unicode and attaches through ConPTY', { skip: !enabled, timeout: 45000 }, async t => {
  const previous = process.env.MEW_MULTIPLEXER_NAMESPACE
  process.env.MEW_MULTIPLEXER_NAMESPACE = `mew-fixture-${randomUUID()}`
  const { terminalBackend } = await import('../packages/tmux-term/src/server/backends/index.ts')
  const { createTmuxManager } = await import('../packages/tmux-term/src/server/tmux.ts')
  const pty = await import('node-pty')
  const manager = createTmuxManager({ cwd: os.tmpdir() })
  let terminal: {
    kill(): void
    _agent?: {
      _closeTimeout?: ReturnType<typeof setTimeout>
      _inSocket?: { destroy?: () => void }
      _outSocket?: { destroy?: () => void }
      _conoutSocketWorker?: {
        _drainTimeout?: ReturnType<typeof setTimeout>
        _worker?: { terminate?: () => Promise<number> }
      }
    }
  } | undefined
  let exited: { exitCode: number; signal?: number } | undefined
  t.after(async () => {
    await execute(terminalBackend.binary, terminalBackend.controlArgs(['kill-server'])).catch(() => {})
    for (let i = 0; i < 20 && !exited; i++) await new Promise(resolve => setTimeout(resolve, 100))
    if (terminal && !exited) try { terminal.kill() } catch { /* closed */ }
    const agent = terminal?._agent
    if (agent?._closeTimeout) clearTimeout(agent._closeTimeout)
    if (agent?._conoutSocketWorker?._drainTimeout) clearTimeout(agent._conoutSocketWorker._drainTimeout)
    try { agent?._inSocket?.destroy?.() } catch { /* closed */ }
    try { agent?._outSocket?.destroy?.() } catch { /* closed */ }
    await agent?._conoutSocketWorker?._worker?.terminate?.().catch(() => {})
    if (previous === undefined) delete process.env.MEW_MULTIPLEXER_NAMESPACE; else process.env.MEW_MULTIPLEXER_NAMESPACE = previous
  })
  await manager.create('fixture')
  await manager.sendInput('fixture', "[Console]::WriteLine('fixture 한글😀 ready')")
  let capture = ''
  for (let i = 0; i < 100; i++) {
    capture = await manager.capture('fixture')
    if (capture.includes('fixture 한글😀 ready')) break
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  assert.ok(capture.includes('fixture 한글😀 ready'))
  assert.ok((await manager.list()).some(session => session.name === 'fixture'))
  const attached = pty.spawn(terminalBackend.binary, terminalBackend.controlArgs(['attach-session', '-t', 'fixture']), { cols: 80, rows: 24, cwd: os.tmpdir(), env: process.env as Record<string, string> })
  terminal = attached as typeof terminal
  let data = ''; attached.onData(chunk => { data += chunk })
  attached.onExit(info => { exited = info })
  for (let i = 0; i < 50 && !data && !exited; i++) await new Promise(resolve => setTimeout(resolve, 100))
  if (!exited) {
    attached.resize(100, 30)
    attached.write("[Console]::WriteLine('attached-' + 'fixture')\r")
  }
  for (let i = 0; i < 100 && !stripVTControlCharacters(data).includes('attached-fixture') && !exited; i++) await new Promise(resolve => setTimeout(resolve, 100))
  const text = stripVTControlCharacters(data)
  assert.ok(text.includes('attached-fixture'), `Expected ConPTY output to include attached-fixture (exited=${JSON.stringify(exited)}): ${JSON.stringify(text.slice(-400))}`)
})

test('Windows command runner archives final output, explicit exit, and cancellation', { skip: !enabled, timeout: 45000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-win-runner-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  const runner = fileURLToPath(new URL('./agent-command-runner.ts', import.meta.url))
  async function run(command: string, cancel = false) {
    const directory = path.join(root, randomUUID()); fs.mkdirSync(directory)
    fs.writeFileSync(path.join(directory, 'record.json'), JSON.stringify({ command, cwd: directory, session: 'fixture-absent', state: 'running' }))
    const child = spawnHostProcess(process.execPath, [runner, directory], { stdio: ['ignore', 'pipe', 'pipe'] })
    const exited = once(child, 'close')
    let stderr = ''
    child.stdout!.resume()
    child.stderr!.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-1000) })
    t.after(async () => {
      if (child.exitCode === null && child.pid) {
        stopProcessGroup(child.pid)
        await Promise.race([exited.catch(() => {}), new Promise(resolve => setTimeout(resolve, 1500))])
      }
    })
    if (cancel) {
      for (let i = 0; i < 100 && !fs.existsSync(path.join(directory, 'started')); i++) await new Promise(resolve => setTimeout(resolve, 50))
      assert.ok(fs.existsSync(path.join(directory, 'started')), `Expected started marker in ${directory}; stderr=${JSON.stringify(stderr)}`)
      fs.writeFileSync(path.join(directory, 'stop'), '')
    }
    const done = await Promise.race([exited.then(() => true), new Promise<false>(resolve => setTimeout(() => resolve(false), 20_000))])
    assert.ok(done, `Runner did not exit within 20s (cancel=${cancel}, files=${JSON.stringify(fs.readdirSync(directory))}, stderr=${JSON.stringify(stderr)})`)
    return { record: JSON.parse(fs.readFileSync(path.join(directory, 'record.json'), 'utf8')), output: gunzipSync(fs.readFileSync(path.join(directory, 'output.gz'))).toString('utf8') }
  }
  const result = await run("1..2000 | ForEach-Object { [Console]::WriteLine('한글😀 fixture '+$_) }; [Console]::WriteLine('final fixture'); exit 23")
  assert.equal(result.record.state, 'failed'); assert.equal(result.record.exitCode, 23)
  assert.ok(result.output.includes('한글😀 fixture 2000')); assert.ok(result.output.includes('final fixture'))
  const cancelled = await run("[IO.File]::WriteAllText((Join-Path (Get-Location) 'started'),''); while($true){Start-Sleep -Milliseconds 100}", true)
  assert.equal(cancelled.record.state, 'interrupted'); assert.ok(cancelled.record.archived)
})
