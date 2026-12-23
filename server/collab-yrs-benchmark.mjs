// Empirical benchmark comparing Yjs (JS), ywasm (Wasm Yrs), and native/collab (Rust N-API Yrs).
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const rounds = Number(process.env.MEW_YRS_BENCH_ROUNDS ?? 15)
const variants = ['yjs', 'ywasm', 'native-yrs']

function readMemory() {
  const text = fs.readFileSync('/proc/self/smaps_rollup', 'utf8')
  return {
    rssMiB: Number(/^Rss:\s+(\d+)/m.exec(text)[1]) / 1024,
    pssMiB: Number(/^Pss:\s+(\d+)/m.exec(text)[1]) / 1024,
  }
}

async function runTrial(variant) {
  const Yjs = await import('yjs')
  // Generate realistic deterministic CRDT updates using the reference Yjs implementation.
  const sourceDoc = new Yjs.Doc()
  const frag = sourceDoc.getXmlFragment('default')
  const updates = []
  sourceDoc.on('update', (u) => updates.push(u))
  for (let i = 0; i < 400; i++) {
    sourceDoc.transact(() => {
      const p = new Yjs.XmlElement('paragraph')
      const t = new Yjs.XmlText()
      t.insert(0, `Paragraph ${i}: Mew collaboration benchmark 한글 텍스트와 Markdown 본문`)
      p.insert(0, [t])
      frag.push([p])
    })
  }
  const fullSnapshot = Yjs.encodeStateAsUpdate(sourceDoc)
  const peerSv = Yjs.encodeStateVector(new Yjs.Doc())
  sourceDoc.destroy()

  let makeDoc
  if (variant === 'yjs') {
    makeDoc = () => {
      const doc = new Yjs.Doc()
      return {
        apply: (u) => Yjs.applyUpdate(doc, u),
        sv: () => Yjs.encodeStateVector(doc),
        diff: (sv) => Yjs.encodeStateAsUpdate(doc, sv),
        destroy: () => doc.destroy(),
      }
    }
  } else if (variant === 'ywasm') {
    const Yw = await import('ywasm')
    makeDoc = () => {
      const doc = new Yw.YDoc(undefined)
      return {
        apply: (u) => Yw.applyUpdate(doc, u, 'remote'),
        sv: () => Yw.encodeStateVector(doc),
        diff: (sv) => Yw.encodeStateAsUpdate(doc, sv),
        destroy: () => doc.free(),
      }
    }
  } else {
    const req = createRequire(import.meta.url)
    const { CollabDoc } = req('../native/collab/mew-collab.node')
    makeDoc = () => {
      const doc = new CollabDoc()
      return {
        apply: (u) => doc.applyUpdate(u),
        sv: () => doc.stateVector(),
        diff: (sv) => doc.encodeStateAsUpdate(sv),
        destroy: () => {},
      }
    }
  }

  // 1. Apply 400 incremental updates to one room.
  const room = makeDoc()
  const t0 = performance.now()
  for (const u of updates) room.apply(u)
  const apply400Ms = performance.now() - t0

  // 2. Encode 50 sync step1/step2 handshakes.
  const t1 = performance.now()
  let lastDiffLen = 0
  for (let i = 0; i < 50; i++) {
    const sv = room.sv()
    assert.ok(sv.length > 0)
    const diff = room.diff(peerSv)
    lastDiffLen = diff.length
  }
  const sync50Ms = performance.now() - t1
  assert.ok(lastDiffLen > 1000)

  // 3. Measure steady memory across 50 populated rooms.
  const rooms = [room]
  const t2 = performance.now()
  for (let i = 1; i < 50; i++) {
    const r = makeDoc()
    r.apply(fullSnapshot)
    rooms.push(r)
  }
  const hydrate50Ms = performance.now() - t2
  await delay(50)
  const mem = readMemory()

  for (const r of rooms) r.destroy()
  return {
    apply400Ms,
    sync50Ms,
    hydrate50Ms,
    rssMiB: mem.rssMiB,
    pssMiB: mem.pssMiB,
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
      rows[v].push(JSON.parse(out.trim()))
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
