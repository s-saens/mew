import { useSyncExternalStore } from 'react'
import { parseDocument } from 'yaml'
import { remapPagePath, type DocumentPageMove } from '../../shared/document-pages.ts'

type Preview = { title: string; source: 'editor' | 'task' | 'database' }
let previews: Readonly<Record<string, Preview>> = {}
const databasePreviewOrigins = new Map<string, Preview>()
type PreviewListener = (confirmation?: { path: string; title: string }) => void
const listeners = new Set<PreviewListener>()
export const titlePreviews = () => previews
export const subscribeTitlePreviews = (listener: PreviewListener) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const publish = (next: typeof previews, confirmation?: { path: string; title: string }) => {
  previews = next
  const retained = new Set(Object.values(next))
  for (const [path, preview] of databasePreviewOrigins) if (!retained.has(preview)) databasePreviewOrigins.delete(path)
  for (const listener of listeners) listener(confirmation)
}
export const useTitlePreviews = () => useSyncExternalStore(subscribeTitlePreviews, titlePreviews, titlePreviews)

/** Publish a child title only after the scoped file read has confirmed access. */
export function watchChildPageTitle(path: string, readTitle: () => Promise<string | undefined>, show: (title?: string) => void) {
  let active = true
  let readable = false
  let saved: string | undefined
  let revision = 0
  let preview = previews[path]
  const refresh = async () => {
    const request = ++revision
    try {
      const title = await readTitle()
      if (!active || request !== revision) return
      saved = title
      readable = true
      show(previews[path]?.title ?? saved)
    } catch {
      if (!active || request !== revision) return
      readable = false
      show()
    }
  }
  const unsubscribe = subscribeTitlePreviews(confirmation => {
    const previous = preview
    preview = previews[path]
    if (confirmation?.path === path || (previous && !preview)) {
      void refresh()
    } else if (readable && previous !== preview) {
      show(preview?.title ?? saved)
    }
  })
  void refresh()
  return () => { active = false; unsubscribe() }
}

export function previewDocumentTitle(path: string, title: string, source: Preview['source']): void {
  if (previews[path]?.title === title && previews[path]?.source === source) return
  publish({ ...previews, [path]: { title, source } })
}

export function previewDatabaseDocumentTitle(path: string, title: string): (confirmedTitle?: string) => void {
  const previous = databasePreviewOrigins.get(path) ?? previews[path]
  const currentPath = Object.entries(previews).find(([, value]) => value === previous)?.[0] ?? path
  const origins = [...databasePreviewOrigins].filter(([, value]) => value === previous).map(([origin]) => origin)
  previewDocumentTitle(currentPath, title, 'database')
  const preview = previews[currentPath]
  for (const origin of new Set([path, ...origins])) databasePreviewOrigins.set(origin, preview)
  return confirmedTitle => {
    // Moves retain the preview object, while newer typing replaces it.
    const current = Object.entries(previews).find(([, value]) => value === preview)
    if (!current) return
    const [currentPath] = current
    if (confirmedTitle !== undefined && confirmedTitle !== title) publish({ ...previews, [currentPath]: { title: confirmedTitle, source: 'database' } })
    finishRowTitlePreview(currentPath, confirmedTitle)
  }
}

export function finishRowTitlePreview(path: string, title?: string): void {
  const next = { ...previews }
  delete next[path]
  publish(next, title === undefined ? undefined : { path, title })
}

export function remapTitlePreviews(moves: DocumentPageMove[]): void {
  if (!moves.length) return
  const next = Object.fromEntries(Object.entries(previews).map(([path, preview]) => [remapPagePath(path, moves), preview]))
  if (Object.keys(previews).some(path => previews[path] !== next[path])) publish(next)
}

export function clearTitlePreviews(root: string, confirmedTitle?: string): void {
  const next = Object.fromEntries(Object.entries(previews).filter(([path, preview]) => !(path === root || path.startsWith(`${root}/`)) || confirmedTitle !== undefined && preview.title !== confirmedTitle))
  if (Object.keys(next).length !== Object.keys(previews).length) publish(next)
}

/** Change the title and an untouched generated description without rewriting the body. */
export function withDocumentTitle(content: string, title: string): string {
  const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content)
  if (!header) return content
  const yaml = parseDocument(header[1])
  if (yaml.errors.length || !yaml.has('title')) return content
  const previous = yaml.get('title')
  if (previous === title) return content
  yaml.set('title', title)
  if (typeof previous === 'string' && yaml.get('description') === `태스크: ${previous.trim() || '제목 없음'}`) yaml.set('description', `태스크: ${title.trim() || '제목 없음'}`)
  const newline = header[0].startsWith('---\r\n') ? '\r\n' : '\n'
  return `---${newline}${yaml.toString().replace(/\n/g, newline)}---${header[0].endsWith('\n') ? newline : ''}${content.slice(header[0].length)}`
}

export function documentAbsolutePath(workspace: string, docs: string | undefined, project: string, path: string): string {
  return `${project === 'docs' ? docs ?? `${workspace}/docs` : project === '.workspace' ? workspace : `${workspace}/${project}`}/${path}`
}
