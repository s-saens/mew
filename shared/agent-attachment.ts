/** Uploaded file metadata. Image bytes stay in the supervisor, not queue snapshots. */
export type AgentAttachmentRef = {
  project: string
  path: string
  mimeType: string
}

export type AgentAttachmentInput = AgentAttachmentRef & {
  image?: { data: string; mimeType: string }
}

const UUID_V4 = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}'
export const AGENT_ATTACHMENT_PROJECT = 'mew-attachment'
export const AGENT_ATTACHMENT_PATH = new RegExp(`^${UUID_V4}/[^/\\\\\\]\\r\\n\\0]+$`)
export const UPLOADED_ATTACHMENT_PATH = /^\.mew\/(?:temp\/assets|assets|files)\//
export const UPLOADED_ATTACHMENT_TOKEN = new RegExp(
  `\\[\\[(?:(${AGENT_ATTACHMENT_PROJECT}):(${UUID_V4}/[^/\\\\\\]\\r\\n\\0]+)|([^:\\]\\n]+):(\\.mew/(?:temp/assets|assets|files)/[^\\]\\n]+))\\]\\]`,
  'g',
)

export const AGENT_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
export const AGENT_AUDIO_MIME_TYPES = new Set([
  'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave',
  'audio/mp3', 'audio/mpeg', 'audio/mp4', 'audio/m4a', 'audio/x-m4a',
  'audio/webm', 'audio/aac', 'audio/ogg', 'audio/flac', 'audio/opus', 'audio/l16',
])
export const MAX_AGENT_IMAGE_BYTES = 10 * 1024 * 1024
export const MAX_AGENT_AUDIO_BYTES = 20 * 1024 * 1024

const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  opus: 'audio/opus',
  flac: 'audio/flac',
  weba: 'audio/webm',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  avi: 'video/avi',
  mpeg: 'video/mpeg',
  mpg: 'video/mpeg',
  '3gp': 'video/3gpp',
  wmv: 'video/wmv',
  flv: 'video/x-flv',
  mkv: 'video/x-matroska',
  ogv: 'video/ogg',
  pdf: 'application/pdf',
}

export function isDeviceAttachmentPath(value: string): boolean {
  if (!AGENT_ATTACHMENT_PATH.test(value) || value.includes('..') || value.includes('\\') || /[\r\n\0]/.test(value)) {
    return false
  }
  const slash = value.indexOf('/')
  const name = value.slice(slash + 1)
  return name !== '' && name !== '.' && name !== '..'
}

export function isUploadedAttachmentPath(value: string): boolean {
  return UPLOADED_ATTACHMENT_PATH.test(value)
    && !value.includes('..')
    && !value.includes('\\')
    && !/[\r\n\0]/.test(value)
}

export function isUploadedAttachmentRef(project: string, filePath: string): boolean {
  return project === AGENT_ATTACHMENT_PROJECT
    ? isDeviceAttachmentPath(filePath)
    : isUploadedAttachmentPath(filePath)
}

export function matchUploadedAttachmentTokens(text: string): { from: number; to: number; token: string; project: string; path: string }[] {
  const matches: { from: number; to: number; token: string; project: string; path: string }[] = []
  for (const match of text.matchAll(UPLOADED_ATTACHMENT_TOKEN)) {
    const project = match[1] ?? match[3]
    const filePath = match[2] ?? match[4]
    if (project && filePath) {
      matches.push({ from: match.index, to: match.index + match[0].length, token: match[0], project, path: filePath })
    }
  }
  return matches
}

export function normalizeAttachmentMimeType(mimeType = ''): string {
  return mimeType.split(';', 1)[0].trim().toLowerCase()
}

export function guessAttachmentMimeType(filePath: string, declaredMimeType = ''): string {
  const normalized = normalizeAttachmentMimeType(declaredMimeType)
  if (normalized && normalized !== 'application/octet-stream') return normalized
  const name = filePath.split('/').pop() ?? filePath
  const dot = name.lastIndexOf('.')
  if (dot > 0 && dot < name.length - 1) {
    const guessed = MIME_BY_EXTENSION[name.slice(dot + 1).toLowerCase()]
    if (guessed) return guessed
  }
  return normalized
}

/** Codex ACP replays image blocks as text links. Older reply excerpts may end inside the payload. */
export function withoutProviderImageLinks(text: string): string {
  return text.replace(/(?<!!)\[@image\]\(data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=_-]*(?:\)|$)/g, '')
}

export function withoutAttachmentTokens(text: string): string {
  return text.replace(UPLOADED_ATTACHMENT_TOKEN, '').replace(/\[\[mew-upload:[^\]\n]+\]\]/g, '')
}

export function attachmentPrompt(text: string, attachments: AgentAttachmentRef[]): string {
  const written = text.trim()
  const missing = new Set(attachments.map(file => `[[${file.project}:${file.path}]]`).filter(token => !written.includes(token)))
  return [written, ...missing].filter(Boolean).join('\n')
}
