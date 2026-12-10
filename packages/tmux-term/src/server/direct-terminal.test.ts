import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { WebSocket } from 'ws'
import { connectDirectTerminal, createDirectTerminal, directTerminalNames, directTerminalSpec, stopDirectTerminal } from './direct-terminal.ts'
import { ensureHerdrTerminal, findHerdrCoreExecutable, herdrCoreInstallSpec, herdrCoreInstallSupported, herdrTerminalName } from './herdr-core.ts'

class Client extends EventEmitter {
  readyState = WebSocket.OPEN
  output = ''
  code = 0
  terminated = false
  send(data: string) { this.output += data }
  close(code: number) { this.code = code; this.readyState = WebSocket.CLOSED; this.emit('close') }
  terminate() { this.terminated = true; this.readyState = WebSocket.CLOSED; this.emit('close') }
  input(data: string) { this.emit('message', Buffer.from(JSON.stringify({ type: 'input', data }))) }
  asSocket() { return this as unknown as WebSocket }
}

async function until(predicate: () => boolean) {
  for (let i = 0; i < 100 && !predicate(); i++) await delay(20)
  assert.ok(predicate(), 'timed out waiting for terminal output')
}

test('multiplexer commands use fixed arguments and shell needs no multiplexer', () => {
  assert.deepEqual(directTerminalSpec('zellij', 'fixture'), { command: 'zellij', args: ['attach', '--create', 'fixture'] })
  assert.deepEqual(directTerminalSpec('screen', 'fixture'), { command: 'screen', args: ['-D', '-RR', 'fixture'] })
  assert.deepEqual(directTerminalSpec('hc', 'mewdirect-0123456789abcdef01234567', { command: '/bin/herdr-core' }), {
    command: '/bin/herdr-core',
    args: ['attach', 'mew-0123456789abcdef01234567'],
  })
  assert.deepEqual(directTerminalSpec('hc', 'mewdirect-0123456789abcdef01234567', { command: '/bin/herdr-core', reattached: true }), {
    command: '/bin/herdr-core',
    args: ['attach', '--history', '500', 'mew-0123456789abcdef01234567'],
  })
  assert.notEqual(directTerminalSpec('shell', 'fixture').command, 'tmux')
})

test('herdr-core names stay within 32 lowercase chars and avoid terminal address syntax', () => {
  const mapped = herdrTerminalName('mewdirect-0123456789abcdef01234567')
  assert.equal(mapped, 'mew-0123456789abcdef01234567')
  assert.ok(mapped.length <= 32)
  assert.equal(herdrTerminalName('t1b'), 'mew-t1b')
  assert.equal(herdrTerminalName('UPPER!@#Name_1'), 'uppername_1')
  assert.equal(herdrTerminalName('a'.repeat(50)).length, 32)
})

test('herdr-core installer spec checks platform/arch and official installer URLs', () => {
  assert.equal(herdrCoreInstallSupported('linux', 'x64'), true)
  assert.equal(herdrCoreInstallSupported('darwin', 'arm64'), true)
  assert.equal(herdrCoreInstallSupported('win32', 'x64'), true)
  assert.equal(herdrCoreInstallSupported('win32', 'arm64'), false)
  assert.equal(herdrCoreInstallSupported('android', 'arm64'), false)

  const unix = herdrCoreInstallSpec('linux', 'x64')
  assert.equal(unix.cmd, 'bash')
  assert.match(unix.args.join(' '), /https:\/\/releases\.herdr\.dev\/core\/install\.sh/)

  const win = herdrCoreInstallSpec('win32', 'x64', 'C:\\Users\\demo', { LOCALAPPDATA: 'C:\\Users\\demo\\AppData\\Local' })
  assert.match(win.cmd, /powershell\.exe$/i)
  assert.match(win.args.join(' '), /https:\/\/releases\.herdr\.dev\/core\/install\.ps1/)
  assert.throws(() => herdrCoreInstallSpec('win32', 'arm64'))
})

test('herdr-core discovery prefers herdr-core over hc and checks default install directory', { skip: process.platform === 'win32' }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-hc-find-'))
  try {
    const localBin = path.join(tmp, '.local', 'bin')
    fs.mkdirSync(localBin, { recursive: true })
    const binary = path.join(localBin, 'herdr-core')
    fs.writeFileSync(binary, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    assert.equal(findHerdrCoreExecutable({ PATH: '' }, 'linux', tmp), binary)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('herdr-core creates when missing, reattaches when live, streams PTY output, and kills+removes on close', { skip: process.platform === 'win32', timeout: 10000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-hc-fixture-'))
  const logFile = path.join(tmp, 'calls.log')
  const stateFile = path.join(tmp, 'live.txt')
  const fakeHc = path.join(tmp, 'herdr-core')
  fs.writeFileSync(fakeHc, `#!/bin/sh
printf '%s\\n' "$*" >> ${JSON.stringify(logFile)}
cmd="$1"
shift
case "$cmd" in
  get)
    target="$2"
    if [ -f ${JSON.stringify(stateFile)} ] && grep -qx "$target" ${JSON.stringify(stateFile)}; then
      printf '{"name":"%s","state":"live"}\\n' "$target"
      exit 0
    fi
    exit 1
    ;;
  connect)
    ${JSON.stringify(process.execPath)} -e 'const fs = require("node:fs"); const { method, params } = JSON.parse(fs.readFileSync(0, "utf8")); fs.appendFileSync(process.argv[1], params.name + "\\n"); fs.appendFileSync(process.argv[2], [method, params.name, params.rm].join(" ") + "\\n"); process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }) + "\\n");' ${JSON.stringify(stateFile)} ${JSON.stringify(logFile)}
    ;;
  attach)
    printf 'hc_attached:%s\\n' "$*"
    while IFS= read -r line; do
      printf 'echo:%s\\n' "$line"
    done
    ;;
  kill)
    target="$1"
    if [ -f ${JSON.stringify(stateFile)} ]; then
      grep -vx "$target" ${JSON.stringify(stateFile)} > ${JSON.stringify(stateFile)}.tmp || true
      mv ${JSON.stringify(stateFile)}.tmp ${JSON.stringify(stateFile)}
    fi
    exit 0
    ;;
  rm)
    exit 0
    ;;
esac
`, { mode: 0o755 })
  const session = 'mewdirect-0123456789abcdef01234567'
  const hcName = herdrTerminalName(session)
  try {
    const created = await ensureHerdrTerminal(fakeHc, hcName, process.cwd())
    assert.equal(created.reattached, false)
    const reattached = await ensureHerdrTerminal(fakeHc, hcName, process.cwd())
    assert.equal(reattached.reattached, true)

    createDirectTerminal(session, 'hc', process.cwd(), process.env, undefined, { command: fakeHc, reattached: reattached.reattached })
    const client = new Client()
    connectDirectTerminal(session, client.asSocket(), 80, 24, () => true)
    await until(() => client.output.includes(`hc_attached:--history 500 ${hcName}`))
    client.input('hello_hc\r')
    await until(() => client.output.includes('echo:hello_hc'))

    await stopDirectTerminal(session, 'hc', { command: fakeHc })
    assert.equal(client.code, 4001)
    assert.ok(!directTerminalNames().includes(session))

    const log = fs.readFileSync(logFile, 'utf8')
    assert.match(log, new RegExp(`terminal\\.run ${hcName} true`))
    assert.match(log, new RegExp(`kill ${hcName}`))
    assert.match(log, new RegExp(`rm ${hcName}`))
  } finally {
    if (directTerminalNames().includes(session)) await stopDirectTerminal(session, 'hc', { command: fakeHc })
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('direct shell receives its session environment', { skip: process.platform === 'win32', timeout: 10000 }, async () => {
  const name = `mewdirect-env-${process.pid}`
  createDirectTerminal(name, 'shell', process.cwd(), { ...process.env, MEW_TEST_TERMINAL_OWNER: 'owner-fixture' })
  try {
    const client = new Client()
    connectDirectTerminal(name, client.asSocket(), 80, 24, () => true)
    client.input('printf "owner=%s\\n" "$MEW_TEST_TERMINAL_OWNER"\r')
    await until(() => client.output.includes('owner=owner-fixture'))
  } finally { await stopDirectTerminal(name, 'shell') }
})

test('shell survives disconnection, shares output, replays it and stops on tab close', { skip: process.platform === 'win32', timeout: 10000 }, async () => {
  const name = `mewdirect-test-${process.pid}`
  createDirectTerminal(name, 'shell', process.cwd())
  try {
    const first = new Client(), second = new Client()
    connectDirectTerminal(name, first.asSocket(), 80, 24, () => true)
    connectDirectTerminal(name, second.asSocket(), 80, 24, () => true)
    first.input("printf 'direct_%s\\n' 'fixture'\r")
    await until(() => first.output.includes('direct_fixture') && second.output.includes('direct_fixture'))
    first.close(1000); second.close(1000)
    assert.ok(directTerminalNames().includes(name))
    const reopened = new Client()
    connectDirectTerminal(name, reopened.asSocket(), 80, 24, () => true)
    assert.match(reopened.output, /direct_fixture/)
    await stopDirectTerminal(name, 'shell')
    assert.equal(reopened.code, 4001)
    assert.ok(!directTerminalNames().includes(name))
  } finally { await stopDirectTerminal(name, 'shell') }
})

test('access is checked before replay and before subsequent input', { skip: process.platform === 'win32', timeout: 10000 }, async () => {
  const name = `mewdirect-access-${process.pid}`
  createDirectTerminal(name, 'shell', process.cwd())
  try {
    const denied = new Client()
    connectDirectTerminal(name, denied.asSocket(), 80, 24, () => false)
    assert.equal(denied.terminated, true)
    assert.equal(denied.output, '')
    let allowed = true
    const client = new Client()
    connectDirectTerminal(name, client.asSocket(), 80, 24, () => allowed)
    allowed = false
    client.input('echo forbidden\r')
    assert.equal(client.terminated, true)
  } finally { await stopDirectTerminal(name, 'shell') }
})

let screenAvailable = false
try { execFileSync('screen', ['--version'], { stdio: 'ignore' }); screenAvailable = true } catch { /* optional */ }
test('GNU Screen starts a named session, accepts input and terminates on close', { skip: !screenAvailable, timeout: 10000 }, async () => {
  const name = `mewdirect-screen-${process.pid}`
  createDirectTerminal(name, 'screen', process.cwd())
  try {
    const client = new Client()
    connectDirectTerminal(name, client.asSocket(), 80, 24, () => true)
    await delay(500)
    client.input("printf 'screen_%s\\n' 'fixture'\r")
    await until(() => client.output.includes('screen_fixture'))
    await stopDirectTerminal(name, 'screen')
    assert.equal(client.code, 4001)
  } finally {
    if (directTerminalNames().includes(name)) await stopDirectTerminal(name, 'screen')
  }
})
