import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { AgentDaemonClient, findAgentDaemonBinary, spawnAgentDaemon } from './agent-daemon-client.ts'

function readProcMemoryKiB(pid: number): { rssKiB: number; pssKiB: number } | null {
  try {
    const rollup = fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8')
    const rss = /^Rss:\s+(\d+)/m.exec(rollup)
    const pss = /^Pss:\s+(\d+)/m.exec(rollup)
    if (rss && pss) return { rssKiB: Number(rss[1]), pssKiB: Number(pss[1]) }
  } catch { /* non-Linux or exited */ }
  return null
}

function writeStubAdapter(dir: string): string {
  const file = path.join(dir, 'stub-acp.mjs')
  fs.writeFileSync(file, `
import readline from 'node:readline'
let nextSession = 1
const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\\n')
const rl = readline.createInterface({ input: process.stdin })
rl.on('line', (line) => {
  if (!line.trim()) return
  const msg = JSON.parse(line)
  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } })
  } else if (msg.method === 'session/new') {
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'sess-' + (nextSession++) } })
  } else if (msg.method === 'session/load') {
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: msg.params.sessionId } })
  } else if (msg.method === 'session/prompt') {
    send({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { sessionId: msg.params.sessionId, update: { type: 'text', text: 'ok:' + (msg.params.prompt?.[0]?.text ?? '') } },
    })
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn', pid: process.pid } })
  }
})
`)
  return file
}

test('Node client authenticates via ipc-auth.cjs and multiplexes 20 tabs over 1 shared adapter', async (t) => {
  const binary = findAgentDaemonBinary()
  if (!binary) {
    t.skip('mew-agent-daemon binary not built')
    return
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-daemon-node-'))
  const socketPath = path.join(dir, 'daemon.sock')
  const ipcDir = path.join(dir, 'ipc')
  const adapter = writeStubAdapter(dir)
  const child = spawnAgentDaemon({ binary, socketPath, ipcDir, idleHibernateMs: 0 })

  const client = await AgentDaemonClient.connect(socketPath, ipcDir)
  try {
    const events: Array<{ tabId: string; event: Record<string, unknown> }> = []
    client.onEvent((push) => events.push({ tabId: push.tabId, event: push.event }))
    await client.subscribe()

    const opened = await Promise.all(Array.from({ length: 20 }, (_, i) => client.openSession({
      tabId: `tab_${i}`,
      poolKey: 'claude:acct-default',
      runtime: 'claude',
      cwd: dir,
      adapterCmd: [process.execPath, adapter],
    })))

    const pids = new Set(opened.map((o) => o.adapterPid))
    assert.equal(pids.size, 1, 'concurrent open_session calls must spawn exactly 1 adapter')
    const adapterPid = opened[0].adapterPid

    await Promise.all(Array.from({ length: 20 }, (_, i) => client.prompt(`tab_${i}`, [{ type: 'text', text: `hi-${i}` }])))

    const status = await client.status()
    assert.equal(status.pools.length, 1)
    assert.equal(status.pools[0].activeSessions, 20)
    assert.equal(status.sessions.length, 20)

    const daemonMem = readProcMemoryKiB(status.pid)
    const adapterMem = readProcMemoryKiB(adapterPid)
    if (daemonMem && adapterMem) {
      t.diagnostic(
        `20 active stub tabs: daemon RSS ${(daemonMem.rssKiB / 1024).toFixed(2)} MiB / PSS ${(daemonMem.pssKiB / 1024).toFixed(2)} MiB; ` +
        `shared stub adapter RSS ${(adapterMem.rssKiB / 1024).toFixed(2)} MiB / PSS ${(adapterMem.pssKiB / 1024).toFixed(2)} MiB`,
      )
    }

    assert.equal(events.filter((e) => e.event.type === 'session_update').length, 20)

    for (let i = 0; i < 19; i++) {
      const h = await client.hibernateSession(`tab_${i}`)
      assert.equal(h.drainedPool, false)
    }
    const last = await client.hibernateSession('tab_19')
    assert.equal(last.drainedPool, true)

    const afterDrain = await client.status()
    assert.equal(afterDrain.pools.length, 0)
    const hist = await client.history('tab_3')
    assert.equal(hist.total, 1)
    assert.equal((await client.status()).pools.length, 0, 'history must not wake adapter')

    const wake = await client.prompt('tab_3', [{ type: 'text', text: 'wake' }])
    assert.equal(wake.stopReason, 'end_turn')
    assert.equal((await client.status()).pools.length, 1)

    await client.shutdown()
  } finally {
    client.close()
    await new Promise<void>((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve()
      child.once('exit', () => resolve())
      setTimeout(() => { child.kill('SIGKILL'); resolve() }, 2000)
    })
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
