import express from 'express'
import fs from 'node:fs'
import { authOf } from './reqAuth.ts'
import { DEFAULT_PROJECT } from './paths.ts'
import { protectFileResponse } from './file-response.ts'
import { remoteContext } from './remote-access-context.ts'
import type { PublicShareFile } from '../shared/public-share.ts'
import { openPublicPageRaw, publicPageDatabase, publicPageInfo, publicPageTree, publicPageSnapshot, writePublicPage } from './public-pages.ts'
import { PublicShareError, setPublicShareName, getPublicShare, listPublicShares, openPublicShareRaw, publicShareInfo, publicShareTree, publicShareSnapshot, setPublicShare } from './public-shares.ts'

function projectOf(req: express.Request): string {
  const value = req.query.project ?? req.body?.project
  return typeof value === 'string' && value ? value : DEFAULT_PROJECT
}
function handle(res: express.Response, error: unknown): void {
  if (error instanceof PublicShareError) { res.status(error.status).json({ error: error.message, ...(error.code ? { code: error.code } : {}) }); return }
  const code = (error as NodeJS.ErrnoException).code
  res.status(['ENOENT', 'ENOTDIR'].includes(code ?? '') ? 404 : 400).json({ error: 'Public link or file is unavailable.' })
}
function retainPage(req: express.Request, input: unknown): void {
  const key = req.params.key
  remoteContext(req)?.allowPublicShare?.(() => {
    try { publicPageInfo(key, input); return true } catch { return false }
  })
}
function sendRaw(req: express.Request, res: express.Response, file: { descriptor: number; name: string; size: number }): void {
  const { descriptor, name, size } = file
  protectFileResponse(res)
  res.type(name).setHeader('Content-Length', size)
  if (req.method === 'HEAD') { fs.closeSync(descriptor); res.end(); return }
  const stream = fs.createReadStream('', { fd: descriptor, autoClose: true })
  res.once('close', () => stream.destroy())
  stream.once('error', () => { if (!res.headersSent) handle(res, new PublicShareError('File unavailable.', 404)); else res.destroy() })
  stream.pipe(res)
}
function retainConnection(req: express.Request): void {
  const { type, id } = req.params
  remoteContext(req)?.allowPublicShare?.(() => {
    try { publicShareInfo(type, id); return true } catch { return false }
  })
}

async function sendFile(req: express.Request, res: express.Response, read: () => ReturnType<typeof publicShareSnapshot>, retain: () => void) {
  try {
    const { since, databases } = req.query
    const { file, wait } = read()
    retain()
    const unchanged = (snapshot: PublicShareFile) => since === snapshot.version.tag && (databases ?? '') === (snapshot.databaseRevision ?? '')
    if (req.method !== 'GET' || !since || !unchanged(file)) {
      res.json(file)
      return
    }
    const controller = new AbortController()
    res.once('close', () => controller.abort())
    await wait(controller.signal)
    if (controller.signal.aborted) return
    // Never reuse authority from before the wait. A publication can be revoked or moved.
    const next = read()
    res.json(unchanged(next.file) ? null : next.file)
  } catch (error) { handle(res, error) }
}

export function createPublicSharesRouter(): express.Router {
  const router = express.Router()
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    next()
  })
  router.get('/', (req, res) => {
    try { res.json({ share: getPublicShare(authOf(req), projectOf(req), req.query.path ?? '') }) } catch (error) { handle(res, error) }
  })
  router.get('/list', (req, res) => {
    try { res.json({ shares: listPublicShares(authOf(req), projectOf(req)) }) } catch (error) { handle(res, error) }
  })
  router.put('/', (req, res) => {
    try { res.json({ share: setPublicShare(authOf(req), projectOf(req), req.body?.path ?? '', req.body?.mode, req.body?.descendants) }) } catch (error) { handle(res, error) }
  })
  router.put('/name', (req, res) => {
    try { res.json({ share: setPublicShareName(authOf(req), projectOf(req), req.body?.path ?? '', req.body?.name ?? null) }) } catch (error) { handle(res, error) }
  })
  // Addressed pages: /pages/{name or code}?path=… with paths inside the addressed publication.
  router.get('/pages/:key', (req, res) => {
    try {
      const result = publicPageInfo(req.params.key, req.query.path)
      retainPage(req, req.query.path)
      res.json(result)
    } catch (error) { handle(res, error) }
  })
  router.get('/pages/:key/tree', (req, res) => {
    try {
      const tree = publicPageTree(req.params.key, req.query.path)
      retainPage(req, req.query.path)
      res.json({ tree })
    } catch (error) { handle(res, error) }
  })
  router.get('/pages/:key/file', (req, res) => sendFile(req, res,
    () => publicPageSnapshot(req.params.key, req.query.path), () => retainPage(req, req.query.path)))
  router.put('/pages/:key/file', (req, res) => {
    try {
      if (!req.is('application/json')) throw new PublicShareError('Send the document as JSON.', 415)
      const result = writePublicPage(req.params.key, req.body?.path, req.body?.content, req.body?.baseVersion)
      retainPage(req, req.body?.path)
      res.json(result)
    } catch (error) { handle(res, error) }
  })
  router.get('/pages/:key/raw', (req, res) => {
    try {
      const file = openPublicPageRaw(req.params.key, req.query.path, req.query.from, req.query.src)
      retainPage(req, req.query.from ?? req.query.path)
      sendRaw(req, res, file)
    } catch (error) { handle(res, error) }
  })
  router.get('/pages/:key/db/:id', async (req, res) => {
    try {
      const view = await publicPageDatabase(req.params.key, req.query.from, req.params.id)
      retainPage(req, req.query.from)
      res.json(view)
    } catch (error) { handle(res, error) }
  })
  router.get('/:type/:id', (req, res) => {
    try {
      const result = publicShareInfo(req.params.type, req.params.id)
      retainConnection(req)
      res.json(result)
    } catch (error) { handle(res, error) }
  })
  router.get('/:type/:id/tree', (req, res) => {
    try {
      const tree = publicShareTree(req.params.type, req.params.id, req.query.path ?? '')
      retainConnection(req)
      res.json({ tree })
    } catch (error) { handle(res, error) }
  })
  router.get('/:type/:id/file', (req, res) => sendFile(req, res,
    () => publicShareSnapshot(req.params.type, req.params.id, req.query.path ?? ''), () => retainConnection(req)))
  router.get('/:type/:id/raw', (req, res) => {
    try {
      const file = openPublicShareRaw(req.params.type, req.params.id, req.query.path ?? '')
      retainConnection(req)
      sendRaw(req, res, file)
    } catch (error) { handle(res, error) }
  })
  return router
}
