import { createPortal } from 'react-dom'
import { useWorkspaceApi } from '../api/workspace-api-context'
import { canAutoFocusInput, HoverTipLayer, SelectField } from '@mew/ui'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, useId } from 'react'
import { NavArrowLeft, NavArrowRight, Minus, Plus, Download, FloppyDisk, EditPencil, Erase, Undo, Redo, Text } from 'iconoir-react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useI18n, type TranslationKey } from '../i18n'
import { loadPdf, exportPdf } from '../utils/pdf-runtime'
import { pdfDraft } from '../utils/pdf-drafts'
import { PAGE_GAP, pageAt, pageLayout, pagePixelBudget, type InkStroke, type PageSize } from '../utils/pdf-geometry'
import { PdfPageCache, PdfRenderQueue } from '../utils/pdf-render'
import { capturePdfPinchAnchor, clampPdfZoom, MIN_PDF_ZOOM, pinchCommitScroll, pinchPreviewTransform, roundPdfZoom, type PdfPinchAnchor } from '../utils/pdf-pinch-zoom'
import { PdfPage, type PdfTool } from './pdf-page'
import { DownloadLink } from './DownloadLink'
import { usePdfFullscreen } from '../hooks/use-pdf-fullscreen'
import './pdf-viewer.css'

const EMPTY_INK: InkStroke[] = []
const DEFAULT_SIZE = { width: 612, height: 792 }
const COLORS = ['#202124', '#c5221f', '#185abc', '#137333']

export default function PdfViewer({ src, download, name, identity, onEdit, toolbarHost }: { toolbarHost?: HTMLDivElement | null; src: string; download: string; name: string; identity: string; onEdit?: () => void }) {
  const { fetch: requestFetch, scopedUrl } = useWorkspaceApi()
  const { t } = useI18n()
  const url = scopedUrl(src.replace('/raw?', '/pdf?'))
  const draft = useMemo(() => pdfDraft(`${identity}:${url}`), [identity, url])
  const ink = useSyncExternalStore(draft.subscribe, draft.get)
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [editable, setEditable] = useState(false)
  const [error, setError] = useState<TranslationKey | null>(null)
  const [saveError, setSaveError] = useState<TranslationKey | null>(null)
  const [retry, setRetry] = useState(0)
  const busy = ink.saving
  const [saved, setSaved] = useState(false)
  const [password, setPassword] = useState('')
  const [passwordNeeded, setPasswordNeeded] = useState(false)
  const passwordCallback = useRef<((password: string) => void) | null>(null)
  const passwordId = useId()
  const [progress, setProgress] = useState<number | null>(null)
  const revision = useRef('')
  const [known, setKnown] = useState<Map<number, PageSize>>(new Map())
  const [fallback, setFallback] = useState(DEFAULT_SIZE)
  const [zoom, setZoom] = useState<number | 'fit'>('fit')
  const [inverted, setInverted] = useState(false)
  const [editingDraft, setEditingDraft] = useState<typeof draft | null>(null)
  const editing = editable && editingDraft === draft
  const [tool, setTool] = useState<PdfTool>('pen')
  const [color, setColor] = useState(COLORS[0])
  const [width, setWidth] = useState(2)
  const [view, setView] = useState({ width: 800, height: 600, top: 0 })
  const [pageInput, setPageInput] = useState('1')
  const scrollRef = useRef<HTMLDivElement>(null)
  const pagesRef = useRef<HTMLDivElement>(null)
  const viewerRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDialogElement>(null)
  const { fullscreen, toggle: toggleFullscreen } = usePdfFullscreen(viewerRef, stageRef)
  const [fitsEditor, setFitsEditor] = useState(false)
  useLayoutEffect(() => {
    if (!toolbarHost) return
    const measure = () => setFitsEditor(toolbarHost.clientWidth >= 400)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(toolbarHost)
    return () => observer.disconnect()
  }, [toolbarHost])
  const wasFullscreen = useRef(false)
  useLayoutEffect(() => {
    // Changing the portal target replaces the original fullscreen button.
    if (wasFullscreen.current && !fullscreen) toolbarHost?.querySelector<HTMLButtonElement>('.pdf-file-actions > button:last-child')?.focus({ preventScroll: true })
    wasFullscreen.current = fullscreen
  }, [fullscreen, toolbarHost])
  const saveController = useRef<AbortController | null>(null)
  const savedScroll = useRef(0)
  const pendingPinch = useRef<PdfPinchAnchor | null>(null)
  const renderer = useMemo(() => pdf && { queue: new PdfRenderQueue(), cache: new PdfPageCache() }, [pdf])
  const activeTool = busy || !editing ? 'select' : tool
  const scale = zoom === 'fit' ? Math.max(0.1, Math.min(2, (view.width - 32) / fallback.width)) : zoom
  const offsets = useMemo(() => pageLayout(pdf?.numPages ?? 1, known, fallback, scale), [pdf, known, fallback, scale])
  const pinchStateRef = useRef({ scale, zoom, offsets, known, fallback })
  useLayoutEffect(() => { pinchStateRef.current = { scale, zoom, offsets, known, fallback } }, [scale, zoom, offsets, known, fallback])
  const previousLayout = useRef<{ pdf: PDFDocumentProxy | null; offsets: Float64Array; scale: number } | null>(null)
  const current = pageAt(offsets, view.top + Math.min(100, view.height / 3)) + 1
  const visibleStart = pageAt(offsets, view.top)
  const visibleEnd = pageAt(offsets, view.top + view.height)
  const first = Math.max(0, visibleStart - 1)
  const last = Math.min((pdf?.numPages ?? 1) - 1, visibleEnd + 1)
  const budget = pagePixelBudget(pdf?.numPages ?? 1, last - first + 1, view.height, fallback.height * scale + PAGE_GAP)
  useLayoutEffect(() => {
    renderer?.queue.focus(current, visibleStart + 1, visibleEnd + 1)
    renderer?.cache.prioritize(current)
  }, [renderer, current, visibleStart, visibleEnd])
  useLayoutEffect(() => {
    renderer?.cache.setReading(activeTool === 'select')
    return () => renderer?.cache.setReading(false)
  }, [renderer, activeTool])
  const byPage = useMemo(() => {
    const grouped = new Map<number, InkStroke[]>()
    for (const stroke of ink.strokes) { const list = grouped.get(stroke.page) ?? []; list.push(stroke); grouped.set(stroke.page, list) }
    return grouped
  }, [ink.strokes])

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const fail = (cause: unknown) => {
      if (signal.aborted) return
      controller.abort()
      setPdf(null)
      setError((cause as Error).message === 'HTTP 403' ? 'pdf.forbidden' : 'pdf.loadFailed')
    }
    setPdf(null); setError(null); setPasswordNeeded(false); setProgress(null); setKnown(new Map())
    void (async () => {
      try {
        // A discarded mount should not start a worker or a request.
        await Promise.resolve()
        if (signal.aborted) return
        const { task, revision: nextRevision, editable } = await loadPdf(url, requestFetch, signal, fail)
        if (signal.aborted) return
        if (draft.get().strokes.length && draft.get().revision !== nextRevision) {
          controller.abort()
          setError('pdf.staleDraft')
          return
        }
        revision.current = nextRevision
        setEditable(editable)
        draft.bind(nextRevision)
        task.onPassword = (callback: (password: string) => void) => { if (!signal.aborted) { passwordCallback.current = callback; setPasswordNeeded(true) } }
        task.onProgress = ({ loaded, total }: { loaded: number; total: number }) => { if (!signal.aborted && total) setProgress(Math.min(100, Math.round(100 * loaded / total))) }
        const document = await task.promise
        if (signal.aborted) return
        const firstPage = await document.getPage(1)
        if (signal.aborted) return
        const size = firstPage.getViewport({ scale: 1 })
        setFallback({ width: size.width, height: size.height })
        setKnown(new Map([[1, { width: size.width, height: size.height }]]))
        task.onProgress = () => { /* Later range reads have no loading indicator. */ }
        setPdf(document); setPasswordNeeded(false)
      } catch (cause) { fail(cause) }
    })()
    return () => { controller.abort(); passwordCallback.current = null }
  }, [url, retry, draft, ink.generation, requestFetch])

  useEffect(() => () => { saveController.current?.abort(); draft.flush() }, [draft])
  useLayoutEffect(() => {
    const element = scrollRef.current
    if (!element) return
    element.scrollTop = savedScroll.current
    const update = () => {
      const width = element.clientWidth, height = element.clientHeight, top = element.scrollTop
      savedScroll.current = top
      // Native scrolling needs no React work between page boundaries.
      const layout = pinchStateRef.current.offsets
      const marker = Math.min(100, height / 3)
      setView(old => old.width === width && old.height === height &&
        pageAt(layout, old.top) === pageAt(layout, top) &&
        pageAt(layout, old.top + marker) === pageAt(layout, top + marker) &&
        pageAt(layout, old.top + height) === pageAt(layout, top + height)
        ? old : { width, height, top })
    }
    const resize = new ResizeObserver(update)
    resize.observe(element); element.addEventListener('scroll', update, { passive: true }); update()
    return () => { resize.disconnect(); element.removeEventListener('scroll', update) }
  }, [pdf])
  useEffect(() => { setPageInput(String(current)) }, [current])

  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller || !pdf) return
    let active = false
    let gesture: {
      startDist: number
      startMidX: number
      startMidY: number
      lastMidX: number
      lastMidY: number
      originX: number
      originY: number
      pagesWidth: number
      startScale: number
      targetScale: number
      offsets: Float64Array
    } | null = null

    const pair = (event: TouchEvent) => {
      if (event.touches.length !== 2) return null
      const [a, b] = Array.from(event.touches)
      if (!scroller.contains(a.target as Node) || !scroller.contains(b.target as Node)) return null
      const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
      return dist > 0 ? { dist, x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 } : null
    }
    const consume = (event: TouchEvent) => {
      if (event.cancelable) event.preventDefault()
      event.stopPropagation()
    }
    const clearPreview = () => {
      const pagesEl = pagesRef.current
      if (!pagesEl) return
      pagesEl.style.transform = ''
      pagesEl.style.transformOrigin = ''
      pagesEl.style.willChange = ''
    }
    const commit = () => {
      const current = gesture
      gesture = null
      if (!current) return
      const pagesEl = pagesRef.current
      if (!pagesEl) return
      const state = pinchStateRef.current
      const committed = roundPdfZoom(clampPdfZoom(current.targetScale, Math.min(MIN_PDF_ZOOM, current.startScale)))
      const anchor = capturePdfPinchAnchor({
        originX: current.originX,
        originY: current.originY,
        pagesWidth: current.pagesWidth,
        offsets: current.offsets,
        pageHeight: pageNumber => (state.known.get(pageNumber) ?? state.fallback).height,
        scale: current.startScale,
        midX: current.lastMidX,
        midY: current.lastMidY,
      })
      const unchangedScale = Math.abs(current.targetScale - current.startScale) < 0.005 || (typeof state.zoom === 'number' && state.zoom === committed)
      if (unchangedScale) {
        clearPreview()
        const sRect = scroller.getBoundingClientRect()
        const pRect = pagesEl.getBoundingClientRect()
        const next = pinchCommitScroll({
          anchor,
          nextScale: current.startScale,
          offsets: state.offsets,
          pagesLeftInContent: pRect.left - sRect.left + scroller.scrollLeft,
          pagesTopInContent: pRect.top - sRect.top + scroller.scrollTop,
          newPagesWidth: pRect.width,
          scrollerLeft: sRect.left,
          scrollerTop: sRect.top,
        })
        scroller.scrollLeft = next.scrollLeft
        scroller.scrollTop = next.scrollTop
        savedScroll.current = scroller.scrollTop
        setView(v => ({ ...v, top: scroller.scrollTop }))
        return
      }
      pendingPinch.current = anchor
      setZoom(committed)
    }

    const start = (event: TouchEvent) => {
      if (active) {
        commit()
        consume(event)
        return
      }
      const p = pair(event)
      const pagesEl = pagesRef.current
      if (!p || !pagesEl) return
      const pRect = pagesEl.getBoundingClientRect()
      const state = pinchStateRef.current
      gesture = {
        startDist: p.dist,
        startMidX: p.x,
        startMidY: p.y,
        lastMidX: p.x,
        lastMidY: p.y,
        originX: p.x - pRect.left,
        originY: p.y - pRect.top,
        pagesWidth: pRect.width,
        startScale: state.scale,
        targetScale: state.scale,
        offsets: state.offsets,
      }
      active = true
      scroller.dataset.pdfPinching = 'true'
      pagesEl.style.transformOrigin = '0 0'
      pagesEl.style.willChange = 'transform'
      scroller.dispatchEvent(new Event('mew:pdf-pinch-start'))
      consume(event)
    }
    const move = (event: TouchEvent) => {
      if (!active) return
      consume(event)
      const current = gesture
      const pagesEl = pagesRef.current
      const p = pair(event)
      if (!current || !pagesEl || !p) return
      const minScale = Math.min(MIN_PDF_ZOOM, current.startScale)
      current.targetScale = clampPdfZoom(current.startScale * (p.dist / current.startDist), minScale)
      current.lastMidX = p.x
      current.lastMidY = p.y
      const preview = pinchPreviewTransform(current.originX, current.originY, p.x - current.startMidX, p.y - current.startMidY, current.targetScale / current.startScale)
      pagesEl.style.transform = `translate3d(${preview.tx}px, ${preview.ty}px, 0) scale(${preview.scale})`
    }
    const end = (event: TouchEvent) => {
      if (!active) return
      consume(event)
      commit()
      if (event.touches.length === 0) {
        active = false
        delete scroller.dataset.pdfPinching
      }
    }
    const cancel = (event: TouchEvent) => {
      if (active) consume(event)
      gesture = null
      active = false
      delete scroller.dataset.pdfPinching
      clearPreview()
    }

    const options = { passive: false, capture: true }
    scroller.addEventListener('touchstart', start, options)
    scroller.addEventListener('touchmove', move, options)
    scroller.addEventListener('touchend', end, options)
    scroller.addEventListener('touchcancel', cancel, options)
    return () => {
      delete scroller.dataset.pdfPinching
      clearPreview()
      scroller.removeEventListener('touchstart', start, true)
      scroller.removeEventListener('touchmove', move, true)
      scroller.removeEventListener('touchend', end, true)
      scroller.removeEventListener('touchcancel', cancel, true)
    }
  }, [pdf])

  // Keep the same page under the reader when an estimated preceding page acquires its real size,
  // or when fit-width changes with a split-pane resize. Do this before paint, without animation.
  useLayoutEffect(() => {
    const previous = previousLayout.current, element = scrollRef.current
    previousLayout.current = { pdf, offsets, scale }
    if (!element || !previous || previous.pdf !== pdf) return
    const pinch = pendingPinch.current
    if (pinch) {
      pendingPinch.current = null
      const pagesEl = pagesRef.current
      if (pagesEl) {
        pagesEl.style.transform = ''
        pagesEl.style.transformOrigin = ''
        pagesEl.style.willChange = ''
        const sRect = element.getBoundingClientRect()
        const pRect = pagesEl.getBoundingClientRect()
        const next = pinchCommitScroll({
          anchor: pinch,
          nextScale: scale,
          offsets,
          pagesLeftInContent: pRect.left - sRect.left + element.scrollLeft,
          pagesTopInContent: pRect.top - sRect.top + element.scrollTop,
          newPagesWidth: pRect.width,
          scrollerLeft: sRect.left,
          scrollerTop: sRect.top,
        })
        element.scrollLeft = next.scrollLeft
        element.scrollTop = next.scrollTop
        savedScroll.current = element.scrollTop
        setView(view => ({ ...view, top: element.scrollTop }))
        return
      }
    }
    const anchor = pageAt(previous.offsets, element.scrollTop)
    const within = element.scrollTop - previous.offsets[anchor]
    const nextWithin = previous.scale === scale ? within : within * (offsets[anchor + 1] - offsets[anchor]) / (previous.offsets[anchor + 1] - previous.offsets[anchor])
    const nextTop = offsets[anchor] + nextWithin
    if (Math.abs(nextTop - element.scrollTop) < 1) return
    element.scrollTop = nextTop
    savedScroll.current = element.scrollTop
    setView(view => ({ ...view, top: element.scrollTop }))
  }, [pdf, offsets, scale])

  const onSize = useCallback((number: number, size: PageSize) => {
    setKnown(previous => {
      const old = previous.get(number) ?? fallback
      if (old.width === size.width && old.height === size.height) return previous
      return new Map(previous).set(number, size)
    })
  }, [fallback])
  const onInk = useCallback((stroke: InkStroke) => { draft.change([...draft.get().strokes, stroke]); setSaved(false); onEdit?.() }, [draft, onEdit])
  const onErase = useCallback((ids: Set<string>) => { draft.change(draft.get().strokes.filter(stroke => !ids.has(stroke.id))); setSaved(false) }, [draft])

  function jump(page: number) {
    const target = Math.max(1, Math.min(pdf?.numPages ?? 1, Math.round(page) || 1))
    const element = scrollRef.current
    if (element) {
      element.scrollTop = offsets[target - 1]
      savedScroll.current = element.scrollTop
      setView({ width: element.clientWidth, height: element.clientHeight, top: element.scrollTop })
    }
    setPageInput(String(target))
  }
  function zoomTo(next: number | 'fit') {
    const nextScale = next === 'fit' ? Math.max(0.1, Math.min(2, (view.width - 32) / fallback.width)) : roundPdfZoom(clampPdfZoom(next))
    setZoom(next === 'fit' ? next : nextScale)
  }

  async function save(copy: boolean) {
    if (!pdf || busy || saveController.current) return
    const controller = new AbortController()
    saveController.current = controller
    draft.saving(true); setSaveError(null)
    const snapshot = draft.get().strokes
    try {
      const data = await pdf.getData()
      const bytes = await exportPdf(data, snapshot, controller.signal)
      if (copy) {
        const href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
        const link = document.createElement('a')
        link.href = href; link.download = name.replace(/\.pdf$/i, '-annotated.pdf'); link.click()
        setTimeout(() => URL.revokeObjectURL(href), 60_000)
      } else {
        const response = await requestFetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/pdf', 'If-Match': revision.current }, body: bytes, signal: controller.signal })
        if (!response.ok) { setSaveError(response.status === 409 ? 'pdf.conflict' : response.status === 403 ? 'pdf.forbidden' : response.status === 413 ? 'pdf.tooLarge' : 'pdf.saveFailed'); return }
        const result = await response.json() as { revision: string }
        draft.saved(result.revision, snapshot); setSaved(true)
      }
    } catch (cause) { if (!controller.signal.aborted) setSaveError((cause as Error).message.includes('encrypt') || (cause as Error).message.includes('certified') ? 'pdf.protected' : 'pdf.saveFailed') }
    finally { draft.saving(false); saveController.current = null }
  }

  function button(label: TranslationKey, icon: React.ReactNode, onClick: () => void, disabled = false, pressed?: boolean) {
    return <button type="button" data-tip={t(label)} aria-label={t(label)} disabled={disabled} aria-pressed={pressed} onClick={onClick}>{icon}</button>
  }
  const ready = !!pdf && !busy
  const toolbar = (
    <HoverTipLayer className="contents" portalTarget={fullscreen ? viewerRef.current : undefined}>
    <div className="pdf-top-bar">
    {editable && button('pdf.edit', <><EditPencil aria-hidden="true" />{t('pdf.edit')}</>, () => {
      setEditingDraft(editing ? null : draft)
      setTool('pen')
    }, !ready, editing)}
    <div className="pdf-toolbar" role="group" aria-label={t('pdf.navigation')}>
      <div className="pdf-controls">
        {button('pdf.previous', <NavArrowLeft aria-hidden="true" />, () => jump(current - 1), !ready || current === 1)}
        <form onSubmit={event => { event.preventDefault(); jump(Number(pageInput)) }}><input aria-label={t('pdf.page')} inputMode="numeric" value={pageInput} disabled={!ready} onChange={event => setPageInput(event.target.value)} onBlur={() => jump(Number(pageInput))} /><span>/ {pdf?.numPages ?? '—'}</span></form>
        {button('pdf.next', <NavArrowRight aria-hidden="true" />, () => jump(current + 1), !ready || current === pdf?.numPages)}
      </div>
      <div className="pdf-controls pdf-zoom">
        {button('pdf.zoomOut', <Minus aria-hidden="true" />, () => zoomTo(scale / 1.2), !ready || scale <= 0.25)}
        <SelectField compact popupWidth={144} className="pdf-zoom-field" triggerClassName="pdf-select-trigger" label={t('pdf.zoom')} value={String(zoom)} disabled={!ready}
          portalContainer={fullscreen ? viewerRef.current : undefined} onChange={value => zoomTo(value === 'fit' ? 'fit' : Number(value))}
          options={[{ value: 'fit', label: t('pdf.fit') }, ...[...new Set([0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, ...(typeof zoom === 'number' ? [zoom] : [])])].sort((a, b) => a - b).map(value => ({ value: String(value), label: `${Math.round(value * 100)}%` }))]} />
        {button('pdf.zoomIn', <Plus aria-hidden="true" />, () => zoomTo(scale * 1.2), !ready || scale >= 4)}
      </div>
      <div className="pdf-controls pdf-file-actions">
        {button('pdf.invertColors', <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="12" cy="12" r="8" /><path d="M12 4a8 8 0 0 1 0 16Z" fill="currentColor" /></svg>, () => setInverted(value => !value), !pdf, inverted)}
        {ink.strokes.length > 0 ? button('pdf.downloadCopy', <Download aria-hidden="true" />, () => void save(true), !ready) : <span className="pdf-tip-anchor" data-tip={t('media.download')}><DownloadLink href={download} name={name} className="pdf-download" overlayContainer={viewerRef.current}><Download aria-hidden="true" /><span className="pdf-sr-only">{t('media.download')}</span></DownloadLink></span>}
        {button(fullscreen ? 'pdf.exitFullscreen' : 'pdf.fullscreen', <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">{fullscreen ? <path d="M8 3v5H3m18 0h-5V3M3 16h5v5m8 0v-5h5" /> : <path d="M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5" />}</svg>, () => void toggleFullscreen(), false, fullscreen)}
      </div>
    </div>
    <div className={busy || ink.strokes.length || saved ? 'pdf-state' : 'pdf-sr-only'} role="status" data-unsaved={ink.strokes.length || undefined}>{t(busy ? 'pdf.saving' : ink.strokes.length ? 'pdf.unsaved' : saved ? 'pdf.saved' : editable ? 'pdf.ready' : 'pdf.readOnly')}</div>
    </div>
    </HoverTipLayer>
  )
  return <dialog open ref={stageRef} className="pdf-stage" role={fullscreen ? 'dialog' : 'region'} aria-label={name} aria-modal={fullscreen || undefined}>
  <div ref={viewerRef} className={`pdf-viewer mew-panel-surface${fullscreen ? ' pdf-fullscreen' : ''}`} onKeyDown={event => {
    if (fullscreen) event.stopPropagation()
    if (!(event.ctrlKey || event.metaKey) || event.target instanceof HTMLInputElement || (event.target as HTMLElement).closest('[role="combobox"]')) return
    const key = event.key.toLowerCase()
    if (['s', 'z', 'y'].includes(key)) { event.preventDefault(); event.stopPropagation() }
    if (!editing || !ready) return
    if (key === 's' && ink.strokes.length) void save(false)
    if (key === 'z') { if (event.shiftKey) draft.redo(); else draft.undo() }
    if (key === 'y') draft.redo()
  }}>
    {toolbarHost && fitsEditor && !fullscreen ? createPortal(toolbar, toolbarHost) : toolbar}
    {editing && <HoverTipLayer className="contents" portalTarget={fullscreen ? viewerRef.current : undefined}>
      <div className="pdf-tools" role="group" aria-label={t('pdf.tools')}>
        {button('pdf.select', <Text aria-hidden="true" />, () => setTool('select'), !ready, tool === 'select')}
        {button('pdf.pen', <EditPencil aria-hidden="true" />, () => setTool('pen'), !ready, tool === 'pen')}
        {button('pdf.highlight', <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"><path d="m14 3 7 7-9 9-7-7zM5 12l-2 6 3 3 6-2M3 21h7M12 5l7 7" /></svg>, () => setTool('highlight'), !ready, tool === 'highlight')}
        {button('pdf.erase', <Erase aria-hidden="true" />, () => setTool('erase'), !ready, tool === 'erase')}
        <span className="pdf-divider" />
        <div className="pdf-colors" role="group" aria-label={t('pdf.color')}>{COLORS.map((value, index) => <button type="button" key={value} aria-label={t(['pdf.black', 'pdf.red', 'pdf.blue', 'pdf.green'][index] as TranslationKey)} data-tip={t(['pdf.black', 'pdf.red', 'pdf.blue', 'pdf.green'][index] as TranslationKey)} aria-pressed={color === value} disabled={!ready} style={{ '--pdf-swatch': value } as React.CSSProperties} onClick={() => { setColor(value); setTool('pen') }}><span /></button>)}</div>
        <SelectField compact popupWidth={144} className="pdf-width-field" triggerClassName="pdf-select-trigger" label={t('pdf.width')} value={String(width)} onChange={value => setWidth(Number(value))} disabled={!ready}
          portalContainer={fullscreen ? viewerRef.current : undefined}
          options={[{ value: '1', label: t('pdf.thin') }, { value: '2', label: t('pdf.medium') }, { value: '4', label: t('pdf.thick') }]} />
        <span className="pdf-divider" />
        {button('pdf.undo', <Undo aria-hidden="true" />, draft.undo, !ready || !ink.undo.length)}
        {button('pdf.redo', <Redo aria-hidden="true" />, draft.redo, !ready || !ink.redo.length)}
        <button type="button" className="pdf-save" data-tip={t(busy ? 'pdf.saving' : 'pdf.save')} onClick={() => void save(false)} disabled={!ready || !ink.strokes.length}><FloppyDisk aria-hidden="true" /><span>{t(busy ? 'pdf.saving' : 'pdf.save')}</span></button>
      </div>
    </HoverTipLayer>}
    {(saveError || ink.storageFailed) && <div className="pdf-notice" role="alert">{t(saveError ?? 'pdf.draftFailed')}</div>}
    {error ? <div className="pdf-empty" role="alert"><strong>{t(error)}</strong><span>{name}</span><div className="pdf-empty-actions">{error === 'pdf.staleDraft' ? <button type="button" className="mew-accent-button" onClick={() => { draft.clear(); setRetry(n => n + 1) }}>{t('pdf.discardDraft')}</button> : <button type="button" className="mew-accent-button" onClick={() => setRetry(n => n + 1)}>{t('pdf.retry')}</button>}<DownloadLink href={download} name={name}>{t('media.download')}</DownloadLink></div></div>
      : passwordNeeded ? <form className="pdf-empty" onSubmit={event => { event.preventDefault(); passwordCallback.current?.(password); setPassword(''); setPasswordNeeded(false) }}><label htmlFor={passwordId}>{t('pdf.password')}</label><div className="pdf-password-row"><input id={passwordId} type="password" autoComplete="off" value={password} onChange={event => setPassword(event.target.value)} autoFocus={canAutoFocusInput()} /><button type="submit" className="mew-accent-button">{t('pdf.open')}</button></div></form>
      : !pdf || !renderer ? <div className="pdf-empty" role="status"><span>{t('pdf.loading')}</span>{progress !== null && <progress max={100} value={progress} aria-label={t('pdf.loading')} />}</div>
      : <div ref={scrollRef} className="pdf-scroll" tabIndex={0} aria-label={t('pdf.document')}>
        <div ref={pagesRef} className={`pdf-pages${inverted ? ' pdf-inverted' : ''}`} style={{ height: offsets[offsets.length - 1] + PAGE_GAP, minWidth: Math.max(view.width - 32, ...Array.from({ length: last - first + 1 }, (_, i) => (known.get(first + i + 1) ?? fallback).width * scale)) }}>
          {Array.from({ length: last - first + 1 }, (_, index) => {
            const number = first + index + 1
            return <PdfPage key={number} pdf={pdf} number={number} size={known.get(number) ?? fallback} top={offsets[number - 1]} scale={scale} budget={budget.paper} inkBudget={budget.ink}
              queue={renderer.queue} cache={renderer.cache} visible={number > visibleStart && number <= visibleEnd + 1} onSize={onSize}
              strokes={byPage.get(number) ?? EMPTY_INK} tool={activeTool} color={color} width={width} onInk={onInk} onErase={onErase} />
          })}
        </div>
      </div>}
  </div>
  </dialog>
}
