import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import fsSync from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { duplexPair } from 'node:stream'
import test from 'node:test'
import express from 'express'
import { PROJECT_UPLOAD_CHUNK_BYTES } from '../shared/project-upload.ts'

/** Exercise the HTTP parser and project routes without binding a port. */
async function request(server: http.Server, url: string, payload?: FormData | Record<string, string>, account = 'owner', method = 'POST') {
  const body = payload && new Request('https://upload.test', payload instanceof FormData
    ? { method, body: payload }
    : { method, body: JSON.stringify(payload), headers: { 'Content-Type': 'application/json' } })
  const [client, host] = duplexPair()
  server.emit('connection', host)
  try {
    const bytes = body && Buffer.from(await body.arrayBuffer())
    return await new Promise<{ status: number; body: Record<string, string | number> }>((resolve, reject) => {
      const request = http.request({
        method, path: url, createConnection: () => client as never,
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
  await fs.mkdir(path.join(root, '.mew/wiki'), { recursive: true })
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

  await t.test('an explicit image replacement keeps the attachment path and rejects format or directory changes', async () => {
    for (const dir of ['.mew/temp/assets', 'assets']) {
      const target = dir + '/photo copy.png'
      await fs.mkdir(path.join(root, dir), { recursive: true })
      await fs.writeFile(path.join(root, target), 'before')
      const replace = (asset: string, type: string) => {
        const body = form('', dir)
        body.set('replaceAsset', asset)
        body.set('file', new Blob(['edited'], { type }), 'export.png')
        return request(server, '/api/upload-into', body)
      }
      assert.equal((await replace(target, 'image/webp')).status, 409)
      assert.equal((await replace(dir + '/../photo.png', 'image/png')).status, 409)
      assert.equal(await fs.readFile(path.join(root, target), 'utf8'), 'before')
      const result = await replace(target, 'image/png')
      assert.equal(result.status, 200, JSON.stringify(result.body))
      assert.equal(result.body.relPath, target)
      assert.equal(await fs.readFile(path.join(root, target), 'utf8'), 'edited')
      await fs.unlink(path.join(root, target))
    }
  })

  await t.test('document uploads return portable paths from the document to the project assets', async () => {
    const { setFileRule } = await import('./access-policy.ts')
    const attachment = (project: string, documentPath: string) => {
      const fields = form('image')
      fields.set('project', project)
      fields.set('documentPath', documentPath)
      fields.set('file', new Blob(['image'], { type: 'image/png' }), 'Screen (1)#.png')
      return fields
    }
    const send = (project: string, documentPath: string, account = 'owner') =>
      request(server, '/api/upload', attachment(project, documentPath), account)
    const doc = await send('docs', 'guide/setup.md')
    assert.equal(doc.status, 200)
    assert.equal(doc.body.href, '../../../assets/Screen%20%281%29%23.png')
    assert.equal(await fs.readFile(path.join(root, 'assets/Screen (1)#.png'), 'utf8'), 'image')
    const second = await send('.workspace', 'README.md')
    assert.equal(second.status, 200)
    assert.equal(second.body.href, 'assets/Screen%20%281%29%23%20copy.png')
    await fs.mkdir(path.join(root, 'nested'))
    const nested = await send('nested', 'notes/today.md')
    assert.equal(nested.body.href, '../assets/Screen%20%281%29%23.png')
    assert.equal(await fs.readFile(path.join(root, 'nested/assets/Screen (1)#.png'), 'utf8'), 'image')
    const clipboard = attachment('docs', 'guide/setup.md')
    clipboard.set('file', new Blob(['clipboard bytes'], { type: 'image/png' }), 'clipboard')
    const pasted = await request(server, '/api/upload', clipboard)
    assert.equal(pasted.body.href, '../../../assets/clipboard.png')
    setFileRule('member@example.test', '.workspace', 'assets', 'view')
    assert.equal((await send('docs', 'guide/setup.md', 'member')).status, 403)
    assert.equal((await fs.readdir(path.join(root, 'assets'))).length, 3)

    const fallback = form('temp image')
    fallback.set('project', 'docs')
    fallback.set('file', new Blob(['temp image'], { type: 'image/png' }), 'paste.png')
    setFileRule('member@example.test', '.workspace', '.mew/temp/assets', 'view')
    assert.equal((await request(server, '/api/upload', fallback, 'member')).status, 403)
    const uploaded = await request(server, '/api/upload', fallback)
    assert.equal(uploaded.status, 200)
    assert.equal(uploaded.body.project, '.workspace')
    assert.match(String(uploaded.body.path), /^\.mew\/temp\/assets\/[0-9a-f-]+\.png$/)
    assert.equal(await fs.readFile(path.join(root, String(uploaded.body.path)), 'utf8'), 'temp image')
    await assert.rejects(fs.stat(path.join(root, '.mew/wiki/.mew')), { code: 'ENOENT' })
    await fs.rm(path.join(root, '.mew/temp'), { recursive: true, force: true })
  })

  await t.test('saved document attachments still resolve after renaming the image and moving the page', async () => {
    const src = 'notes/guide.md', renamed = 'assets/login screen.png'
    const content = Uint8Array.from([137, 80, 78, 71, 0, 255, 1])
    const image = form('')
    image.set('project', 'docs')
    image.set('documentPath', src)
    image.set('file', new Blob([content], { type: 'image/png' }), 'pasted.png')
    const upload = await request(server, '/api/upload', image)
    assert.equal(upload.status, 200)
    const save = await request(server, '/api/file', {
      project: 'docs', path: src, content: `![Login](${upload.body.href})\n`,
    }, 'owner', 'PUT')
    assert.equal(save.status, 200)

    const rename = await request(server, '/api/rename', {
      project: '.workspace', oldPath: String(upload.body.path), newPath: renamed,
    })
    assert.equal(rename.status, 200, JSON.stringify(rename.body))
    const beforeMove = await fs.readFile(path.join(root, '.mew/wiki', src), 'utf8')
    assert.equal(beforeMove, '![Login](../../../assets/login%20screen.png)\n')

    const move = await request(server, '/api/docs/pages/move', { project: 'docs', path: src, destination: '' })
    assert.equal(move.status, 200, JSON.stringify(move.body))
    const page = '.mew/wiki/guide.md'
    const read = await request(server, '/api/file?project=.workspace&path=' + encodeURIComponent(page), undefined, 'owner', 'GET')
    assert.equal(read.status, 200)
    const markdown = String(read.body.content)
    assert.equal(markdown, '![Login](../../assets/login%20screen.png)\n')
    const [, href] = /!\[Login\]\(([^)]+)\)/.exec(markdown)!
    const target = path.resolve(root, path.dirname(page), decodeURIComponent(href))
    assert.equal(target, path.join(root, renamed))
    assert.deepEqual(await fs.readFile(target), Buffer.from(content))
  })

  await t.test('server file browser rename and cross-device cut repair links only within the project', async st => {
    const guide = path.join(root, 'browser.md'), a = path.join(root, 'assets/a.png'), b = path.join(root, 'assets/b.png')
    const dir = path.join(root, 'pictures')
    await fs.writeFile(guide, '![a](assets/a.png)')
    await fs.writeFile(a, 'art')
    await fs.mkdir(dir)
    const rename = await request(server, '/api/fs/rename', { path: a, name: 'b.png' })
    assert.equal(rename.status, 200, JSON.stringify(rename.body))
    assert.ok(rename.body.mutation)
    assert.equal(await fs.readFile(guide, 'utf8'), '![a](assets/b.png)')
    const original = fsSync.renameSync
    st.mock.method(fsSync, 'renameSync', (source: string, target: string) => {
      if (source === b && target === path.join(dir, 'b.png')) throw Object.assign(new Error('cross-device'), { code: 'EXDEV' })
      original(source, target)
    })
    const cut = (source: string, destination: string) => request(server, '/api/fs/paste', { source, destination, mode: 'cut' })
    const moved = await cut(b, dir)
    assert.equal(moved.status, 200, JSON.stringify(moved.body))
    assert.ok(moved.body.mutation)
    assert.equal(await fs.readFile(guide, 'utf8'), '![a](pictures/b.png)')
    assert.equal(await fs.readFile(path.join(dir, 'b.png'), 'utf8'), 'art')
    const outside = await cut(path.join(dir, 'b.png'), temp)
    assert.equal(outside.status, 200)
    assert.equal(outside.body.mutation, undefined)
    assert.equal(await fs.readFile(path.join(temp, 'b.png'), 'utf8'), 'art')
  })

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
  await request(server, assetRoute + key, undefined, 'owner', 'DELETE')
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
