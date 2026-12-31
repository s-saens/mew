import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type express from 'express'
import multer from 'multer'
import { PROJECT_UPLOAD_CHUNK_BYTES } from '../shared/project-upload.ts'
import { workspacePaths } from './paths.ts'
import { authOf } from './reqAuth.ts'

const MEMBER_FILE_LIMIT = 25 * 1024 * 1024
const UPLOAD_WINDOW_MS = 15 * 60 * 1000
const MAX_UPLOADS_PER_WINDOW = 20
const IDLE_MS = 60 * 60 * 1000

type Pending = {
  scope: string
  target: string
  total: number
  offset: number
  updated: number
  busy: boolean
}

export function projectUploadPath(req: express.Request): string {
  // Match Express's default case-insensitive paths and optional trailing slash.
  return req.path.toLowerCase().replace(/\/$/, '')
}

function bytes(value: unknown): number {
  return typeof value === 'string' && /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : -1
}

/** Reap abandoned parts, including files left behind by a previous process. */
async function reap(directory: string, pending: Map<string, Pending>) {
  const cutoff = Date.now() - IDLE_MS
  const names = await fs.promises.readdir(directory).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return []
    throw err
  })
  for (const name of names) {
    if (!/^[0-9a-f-]{36}\.part$/.test(name)) continue
    const id = name.slice(0, -5)
    const session = pending.get(id)
    if (session && (session.busy || session.updated >= cutoff)) continue
    const filename = path.join(directory, name)
    if (!session) {
      const stat = await fs.promises.stat(filename).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== 'ENOENT') throw err
      })
      if (!stat || stat.mtimeMs >= cutoff) continue
    }
    pending.delete(id)
    await fs.promises.rm(filename, { force: true })
  }
}

type UploadTarget = (req: express.Request, res: express.Response) => string | undefined

export function createProjectUploads(directory: string, targetFor: UploadTarget, options?: { projectScoped?: boolean }) {
  const projectScoped = options?.projectScoped !== false
  const pending = new Map<string, Pending>()
  const attempts = new Map<string, number[]>()
  const scope = (req: express.Request) => projectScoped
    ? JSON.stringify([authOf(req).email, workspacePaths.root, workspacePaths.docsRoot, projectUploadPath(req)])
    : JSON.stringify([authOf(req).email, projectUploadPath(req)])
  const partPath = (id: string) => path.join(directory, id + '.part')
  const storage = multer.diskStorage({
    destination: (_req, _file, done) => fs.mkdir(directory, { recursive: true, mode: 0o700 }, err => done(err, directory)),
  })
  const limits = { files: 1, fields: 10, parts: 12 }
  const defParamCharset = 'utf8' // Browser FormData sends filenames as UTF-8.
  const ownerFile = multer({ storage, limits, defParamCharset }).single('file')
  const memberFile = multer({ storage, defParamCharset, limits: { ...limits, fileSize: MEMBER_FILE_LIMIT } }).single('file')
  const chunk = multer({ storage: multer.memoryStorage(), defParamCharset, limits: { ...limits, fileSize: PROJECT_UPLOAD_CHUNK_BYTES } }).single('file')
  const sweep = () => { void reap(directory, pending).catch(error => console.error('[mew] upload cleanup failed', error)) }
  setInterval(sweep, UPLOAD_WINDOW_MS).unref()

  async function append(file: Express.Multer.File, id: string, offset: number) {
    const filename = partPath(id)
    await fs.promises.mkdir(directory, { recursive: true, mode: 0o700 })
    const flags = offset > 0 ? fs.constants.O_APPEND | fs.constants.O_WRONLY : 'wx'
    const handle = await fs.promises.open(filename, flags, 0o600)
    try {
      try {
        if ((await handle.stat()).size !== offset) throw new Error('Incomplete upload part')
        await handle.writeFile(file.buffer)
      } finally {
        await handle.close()
      }
    } catch (error) {
      pending.delete(id)
      await fs.promises.rm(filename, { force: true })
      throw error
    }
    file.buffer = Buffer.alloc(0)
    return filename
  }

  const receive: express.RequestHandler = async (req, res, next) => {
    const { email, role } = authOf(req)
    if (!email) { res.status(403).json({ error: '로그인이 필요합니다' }); return }
    const chunked = projectUploadPath(req).endsWith('/chunk')
    const id = typeof req.query.uploadId === 'string' ? req.query.uploadId : ''
    const offset = bytes(req.query.offset), total = bytes(req.query.total)
    const session = pending.get(id)
    if (chunked) {
      if (offset < 0 || total <= offset || (offset === 0) !== (req.query.uploadId === undefined)) {
        res.status(400).json({ error: '잘못된 업로드 범위입니다.' }); return
      }
      if (role !== 'owner' && total > MEMBER_FILE_LIMIT) {
        res.status(413).json({ error: '파일이 전송 한도를 초과했습니다.' }); return
      }
      if (offset > 0 && (!session || session.scope !== scope(req) || session.total !== total || session.offset !== offset || session.busy || session.updated < Date.now() - IDLE_MS)) {
        res.status(409).json({ error: '업로드 상태가 변경되었습니다. 다시 첨부하세요.' }); return
      }
    }
    if (!chunked || offset === 0) {
      const now = Date.now()
      const recent = (attempts.get(email) ?? []).filter(at => now - at < UPLOAD_WINDOW_MS)
      if (recent.length >= MAX_UPLOADS_PER_WINDOW) {
        res.status(429).json({ error: '업로드가 너무 많습니다 — 잠시 후 다시 시도하세요' }); return
      }
      recent.push(now)
      attempts.set(email, recent)
    }

    const parser = chunked ? chunk : role === 'owner' ? ownerFile : memberFile
    const active = chunked ? session : undefined
    if (active) active.busy = true
    let completedPath: string | undefined
    try {
      await new Promise<void>((resolve, reject) => parser(req, res, err => err ? reject(err) : resolve()))
      const file = req.file
      if (!file) { res.status(400).json({ error: '파일이 없습니다' }); return }
      if (!chunked) completedPath = file.path
      const target = targetFor(req, res)
      if (target === undefined) return
      if (chunked) {
        const metadata = JSON.stringify([target, file.originalname, file.mimetype])
        if (active && active.target !== metadata) {
          res.status(409).json({ error: '업로드 대상이 변경되었습니다. 다시 첨부하세요.' }); return
        }
        if (!file.size || file.size > total - offset) {
          res.status(400).json({ error: '잘못된 업로드 범위입니다.' }); return
        }
        const uploadId = active ? id : randomUUID()
        const filename = await append(file, uploadId, offset)
        const end = offset + file.size
        if (end < total) {
          pending.set(uploadId, { scope: scope(req), target: metadata, offset: end, total, updated: Date.now(), busy: false })
          res.status(202).json({ uploadId, offset: end }); return
        }
        pending.delete(uploadId)
        completedPath = file.path = filename
        file.size = total
      }
      // The existing project mutation owns the assembled file and its cleanup from here.
      completedPath = undefined
      next()
    } catch (error) {
      if (error instanceof multer.MulterError) {
        res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: error.message })
      } else next(error)
    } finally {
      if (active) active.busy = false
      if (completedPath) await fs.promises.rm(completedPath, { force: true })
    }
  }

  const cancel: express.RequestHandler = async (req, res) => {
    const id = typeof req.query.uploadId === 'string' ? req.query.uploadId : ''
    const session = pending.get(id)
    if (session?.scope === scope(req)) {
      if (session.busy) { res.status(409).json({ error: '전송 중입니다.' }); return }
      pending.delete(id)
      await fs.promises.rm(partPath(id), { force: true })
    }
    res.sendStatus(204)
  }
  return { receive, cancel }
}
