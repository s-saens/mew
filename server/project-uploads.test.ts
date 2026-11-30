import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { duplexPair } from 'node:stream'
import test from 'node:test'
import express from 'express'
import { PROJECT_UPLOAD_CHUNK_BYTES } from '../shared/project-upload.ts'

/** Exercise the HTTP parser and project routes without binding a port. */
async function request(server: http.Server, url: string, form?: FormData, account = 'owner', cancel = false) {
  const body = form && new Request('https://upload.test', { method: 'POST', body: form })
  const [client, host] = duplexPair()
  server.emit('connection', host)
  try {
    const bytes = body && Buffer.from(await body.arrayBuffer())
    return await new Promise<{ status: number; body: Record<string, string | number> }>((resolve, reject) => {
      const request = http.request({
        method: cancel ? 'DELETE' : 'POST', path: url, createConnection: () => client as never,
        headers: { 'x-test-account': account, ...(bytes && { 'content-type': body!.headers.get('content-type')!, 'content-length': bytes.length }) },
      }, async response => {
        try {
          const pieces = []
          for await (const piece of response) pieces.push(piece)
          const raw = Buffer.concat(pieces).toString()
          resolve({ status: response.statusCode!, body: raw ? JSON.parse(raw) : {} })
        } catch (error) { reject(error) }
      })
      request.on('error', reject)
      request.end(bytes)
    })
  } finally { client.destroy(); host.destroy() }
}

test('owner uploads publish complete files across chunks and preserve session boundaries', { timeout: 40_000 }, async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-project-uploads-'))
  const root = path.join(temp, 'project'), data = path.join(temp, 'data')
  process.env.MEW_DATA_DIR = data
  process.env.MEW_WORKSPACE = root
  await fs.mkdir(root)
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.now() })
  const { createApiApp } = await import('./api.ts')
  const { resetTreeWatchers } = await import('./watcher.ts')
  const app = express()
  app.use((req, _res, next) => {
    const account = String(req.headers['x-test-account'])
    req.auth = { role: account === 'member' ? 'member' : 'owner', email: account + '@example.test', mustChangePassword: false }
    next()
  })
  app.use('/api', createApiApp())
  const server = http.createServer(app)
  t.after(async () => { resetTreeWatchers(); await fs.rm(temp, { recursive: true, force: true }) })

  function form(part: string | Uint8Array<ArrayBuffer>, destDir = '.mew/temp/assets') {
    const form = new FormData()
    form.append('project', '.workspace')
    form.append('destDir', destDir)
    form.append('projectRoot', root)
    form.append('file', new Blob([part], { type: 'video/mp4' }), '촬영.mp4')
    return form
  }

  const chunkRoute = '/api/upload-into/chunk'
  const assetRoute = '/api/upload/chunk'
  const total = 25 * 1024 * 1024 + 17
  const assembled = new Uint8Array(total)
  const assets = path.join(root, '.mew/temp/assets')
  const first = await request(server, '/api/Upload-Into/Chunk/?offset=0&total=' + total, form(new Uint8Array(PROJECT_UPLOAD_CHUNK_BYTES).fill(1)))
  assert.equal(first.status, 202)
  const id = String(first.body.uploadId)
  assert.equal(first.body.offset, PROJECT_UPLOAD_CHUNK_BYTES)
  const next = `?uploadId=${id}&offset=${PROJECT_UPLOAD_CHUNK_BYTES}&total=${total}`
  assert.equal((await request(server, assetRoute + next, form('part'))).status, 409)
  assert.equal((await request(server, chunkRoute + next, form('part'), 'other')).status, 409)
  assert.equal((await request(server, chunkRoute + next, form('part', 'different'))).status, 409)
  assert.equal((await request(server, chunkRoute + next.replace('offset=', 'offset=1'), form('part'))).status, 409)
  await assert.rejects(fs.stat(assets), { code: 'ENOENT' })
  assembled.fill(1, 0, PROJECT_UPLOAD_CHUNK_BYTES)
  for (let offset = PROJECT_UPLOAD_CHUNK_BYTES, i = 2; offset < total; offset += PROJECT_UPLOAD_CHUNK_BYTES, i++) {
    const end = Math.min(total, offset + PROJECT_UPLOAD_CHUNK_BYTES)
    const url = chunkRoute + `?uploadId=${id}&offset=${offset}&total=${total}`
    const slice = new Uint8Array(end - offset).fill(i)
    assembled.set(slice, offset)
    if (end === total) {
      const results = await Promise.all([request(server, url, form(slice)), request(server, url, form(slice))])
      assert.deepEqual(results.map(result => result.status).sort(), [200, 409])
      assert.deepEqual(await fs.readdir(assets), ['촬영.mp4'])
      assert.ok((await fs.readFile(path.join(assets, '촬영.mp4'))).equals(assembled))
    } else {
      const result = await request(server, url, form(slice))
      assert.equal(result.status, 202)
      assert.deepEqual(result.body, { uploadId: id, offset: end })
    }
  }
  const direct = await request(server, '/api/upload', form(assembled))
  assert.equal(direct.status, 200)
  assert.ok((await fs.readFile(path.join(root, String(direct.body.path)))).equals(assembled))
  const tooBig = await request(server, assetRoute + '?offset=0&total=' + total, form(new Uint8Array(PROJECT_UPLOAD_CHUNK_BYTES + 1)))
  assert.equal(tooBig.status, 413)

  const tempFiles = path.join(data, 'uploads')
  const start = () => request(server, assetRoute + '?offset=0&total=9', form('start'))
  const partial = await start()
  assert.equal(partial.status, 202)
  const key = '?uploadId=' + partial.body.uploadId
  await request(server, assetRoute + key, undefined, 'owner', true)
  assert.deepEqual(await fs.readdir(tempFiles), [])
  assert.equal((await request(server, assetRoute + key + '&offset=5&total=9', form('last'))).status, 409)

  // One logical upload may have more parts than the 20-upload rate window.
  let token = ''
  for (let offset = 0; offset < 22; offset++) {
    const url = assetRoute + `?offset=${offset}&total=22` + (token ? '&uploadId=' + token : '')
    const result = await request(server, url, form('x'))
    assert.equal(result.status, offset === 21 ? 200 : 202)
    if (offset === 0) token = String(result.body.uploadId)
  }
  const idle = await start()
  assert.equal(idle.status, 202)
  const orphan = path.join(tempFiles, crypto.randomUUID() + '.part')
  await fs.writeFile(orphan, 'orphan')
  t.mock.timers.tick(61 * 60_000)
  assert.equal((await request(server, assetRoute + '?uploadId=' + idle.body.uploadId + '&offset=5&total=9', form('last'))).status, 409)
  for (let i = 0; i < 100 && (await fs.readdir(tempFiles)).length; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.deepEqual(await fs.readdir(tempFiles), [])
})
