import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import { AGENT_ATTACHMENT_PROJECT, isDeviceAttachmentPath, isUploadedAttachmentRef } from '../shared/agent-attachment.ts'

async function withServer(app: express.Express) {
  const server = http.createServer(app)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as { port: number }
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve())),
  }
}

test('device-local agent attachments store outside project roots, replace atomically, and reject unsafe paths', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-agent-attach-test-'))
  const dataDir = path.join(root, 'mew-data')
  const projectA = path.join(root, 'project-a')
  const projectB = path.join(root, 'project-b')
  fs.mkdirSync(dataDir, { recursive: true })
  fs.mkdirSync(projectA, { recursive: true })
  fs.mkdirSync(projectB, { recursive: true })
  const prevDataDir = process.env.MEW_DATA_DIR
  process.env.MEW_DATA_DIR = dataDir
  t.after(() => {
    if (prevDataDir === undefined) delete process.env.MEW_DATA_DIR
    else process.env.MEW_DATA_DIR = prevDataDir
    fs.rmSync(root, { recursive: true, force: true })
  })

  const { agentAttachmentsDir, replaceAgentAttachment, resolveAgentAttachmentPath, saveAgentAttachment } = await import(`./agent-attachments.ts?t=${Date.now()}`)

  const temp1 = path.join(root, 'upload-1.tmp')
  const pngA = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01])
  const pngB = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x02])
  fs.writeFileSync(temp1, pngA)

  const saved = saveAgentAttachment(temp1, 'dir/../weird[1] photo.PNG', 'image/png')
  assert.equal(saved.project, AGENT_ATTACHMENT_PROJECT)
  assert.equal(isDeviceAttachmentPath(saved.path), true)
  assert.equal(isUploadedAttachmentRef(saved.project, saved.path), true)
  assert.equal(saved.path.endsWith('/weird_1_ photo.png'), true)

  const abs = resolveAgentAttachmentPath(saved.path)
  assert.ok(abs)
  assert.equal(abs.startsWith(fs.realpathSync(agentAttachmentsDir()) + path.sep), true)
  assert.deepEqual(fs.readFileSync(abs), pngA)
  assert.deepEqual(fs.readdirSync(projectA), [], 'no attachment files are written inside project folders')
  assert.deepEqual(fs.readdirSync(projectB), [])

  // Path traversal, non-UUID dirs, symlinks, and missing files are rejected.
  assert.equal(resolveAgentAttachmentPath('../secrets.txt'), null)
  assert.equal(resolveAgentAttachmentPath('not-a-uuid/photo.png'), null)
  const uuidDir = saved.path.split('/')[0]!
  assert.equal(resolveAgentAttachmentPath(`${uuidDir}/..`), null)
  assert.equal(resolveAgentAttachmentPath(`${uuidDir}/sub/photo.png`), null)
  assert.equal(isUploadedAttachmentRef('other-project', saved.path), false)
  const linkPath = path.join(path.dirname(abs), 'escape.png')
  const outside = path.join(root, 'outside.png')
  fs.writeFileSync(outside, 'secret')
  fs.symlinkSync(outside, linkPath)
  assert.equal(resolveAgentAttachmentPath(`${uuidDir}/escape.png`), null)

  // Atomic image replacement preserves path and enforces matching MIME type.
  const temp2 = path.join(root, 'upload-2.tmp')
  fs.writeFileSync(temp2, pngB)
  assert.equal(replaceAgentAttachment(saved.path, temp2, 'image/png'), saved.path)
  assert.deepEqual(fs.readFileSync(abs), pngB)
  assert.throws(() => replaceAgentAttachment(saved.path, temp2, 'image/jpeg'))
})

test('agent attachment HTTP routes work across projects without workspace scope errors', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mew-agent-attach-http-'))
  const dataDir = path.join(root, 'mew-data')
  fs.mkdirSync(dataDir, { recursive: true })
  const prevDataDir = process.env.MEW_DATA_DIR
  process.env.MEW_DATA_DIR = dataDir
  t.after(() => {
    if (prevDataDir === undefined) delete process.env.MEW_DATA_DIR
    else process.env.MEW_DATA_DIR = prevDataDir
    fs.rmSync(root, { recursive: true, force: true })
  })

  const { createAgentAttachmentsRouter } = await import(`./agent-attachments-routes.ts?t=${Date.now()}`)
  const app = express()
  app.use((req, _res, next) => {
    req.auth = { role: 'owner', email: 'owner@example.test', mustChangePassword: false }
    next()
  })
  app.use('/api/agent/attachments', createAgentAttachmentsRouter())

  const { baseUrl, close } = await withServer(app)
  t.after(close)

  // Upload with a mismatched workspace scope query parameter (e.g. mew-ide tab attaching to mew-link agent).
  const payload = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x42])
  const form = new FormData()
  form.append('file', new File([payload], 'cross-project.png', { type: 'image/png' }))
  const uploadRes = await fetch(`${baseUrl}/api/agent/attachments?mewWorkspacePath=/nonexistent/other&mewProjectPath=/nonexistent/other`, {
    method: 'POST',
    body: form,
  })
  assert.equal(uploadRes.status, 200)
  const uploaded = await uploadRes.json() as { ok: boolean; project: string; relPath: string }
  assert.equal(uploaded.ok, true)
  assert.equal(uploaded.project, AGENT_ATTACHMENT_PROJECT)
  assert.equal(isDeviceAttachmentPath(uploaded.relPath), true)

  // Read back from a different workspace scope query parameter.
  const fileRes = await fetch(`${baseUrl}/api/agent/attachments/file?path=${encodeURIComponent(uploaded.relPath)}&mewWorkspacePath=/different/project`)
  assert.equal(fileRes.status, 200)
  assert.equal(fileRes.headers.get('cache-control'), 'private, no-store')
  assert.equal(fileRes.headers.get('x-content-type-options'), 'nosniff')
  assert.deepEqual(Buffer.from(await fileRes.arrayBuffer()), payload)

  // Invalid path returns 404.
  const badRes = await fetch(`${baseUrl}/api/agent/attachments/file?path=${encodeURIComponent('../package.json')}`)
  assert.equal(badRes.status, 404)

  // Replace in place from yet another scope.
  const updated = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x99])
  const replaceForm = new FormData()
  replaceForm.append('replaceAsset', uploaded.relPath)
  replaceForm.append('file', new File([updated], 'cross-project.png', { type: 'image/png' }))
  const replaceRes = await fetch(`${baseUrl}/api/agent/attachments`, { method: 'POST', body: replaceForm })
  assert.equal(replaceRes.status, 200)
  const afterRes = await fetch(`${baseUrl}/api/agent/attachments/file?path=${encodeURIComponent(uploaded.relPath)}`)
  assert.deepEqual(Buffer.from(await afterRes.arrayBuffer()), updated)
})
