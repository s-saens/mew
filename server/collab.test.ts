// 접속 즉시 동기화(unsolicited sync step2) e2e: 방에 붙은 클라이언트는 자기 step1을 보내지
// 않아도 synced가 되고 방의 현재 내용을 받아야 한다. 이 왕복 하나가 문서 열기 지연의 마지막
// 게이트라서(Editor.tsx가 collab.synced를 기다린다) 서버 쪽 step2를 지우면 여기서 걸린다.
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { WebSocket as WsClient } from 'ws'
import * as Y from 'yjs'
import * as encoding from 'lib0/encoding'
import * as decoding from 'lib0/decoding'
import { readSyncMessage, writeSyncStep1, writeUpdate, messageYjsSyncStep1 } from 'y-protocols/sync'
import { attachCollabWebSocket } from './collab.ts'
import {
  MESSAGE_META,
  MESSAGE_SYNC,
  META_ROOM_EPOCH,
  decodeMessage,
  encodeSeedDone,
} from './syncCodec.ts'
import { SHARED_MEMO_ROOM } from '../shared/shared-memo.ts'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function waitUntil(condition: () => boolean, timeoutMs = 1500): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!condition()) {
    if (Date.now() >= deadline) throw new Error('condition timed out')
    await sleep(10)
  }
}

type Client = {
  doc: Y.Doc
  ws: WsClient
  synced: () => boolean
  meta: () => { lineage: string; needsSeed: boolean } | null
  sendSeedDone: () => void
  close: () => Promise<void>
}

/**
 * useCollab.ts의 수신 처리만 옮긴 최소 클라이언트 — 기본값으로는 step1을 **보내지 않는다**.
 * 서버가 요청 없이 상태를 밀어주는지만 보려면 클라이언트가 조용해야 한다.
 */
function join(
  port: number,
  room: string,
  opts: { push?: boolean; sendStep1?: boolean; lineage?: string } = {},
): Promise<Client> {
  const doc = new Y.Doc()
  const remoteOrigin = Symbol('remote')
  let synced = false
  let meta: { lineage: string; needsSeed: boolean } | null = null
  const query = opts.lineage
    ? `room=${encodeURIComponent(room)}&lineage=${encodeURIComponent(opts.lineage)}`
    : `room=${encodeURIComponent(room)}`
  const ws = new WsClient(`ws://127.0.0.1:${port}/api/collab?${query}`)
  ws.binaryType = 'arraybuffer'

  const send = (data: Uint8Array) => {
    if (ws.readyState === WsClient.OPEN) ws.send(data)
  }

  ws.on('message', (raw: ArrayBuffer | Buffer) => {
    const bytes = raw instanceof ArrayBuffer ? new Uint8Array(raw) : new Uint8Array(raw)
    const decoded = decodeMessage(bytes)
    if (decoded?.channel === 'meta' && decoded.metaType === META_ROOM_EPOCH) {
      meta = { lineage: decoded.lineage, needsSeed: decoded.needsSeed }
      return
    }
    const decoder = decoding.createDecoder(bytes)
    if (decoding.readVarUint(decoder) !== MESSAGE_SYNC) return
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, MESSAGE_SYNC)
    const type = readSyncMessage(decoder, encoder, doc, remoteOrigin)
    if (encoding.length(encoder) > 1) send(encoding.toUint8Array(encoder))
    if (type !== messageYjsSyncStep1) synced = true
  })

  // 자기 편집분을 방에 올려보내는 쪽(내용을 심는 클라이언트)만 필요하다
  if (opts.push) {
    doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin === remoteOrigin) return
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, MESSAGE_SYNC)
      writeUpdate(encoder, update)
      send(encoding.toUint8Array(encoder))
    })
  }

  const close = () => new Promise<void>((resolve) => {
    if (ws.readyState === WsClient.CLOSED) { resolve(); return }
    ws.once('close', () => resolve())
    ws.close()
  })

  return new Promise((resolve, reject) => {
    ws.on('error', reject)
    ws.on('open', () => {
      if (opts.sendStep1) {
        const encoder = encoding.createEncoder()
        encoding.writeVarUint(encoder, MESSAGE_SYNC)
        writeSyncStep1(encoder, doc)
        send(encoding.toUint8Array(encoder))
      }
      resolve({
        doc,
        ws,
        synced: () => synced,
        meta: () => meta,
        sendSeedDone: () => send(encodeSeedDone()),
        close,
      })
    })
  })
}

async function startServer() {
  const server = http.createServer()
  attachCollabWebSocket(server as unknown as Parameters<typeof attachCollabWebSocket>[0])
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const { port } = server.address() as { port: number }
  return {
    port,
    close: () => new Promise<void>((r) => server.close(() => r())),
  }
}

test('클라이언트가 step1을 보내지 않아도 접속만으로 synced가 되고 방 내용을 받는다', async () => {
  const server = await startServer()
  const room = `ztest${process.pid}:doc.md`

  const seeder = await join(server.port, room, { push: true })
  const passive: Client[] = []
  try {
    await waitUntil(() => seeder.synced())
    assert.equal(seeder.synced(), true, '빈 방에서도 접속만으로 synced가 돼야 한다')

    seeder.doc.getText('t').insert(0, '시작 본문')
    await sleep(30)

    // 내용이 있는 방에 조용한 클라이언트가 뒤늦게 붙는다
    const late = await join(server.port, room)
    passive.push(late)
    await waitUntil(() => late.synced())

    assert.equal(late.synced(), true, 'step1을 안 보낸 클라이언트도 synced가 돼야 한다')
    // 중복 없이 정확히 한 번 — step1 응답과 겹쳐 두 번 적용되면 '시작 본문시작 본문'이 된다
    assert.equal(late.doc.getText('t').toString(), '시작 본문')
  } finally {
    for (const c of passive) await c.close()
    await seeder.close()
    await server.close()
  }
})

test('동시에 열린 빈 파일 방은 첫 클라이언트만 시딩 권한을 받고 두 번째 클라이언트는 시딩 뒤 합류한다', async () => {
  const server = await startServer()
  const room = `ztest${process.pid}:concurrent.md`
  const first = await join(server.port, room, { push: true, sendStep1: true })
  const second = await join(server.port, room, { push: true, sendStep1: true })
  try {
    await waitUntil(() => first.synced())
    await sleep(40)
    assert.equal(first.meta()?.needsSeed, true)
    assert.equal(second.synced(), false, '첫 클라이언트가 시딩을 끝내기 전까지 두 번째 클라이언트는 대기해야 한다')

    // 첫 클라이언트가 본문을 시딩하면 두 번째 클라이언트는 그 결과를 받은 뒤 synced가 된다
    if (first.doc.getText('t').length === 0) first.doc.getText('t').insert(0, 'Diary\nSchedule')
    await waitUntil(() => second.synced())
    if (second.doc.getText('t').length === 0) second.doc.getText('t').insert(0, 'Diary\nSchedule')

    await sleep(30)
    assert.equal(second.meta()?.lineage, first.meta()?.lineage)
    assert.equal(second.meta()?.needsSeed, false)
    assert.equal(first.doc.getText('t').toString(), 'Diary\nSchedule')
    assert.equal(second.doc.getText('t').toString(), 'Diary\nSchedule')
  } finally {
    await second.close()
    await first.close()
    await server.close()
  }
})

test('빈 파일의 시더가 META_SEED_DONE을 보내면 대기 중인 클라이언트가 즉시 합류한다', async () => {
  const server = await startServer()
  const room = `ztest${process.pid}:empty.md`
  const first = await join(server.port, room, { push: true, sendStep1: true })
  const second = await join(server.port, room, { push: true, sendStep1: true })
  try {
    await waitUntil(() => first.synced())
    await sleep(30)
    assert.equal(second.synced(), false)

    const startedAt = Date.now()
    first.sendSeedDone()
    await waitUntil(() => second.synced(), 500)
    assert.ok(Date.now() - startedAt < 500, '빈 파일은 타임아웃을 기다리지 않고 즉시 풀려야 한다')
    assert.equal(second.meta()?.needsSeed, false)
  } finally {
    await second.close()
    await first.close()
    await server.close()
  }
})

test('초기 시더가 시딩 전에 끊기면 대기 중이던 다음 클라이언트가 즉시 시더로 승격된다', async () => {
  const server = await startServer()
  const room = `ztest${process.pid}:handover.md`
  const first = await join(server.port, room, { push: true, sendStep1: true })
  const second = await join(server.port, room, { push: true, sendStep1: true })
  try {
    await waitUntil(() => first.synced())
    await sleep(30)
    assert.equal(second.synced(), false)

    const startedAt = Date.now()
    await first.close()
    await waitUntil(() => second.synced(), 500)
    assert.ok(Date.now() - startedAt < 500, '시더 이탈 시 대기자가 즉시 승격돼야 한다')
    assert.equal(second.meta()?.needsSeed, true)
  } finally {
    await second.close()
    await first.close()
    await server.close()
  }
})

test('방이 닫힌 뒤 새 방이 시딩되면 새 계보가 발급되고, 빈 방에 이전 계보로 재접속하면 계보를 계승한다', async () => {
  const server = await startServer()
  const room = `ztest${process.pid}:lineage.md`
  let first: Client | null = null
  let fresh: Client | null = null
  let stale: Client | null = null
  let resumedA: Client | null = null
  let resumedB: Client | null = null
  try {
    // 1세대 방 생성 및 시딩
    first = await join(server.port, room, { push: true })
    await waitUntil(() => first!.synced())
    const gen1Lineage = first.meta()?.lineage
    assert.ok(gen1Lineage)
    first.doc.getText('t').insert(0, 'gen1')
    await sleep(20)
    await first.close()
    first = null
    await sleep(20)

    // 방이 닫힌 뒤 새 탭이 2세대 방을 연다 -> 새 계보 발급
    fresh = await join(server.port, room, { push: true })
    await waitUntil(() => fresh!.synced())
    const gen2Lineage = fresh.meta()?.lineage
    assert.ok(gen2Lineage)
    assert.notEqual(gen2Lineage, gen1Lineage, '새로 열린 방은 이전 세대와 다른 계보를 가져야 한다')
    fresh.doc.getText('t').insert(0, 'gen2')
    await sleep(20)

    // 1세대 클라이언트가 재접속하면 2세대 계보를 받아 불일치를 감지할 수 있다
    stale = await join(server.port, room, { lineage: gen1Lineage })
    await waitUntil(() => stale!.synced())
    assert.equal(stale.meta()?.lineage, gen2Lineage)
    assert.equal(stale.meta()?.needsSeed, false)

    await stale.close()
    await fresh.close()
    stale = null
    fresh = null
    await sleep(20)

    // 방이 비어 있을 때 이전 계보를 가진 클라이언트가 첫 시더로 돌아오면 계보를 계승한다
    resumedA = await join(server.port, room, { push: true, lineage: gen1Lineage })
    await waitUntil(() => resumedA!.synced())
    assert.equal(resumedA.meta()?.lineage, gen1Lineage, '빈 방의 첫 재접속자는 기존 계보를 이어받는다')
    assert.equal(resumedA.meta()?.needsSeed, true)
    resumedA.doc.getText('t').insert(0, 'resumed')
    await sleep(20)

    resumedB = await join(server.port, room, { lineage: gen1Lineage })
    await waitUntil(() => resumedB!.synced())
    assert.equal(resumedB.meta()?.lineage, gen1Lineage)
    assert.equal(resumedB.doc.getText('t').toString(), 'resumed')
  } finally {
    for (const c of [resumedB, resumedA, stale, fresh, first]) {
      if (c) await c.close()
    }
    await server.close()
  }
})

test('영속 메모 방은 임시 계보 프레임을 보내지 않는다', async () => {
  const server = await startServer()
  const client = await join(server.port, SHARED_MEMO_ROOM)
  try {
    await waitUntil(() => client.synced())
    assert.equal(client.meta(), null, '디스크 영속 메모 방은 CRDT 계보 리셋 대상이 아니다')
    assert.equal(MESSAGE_META, 2)
  } finally {
    await client.close()
    await server.close()
  }
})
