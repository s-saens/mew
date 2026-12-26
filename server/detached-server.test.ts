import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import * as pty from 'node-pty'
import { preparePtyHelper } from '../packages/tmux-term/src/server/pty-helper.ts'

test('a background process survives command PTY exit with its own PID and log', {
  skip: process.platform === 'win32', timeout: 10000,
}, async t => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-command-pty-'))
  t.after(() => fs.rm(cwd, { recursive: true, force: true }))
  // A short-lived signal probe replaces the server. It never opens a socket.
  await fs.mkdir(path.join(cwd, 'server'))
  await fs.writeFile(path.join(cwd, 'server/start.mjs'), `
    import fs from 'node:fs'
    if ('MEW_AGENT_OWNER' in process.env) process.exit(3)
    process.on('SIGHUP', () => { console.error('hangup'); process.exit(1) })
    console.log('ready', process.pid)
    fs.writeFileSync('ready', '')
    const timer = setInterval(() => {
      if (fs.existsSync('closed')) {
        clearInterval(timer)
        console.error('survived', process.pid)
        process.exit(0)
      }
    }, 20)
    setTimeout(() => process.exit(2), 4000)
  `)
  preparePtyHelper()
  const helper = path.resolve(import.meta.dirname, '../tools/detached-server.mjs')
  const terminal = pty.spawn('/bin/sh', ['-c', `
    "$1" "$2" >pid 2>>log || exit 1
    for i in $(seq 1 100); do [ -f ready ] && exit 0; sleep 0.03; done
    exit 2
  `, 'command', process.execPath, helper], { cwd, env: { ...process.env, MEW_AGENT_OWNER: '4194305' } as Record<string, string> })
  const status = await new Promise<number>(resolve => terminal.onExit(event => resolve(event.exitCode)))
  assert.equal(status, 0)
  const pid = (await fs.readFile(path.join(cwd, 'pid'), 'utf8')).trim()
  assert.match(pid, /^\d+$/)
  await delay(100)
  await fs.writeFile(path.join(cwd, 'closed'), '')
  for (let i = 0; i < 100; i++) {
    const log = await fs.readFile(path.join(cwd, 'log'), 'utf8')
    assert.doesNotMatch(log, /hangup/)
    if (log.includes('survived')) {
      assert.ok(log.includes('ready ' + pid + '\n'))
      assert.ok(log.includes('survived ' + pid + '\n'))
      return
    }
    await delay(20)
  }
  assert.fail('the probe did not survive PTY exit')
})
