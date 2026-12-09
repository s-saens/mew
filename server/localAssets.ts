import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DEFAULT_PROJECT, resolveProjectPath, WORKSPACE_PROJECT } from './paths.ts'
import { moveFileInto } from './documents.ts'

export const ASSET_DIR = '.mew/temp/assets'
export const DOCUMENT_ASSET_DIR = 'assets'

/** Documents is a view of the opened project's configured documentation directory. */
export function documentAssetProject(project: string): string {
  return project === DEFAULT_PROJECT ? WORKSPACE_PROJECT : project
}

const ASSET_NAME_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}(?:\.[a-z0-9]{1,16})?$/i
const MIME_EXTENSIONS: Record<string, string> = {
  'application/pdf': '.pdf',
  'audio/mpeg': '.mp3',
  'audio/ogg': '.ogg',
  'audio/wav': '.wav',
  'image/gif': '.gif',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/svg+xml': '.svg',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/ogg': '.ogv',
  'video/webm': '.webm',
}

/** Temporary attachments are stored independently of Git's automatic file commits. */
export function isTemporaryAssetPath(relPath: string): boolean {
  const normalized = path.normalize(relPath.replace(/^\/+/, ''))
  return normalized.startsWith(`${path.normalize(ASSET_DIR)}${path.sep}`)
}

/** 공개 asset URL이 임의 프로젝트 파일을 읽는 통로가 되지 않도록 UUID 파일만 허용한다. */
export function isLocalAssetPath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, '/')
  return [ASSET_DIR, '.mew/assets'].some(directory =>
    normalized.startsWith(`${directory}/`) && ASSET_NAME_RE.test(normalized.slice(directory.length + 1)),
  )
}

function safeExtension(originalName: string, contentType: string): string {
  const ext = path.extname(path.basename(originalName.replace(/\\/g, '/'))).toLowerCase()
  return /^\.[a-z0-9]{1,16}$/.test(ext) ? ext : (MIME_EXTENSIONS[contentType.toLowerCase()] ?? '')
}

export function moveDocumentAsset(project: string, documentPath: string, tempPath: string, originalName: string, contentType: string) {
  const document = resolveProjectPath(project, documentPath)
  const targetProject = documentAssetProject(project)
  const name = path.extname(originalName) ? originalName : originalName + safeExtension(originalName, contentType)
  const relPath = moveFileInto(targetProject, DOCUMENT_ASSET_DIR, name, tempPath)
  const asset = resolveProjectPath(targetProject, relPath)
  const href = path.relative(path.dirname(document), asset).split(path.sep)
    .map(part => encodeURIComponent(part).replaceAll('(', '%28').replaceAll(')', '%29')).join('/')
  return { project: targetProject, path: relPath, href }
}

/** multer 임시 파일을 프로젝트의 .mew/temp/assets로 옮기고 프로젝트 상대 경로를 돌려준다. */
export function moveAssetIntoProject(project: string, tempPath: string, originalName: string, contentType: string): string {
  const relPath = `${ASSET_DIR}/${crypto.randomUUID()}${safeExtension(originalName, contentType)}`
  const destination = resolveProjectPath(documentAssetProject(project), relPath)
  fs.mkdirSync(path.dirname(destination), { recursive: true })
  try {
    fs.renameSync(tempPath, destination)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err
    fs.copyFileSync(tempPath, destination)
    fs.unlinkSync(tempPath)
  }
  return relPath
}
