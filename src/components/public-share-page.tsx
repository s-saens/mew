import { useEffect, useMemo, useRef, useState } from 'react'
import { Editor, type EditorApi } from '@mew/editor'
import { Download, Folder, NavArrowDown, NavArrowRight, Page, Refresh } from 'iconoir-react'
import { HoverTipLayer, LoadingIndicator } from '@mew/ui'
import { fetchPublicShare, fetchPublicShareFile, fetchPublicShareTree, publicShareApiPath, PublicShareError, type PublicShareFile, type PublicShareIdentity, type PublicShareMetadata } from '../api/public-share-content.ts'
import type { TreeNode } from '../api/client.ts'
import { useI18n } from '../i18n.tsx'
import { appResourceUrl } from '../runtime/app-runtime.ts'
import { mediaKind } from '../utils/media.ts'
import { publicShareRelativePath } from '../utils/public-share-route.ts'
import { CodePane } from './CodePane.tsx'
import { MarkdownErrorBoundary } from './markdown-error-boundary.tsx'
import { publicSharePageCopy } from './public-share-page-copy.ts'
import { usePublicFileUpdates } from './use-public-file-updates.ts'

function PublicFolder({ share, path = '', selected, onSelect }: {
  share: PublicShareIdentity; path?: string; selected: string | null; onSelect: (path: string) => void
}) {
  const { locale } = useI18n(), copy = publicSharePageCopy(locale)
  const [nodes, setNodes] = useState<TreeNode[] | null>(null)
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    void fetchPublicShareTree(share, path, controller.signal).then(result => setNodes(result.tree), () => {
      if (!controller.signal.aborted) setFailed(true)
    })
    return () => controller.abort()
  }, [share, path, attempt])
  if (failed) return <button type="button" className="px-2 py-1 text-sm text-danger" onClick={() => { setFailed(false); setNodes(null); setAttempt(value => value + 1) }}>{copy.retry}</button>
  if (!nodes) return <div className="p-2" role="status"><LoadingIndicator size={16} /></div>
  if (!nodes.length) return <p className="px-2 py-1 text-xs text-ink-muted">{copy.empty}</p>
  return <ul className="min-w-0" role={path ? 'group' : 'tree'} aria-label={path || copy.files}>
    {nodes.map(node => <li role="treeitem" key={node.path} aria-selected={node.type === 'file' ? selected === node.path : undefined} aria-expanded={node.type === 'dir' ? expanded.has(node.path) : undefined}>
      <button type="button" className={`flex w-full min-w-0 items-center gap-1 rounded px-2 py-1 text-left text-sm hover:bg-surface-hover focus-visible:outline focus-visible:outline-accent ${selected === node.path ? 'bg-accent/15 text-accent' : ''}`}
        onClick={() => node.type === 'file' ? onSelect(node.path) : setExpanded(previous => {
          const next = new Set(previous); if (next.has(node.path)) next.delete(node.path); else next.add(node.path); return next
        })}>
        {node.type === 'dir' ? <>{expanded.has(node.path) ? <NavArrowDown width={12} height={12} aria-hidden /> : <NavArrowRight width={12} height={12} aria-hidden />}<Folder width={14} height={14} aria-hidden /></> : <Page width={14} height={14} aria-hidden className="ml-4 shrink-0" />}
        <span className="truncate" data-tip={node.name}>{node.name}</span>
      </button>
      {node.type === 'dir' && expanded.has(node.path) && <div className="pl-3"><PublicFolder share={share} path={node.path} selected={selected} onSelect={onSelect} /></div>}
    </li>)}
  </ul>
}

function PublicDocument({ share, metadata, path, onSelect }: {
  share: PublicShareIdentity; metadata: PublicShareMetadata; path: string; onSelect: (path: string) => void
}) {
  const { locale } = useI18n(), copy = publicSharePageCopy(locale)
  const [file, setFile] = useState<PublicShareFile | null>(null)
  const [downloadOnly, setDownloadOnly] = useState(false)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const name = path || metadata.name
  const media = mediaKind(name)
  useEffect(() => {
    const controller = new AbortController()
    if (!media || media === 'sheet' && /\.(csv|tsv)$/i.test(name)) {
      void fetchPublicShareFile(share, path, controller.signal).then(file => {
        if (controller.signal.aborted) return
        setFile(file)
      }, error => {
        if (controller.signal.aborted) return
        if (error instanceof PublicShareError && [413, 415].includes(error.status)) setDownloadOnly(true)
        else setFailed(true)
      })
    }
    return () => controller.abort()
  }, [share, path, name, media, attempt])
  usePublicFileUpdates(publicShareApiPath(share, 'file', path), file, setFile, () => {
    setFile(null)
    setFailed(true)
  })
  const reload = () => { setFailed(false); setDownloadOnly(false); setAttempt(value => value + 1) }
  const raw = appResourceUrl(publicShareApiPath(share, 'raw', path))
  if (downloadOnly || media && !(media === 'sheet' && /\.(csv|tsv)$/i.test(name))) {
    return <div className="flex h-full min-h-0 flex-col items-center justify-center overflow-auto p-2">
      {media === 'image' ? <img src={raw} alt={name} className="max-h-full max-w-full object-contain" />
        : media === 'audio' ? <audio src={raw} controls aria-label={name} />
        : media === 'video' ? <video src={raw} controls aria-label={name} className="max-h-full max-w-full" />
        : <a href={raw} download={name} className="flex items-center gap-2 rounded px-2 py-1 text-accent"><Download width={16} height={16} aria-hidden />{copy.download}</a>}
    </div>
  }
  if (failed) return <div role="alert" className="flex items-center justify-center gap-2 p-3 text-sm"><span>{copy.unavailable}</span><button type="button" onClick={reload} className="rounded px-2 py-1 text-accent">{copy.retry}</button></div>
  if (!file) return <div className="flex h-full items-center justify-center" role="status"><LoadingIndicator size={20} /></div>
  return <LoadedPublicDocument file={file} share={share} name={name} onSelect={onSelect} />
}

function LoadedPublicDocument({ file, share, name, onSelect }: {
  file: PublicShareFile; share: PublicShareIdentity; name: string; onSelect: (path: string) => void
}) {
  const { locale } = useI18n(), copy = publicSharePageCopy(locale)
  const [plain, setPlain] = useState(false)
  const markdown = /\.mdx?$/i.test(name)
  const api = useMemo<EditorApi>(() => {
    const unavailable = () => Promise.reject(new Error(publicSharePageCopy(locale).unsupported))
    return {
      fetchFile: async path => {
        const file = await fetchPublicShareFile(share, path)
        return { ...file, editable: false }
      },
      resolveImageUrl: (src, documentPath) => {
        if (/^https?:\/\//i.test(src) || /^data:image\/(?:png|jpeg|gif|webp|avif|bmp);/i.test(src)) return src
        const path = share.type === 'd' ? publicShareRelativePath(documentPath, src) : null
        return path === null ? 'data:,' : appResourceUrl(publicShareApiPath(share, 'raw', path))
      },
      uploadAsset: unavailable,
      fetchLinkPreview: async () => ({ title: null, description: null }),
      db: {
        list: async () => [], create: unavailable, attachExternal: unavailable, getView: unavailable, remove: unavailable,
        rename: unavailable, insertRow: unavailable, updateCell: unavailable, deleteRow: unavailable,
        addColumn: unavailable, renameColumn: unavailable, changeColumnType: unavailable, updateColumnOptions: unavailable,
        deleteColumn: unavailable, subscribe: () => () => {},
      },
    }
  }, [share, locale])
  return <div className="flex h-full min-h-0 flex-col">
    {markdown && <div className="flex min-h-8 shrink-0 items-center justify-end gap-2 border-b border-edge px-2 py-1 text-xs">
      <button type="button" aria-pressed={plain} className="rounded px-2 py-1 hover:bg-surface-hover" onClick={() => setPlain(value => !value)}>{plain ? copy.rendered : copy.plain}</button>
    </div>}
    <div className="relative min-h-0 flex-1 overflow-hidden" data-public-share-editor>
      {markdown && !plain ? <MarkdownErrorBoundary resetKey={name} onOpenPlain={() => setPlain(true)}>
        <Editor key={name} value={file.content} onChange={() => {}} api={api} path={file.path || name} readOnly
          onOpenLink={href => {
            if (share.type !== 'd') return
            const path = publicShareRelativePath(file.path, href)
            if (path !== null) onSelect(path)
          }} />
      </MarkdownErrorBoundary> : <CodePane path={name} value={file.content} onChange={() => {}} readOnly serverLint={false} />}
    </div>
  </div>
}

export function PublicSharePage({ share }: { share: PublicShareIdentity }) {
  const { locale } = useI18n(), copy = publicSharePageCopy(locale)
  const [metadata, setMetadata] = useState<PublicShareMetadata | null>(null)
  const [failed, setFailed] = useState(false)
  const [selected, setSelected] = useState<string | null>(share.type === 'f' ? '' : null)
  const [attempt, setAttempt] = useState(0)
  const metadataRef = useRef(metadata)
  useEffect(() => { metadataRef.current = metadata }, [metadata])
  useEffect(() => {
    const controller = new AbortController()
    let pending = false
    const refresh = async () => {
      if (pending || controller.signal.aborted) return
      pending = true
      try { const next = await fetchPublicShare(share, controller.signal); if (!controller.signal.aborted) { setMetadata(next); setFailed(false) } }
      catch (error) {
        if (!controller.signal.aborted && (error instanceof PublicShareError && [403, 404, 410].includes(error.status) || !metadataRef.current)) {
          setMetadata(null); setFailed(true)
        }
      } finally { pending = false }
    }
    void refresh()
    const interval = setInterval(() => { if (document.visibilityState !== 'hidden') void refresh() }, 15_000)
    const focus = () => { void refresh() }
    window.addEventListener('focus', focus); document.addEventListener('visibilitychange', focus)
    return () => { controller.abort(); clearInterval(interval); window.removeEventListener('focus', focus); document.removeEventListener('visibilitychange', focus) }
  }, [share, attempt])
  if (failed) return <main className="mew-workspace flex h-dvh items-center justify-center gap-2 px-3 text-sm text-ink" role="alert"><span>{copy.unavailable}</span><button type="button" aria-label={copy.retry} className="rounded p-2 hover:bg-surface-hover" onClick={() => setAttempt(value => value + 1)}><Refresh width={16} height={16} aria-hidden /></button></main>
  if (!metadata) return <main className="mew-workspace flex h-dvh items-center justify-center text-ink" role="status"><LoadingIndicator size={20} /></main>
  return <HoverTipLayer className="mew-workspace flex h-dvh min-w-0 overflow-hidden text-ink" data-public-share={share.type}>
    {share.type === 'd' && <aside className="flex w-[min(38vw,240px)] min-w-28 shrink-0 flex-col border-r border-edge bg-surface" aria-label={copy.files}>
      <div className="truncate border-b border-edge px-2 py-2 text-sm font-medium" data-tip={metadata.name}>{metadata.name}</div>
      <div className="min-h-0 flex-1 overflow-auto py-1"><PublicFolder share={share} selected={selected} onSelect={setSelected} /></div>
    </aside>}
    <main className="min-h-0 min-w-0 flex-1 bg-surface" aria-label={selected || metadata.name}>
      {selected !== null ? <PublicDocument key={selected} share={share} metadata={metadata} path={selected} onSelect={setSelected} />
        : <p className="p-3 text-sm text-ink-muted">{copy.select}</p>}
    </main>
  </HoverTipLayer>
}
