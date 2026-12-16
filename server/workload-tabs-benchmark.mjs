// Linux only. Each fixture owns an AgentSession and an ACP stub. No host sockets or provider CLIs.
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

async function adapter() {
  const { AgentSideConnection, ndJsonStream, PROTOCOL_VERSION } = await import('@agentclientprotocol/sdk')
  const { Readable, Writable } = await import('node:stream')
  new AgentSideConnection(() => ({
    async initialize() { return { protocolVersion: PROTOCOL_VERSION, agentCapabilities: { loadSession: true } } },
    async newSession() { return { sessionId: String(process.pid) } },
  }), ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)))
}

async function tab() {
  process.loadEnvFile = () => {}
  const { AgentSession } = await import('./agentAcp.ts')
  const session = await AgentSession.start('codex', { cmd: process.execPath, args: [import.meta.filename, 'adapter'] })
  const pid = Number(session.sessionId)
  assert.ok(Number.isInteger(pid) && pid > 1)
  const attach = () => session.attach(() => {})
  const detach = attach()
  process.once('disconnect', () => { void session.disposeAndWait() })
  process.on('message', async state => {
    if (state === 'detached') detach()
    else if (state === 'hibernating') {
      attach()
      session.hibernateAfterMs = 20
      const deadline = Date.now() + 5000
      while ((!session.hibernated || fs.existsSync('/proc/' + pid)) && Date.now() < deadline) await delay(10)
      assert.ok(session.hibernated && !fs.existsSync('/proc/' + pid))
    }
    process.send({ state })
  })
  process.send({ state: 'active', pid })
}

function memory(pids) {
  let rssKiB = 0, pssKiB = 0
  for (const pid of pids) {
    const rollup = fs.readFileSync('/proc/' + pid + '/smaps_rollup', 'utf8')
    rssKiB += Number(rollup.match(/^Rss:\s+(\d+)/m)[1])
    pssKiB += Number(rollup.match(/^Pss:\s+(\d+)/m)[1])
  }
  return { count: pids.length, rssKiB, pssKiB }
}

async function sample(tabs) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-tab-sample-'))
  const children = []
  const samples = []
  try {
    const adapters = []
    for (let i = 0; i < tabs; i++) {
      const cwd = fs.mkdtempSync(path.join(root, 'tab-'))
      const child = fork(import.meta.filename, ['tab'], {
        cwd, stdio: ['ignore', 'ignore', 'inherit', 'ipc'], execArgv: ['--max-semi-space-size=4'],
        env: { HOME: cwd, PATH: process.env.PATH, MEW_WORKSPACE: cwd, MEW_DATA_DIR: path.join(cwd, 'data'), MEW_AGENT_MEMORY_SCOPE: 'off' },
      })
      children.push(child)
    }
    for (const state of ['active', 'detached', 'hibernating']) {
      await Promise.all(children.map(async child => {
        const reply = once(child, 'message', { signal: AbortSignal.timeout(30_000) })
        if (state !== 'active') child.send(state)
        const [message] = await reply
        assert.equal(message.state, state)
        if (state === 'active') adapters.push(message.pid)
      }))
      await delay(2000)
      const supervisors = memory(children.map(child => child.pid))
      const stubs = memory(adapters.filter(pid => fs.existsSync('/proc/' + pid)))
      assert.equal(stubs.count, state === 'hibernating' ? 0 : tabs)
      samples.push({ tabs, state, supervisors, stubs })
    }
    return samples
  } finally {
    await Promise.all(children.map(async child => {
      if (child.exitCode !== null || child.signalCode !== null) return
      const done = once(child, 'exit')
      if (child.connected) child.disconnect()
      await done
    }))
    fs.rmSync(root, { recursive: true, force: true })
  }
}

if (process.argv[2] === 'adapter') await adapter()
else if (process.argv[2] === 'tab') await tab()
else {
  assert.equal(process.platform, 'linux')
  for (const tabs of [1, 5, 10]) {
    console.log(JSON.stringify({ type: 'synthetic-agent-tabs', node: process.version, samples: await sample(tabs) }))
  }
}
