import { AGENT_ATTACHMENT_PROJECT, attachmentPrompt, matchUploadedAttachmentTokens, type AgentAttachmentRef } from '../../shared/agent-attachment.ts'
export { AGENT_ATTACHMENT_PROJECT, attachmentPrompt, withoutAttachmentTokens } from '../../shared/agent-attachment.ts'

type FileReference = { from: number; to: number; token: string; project: string; path: string; title?: string }
export type ProjectReference = { from: number; to: number; token: string; path: string; name: string }
const escapeReference = (value: string) => value.replace(/[\\|[\]\r\n]/g, char => `\\${char === '\n' ? 'n' : char === '\r' ? 'r' : char}`)
const unescapeReference = (value: string) => value.replace(/\\([\\|[\]nr])/g, (_, char: string) => char === 'n' ? '\n' : char === 'r' ? '\r' : char)

export function documentReference(project: string, path: string, title: string): string {
  return `[[mew-document:${encodeURIComponent(project)}:${escapeReference(path)}|${escapeReference(title)}]]`
}

export function projectReference(path: string, name: string): string {
  return `[[mew-project:${encodeURIComponent(path)}|${escapeReference(name)}]]`
}

export function projectReferenceTokens(text: string): ProjectReference[] {
  return [...text.matchAll(/\[\[mew-project:([^|\r\n[\]]+)\|((?:\\[^\r\n]|[^\r\n[\]\\])*)\]\]/g)].flatMap(match => {
    let path: string
    try { path = decodeURIComponent(match[1]) } catch { return [] }
    const name = unescapeReference(match[2]).trim()
    if (!path || !name) return []
    return [{ from: match.index, to: match.index + match[0].length, token: match[0], path, name }]
  })
}

export function documentReferenceTokens(text: string): FileReference[] {
  const legacy: FileReference[] = [...text.matchAll(/\[\[([^:[\]\r\n]+):([^\r\n[\]]+)\]\]/g)]
    .filter(match => match[1] !== 'mew-upload' && match[1] !== 'mew-document' && match[1] !== 'mew-project' && match[1] !== AGENT_ATTACHMENT_PROJECT && !/^\.mew\/(?:temp\/assets|assets|files)\//.test(match[2]))
    .map(match => ({ from: match.index, to: match.index + match[0].length, token: match[0], project: match[1], path: match[2] }))
  const titled: FileReference[] = [...text.matchAll(/\[\[mew-document:([^:[\]\r\n]+):((?:\\[^\r\n]|[^\r\n[\]\\])+)\]\]/g)].flatMap(match => {
    const body = match[2]
    let separator = -1
    for (let index = 0; index < body.length; index++) {
      if (body[index] === '\\') index++
      else if (body[index] === '|') { separator = index; break }
    }
    if (separator <= 0) return []
    let project: string
    try { project = decodeURIComponent(match[1]) } catch { return [] }
    if (!project) return []
    return [{ from: match.index, to: match.index + match[0].length, token: match[0], project,
      path: unescapeReference(body.slice(0, separator)), title: unescapeReference(body.slice(separator + 1)) }]
  })
  return [...legacy, ...titled].sort((a, b) => a.from - b.from)
}

export const COMPOSER_ATTACHMENT_TOKEN = new RegExp(
  `\\[\\[(?:${AGENT_ATTACHMENT_PROJECT}:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}/[^/\\\\\\]\\r\\n\\0]+|[^:\\]\\n]+:\\.mew/(?:temp/assets|assets|files)/[^\\]\\n]+|mew-upload:[^\\]\\n]+)\\]\\]`,
  'g',
)

export function uploadedAttachmentTokens(text: string): FileReference[] {
  return matchUploadedAttachmentTokens(text)
}

export function composerAttachmentOccurrence(
  text: string,
  position: number,
  targetToken: string,
  canonicalize: (token: string) => string = token => token,
): number {
  let occurrence = 0
  for (const match of text.matchAll(COMPOSER_ATTACHMENT_TOKEN)) {
    if (match.index >= position) break
    if (canonicalize(match[0]) === targetToken) occurrence++
  }
  return occurrence
}

export function findComposerAttachmentRange(
  text: string,
  targetToken: string,
  occurrence = 0,
  canonicalize: (token: string) => string = token => token,
): { from: number; to: number } | null {
  let seen = 0
  let first: { from: number; to: number } | null = null
  for (const match of text.matchAll(COMPOSER_ATTACHMENT_TOKEN)) {
    if (canonicalize(match[0]) !== targetToken) continue
    const range = { from: match.index, to: match.index + match[0].length }
    if (!first) first = range
    if (seen === occurrence) return range
    seen++
  }
  return first
}

export function replaceComposerAttachmentToken(
  text: string,
  targetToken: string,
  replacement: string,
  occurrence = 0,
  canonicalize: (token: string) => string = token => token,
): string | null {
  const range = findComposerAttachmentRange(text, targetToken, occurrence, canonicalize)
  if (!range) return null
  return text.slice(0, range.from) + replacement + text.slice(range.to)
}

export function attachmentKind(mimeType: string, path: string): 'image' | 'video' | 'audio' | 'file' {
  if (mimeType.startsWith('image/')) return 'image'
  if (mimeType.startsWith('video/')) return 'video'
  if (mimeType.startsWith('audio/')) return 'audio'
  if (mimeType && mimeType !== 'application/octet-stream') return 'file'
  const extension = path.split('.').at(-1)?.toLowerCase() ?? ''
  if (/^(jpe?g|png|gif|webp|svg|avif|heic|bmp|ico|tiff?)$/.test(extension)) return 'image'
  if (/^(mp4|webm|mov|m4v|avi|mkv|ogv)$/.test(extension)) return 'video'
  if (/^(mp3|wav|ogg|m4a|aac|flac|opus)$/.test(extension)) return 'audio'
  return 'file'
}

export function conversationAttachments(text: string, attachments: AgentAttachmentRef[], images: { path: string; mimeType: string }[], project: string): AgentAttachmentRef[] {
  const files = new Map<string, AgentAttachmentRef>()
  for (const file of [...attachments, ...images.map(image => ({ ...image, project }))]) {
    files.set(JSON.stringify([file.project, file.path]), file)
  }
  // Runtime transcripts can retain uploaded-file references without Mew's metadata events.
  for (const file of uploadedAttachmentTokens(text)) {
    const key = JSON.stringify([file.project, file.path])
    if (!files.has(key)) files.set(key, { project: file.project, path: file.path, mimeType: '' })
  }
  return [...files.values()]
}

/** Prompt text for copying a sent question, preserving inline tokens and appending unreferenced metadata attachments. */
export function questionCopyText(text: string, files: AgentAttachmentRef[]): string {
  const referenced = new Set(
    [...uploadedAttachmentTokens(text), ...documentReferenceTokens(text)]
      .map(token => JSON.stringify([token.project, token.path])),
  )
  const unreferenced = files.filter(file => !referenced.has(JSON.stringify([file.project, file.path])))
  return attachmentPrompt(text, unreferenced)
}
