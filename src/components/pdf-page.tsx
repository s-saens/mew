import { memo, useEffect, useRef, useState } from 'react'
import { TextLayer, type PDFDocumentProxy, type PDFPageProxy, type RenderTask } from 'pdfjs-dist'
import type { PageViewport } from 'pdfjs-dist/types/src/display/page_viewport'
import { canvasScale, distanceToSegment, simplifyInk, type InkPoint, type InkStroke, type PageSize } from '../utils/pdf-geometry'
import type { PdfPageCache, PdfRenderQueue } from '../utils/pdf-render'
import { useI18n } from '../i18n'

export type PdfTool = 'select' | 'pen' | 'highlight' | 'erase'
type Props = {
  pdf: PDFDocumentProxy; number: number; scale: number; size: PageSize; top: number; budget: number; inkBudget: number
  queue: PdfRenderQueue; cache: PdfPageCache; visible: boolean
  onSize: (number: number, size: PageSize) => void
  strokes: InkStroke[]; tool: PdfTool; color: string; width: number
  onInk: (stroke: InkStroke) => void; onErase: (ids: Set<string>) => void
}

function drawStroke(context: CanvasRenderingContext2D, stroke: InkStroke, viewport: PageViewport, ratio: number) {
  context.save()
  context.scale(ratio, ratio)
  context.transform(...viewport.transform as [number, number, number, number, number, number])
  context.strokeStyle = stroke.color; context.fillStyle = stroke.color
  context.globalAlpha = stroke.opacity; context.lineWidth = stroke.width
  context.lineCap = 'round'; context.lineJoin = 'round'
  context.beginPath()
  stroke.points.forEach(([x, y], index) => index ? context.lineTo(x, y) : context.moveTo(x, y))
  if (stroke.points.length === 1) {
    context.arc(stroke.points[0][0], stroke.points[0][1], stroke.width / 2, 0, Math.PI * 2)
    context.fill()
  } else context.stroke()
  context.restore()
}

export const PdfPage = memo(function PdfPage({ pdf, number, scale, size, top, budget, inkBudget, queue, cache, visible, onSize, strokes, tool, color, width, onInk, onErase }: Props) {
  const { t } = useI18n()
  const paperRef = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLDivElement>(null)
  const inkRef = useRef<HTMLCanvasElement>(null)
  const liveRef = useRef<HTMLCanvasElement>(null)
  const live = useRef<{ pointer: number; pointerType: string; startedAt: number; stroke: InkStroke; rect: DOMRect; erased: Set<string> } | null>(null)
  const frame = useRef(0)
  const [paper, setPaper] = useState<{ page: PDFPageProxy; viewport: PageViewport } | null>(null)
  const viewport = paper?.viewport
  const raster = useRef<{ canvas: HTMLCanvasElement; scale: number; ratio: number; seen: boolean } | null>(null)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const ratio = viewport ? canvasScale(viewport.width, viewport.height, window.devicePixelRatio || 1, inkBudget) : 1

  useEffect(() => {
    let cancelled = false, page: PDFPageProxy | undefined, render: RenderTask | undefined
    const host = paperRef.current!
    const dequeue = queue.run(number, async () => {
      setError(false)
      let canvas: HTMLCanvasElement | undefined
      try {
        page = await pdf.getPage(number)
        if (cancelled) return
        const natural = page.getViewport({ scale: 1 })
        onSize(number, { width: natural.width, height: natural.height })
        const view = page.getViewport({ scale })
        const resolution = canvasScale(view.width, view.height, window.devicePixelRatio || 1, budget)
        canvas = cache.take(number, scale, resolution)
        if (!canvas) {
          canvas = document.createElement('canvas')
          canvas.width = Math.max(1, Math.floor(view.width * resolution))
          canvas.height = Math.max(1, Math.floor(view.height * resolution))
          // PDF.js already schedules display continuations on animation frames.
          render = page.render({ canvas, viewport: view, transform: [resolution, 0, 0, resolution, 0, 0] })
          await render.promise
          if (cancelled) return
        }
        const old = raster.current
        host.replaceChildren(canvas)
        if (old) old.canvas.width = old.canvas.height = 0
        raster.current = { canvas, scale, ratio: resolution, seen: false }
        setPaper({ page, viewport: view })
      } catch (cause) {
        if (!cancelled && (cause as Error).name !== 'RenderingCancelledException') setError(true)
      } finally {
        if (canvas && canvas !== raster.current?.canvas) canvas.width = canvas.height = 0
        if (cancelled) page?.cleanup()
      }
    })
    return () => { cancelled = true; render?.cancel(); dequeue(); page?.cleanup() }
  }, [pdf, number, scale, budget, queue, cache, onSize, attempt])

  // Start extraction on first visibility. Keep selection across adjacent pages until replacement or unmount.
  const textLayer = useRef<TextLayer | null>(null)
  useEffect(() => {
    const host = textRef.current!
    return () => {
      textLayer.current?.cancel()
      textLayer.current = null
      host.replaceChildren()
    }
  }, [paper, scale])
  useEffect(() => {
    if (!paper || !visible || textLayer.current || paper.viewport.scale !== scale) return
    if (raster.current) raster.current.seen = true
    const host = textRef.current!
    host.style.setProperty('--total-scale-factor', String(scale * paper.page.userUnit))
    const text = new TextLayer({ textContentSource: paper.page.streamTextContent(), container: host, viewport: paper.viewport })
    textLayer.current = text
    void text.render().catch(() => { if (textLayer.current === text) setError(true) })
  }, [paper, visible, scale])

  useEffect(() => {
    // React clears refs before passive unmount cleanup.
    const inkCanvas = inkRef.current, liveCanvas = liveRef.current
    return () => {
      cancelAnimationFrame(frame.current)
      for (const canvas of [inkCanvas, liveCanvas]) if (canvas) canvas.width = canvas.height = 0
      const item = raster.current
      if (item?.seen) cache.remember(number, item)
      else if (item) item.canvas.width = item.canvas.height = 0
      raster.current = null
    }
  }, [cache, number])

  useEffect(() => {
    const canvas = inkRef.current!
    if (!viewport || !strokes.length) {
      if (canvas.width) canvas.width = canvas.height = 0
      return
    }
    canvas.width = Math.max(1, Math.floor(viewport.width * ratio))
    canvas.height = Math.max(1, Math.floor(viewport.height * ratio))
    const context = canvas.getContext('2d')!
    for (const stroke of strokes) drawStroke(context, stroke, viewport, ratio)
  }, [strokes, viewport, ratio])

  useEffect(() => {
    const canvas = liveRef.current!
    if (canvas.width) canvas.width = canvas.height = 0
  }, [tool, viewport, ratio])

  useEffect(() => {
    const scroller = liveRef.current?.closest('.pdf-scroll')
    if (!scroller) return
    const onPinchStart = () => {
      const active = live.current
      if (!active || active.pointerType !== 'touch') return
      if (Date.now() - active.startedAt > 300 && active.stroke.points.length > 4) return
      live.current = null
      cancelAnimationFrame(frame.current); frame.current = 0
      const liveCanvas = liveRef.current
      if (liveCanvas) {
        liveCanvas.getContext('2d')?.clearRect(0, 0, liveCanvas.width, liveCanvas.height)
        if (liveCanvas.hasPointerCapture(active.pointer)) liveCanvas.releasePointerCapture(active.pointer)
      }
      if (active.erased.size && viewport && inkRef.current) {
        const context = inkRef.current.getContext('2d')!
        context.clearRect(0, 0, inkRef.current.width, inkRef.current.height)
        for (const stroke of strokes) drawStroke(context, stroke, viewport, ratio)
      }
    }
    scroller.addEventListener('mew:pdf-pinch-start', onPinchStart)
    return () => scroller.removeEventListener('mew:pdf-pinch-start', onPinchStart)
  }, [strokes, viewport, ratio])

  function point(clientX: number, clientY: number, rect: DOMRect): InkPoint {
    const x = Math.max(0, Math.min(viewport!.width, (clientX - rect.left) * viewport!.width / rect.width))
    const y = Math.max(0, Math.min(viewport!.height, (clientY - rect.top) * viewport!.height / rect.height))
    return viewport!.convertToPdfPoint(x, y) as InkPoint
  }
  function paintLive() {
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      const canvas = liveRef.current, active = live.current
      if (!canvas || !active || !viewport) return
      const context = canvas.getContext('2d')!
      context.clearRect(0, 0, canvas.width, canvas.height)
      if (tool !== 'erase') drawStroke(context, active.stroke, viewport, ratio)
    })
  }
  function collect(event: React.PointerEvent<HTMLCanvasElement>) {
    const active = live.current
    if (!active || active.pointer !== event.pointerId || !viewport) return
    const events = event.nativeEvent.getCoalescedEvents?.() ?? []
    for (const e of events.length ? events : [event]) {
      const p = point(e.clientX, e.clientY, active.rect)
      if (tool === 'erase') {
        const tolerance = 10 / Math.hypot(viewport.transform[0], viewport.transform[1])
        for (const stroke of strokes) {
          if (stroke.points.some((a, index) => distanceToSegment(p, a, stroke.points[Math.max(0, index - 1)]) <= tolerance + stroke.width / 2)) active.erased.add(stroke.id)
        }
      } else {
        const previous = active.stroke.points.at(-1)!
        if (Math.hypot(p[0] - previous[0], p[1] - previous[1]) > 0.15 / scale) active.stroke.points.push(p)
      }
    }
    if (tool === 'erase' && active.erased.size) {
      const context = inkRef.current!.getContext('2d')!
      context.clearRect(0, 0, inkRef.current!.width, inkRef.current!.height)
      for (const stroke of strokes) if (!active.erased.has(stroke.id)) drawStroke(context, stroke, viewport, ratio)
    }
    paintLive()
  }
  function finish(event: React.PointerEvent<HTMLCanvasElement>, cancel = false) {
    const active = live.current
    if (!active || event.pointerId !== active.pointer) return
    if (!cancel) collect(event)
    live.current = null
    cancelAnimationFrame(frame.current); frame.current = 0
    liveRef.current!.getContext('2d')!.clearRect(0, 0, liveRef.current!.width, liveRef.current!.height)
    // A system interruption commits the points already received instead of losing the stroke.
    if (tool === 'erase') { if (active.erased.size) onErase(active.erased) }
    else onInk({ ...active.stroke, points: simplifyInk(active.stroke.points, 0.25 / scale) })
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  return <section className="pdf-page" aria-label={t('pdf.pageNumber', { page: number })} data-page={number} style={{ top, width: size.width * scale, height: size.height * scale }}>
    <div className="pdf-paper" ref={paperRef} />
    <div className="pdf-text-layer" ref={textRef} style={{ pointerEvents: tool === 'select' ? 'auto' : 'none' }} />
    <canvas width={0} height={0} className="pdf-ink" ref={inkRef} aria-hidden="true" />
    <canvas width={0} height={0} className={`pdf-live pdf-tool-${tool}`} ref={liveRef} aria-hidden="true" style={{ pointerEvents: tool === 'select' || !viewport ? 'none' : 'auto' }}
      onPointerDown={event => {
        if (!viewport || live.current || event.button !== 0 || event.pointerType === 'touch' && (!event.isPrimary || event.currentTarget.closest('.pdf-scroll')?.getAttribute('data-pdf-pinching') === 'true')) return
        event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId)
        if (tool !== 'erase' && !event.currentTarget.width) {
          event.currentTarget.width = Math.max(1, Math.floor(viewport.width * ratio))
          event.currentTarget.height = Math.max(1, Math.floor(viewport.height * ratio))
        }
        const rect = event.currentTarget.getBoundingClientRect()
        const factor = Math.hypot(viewport.transform[0], viewport.transform[1]) / viewport.scale
        live.current = { pointer: event.pointerId, pointerType: event.pointerType, startedAt: Date.now(), rect, erased: new Set(), stroke: { id: crypto.randomUUID(), page: number, points: [point(event.clientX, event.clientY, rect)], color: tool === 'highlight' ? '#f2c94c' : color, width: (tool === 'highlight' ? width * 7 : width) / factor, opacity: tool === 'highlight' ? 0.32 : 1 } }
        collect(event); paintLive()
      }} onPointerMove={collect} onPointerUp={event => finish(event)} onPointerCancel={event => finish(event, true)} onLostPointerCapture={event => finish(event, true)} />
    {error && <div className="pdf-page-error" role="alert"><span>{t('pdf.pageFailed')}</span><button onClick={() => setAttempt(n => n + 1)}>{t('pdf.retry')}</button></div>}
  </section>
})
