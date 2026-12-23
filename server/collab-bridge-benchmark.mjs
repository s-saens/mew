// Empirical benchmark comparing Priority 1: Tiptap+happy-dom vs Rust native collab-bridge.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const rounds = Number(process.env.MEW_BRIDGE_BENCH_ROUNDS ?? 15)
const variants = ['tiptap', 'rust']

function readMemory() {
  const text = fs.readFileSync('/proc/self/smaps_rollup', 'utf8')
  return {
    rssMiB: Number(/^Rss:\s+(\d+)/m.exec(text)[1]) / 1024,
    pssMiB: Number(/^Pss:\s+(\d+)/m.exec(text)[1]) / 1024,
  }
}

async function runTrial(variant) {
  process.env.MEW_COLLAB_BRIDGE_RUST = variant === 'rust' ? '1' : '0'
  const { WORKSPACE_ROOT } = await import('./paths.ts')
  const { attachCollabWebSocket } = await import('./collab.ts')
  const { attachCollabAgents, collabBridgeBackend, markdownRoomEdit } = await import('./collabAgent.ts')
  assert.equal(collabBridgeBackend(), variant)

  const project = `zbenchbridge${process.pid}${Math.random().toString(36).slice(2, 6)}`
  const projectDir = path.join(WORKSPACE_ROOT, project)
  const absPath = path.join(projectDir, 'bench.md')
  const roomKey = `${project}:bench.md`
  fs.mkdirSync(projectDir, { recursive: true })
  const baseBody = '# Benchmark Doc\n\nInitial **bold** paragraph with `code` and 한글.\n'
  fs.writeFileSync(absPath, `---\ntitle: "Bench"\n---\n\n${baseBody}`, 'utf-8')

  const server = http.createServer()
  attachCollabWebSocket(server)
  const bridge = attachCollabAgents()

  // Minimal in-process room stub implementing CollabRoom.connect for isolated bridge timing.
  const { createRoomDoc } = await import('./roomDoc.ts')
  const { SYNC_STEP1, decodeMessage, encodeSyncStep1, encodeSyncStep2, encodeSyncUpdate } = await import('./syncCodec.ts')
  const roomDoc = createRoomDoc()
  const conns = new Set()
  const room = {
    connect(onFrame) {
      let open = true
      const conn = {
        get open() { return open },
        send(frame) {
          const msg = decodeMessage(frame)
          if (!msg || msg.channel !== 'sync') return
          if (msg.syncType === SYNC_STEP1) {
            onFrame(encodeSyncStep2(roomDoc.encodeStateAsUpdate(msg.payload)))
            return
          }
          const diff = roomDoc.applyUpdate(msg.payload)
          if (diff) {
            const out = encodeSyncUpdate(diff)
            for (const other of conns) if (other !== conn) other.onFrame(out)
          }
        },
        close() { open = false; conns.delete(conn) },
        onFrame,
      }
      conns.add(conn)
      onFrame(encodeSyncStep1(roomDoc.stateVector()))
      return conn
    },
  }

  const openStart = performance.now()
  await bridge.onOpen(roomKey, room)
  const openMs = performance.now() - openStart

  // Run 20 checked edits through markdownRoomEdit to measure hot-path diff + Yrs update speed.
  let current = `---\ntitle: "Bench"\n---\n\n`
  const firstEdit = markdownRoomEdit(roomKey, current, `---\ntitle: "Bench"\n---\n\n${baseBody}`)
  firstEdit()
  current = `---\ntitle: "Bench"\n---\n\n${baseBody}`

  const editStart = performance.now()
  for (let i = 0; i < 20; i++) {
    const next = `---\ntitle: "Bench"\n---\n\n# Benchmark Doc\n\nIteration ${i} **bold** paragraph with \`code\` and 한글.\n\n- item ${i}\n- item ${i + 1}\n`
    const commit = markdownRoomEdit(roomKey, current, next)
    commit()
    current = next
  }
  const edits20Ms = performance.now() - editStart

  await delay(50)
  const mem = readMemory()
  const domLoaded = 'document' in globalThis

  bridge.onClose(roomKey)
  roomDoc.destroy()
  fs.rmSync(projectDir, { recursive: true, force: true })

  return {
    openMs,
    edits20Ms,
    rssMiB: mem.rssMiB,
    pssMiB: mem.pssMiB,
    domLoaded: domLoaded ? 1 : 0,
  }
}

if (process.argv[2] === '--trial') {
  console.log(JSON.stringify(await runTrial(process.argv[3])))
} else {
  const rows = Object.fromEntries(variants.map((v) => [v, []]))
  for (let i = 0; i < rounds; i++) {
    for (let j = 0; j < variants.length; j++) {
      const v = variants[(i + j) % variants.length]
      const out = execFileSync(process.execPath, [fileURLToPath(import.meta.url), '--trial', v], {
        encoding: 'utf8',
        timeout: 30_000,
      })
      const lines = out.trim().split('\n')
      rows[v].push(JSON.parse(lines[lines.length - 1]))
    }
  }
  const summary = {}
  for (const [v, list] of Object.entries(rows)) {
    summary[v] = {}
    for (const key of Object.keys(list[0])) {
      const sorted = list.map((r) => r[key]).sort((a, b) => a - b)
      summary[v][key] = {
        p50: Number(sorted[Math.ceil(0.5 * sorted.length) - 1].toFixed(2)),
        p95: Number(sorted[Math.ceil(0.95 * sorted.length) - 1].toFixed(2)),
      }
    }
  }
  console.log(JSON.stringify({ node: process.version, rounds, summary }, null, 2))
}
