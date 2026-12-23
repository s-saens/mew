// Empirical 1/5/10/20-tab benchmark for Shared Rust Agent Daemon (native/agent-daemon)
// vs isolated per-tab Node supervisors + per-tab stub adapters.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { AgentDaemonClient, findAgentDaemonBinary, spawnAgentDaemon } from './agent-daemon-client.ts'

const DAEMON_BIN = findAgentDaemonBinary()
assert.ok(DAEMON_BIN, 'mew-agent-daemon binary must be built')
const STUB_SCRIPT = `
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin });
let seq = 0;
rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } }) + '\\n');
  } else if (msg.method === 'session/new') {
    seq += 1;
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'stub-sess-' + seq } }) + '\\n');
  } else if (msg.method === 'session/prompt') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: msg.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } }) + '\\n');
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } }) + '\\n');
  } else if (msg.id !== undefined) {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }) + '\\n');
  }
});
`

function readSmaps(pid) {
  const text = fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8')
  return {
    rssMiB: Number(/^Rss:\s+(\d+)/m.exec(text)[1]) / 1024,
    pssMiB: Number(/^Pss:\s+(\d+)/m.exec(text)[1]) / 1024,
  }
}

function listChildren(pid) {
  const kids = []
  for (const task of fs.readdirSync(`/proc/${pid}/task`)) {
    try {
      const txt = fs.readFileSync(`/proc/${pid}/task/${task}/children`, 'utf8').trim()
      for (const p of txt.split(' ').filter(Boolean)) kids.push(Number(p))
    } catch { /* exited */ }
  }
  return [...new Set(kids)]
}

async function measureRustDaemon(tabCount) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-daemon-bench-'))
  const sock = path.join(dir, 'daemon.sock')
  const ipcDir = path.join(dir, 'ipc')
  const stubFile = path.join(dir, 'stub.cjs')
  fs.writeFileSync(stubFile, STUB_SCRIPT)

  const t0 = performance.now()
  const proc = spawnAgentDaemon({ binary: DAEMON_BIN, socketPath: sock, ipcDir, idleHibernateMs: 0 })
  const client = await AgentDaemonClient.connect(sock, ipcDir)

  try {
    await Promise.all(
      Array.from({ length: tabCount }, (_, i) =>
        client.openSession({
          tabId: `tab-${i}`,
          poolKey: 'claude:shared-account',
          runtime: 'claude',
          cwd: dir,
          adapterCmd: [process.execPath, '--max-semi-space-size=4', stubFile],
          adapterEnv: {},
        }),
      ),
    )
    const readyMs = performance.now() - t0
    await delay(250)

    const daemonMem = readSmaps(proc.pid)
    const childPids = listChildren(proc.pid)
    assert.equal(childPids.length, 1, 'Expected 1 pooled adapter process')
    const adapterMem = readSmaps(childPids[0])
    return {
      tabs: tabCount,
      processes: 1 + childPids.length,
      readyMs: Number(readyMs.toFixed(1)),
      daemonRssMiB: Number(daemonMem.rssMiB.toFixed(2)),
      daemonPssMiB: Number(daemonMem.pssMiB.toFixed(2)),
      adapterRssMiB: Number(adapterMem.rssMiB.toFixed(2)),
      adapterPssMiB: Number(adapterMem.pssMiB.toFixed(2)),
      totalRssMiB: Number((daemonMem.rssMiB + adapterMem.rssMiB).toFixed(2)),
      totalPssMiB: Number((daemonMem.pssMiB + adapterMem.pssMiB).toFixed(2)),
    }
  } finally {
    try { await client.shutdown() } catch { /* ignore */ }
    client.close()
    try { proc.kill() } catch { /* ignore */ }
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

const counts = [1, 5, 10, 20]
const results = []
for (const n of counts) {
  results.push(await measureRustDaemon(n))
}
console.log(JSON.stringify({ node: process.version, results }, null, 2))
