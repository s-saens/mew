import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Editor, type EditorApi } from '@mew/editor'
import { Download, Folder, Page } from 'iconoir-react'
import { HoverTipLayer, LoadingIndicator } from '@mew/ui'
import {
  fetchPublicPage, fetchPublicPageDatabase, fetchPublicPageFile, fetchPublicPageTree, publicPageApiPath, publicPageMediaPath, PublicShareError, savePublicPageFile,
} from '../api/public-share-content.ts'
import type { TreeNode } from '../api/client.ts'
import type { PublicPageFile, PublicPageInfo } from '../../shared/public-share.ts'
import { publicPageAddress } from '../../shared/app-route.ts'
import { useI18n } from '../i18n.tsx'
import { appResourceUrl } from '../runtime/app-runtime.ts'
import { mediaKind } from '../utils/media.ts'
import { publicShareRelativePath } from '../utils/public-share-route.ts'
import { observeWorkspaceViewport } from '../utils/workspace-viewport.ts'
import { CodePane } from './CodePane.tsx'
import { MarkdownErrorBoundary } from './markdown-error-boundary.tsx'
import { NotFoundPage } from './not-found-page.tsx'
import { publicSharePageCopy } from './public-share-page-copy.ts'
import { usePublicFileUpdates } from './use-public-file-updates.ts'
import './public-page.css'

const SAVE_DELAY_MS = 700
const textCandidate = (name: string) => { const media = mediaKind(name); return !media || media === 'sheet' && /\.(csv|tsv)$/i.test(name) }

function PublicPageFolder({ pageKey, path, onOpen }: { pageKey: string; path: string; onOpen: (path: string) => void }) {
  const { locale } = useI18n(), copy = publicSharePageCopy(locale)
  const [nodes, setNodes] = useState<TreeNode[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    void fetchPublicPageTree(pageKey, path, controller.signal).then(result => setNodes(result.tree), () => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [pageKey, path])
  if (failed) return <p role="alert" className="p-3 text-sm text-danger">{copy.unavailable}</p>
  if (!nodes) return <div className="p-3" role="status"><LoadingIndicator size={16} /></div>
  if (!nodes.length) return <p className="p-3 text-sm text-ink-muted">{copy.empty}</p>
  return <ul className="mx-auto max-w-3xl p-2" aria-label={copy.files}>
    {nodes.map(node => <li key={node.path}>
      <button type="button" className="flex w-full min-w-0 items-center gap-2 rounded px-2 py-1 text-left text-sm hover:bg-surface-hover focus-visible:outline focus-visible:outline-accent" onClick={() => onOpen(node.path)}>
        {node.type === 'dir' ? <Folder width={14} height={14} aria-hidden /> : <Page width={14} height={14} aria-hidden />}
        <span className="truncate">{node.name}</span>
      </button>
    </li>)}
  </ul>
}

function PublicPageDocument({ pageKey, file: initial, onOpen }: { pageKey: string; file: PublicPageFile; onOpen: (path: string) => void }) {
  const { locale } = useI18n(), copy = publicSharePageCopy(locale)
  const [file, setFile] = useState(initial)
  const [unavailable, setUnavailable] = useState(false)
  const refreshDatabases = useRef(new Set<() => void>())
  const [content, setContent] = useState(file.content)
  const [state, setState] = useState<'saved' | 'pending' | 'conflict' | 'failed'>('saved')
  const version = useRef(file.version.tag)
  const latest = useRef(file.content)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const saving = useRef(false)
  const markdown = /\.mdx?$/i.test(file.name)

  const flush = useCallback(async () => {
    clearTimeout(timer.current)
    if (saving.current) return
    saving.current = true
    try {
      while (true) {
        const submitted = latest.current
        const result = await savePublicPageFile(pageKey, file.path, submitted, version.current ?? '')
        version.current = result.version.tag
        if (latest.current === submitted) {
          setFile(previous => ({ ...previous, content: submitted, version: result.version }))
          setState('saved')
          break
        }
      }
    } catch (error) {
      setState(error instanceof PublicShareError && error.status === 409 ? 'conflict' : 'failed')
    } finally { saving.current = false }
  }, [pageKey, file.path])

  const change = useCallback((next: string) => {
    setContent(next)
    if (next === latest.current) return
    latest.current = next
    setState(current => current === 'conflict' ? current : 'pending')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => { void flush() }, SAVE_DELAY_MS)
  }, [flush])

  useEffect(() => {
    if (state !== 'pending') return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [state])
  useEffect(() => () => clearTimeout(timer.current), [])

  usePublicFileUpdates(publicPageApiPath(pageKey, 'file', file.path), state === 'saved' && !unavailable ? file : null, next => {
    if (saving.current || latest.current !== file.content || state !== 'saved') return
    version.current = next.version.tag
    latest.current = next.content
    setContent(next.content)
    setFile(next)
    if (next.databaseRevision !== file.databaseRevision) {
      for (const refresh of refreshDatabases.current) refresh()
    }
  }, () => setUnavailable(true))

  // Public editors expose only the published document, its media and embedded databases.
  const api = useMemo<EditorApi>(() => {
    const unavailable = () => Promise.reject(new Error(copy.unsupported))
    return {
      fetchFile: async path => ({ ...(await fetchPublicPageFile(pageKey, path)), editable: false }),
      resolveImageUrl: (src, documentPath) => {
        if (/^https?:\/\//i.test(src) || /^data:image\/(?:png|jpeg|gif|webp|avif|bmp);/i.test(src)) return src
        const target = publicShareRelativePath(documentPath, src)
        return appResourceUrl(target === null ? publicPageMediaPath(pageKey, documentPath, src) : publicPageApiPath(pageKey, 'raw', target))
      },
      uploadAsset: unavailable,
      fetchLinkPreview: async () => ({ title: null, description: null }),
      db: {
        list: async () => [], getView: id => fetchPublicPageDatabase(pageKey, file.path, id),
        create: unavailable, attachExternal: unavailable, remove: unavailable, rename: unavailable, insertRow: unavailable, updateCell: unavailable,
        deleteRow: unavailable, addColumn: unavailable, renameColumn: unavailable, changeColumnType: unavailable, updateColumnOptions: unavailable,
        deleteColumn: unavailable,
        subscribe: (_id, notify) => {
          const refresh = () => notify({ type: 'invalidate' })
          const listeners = refreshDatabases.current
          listeners.add(refresh)
          return () => { listeners.delete(refresh) }
        },
      },
    }
  }, [pageKey, file.path, copy.unsupported])

  const openLink = (href: string) => {
    if (/^https?:\/\//i.test(href)) { window.open(href, '_blank', 'noopener,noreferrer'); return }
    const target = publicShareRelativePath(file.path, href)
    if (target !== null) onOpen(target)
  }
  const status = state === 'conflict' ? copy.conflict : state === 'failed' ? copy.saveFailed : null
  if (unavailable) return <p role="alert" className="p-3 text-sm text-danger">{copy.unavailable}</p>
  return <div className="flex h-full min-h-0 flex-col">
    {status && <div role="alert" className="flex shrink-0 items-center justify-center gap-2 border-b border-edge px-2 py-1 text-xs text-danger">
      <span>{status}</span>
      {state === 'failed' ? <button type="button" className="rounded px-2 py-1 text-accent hover:bg-surface-hover" onClick={() => void flush()}>{copy.retry}</button>
        : <button type="button" className="rounded px-2 py-1 text-accent hover:bg-surface-hover" onClick={() => location.reload()}>{copy.reload}</button>}
    </div>}
    <div className="relative min-h-0 flex-1 overflow-hidden" data-public-page-editor data-editable={file.editable || undefined}>
      {markdown ? <MarkdownErrorBoundary resetKey={file.path} onOpenPlain={() => {}}>
        <Editor key={file.path} value={content} onChange={change} api={api} path={file.path} readOnly={!file.editable || state === 'conflict'}
          allowVoiceRecording={false} showMobileKeyBar={false} onOpenLink={openLink} />
      </MarkdownErrorBoundary> : <CodePane path={file.name} value={content} onChange={change} readOnly={!file.editable || state === 'conflict'} serverLint={false} />}
    </div>
  </div>
}

function PublicPageBody({ pageKey, info, onOpen }: { pageKey: string; info: PublicPageInfo; onOpen: (path: string) => void }) {
  const { locale } = useI18n(), copy = publicSharePageCopy(locale)
  const path = info.type === 'd' ? info.entry : info.path
  const name = path || info.name
  const [file, setFile] = useState<PublicPageFile | null>(null)
  const [failed, setFailed] = useState<'missing' | 'binary' | null>(null)
  useEffect(() => {
    if (path === null || !textCandidate(name)) return
    const controller = new AbortController()
    void fetchPublicPageFile(pageKey, path, controller.signal).then(setFile, error => {
      if (!controller.signal.aborted) setFailed(error instanceof PublicShareError && [413, 415].includes(error.status) ? 'binary' : 'missing')
    })
    return () => controller.abort()
  }, [pageKey, path, name])
  if (path === null) return <PublicPageFolder pageKey={pageKey} path={info.path} onOpen={onOpen} />
  const raw = appResourceUrl(publicPageApiPath(pageKey, 'raw', path))
  const media = mediaKind(name)
  if (!textCandidate(name) || failed === 'binary') {
    return <div className="flex h-full min-h-0 flex-col items-center justify-center overflow-auto p-2">
      {media === 'image' ? <img src={raw} alt={info.name} className="max-h-full max-w-full object-contain" />
        : media === 'audio' ? <audio src={raw} controls aria-label={info.name} />
        : media === 'video' ? <video src={raw} controls aria-label={info.name} className="max-h-full max-w-full" />
        : <a href={raw} download={info.name} className="flex items-center gap-2 rounded px-2 py-1 text-accent"><Download width={16} height={16} aria-hidden />{copy.download}</a>}
    </div>
  }
  if (failed) return <p role="alert" className="p-3 text-sm text-danger">{copy.unavailable}</p>
  if (!file) return <div className="flex h-full items-center justify-center" role="status"><LoadingIndicator size={20} /></div>
  return <PublicPageDocument key={file.path} pageKey={pageKey} file={file} onOpen={onOpen} />
}

/** One addressed path; remounted per path so navigation starts from a clean state. */
function PublicPageAt({ pageKey, path, onOpen, homeHref }: { pageKey: string; path: string; onOpen: (path: string) => void; homeHref: string }) {
  const { locale } = useI18n(), copy = publicSharePageCopy(locale)
  const [info, setInfo] = useState<PublicPageInfo | null>(null)
  const [missing, setMissing] = useState(false)
  const infoRef = useRef(info)
  useEffect(() => { infoRef.current = info }, [info])

  // Recheck publication periodically so revoked pages disappear from open browsers.
  useEffect(() => {
    const controller = new AbortController()
    const refresh = async () => {
      try {
        const next = await fetchPublicPage(pageKey, path, controller.signal)
        if (controller.signal.aborted) return
        setInfo(current => current && current.mode === next.mode && current.type === next.type && current.entry === next.entry ? current : next)
      } catch (error) {
        if (!controller.signal.aborted && (error instanceof PublicShareError && [403, 404, 410].includes(error.status) || !infoRef.current)) { setInfo(null); setMissing(true) }
      }
    }
    void refresh()
    const interval = setInterval(() => { if (document.visibilityState !== 'hidden') void refresh() }, 15_000)
    return () => { controller.abort(); clearInterval(interval) }
  }, [pageKey, path])

  useEffect(() => { if (info) document.title = info.name.replace(/\.mdx?$/i, '').replace(/^_/, '') }, [info])
  if (missing) return <NotFoundPage homeHref={homeHref} />
  if (!info) return <main className="mew-workspace flex h-[var(--app-height,100dvh)] items-center justify-center text-ink" role="status" aria-label={copy.loading}><LoadingIndicator size={20} /></main>
  return <HoverTipLayer className="mew-workspace flex h-[var(--app-height,100dvh)] min-w-0 flex-col overflow-hidden bg-surface text-ink" data-public-page={info.mode}>
    <main className="min-h-0 flex-1" aria-label={info.name}>
      <PublicPageBody key={info.mode} pageKey={pageKey} info={info} onOpen={onOpen} />
    </main>
  </HoverTipLayer>
}

/** Standalone published page: no workspace chrome, panels, dock or menus. */
export function PublicPage({ pageKey, initialPath, addressBar }: { pageKey: string; initialPath: string; addressBar: boolean }) {
  const [path, setPath] = useState<string | null>(initialPath)
  const open = useCallback((next: string) => {
    if (addressBar) history.pushState(null, '', publicPageAddress(pageKey, next))
    setPath(next)
  }, [addressBar, pageKey])
  // Mobile browser toolbars make 100dvh disagree with the visible area; size to the measured viewport like the workspace.
  useEffect(() => observeWorkspaceViewport(), [])
  useEffect(() => {
    if (!addressBar) return
    const back = () => {
      const parts = location.pathname.split('/').filter(Boolean).slice(1)
      try { setPath(parts.map(decodeURIComponent).join('/')) } catch { setPath(null) }
    }
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [addressBar])
  const homeHref = addressBar ? '/' : location.pathname
  if (path === null) return <NotFoundPage homeHref={homeHref} />
  return <PublicPageAt key={path} pageKey={pageKey} path={path} onOpen={open} homeHref={homeHref} />
}
