import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowUp, ArrowUpRight } from 'iconoir-react'
import { useToast } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { FrontmatterPopover } from './FrontmatterPopover'
import type { EditorApi, DocumentBacklinksData, EditorOpenLink } from '../types'

type DocumentLinkButtonProps = {
  path: string
  onOpenLink: EditorOpenLink
  className: string
}

type ParentDocumentButtonProps = DocumentLinkButtonProps & {
  fetchParent: NonNullable<EditorApi['fetchParent']>
  rowOwner?: string
}

export function ParentDocumentButton({ path, rowOwner, fetchParent, onOpenLink, className }: ParentDocumentButtonProps) {
  const request = useRef<AbortController | null>(null)
  const { toast, showToast } = useToast()
  useLayoutEffect(() => () => {
    request.current?.abort()
    request.current = null
  }, [path, rowOwner, fetchParent])

  const openParent = async (newTab: boolean) => {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    try {
      const parent = await fetchParent(path, rowOwner, controller.signal)
      if (controller.signal.aborted) return
      if (parent) onOpenLink(parent, { newTab })
      else showToast(uiText('열 수 있는 상위파일이 없습니다'))
    } catch {
      if (!controller.signal.aborted) showToast(uiText('상위파일을 불러오지 못했습니다'))
    } finally {
      if (request.current === controller) request.current = null
    }
  }

  return <>
    <button type="button" aria-label={uiText('상위파일')} className={className}
      onClick={event => void openParent(event.ctrlKey || event.metaKey)}>
      <ArrowUp width={14} height={14} aria-hidden="true" />
    </button>
    {toast}
  </>
}

export function DocumentBacklinks({ path, fetchBacklinks, onOpenLink, className }: DocumentLinkButtonProps & { fetchBacklinks: NonNullable<EditorApi['fetchBacklinks']> }) {
  const label = uiText('백링크')
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null)
  const [result, setResult] = useState<DocumentBacklinksData | null>(null)
  const [failed, setFailed] = useState(false)
  const [revision, setRevision] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  // Bind an open popup to its document; a tab handoff cannot show stale results.
  const openedPath = useRef(path)
  useEffect(() => { setAnchor(null); setResult(null); setFailed(false) }, [path, fetchBacklinks])
  useEffect(() => {
    if (!anchor || openedPath.current !== path) return
    const controller = new AbortController()
    setResult(null); setFailed(false)
    void fetchBacklinks(path, controller.signal).then(data => {
      if (!controller.signal.aborted) setResult(data)
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [anchor, path, fetchBacklinks, revision])
  useEffect(() => {
    if (!anchor || (!result && !failed)) return
    const container = list.current
    const focused = container?.ownerDocument.activeElement
    if (focused === anchor || focused && container?.contains(focused)) {
      (container?.querySelector<HTMLElement>('button') ?? container)?.focus({ preventScroll: true })
    }
  }, [anchor, result, failed])
  const close = () => setAnchor(null)
  const documents = result?.documents
  return <>
    <button type="button" aria-label={label} data-tip={label} aria-haspopup="dialog" aria-expanded={!!anchor}
      className={className}
      onClick={event => { openedPath.current = path; setAnchor(anchor ? null : event.currentTarget) }}>
      <ArrowUpRight width={14} height={14} aria-hidden="true" />
    </button>
    {anchor && openedPath.current === path && <FrontmatterPopover ignoreAnchor anchor={anchor} label={label} onClose={close}>
      <div ref={list} tabIndex={-1} className="w-80 max-w-[calc(100vw-24px)] outline-none">
        {!result && !failed && <div role="status" className="px-2 py-1.5 text-ink-secondary">{uiText('불러오는 중…')}</div>}
        {failed && <div className="px-2 py-1.5">
          <div role="alert" className="text-danger-strong">{uiText('백링크를 불러오지 못했습니다')}</div>
          <button type="button" className="mt-1 rounded px-2 py-1 hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent" onClick={() => setRevision(value => value + 1)}>{uiText('다시 시도')}</button>
        </div>}
        {documents && !documents.length && <div role="status" className="px-2 py-1.5 text-ink-secondary">{uiText('이 문서를 참조하는 문서가 없습니다')}</div>}
        {documents?.map(doc => <button key={doc.path} type="button" data-tip={doc.path}
          className="flex w-full flex-col gap-0.5 rounded px-2 py-1.5 text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent"
          onClick={event => { close(); onOpenLink(doc.path, { newTab: event.ctrlKey || event.metaKey }) }}>
          <span className="w-full truncate font-medium text-ink">{doc.title}</span>
          <span className="w-full truncate text-ink-secondary">{doc.path}</span>
        </button>)}
        {!!result?.skipped && <div role="status" className="border-t border-edge px-2 py-1.5 text-ink-secondary">{uiText('일부 문서를 확인하지 못했습니다')}</div>}
      </div>
    </FrontmatterPopover>}
  </>
}
