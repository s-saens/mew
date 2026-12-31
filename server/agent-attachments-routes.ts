import fs from 'node:fs'
import path from 'node:path'
import express from 'express'
import { isDeviceAttachmentPath } from '../shared/agent-attachment.ts'
import {
  AGENT_ATTACHMENT_PROJECT,
  replaceAgentAttachment,
  resolveAgentAttachmentPath,
  saveAgentAttachment,
} from './agent-attachments.ts'
import { DATA_DIR } from './dataDir.ts'
import { ConflictError } from './documents.ts'
import { protectFileResponse } from './file-response.ts'
import { createProjectUploads } from './project-uploads.ts'
import { requireAuthenticated, requireFeature } from './reqAuth.ts'

function removeTempFile(file: Express.Multer.File | undefined) {
  if (file?.path) fs.rmSync(file.path, { force: true })
}

export function createAgentAttachmentsRouter() {
  const router = express.Router()
  const uploads = createProjectUploads(path.join(DATA_DIR, 'uploads'), (req, res) => {
    const replace = req.body.replaceAsset
    if (replace !== undefined && (typeof replace !== 'string' || !isDeviceAttachmentPath(replace))) {
      res.status(400).json({ error: '이미지 형식이나 경로가 올바르지 않습니다.' })
      return
    }
    return JSON.stringify(['agent-attachment', replace ?? null])
  }, { projectScoped: false })

  router.use(requireAuthenticated, requireFeature('agent'))

  router.delete('/chunk', uploads.cancel)
  router.post(['/', '/chunk'], uploads.receive, (req, res) => {
    const file = req.file!
    try {
      const replace = req.body.replaceAsset as string | undefined
      if (replace !== undefined) {
        const relPath = replaceAgentAttachment(replace, file.path, file.mimetype)
        res.json({ ok: true, project: AGENT_ATTACHMENT_PROJECT, relPath })
        return
      }
      const saved = saveAgentAttachment(file.path, file.originalname, file.mimetype)
      res.json({ ok: true, project: saved.project, relPath: saved.path, name: file.originalname, mimetype: file.mimetype })
    } catch (err) {
      if (err instanceof ConflictError) {
        res.status(409).json({ error: err.message })
        return
      }
      console.error('[mew] agent attachment upload failed', err)
      res.status(500).json({ error: '파일 첨부에 실패했습니다.' })
    } finally {
      removeTempFile(file)
    }
  })

  router.get('/file', (req, res) => {
    const relPath = String(req.query.path ?? '')
    const absPath = resolveAgentAttachmentPath(relPath)
    if (!absPath) {
      res.status(404).json({ error: 'Not found' })
      return
    }
    res.setHeader('Cache-Control', 'private, no-store')
    protectFileResponse(res)
    res.sendFile(absPath, { dotfiles: 'allow' }, (err) => {
      if (err && !res.headersSent) res.status(404).json({ error: 'Not found' })
    })
  })

  return router
}
