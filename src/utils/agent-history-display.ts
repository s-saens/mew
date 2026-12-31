import { attachmentKind, documentReferenceTokens, projectReferenceTokens, uploadedAttachmentTokens, withoutAttachmentTokens } from './agent-attachments.ts'

type AttachmentLabels = Record<ReturnType<typeof attachmentKind> | 'document', string> & { project?: string }
type MessageTag = { kind: ReturnType<typeof attachmentKind> | 'document' | 'project'; name: string; token: string }

// Saved titles can end inside a long reference. The ellipsis marks one cut before its path was recognizable.
const CUT_REFERENCE = /\[\[(?:mew-document:[^\n]*|mew-project:[^\n]*|mew-attachment:[^\n]*|[^:\]\n]+:\.mew\/(?:temp\/assets|assets|files)\/[^\]\n]*|[^\]\n]*…)$/u
const CUT_MARKDOWN_DOCUMENT = /\[([^\]\r\n]+)\]\((?:<)?((?:file:\/\/(?:localhost)?\/|[a-z]:[\\/])[^)\s\r\n]*)$/iu
const MARKDOWN_LINK = /\[([^\]\r\n]+)\]\((<[^>\r\n]+>|[^)\s\r\n]+)\)/g
const fileName = (path: string) => path.split('/').filter(Boolean).at(-1) ?? path

function isWorkspaceDocumentHref(href: string): boolean {
  if (!href) return false
  if (/^file:/i.test(href)) return /^file:\/\/(?:localhost)?\//i.test(href)
  if (/^[a-z]:[\\/]/i.test(href)) return true
  return !/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(href)
}

function markdownDocumentLabel(label: string, href: string): string {
  const cleaned = label.trim().replace(/^`+|`+$/g, '').trim()
  if (cleaned) return cleaned
  const stripped = href.replace(/[?#].*$/, '').replace(/:\d+(?::\d+)?$/, '')
  try { return fileName(decodeURIComponent(stripped)) } catch { return fileName(stripped) }
}

function markdownDocumentTokens(text: string): { from: number; to: number; token: string; kind: 'document'; name: string }[] {
  const result: { from: number; to: number; token: string; kind: 'document'; name: string }[] = []
  for (const match of text.matchAll(MARKDOWN_LINK)) {
    const from = match.index
    if (from > 0 && (text[from - 1] === '!' || text[from - 1] === '[')) continue
    const rawHref = match[2]!
    const href = rawHref.startsWith('<') && rawHref.endsWith('>') ? rawHref.slice(1, -1) : rawHref
    if (!isWorkspaceDocumentHref(href)) continue
    result.push({ from, to: from + match[0].length, token: match[0], kind: 'document', name: markdownDocumentLabel(match[1]!, href) })
  }
  return result
}

/** Splits a message into its text and the document, project, and file references that display as tags. */
export function messageParts(text: string): (string | MessageTag)[] {
  const tokens = [
    ...uploadedAttachmentTokens(text).map(token => ({ from: token.from, to: token.to, token: token.token, kind: attachmentKind('', token.path) as MessageTag['kind'], name: fileName(token.path) })),
    ...documentReferenceTokens(text).map(token => ({ from: token.from, to: token.to, token: token.token, kind: 'document' as const, name: token.title?.trim() || fileName(token.path) })),
    ...projectReferenceTokens(text).map(token => ({ from: token.from, to: token.to, token: token.token, kind: 'project' as const, name: token.name })),
    ...markdownDocumentTokens(text),
  ].sort((a, b) => a.from - b.from)
  const parts: (string | MessageTag)[] = []
  let position = 0
  for (const { from, to, kind, token, name } of tokens) {
    if (from < position) continue
    parts.push(text.slice(position, from), { kind, token, name })
    position = to
  }
  const rest = text.slice(position), cut = CUT_REFERENCE.exec(rest)
  if (cut) parts.push(rest.slice(0, cut.index), { kind: cut[0].startsWith('[[mew-project:') ? 'project' : cut[0].startsWith('[[mew-document:') ? 'document' : 'file', token: cut[0], name: '' })
  else {
    const cutLink = CUT_MARKDOWN_DOCUMENT.exec(rest)
    if (cutLink && !(cutLink.index > 0 && (rest[cutLink.index - 1] === '!' || rest[cutLink.index - 1] === '['))) {
      parts.push(rest.slice(0, cutLink.index), { kind: 'document', token: cutLink[0], name: markdownDocumentLabel(cutLink[1]!, cutLink[2]!) })
    } else parts.push(rest)
  }
  return parts.filter(part => part !== '')
}

// History can truncate the skill instructions before the generated /commit request.
export function historyDisplayTitle(title: string, labels: AttachmentLabels): string {
  const commitWrapper = /^<mew-selected-skills version="1" names="%5B%22commit%22%5D" length="\d+">/u
  const request = commitWrapper.test(title) ? title.split(/<\/mew-selected-skills>\s+User request:\s*/u, 2)[1] : title
  if (request === undefined || /^\/commit\s+The user authorized creating actual Git commits for ONLY the selected files below/u.test(request)) {
    return 'AI Commit'
  }
  return historyDisplayText(title, labels)
}

export function historyDisplayText(text: string, labels: AttachmentLabels): string {
  return messageParts(text).map(part => typeof part === 'string' ? part : part.kind === 'project' ? (labels.project ?? labels.document) : labels[part.kind]).join('')
}

/** Words only, for names and editing: documents and projects by name, uploaded files left out. */
export function messageWords(text: string): string {
  return withoutAttachmentTokens(messageParts(text).map(part => typeof part === 'string' ? part : part.kind === 'document' || part.kind === 'project' ? part.name : '').join(''))
    .replace(/\s+/g, ' ').trim()
}

const MAX_NAME = 24
/** The tab ledger rejects labels over 200 characters. */
const MAX_NAME_TOKENS = 170

/** Session name from a question: its first line with words, keeping whole references so they still display as tags. */
export function messageName(text: string): string {
  let name = '', room = MAX_NAME, words = false
  for (const part of messageParts(text)) {
    if (typeof part !== 'string') {
      if (name.length + part.token.length <= MAX_NAME_TOKENS) name += part.token
      continue
    }
    const plain = withoutAttachmentTokens(part)
    // Blank lines before the first words, such as those after an attached image, do not end the name.
    const content: string = words ? plain : name ? plain.replace(/^\s*\n\s*/, ' ') : plain.trimStart()
    const line = content.split('\n', 1)[0]!
    if (line.length > room) return `${name}${line.slice(0, room)}…`
    name += line
    room -= line.length
    words ||= !!line.trim()
    if (words && content.includes('\n')) break
  }
  return name.trim()
}

/** A name saved with its reference cut off, before names kept references whole. */
export const isCutName = (name: string) => CUT_REFERENCE.test(name)
