import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { AGENT_ATTACHMENT_PROJECT, isDeviceAttachmentPath } from '../shared/agent-attachment.ts'
import { DATA_DIR } from './dataDir.ts'
import { ConflictError } from './documents.ts'
import { MIME_EXTENSIONS } from './localAssets.ts'
import { withinPath } from './platform/common/paths.ts'
import { protectDirectory } from './platform/storage.ts'

export { AGENT_ATTACHMENT_PROJECT }

export function agentAttachmentsDir(): string {
  return path.join(DATA_DIR, 'agent-attachments')
}

function safeAttachmentFileName(originalName: string, contentType: string): string {
  const cleaned = path.basename(originalName.replace(/\\/g, '/'))
    .replace(/[[\]\r\n\0]/g, '_')
    .trim()
  const ext = path.extname(cleaned).toLowerCase()
  const safeExt = /^\.[a-z0-9]{1,16}$/.test(ext) ? ext : (MIME_EXTENSIONS[contentType.toLowerCase()] ?? '')
  const rawStem = ext ? cleaned.slice(0, -ext.length) : cleaned
  const stem = rawStem.replace(/\.{2,}/g, '_').replace(/\.+$/g, '').trim() || 'attachment'
  const candidate = `${stem}${safeExt}`
  return candidate === '.' || candidate === '..' ? `attachment${safeExt}` : candidate
}

function moveTempFile(tempPath: string, destination: string): void {
  try {
    fs.renameSync(tempPath, destination)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err
    fs.copyFileSync(tempPath, destination)
    fs.unlinkSync(tempPath)
  }
}

/** Store a new agent attachment under the device-local Mew data directory, independent of any project folder. */
export function saveAgentAttachment(tempPath: string, originalName: string, contentType: string): { project: string; path: string } {
  const base = agentAttachmentsDir()
  protectDirectory(base)
  const id = crypto.randomUUID()
  const name = safeAttachmentFileName(originalName, contentType)
  const relPath = `${id}/${name}`
  const dir = path.join(base, id)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  moveTempFile(tempPath, path.join(dir, name))
  return { project: AGENT_ATTACHMENT_PROJECT, path: relPath }
}

/** Resolve an existing device-local agent attachment path, rejecting traversal, symlinks, and non-files. */
export function resolveAgentAttachmentPath(relPath: string): string | null {
  if (!isDeviceAttachmentPath(relPath)) return null
  const base = path.resolve(agentAttachmentsDir())
  const candidate = path.resolve(base, relPath)
  if (!withinPath(base, candidate) || candidate === base) return null
  try {
    const stat = fs.lstatSync(candidate)
    if (!stat.isFile()) return null
    const realBase = fs.realpathSync(base)
    const realTarget = fs.realpathSync(candidate)
    if (!withinPath(realBase, realTarget) || realTarget === realBase) return null
    return realTarget
  } catch {
    return null
  }
}

/** Atomically overwrite an existing PNG, JPEG, or WebP agent attachment while preserving its path and permissions. */
export function replaceAgentAttachment(relPath: string, tempPath: string, contentType: string): string {
  const ext = path.extname(relPath).toLowerCase()
  if (!isDeviceAttachmentPath(relPath)
    || !/\.(png|jpe?g|webp)$/i.test(relPath)
    || MIME_EXTENSIONS[contentType.toLowerCase()] !== (ext === '.jpeg' ? '.jpg' : ext)) {
    throw new ConflictError('이미지 형식이나 경로가 올바르지 않습니다.')
  }
  const destination = resolveAgentAttachmentPath(relPath)
  if (!destination) throw new ConflictError('이미지 파일이 아닙니다.')
  const original = fs.lstatSync(destination)
  const staged = path.join(path.dirname(destination), '.' + crypto.randomUUID())
  try {
    fs.copyFileSync(tempPath, staged, fs.constants.COPYFILE_EXCL)
    fs.chmodSync(staged, original.mode & 0o777)
    fs.renameSync(staged, destination)
  } finally {
    fs.rmSync(staged, { force: true })
  }
  return relPath
}
