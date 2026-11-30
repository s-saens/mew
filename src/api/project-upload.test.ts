import assert from 'node:assert/strict'
import test from 'node:test'
import { PROJECT_UPLOAD_CHUNK_BYTES } from '../../shared/project-upload.ts'
import { uploadProjectFile } from './project-upload.ts'

const chunk = new Blob([new Uint8Array(PROJECT_UPLOAD_CHUNK_BYTES)])
const movie = new File([chunk, chunk, chunk, chunk, 'end'], 'movie.mp4', { type: 'video/mp4' })

test('large videos use bounded requests and report whole-file progress through final acceptance', async () => {
  const progress: number[] = []
  let received = 0
  const result = await uploadProjectFile({
    fetch: async () => { throw new Error('Unexpected request') },
    upload: async (url, form, onProgress) => {
      const { pathname, searchParams } = new URL(url, 'https://mew.test')
      assert.equal(pathname, '/api/upload-into/chunk')
      assert.equal(searchParams.get('total'), String(movie.size))
      assert.equal(searchParams.get('offset'), String(received))
      assert.equal(searchParams.get('uploadId'), received ? 'session' : null)
      assert.equal(form.get('destDir'), '.mew/temp/assets')
      assert.equal(form.get('projectRoot'), '/project')
      const part = form.get('file')
      assert.ok(part instanceof File)
      assert.equal(part.name, movie.name)
      assert.equal(part.type, movie.type)
      assert.equal(part.size, Math.min(PROJECT_UPLOAD_CHUNK_BYTES, movie.size - received))
      received += part.size
      onProgress(0)
      onProgress(50)
      onProgress(100)
      assert.ok(progress.at(-1)! < 100)
      if (received < movie.size) return Response.json({ uploadId: 'session', offset: received }, { status: 202 })
      assert.equal(await part.text(), 'end')
      return Response.json({ relPath: 'movie.mp4' })
    },
  }, '/api/upload-into', movie, { destDir: '.mew/temp/assets', projectRoot: '/project' }, value => progress.push(value))
  assert.deepEqual(result, { relPath: 'movie.mp4' })
  assert.equal(received, movie.size)
  assert.equal(progress.at(-1), 100)
  assert.deepEqual(progress, [...progress].sort((a, b) => a - b))
})

test('failed large uploads cancel the partial file and retain the server error', async () => {
  const methods: string[] = []
  await assert.rejects(uploadProjectFile({
    upload: async () => { throw new Error('Unexpected progress request') },
    fetch: async (url, init) => {
      const query = new URL(String(url), 'https://mew.test').searchParams
      methods.push(init!.method!)
      if (methods.length === 1) return Response.json({ uploadId: 'session', offset: PROJECT_UPLOAD_CHUNK_BYTES }, { status: 202 })
      assert.equal(query.get('uploadId'), 'session')
      if (init?.method === 'DELETE') return new Response(null, { status: 204 })
      return Response.json({ error: 'Workspace changed' }, { status: 409 })
    },
  }, '/api/upload', movie, {}), /Workspace changed/)
  assert.deepEqual(methods, ['POST', 'POST', 'DELETE'])
})

test('an 8 MiB file still uses a single multipart request', async () => {
  const result = await uploadProjectFile({
    upload: async () => { throw new Error('Unexpected progress request') },
    fetch: async (url, init) => {
      assert.equal(url, '/api/upload')
      const form = init?.body as FormData
      assert.equal(form.get('project'), 'docs')
      assert.equal((form.get('file') as File).size, chunk.size)
      return Response.json({ path: 'asset.png' })
    },
  }, '/api/upload', new File([chunk], 'asset.png'), { project: 'docs' })
  assert.deepEqual(result, { path: 'asset.png' })
})
