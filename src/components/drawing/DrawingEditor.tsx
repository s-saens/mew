import { ActionMenu, ActionMenuItem, ActionMenuSeparator, ConfirmDialog, DialogFrame, HoverTipLayer, LoadingIndicator, useOverlayDismiss } from '@mew/ui'
import { uiText } from '@mew/ui/i18n-core'
import { useUiLocale } from '@mew/ui/i18n'
import { ArrowDown, ArrowUp, Circle, ClockRotateRight, Copy, CursorPointer, DesignNib, DragHandGesture, EditPencil, Group, HelpCircle, Magnet, Maximize, Minus, Plus, Redo, Refresh, Square, Text, Trash, Undo, ViewGrid, Xmark, OnePointCircle } from 'iconoir-react'
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { addObjects, arrangeLayers, canvasBounds, createDocument, createObject, drawingId, drawingLayers, DRAWING_MIME, DrawingHistory, expandSelection, normalizeDocument, objectLayerId, reorderObjects, sameDocument, visibleObjects, type Bounds, type DrawingDocument, type DrawingObject, type DrawingViewport, type LayerAction, type Point } from './model'
import { formatPathNumber, hitTestObject, normalizePathObject, objectBounds, objectLocalToWorld, resizeCanvasBounds, resizeObject, resizeObjectFromHandle, resizeSelection, rotateSelection, selectionBounds, translateSelection, type ResizeHandle } from './geometry'
import { parseSvgDocument, rasterizeDocument, serializeSvg } from './svg'
import { embeddedDrawingFontCss, loadDrawingFont } from './fonts'
import type { DrawingSummary } from './storage'
import { useWorkspaceApi } from '../../api/workspace-api-context'
import { DrawingObjectView } from './DrawingObjectView'
import { DrawingInspector, DrawingPaintPopover, NumberField, PaintButtons, type PaintTarget } from './DrawingInspector'
import { DrawingLayers } from './DrawingLayers'
import { LiveEditContext } from './live-edit'
import { FreehandSampler, finalizeFreehand } from './freehand'
import { buildSnapTargets, snapDrawingBounds, snapDrawingPoint, type SnapGuide, type SnapTargets } from './snapping'
import { getCachedBitmap, loadDrawingImage, rememberDecodedBitmap } from './images'
import './drawing.css'

type Tool = 'select' | 'hand' | 'rect' | 'ellipse' | 'line' | 'path' | 'freehand' | 'text'
interface LiveStroke { id: string; stroke: string; strokeWidth: number; d: string }
type Gesture = {
  mode: 'pan' | 'move' | 'draw' | 'marquee' | 'resize' | 'rotate' | 'pen' | 'freehand' | 'pinch' | 'resize-canvas'
  pointerId?: number; pinchIds?: [number, number]
  start: Point; screen: Point; base: DrawingDocument; ids: string[]; view: DrawingViewport
  object?: DrawingObject; handle?: ResizeHandle; bounds?: Bounds; angle?: number
  distance?: number; midpoint?: Point
  samples?: FreehandSampler; targets?: SnapTargets
  livePathD?: string; livePointCount?: number
  previousSelection?: string[]; previousPen?: DrawingObject | null
}
let copiedObjects: DrawingObject[] = []
let textMeasureCtx: CanvasRenderingContext2D | null = null
const HANDLES: ResizeHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
const HANDLE_POSITIONS: Point[] = [{ x: 0, y: 0 }, { x: .5, y: 0 }, { x: 1, y: 0 }, { x: 1, y: .5 }, { x: 1, y: 1 }, { x: .5, y: 1 }, { x: 0, y: 1 }, { x: 0, y: .5 }]
// Reaches past any practical pan distance while staying precise at maximum zoom.
const OUTSIDE_MARGIN = 1_000_000
const STROKE_PRESETS = [2, 4, 8, 16] as const
const shortcutCodes: Record<string, string> = {
  BracketLeft: '[', BracketRight: ']', Quote: "'", Equal: '=', Minus: '-', Space: ' ',
}

function shortcutKey({ code, key, shiftKey }: ReactKeyboardEvent): string {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase()
  if (/^Digit[0-9]$/.test(code)) return code.slice(5)
  if (code === 'Slash') return shiftKey ? '?' : '/'
  return shortcutCodes[code] ?? key.toLowerCase()
}

const TOOL_KEYS: Record<string, Tool> = { v: 'select', h: 'hand', r: 'rect', o: 'ellipse', l: 'line', p: 'path', b: 'freehand', t: 'text' }
const editable = (target: EventTarget | null) => target instanceof Element && !!target.closest('input, textarea, [contenteditable="true"]')
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const boundedZoom = (zoom: number) => Math.max(.05, Math.min(16, zoom))
const round = (n: number, step: number) => Math.round(n / step) * step
const worldTransformOf = (v: DrawingViewport) => `translate(${v.x} ${v.y}) scale(${v.zoom})`
const gridPixelStep = (gridSize: number, zoom: number) => {
  const scaled = gridSize * zoom
  return gridSize * Math.max(1, Math.ceil(8 / Math.max(0.001, scaled))) * zoom
}

function getTextMeasureContext(): CanvasRenderingContext2D {
  if (!textMeasureCtx) textMeasureCtx = document.createElement('canvas').getContext('2d')!
  return textMeasureCtx
}

function measureText(object: DrawingObject): DrawingObject {
  if (object.type !== 'text') return object
  const ctx = getTextMeasureContext()
  const fontSize = object.fontSize ?? 24
  ctx.font = `${object.fontWeight ?? 400} ${fontSize}px ${JSON.stringify(object.fontFamily ?? 'Arial')}`
  const lines = (object.text ?? '').split('\n')
  return { ...object, width: (Math.max(20, ...lines.map(line => ctx.measureText(line).width)) + 2) * (object.textScaleX ?? 1), height: Math.max(1, lines.length) * fontSize * 1.2 * (object.textScaleY ?? 1) }
}

function fitViewportForRect(stageWidth: number, stageHeight: number, target: Bounds, maxZoom = 2): DrawingViewport {
  const padX = stageWidth > 220 ? 48 : 16
  const padY = stageHeight > 220 ? 128 : 24
  const availW = Math.max(40, stageWidth - padX)
  const availH = Math.max(40, stageHeight - padY)
  const zoom = boundedZoom(Math.min(availW / Math.max(1, target.width), availH / Math.max(1, target.height), maxZoom))
  return { zoom, x: stageWidth / 2 - (target.x + target.width / 2) * zoom, y: stageHeight / 2 - (target.y + target.height / 2) * zoom }
}

const DrawingObjectsLayer = memo(function DrawingObjectsLayer({ objects }: { objects: readonly DrawingObject[] }) {
  return <>{objects.map(object => <DrawingObjectView key={object.id} object={object} />)}</>
})

export interface DrawingEditorHandle {
  /** Finishes in-progress input and hands any unexported change to onSave. False when the export failed. */
  flush: () => Promise<boolean>
  /** Cancels one level of in-progress input. False when there was nothing to cancel. */
  dismiss: () => boolean
}

/** context="attachment" renders only the canvas and tools, inside the caller's dialog, and exports on every change. */
export function DrawingEditor({ onClose, onSave, context: destination = 'agent', projectRoot: requestedRoot, initialImage, compressedPreview, onHandle }: { onClose: () => void; onSave: (file: File) => Promise<void>; context?: 'agent' | 'document' | 'attachment'; projectRoot?: string; compressedPreview?: string | null; initialImage?: { src: string | File; name: string }; onHandle?: (handle: DrawingEditorHandle | null) => void }) {
  const embedded = destination === 'attachment'
  const { drawingStorage } = useWorkspaceApi()
  const { getDrawingScope, loadDrawing, saveDrawing } = drawingStorage
  useUiLocale()
  const titleId = useId(), clipId = useId()
  const history = useRef(new DrawingHistory(undefined, 80, { immutable: true }))
  const [doc, setDoc] = useState<DrawingDocument>(() => history.current.current)
  const docRef = useRef(doc); docRef.current = doc
  const [selected, setSelected] = useState<string[]>([])
  const selectedRef = useRef(selected); selectedRef.current = selected
  const [tool, setTool] = useState<Tool>(embedded ? 'freehand' : 'select')
  const [, setView] = useState<DrawingViewport>({ x: 0, y: 0, zoom: 1 })
  const viewRef = useRef<DrawingViewport>({ x: 0, y: 0, zoom: 1 })
  const view = viewRef.current
  const [paint, setPaint] = useState<PaintTarget | null>(null)
  const [paintCustom, setPaintCustom] = useState(false)
  const [defaults, setDefaults] = useState(() => ({ fill: 'none', stroke: embedded ? '#ef4444' : getComputedStyle(document.documentElement).getPropertyValue('--color-ink').trim() || '#1f2937', strokeWidth: 2 }))
  const [context, setContext] = useState<Point | null>(null)
  const [panel, setPanel] = useState<'grid' | 'history' | 'shortcuts' | 'tool' | null>(null)
  const [layersOpen, setLayersOpen] = useState(false)
  const [activeLayer, setActiveLayer] = useState<string | null>(null)
  const [marquee, setMarquee] = useState<Bounds | null>(null)
  const [pen, setPen] = useState<DrawingObject | null>(null)
  const [liveStroke, setLiveStroke] = useState<LiveStroke | null>(null)
  const [guides, setGuides] = useState<SnapGuide[]>([])
  const penRef = useRef(pen); penRef.current = pen
  const penHistory = useRef<{ states: (DrawingObject | null)[]; cursor: number }>({ states: [null], cursor: 0 })
  const [textId, setTextId] = useState<string | null>(null)
  const textIdRef = useRef(textId); textIdRef.current = textId
  const textBase = useRef<DrawingDocument | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(busy); busyRef.current = busy
  const [confirmClose, setConfirmClose] = useState(false)
  const [name, setName] = useState(initialImage?.name.replace(/\.[^.]+$/, '') ?? '')
  const [imageLoading, setImageLoading] = useState(!!initialImage)
  const [imageLoaded, setImageLoaded] = useState(!initialImage)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [records, setRecords] = useState<DrawingSummary[]>([])
  const [recordsLoading, setRecordsLoading] = useState(destination === 'agent')
  const projectRoot = useRef<string | null>(requestedRoot ?? null)
  const scopePromise = useRef<ReturnType<typeof getDrawingScope> | null>(null)
  const initialized = useRef(false)
  const savedDocRef = useRef<DrawingDocument>(history.current.current)
  const savedExport = useRef<{ doc: DrawingDocument; svgName: string; png: File } | null>(null)
  const svgRef = useRef<SVGSVGElement>(null), stageRef = useRef<HTMLDivElement>(null)
  const objectsGroupRef = useRef<SVGGElement>(null), liveStrokeGroupRef = useRef<SVGGElement>(null), overlayGroupRef = useRef<SVGGElement>(null), originGroupRef = useRef<SVGGElement>(null)
  const liveStrokePathRef = useRef<SVGPathElement>(null), gridLayerRef = useRef<HTMLDivElement>(null), zoomButtonRef = useRef<HTMLButtonElement>(null)
  const clientToStage = useRef<DOMMatrix | null>(null)
  const frame = useRef<number | null>(null), queuedMove = useRef<(() => void) | null>(null)
  const wheelFrame = useRef<number | null>(null), wheelSettleTimer = useRef<number | null>(null)
  const wheelDelta = useRef({ dx: 0, dy: 0, zoomDelta: 0, clientX: 0, clientY: 0 })
  const gesture = useRef<Gesture | null>(null)
  const space = useRef(false)
  const pointers = useRef(new Map<number, Point>())
  const [panning, setPanning] = useState(false)
  const [canvasHover, setCanvasHover] = useState<ResizeHandle | null>(null)
  const [canvasResizing, setCanvasResizing] = useState<ResizeHandle | null>(null)
  const viewportSize = useRef({ width: 0, height: 0 })
  const [size, setSize] = useState({ width: 1, height: 1 })
  const selectedIds = useMemo(() => new Set(selected), [selected])
  const selectedObjects = useMemo(() => doc.objects.filter(object => selectedIds.has(object.id)), [doc.objects, selectedIds])
  const shownObjects = useMemo(() => visibleObjects(doc), [doc])
  const bounds = useMemo(() => selectionBounds(selectedObjects), [selectedObjects])
  const activeText = useMemo(() => textId ? doc.objects.find(object => object.id === textId) : undefined, [doc.objects, textId])

  // The root SVG includes workspace zoom but excludes the drawing's own pan and zoom.
  const pointOf = useCallback(({ clientX, clientY }: { clientX: number; clientY: number }, refresh = false): Point => {
    if (refresh || !clientToStage.current) clientToStage.current = svgRef.current!.getScreenCTM()!.inverse()
    const m = clientToStage.current
    return { x: m.a * clientX + m.c * clientY + m.e, y: m.b * clientX + m.d * clientY + m.f }
  }, [])

  const applyViewportDom = useCallback((next: DrawingViewport) => {
    viewRef.current = next
    const transform = worldTransformOf(next)
    objectsGroupRef.current?.setAttribute('transform', transform)
    liveStrokeGroupRef.current?.setAttribute('transform', transform)
    overlayGroupRef.current?.setAttribute('transform', transform)
    originGroupRef.current?.setAttribute('transform', `translate(${next.x} ${next.y})`)
    if (gridLayerRef.current) {
      const step = gridPixelStep(docRef.current.grid.size, next.zoom)
      gridLayerRef.current.style.backgroundSize = `${step}px ${step}px`
      gridLayerRef.current.style.backgroundPosition = `${next.x}px ${next.y}px`
    }
    if (zoomButtonRef.current) zoomButtonRef.current.textContent = `${Math.round(next.zoom * 100)}%`
  }, [])

  const commitView = useCallback((next: DrawingViewport) => {
    applyViewportDom(next)
    setView(next)
  }, [applyViewportDom])

  const preview = (next: DrawingDocument) => { docRef.current = next; setDoc(next) }
  const liveEditBase = useRef<DrawingDocument | null>(null)
  const commit = (next: DrawingDocument) => { preview(liveEditBase.current ? next : history.current.commit(next)) }
  const liveEdit = (update: (() => void) | null) => {
    if (update) { liveEditBase.current ??= docRef.current; preview(liveEditBase.current); update() }
    else if (liveEditBase.current) { liveEditBase.current = null; commit(docRef.current) }
  }
  const updateObjects = (objects: DrawingObject[]) => commit({ ...docRef.current, objects })
  // Undo or deletion can remove the active layer; drawing then continues on the top one.
  const activeLayerId = () => { const layers = drawingLayers(docRef.current); return (layers.find(layer => layer.id === activeLayer) ?? layers.at(-1)!).id }
  const insert = (base: DrawingDocument, ...objects: DrawingObject[]) => addObjects(base, objects, activeLayerId())
  const editLayers = (update: (document: DrawingDocument) => DrawingDocument) => {
    commit(update(docRef.current))
    const shown = new Set(visibleObjects(docRef.current).map(object => object.id))
    setSelected(current => current.filter(id => shown.has(id)))
  }
  const focusCanvas = () => svgRef.current?.focus({ preventScroll: true })
  const requestClose = () => {
    if (busy) return
    settleGesture(true)
    if (!sameDocument(docRef.current, savedDocRef.current) || penRef.current) setConfirmClose(true)
    else onClose()
  }
  const dismiss = () => {
    settleGesture(false)
    if (textId) { finishText(); return true }
    if (penRef.current) { penRef.current = null; setPen(null); penHistory.current = { states: [null], cursor: 0 }; return true }
    if (paint) { setPaint(null); return true }
    if (panel) { setPanel(null); return true }
    if (selected.length) { setSelected([]); return true }
    if (layersOpen) { setLayersOpen(false); return true }
    return false
  }
  // An embedded editor leaves Escape/Back to the owning dialog, which calls dismiss() first.
  useOverlayDismiss(!embedded && (() => { if (!busy && !dismiss()) requestClose() }))

  useEffect(() => {
    if (!initialImage) return
    const controller = new AbortController()
    setImageLoading(true); setError('')
    void loadDrawingImage(initialImage.src, controller.signal).then(image => {
      if (controller.signal.aborted) return
      const next = { ...createDocument(), canvas: { width: image.width, height: image.height }, objects: [image] }
      initialized.current = true
      const baseline = history.current.reset(next)
      preview(baseline); savedDocRef.current = baseline
      // Photo pixels, not screen pixels: keep annotations legible on large images.
      if (embedded) setDefaults(current => ({ ...current, strokeWidth: Math.max(4, Math.round(Math.max(image.width, image.height) / 300)) }))
      const { clientWidth: width, clientHeight: height } = stageRef.current!
      // A local file can decode before the first resize notification.
      viewportSize.current = { width, height }
      commitView(fitViewportForRect(width, height, { x: -image.width / 2, y: -image.height / 2, width: image.width, height: image.height }, 1))
      setImageLoaded(true)
    }).catch(error => { if (!controller.signal.aborted) setError(uiText('이미지를 추가하지 못했습니다.') + ' ' + (error instanceof Error ? error.message : '')) })
      .finally(() => { if (!controller.signal.aborted) setImageLoading(false) })
    return () => controller.abort()
  }, [initialImage?.src, loadAttempt, commitView])

  useEffect(() => {
    if (destination !== 'agent') return
    let active = true
    const pending = getDrawingScope(requestedRoot); scopePromise.current = pending
    void pending.then(result => {
      if (!active) return
      projectRoot.current = result.projectRoot; setRecords(result.drawings)
    }).catch(error => { scopePromise.current = null; if (active) setError(String(error instanceof Error ? error.message : error)) }).finally(() => { if (active) setRecordsLoading(false) })
    return () => { active = false }
  }, [destination, requestedRoot, getDrawingScope])

  useEffect(() => () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    if (wheelFrame.current !== null) cancelAnimationFrame(wheelFrame.current)
    if (wheelSettleTimer.current !== null) window.clearTimeout(wheelSettleTimer.current)
  }, [])

  useEffect(() => {
    const stage = stageRef.current!
    const invalidateTransform = () => { clientToStage.current = null }
    const observer = new ResizeObserver(([entry]) => {
      invalidateTransform()
      const { width, height } = entry.contentRect
      setSize({ width, height })
      if (!initialized.current && !initialImage && width > 0 && height > 0) {
        initialized.current = true
        const next = { ...docRef.current, canvas: { width, height } }
        const baseline = history.current.reset(next)
        preview(baseline); savedDocRef.current = baseline
      }
      const previous = viewportSize.current
      viewportSize.current = { width, height }
      const dx = (width - previous.width) / 2, dy = (height - previous.height) / 2
      const next = { ...viewRef.current, x: viewRef.current.x + dx, y: viewRef.current.y + dy }
      viewRef.current = next
      setView(next)
    })
    observer.observe(stage)
    const release = (event: Event) => { if (event instanceof KeyboardEvent && event.code !== 'Space') return; space.current = false; setPanning(false) }
    window.addEventListener('keyup', release)
    window.addEventListener('blur', release)
    window.addEventListener('resize', invalidateTransform)
    window.addEventListener('scroll', invalidateTransform, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('keyup', release)
      window.removeEventListener('blur', release)
      window.removeEventListener('resize', invalidateTransform)
      window.removeEventListener('scroll', invalidateTransform, true)
    }
  }, [initialImage?.src])

  const zoomAt = useCallback((zoom: number, point?: Point) => {
    const current = viewRef.current
    const at = point ?? { x: stageRef.current!.clientWidth / 2, y: stageRef.current!.clientHeight / 2 }
    const nextZoom = boundedZoom(zoom), ratio = nextZoom / current.zoom
    commitView({ zoom: nextZoom, x: at.x - (at.x - current.x) * ratio, y: at.y - (at.y - current.y) * ratio })
  }, [commitView])

  useEffect(() => {
    const stage = stageRef.current!
    const flushWheel = () => {
      wheelFrame.current = null
      const pending = wheelDelta.current
      const { dx, dy, zoomDelta, clientX, clientY } = pending
      pending.dx = 0; pending.dy = 0; pending.zoomDelta = 0
      const current = viewRef.current
      let next = current
      if (zoomDelta !== 0) {
        const at = pointOf({ clientX, clientY }, true)
        const nextZoom = boundedZoom(current.zoom * Math.exp(-zoomDelta * .008))
        const ratio = nextZoom / current.zoom
        next = { zoom: nextZoom, x: at.x - (at.x - current.x) * ratio, y: at.y - (at.y - current.y) * ratio }
      }
      if (dx !== 0 || dy !== 0) {
        next = { ...next, x: next.x - dx, y: next.y - dy }
      }
      if (next === current) return
      const needsOverlaySync = selectedRef.current.length > 0 || textIdRef.current !== null || penRef.current !== null
      if (needsOverlaySync) {
        commitView(next)
      } else {
        applyViewportDom(next)
        if (wheelSettleTimer.current !== null) window.clearTimeout(wheelSettleTimer.current)
        wheelSettleTimer.current = window.setTimeout(() => {
          wheelSettleTimer.current = null
          setView(viewRef.current)
        }, 120)
      }
    }
    const wheel = (event: WheelEvent) => {
      if (event.target instanceof Element && event.target.closest('button,input,[data-drawing-panel]')) return
      event.preventDefault()
      if (event.ctrlKey || event.metaKey || event.altKey) {
        wheelDelta.current.zoomDelta += event.deltaY
        wheelDelta.current.clientX = event.clientX
        wheelDelta.current.clientY = event.clientY
      } else {
        wheelDelta.current.dx += event.deltaX
        wheelDelta.current.dy += event.deltaY
      }
      if (wheelFrame.current === null) wheelFrame.current = requestAnimationFrame(flushWheel)
    }
    stage.addEventListener('wheel', wheel, { passive: false })
    return () => stage.removeEventListener('wheel', wheel)
  }, [applyViewportDom, commitView, pointOf])

  function worldAt(point: Point, viewport = viewRef.current): Point { return { x: (point.x - viewport.x) / viewport.zoom, y: (point.y - viewport.y) / viewport.zoom } }
  function snapped(point: Point, skip = false, targets?: SnapTargets): Point {
    if (skip) { setGuides([]); return point }
    const result = snapDrawingPoint(point, docRef.current.grid, viewRef.current.zoom, targets)
    if (targets) setGuides(result.guides)
    return result.point
  }
  function snapTargets(ids: string[] = []) { return docRef.current.grid.objectSnap ? buildSnapTargets(visibleObjects(docRef.current), ids) : undefined }
  function hit(point: Point) {
    const canvas = docRef.current.canvas ? canvasBounds(docRef.current.canvas) : null
    if (canvas && (point.x < canvas.x || point.x > canvas.x + canvas.width || point.y < canvas.y || point.y > canvas.y + canvas.height)) return undefined
    const objects = visibleObjects(docRef.current)
    for (let i = objects.length - 1; i >= 0; i--) if (hitTestObject(objects[i], point, 6 / viewRef.current.zoom)) return objects[i]
  }
  function fit(objects?: DrawingObject[]) {
    const b = objects
      ? selectionBounds(objects, objects.map(object => object.id))
      : (initialImage && docRef.current.canvas
        ? canvasBounds(docRef.current.canvas)
        : selectionBounds(visibleObjects(docRef.current), visibleObjects(docRef.current).map(object => object.id)) ?? (docRef.current.canvas ? canvasBounds(docRef.current.canvas) : null))
    if (!b) { commitView({ x: size.width / 2, y: size.height / 2, zoom: 1 }); return }
    commitView(fitViewportForRect(size.width, size.height, b, 2))
  }
  function finishText() {
    if (!textId) return
    const next = { ...docRef.current, objects: docRef.current.objects.filter(object => object.id !== textId || object.text?.trim()) }
    commit(next); setTextId(null); textBase.current = null; focusCanvas()
    const text = next.objects.find(object => object.id === textId)
    if (text) void refreshTextFont(text)
  }
  function startText(object: DrawingObject) {
    textBase.current = history.current.current
    setTextId(object.id); setSelected([object.id]); setTool('select')
  }
  function finishPen(closed = false) {
    const object = penRef.current
    if (object && (object.points?.length ?? 0) >= 2) {
      const next = normalizePathObject({ ...object, closed })
      commit(insert(docRef.current, next)); setSelected([object.id])
    }
    penRef.current = null; setPen(null); penHistory.current = { states: [null], cursor: 0 }; gesture.current = null; setTool('select')
  }
  function settleGesture(keep: boolean) {
    if (frame.current !== null) { cancelAnimationFrame(frame.current); frame.current = null }
    if (keep) queuedMove.current?.()
    queuedMove.current = null
    const active = gesture.current
    const changed = !!active && (active.mode === 'freehand' || ['draw', 'move', 'resize', 'rotate', 'resize-canvas'].includes(active.mode) && docRef.current !== active.base)
    if (active?.mode === 'freehand' && keep) commit(insert(active.base, finalizeFreehand(active.samples!.points, active.object)))
    if (active && ['draw', 'move', 'resize', 'rotate', 'resize-canvas'].includes(active.mode)) {
      if (keep) commit(docRef.current)
      else preview(active.base)
    }
    if (active && (active.mode === 'pan' || active.mode === 'pinch')) setView(viewRef.current)
    gesture.current = null; setMarquee(null); setLiveStroke(null); setGuides([]); setPanning(false); setCanvasResizing(null)
    for (const id of pointers.current.keys()) if (svgRef.current?.hasPointerCapture(id)) svgRef.current.releasePointerCapture(id)
    pointers.current.clear()
    return changed
  }
  function chooseTool(next: Tool) {
    settleGesture(true)
    if (!penRef.current && next !== 'path') penHistory.current = { states: [null], cursor: 0 }
    finishText()
    if (penRef.current) finishPen()
    setTool(next)
    setCanvasHover(null)
    if (next !== 'select') setSelected([])
    setPaint(null)
    const openSettings = embedded && next !== 'hand' && (tool !== next || panel !== 'tool')
    setPanel(openSettings ? 'tool' : null)
    focusCanvas()
  }

  function startPinch(pinchView: DrawingViewport) {
    const entries = [...pointers.current.entries()]
    if (entries.length < 2) return
    const [[idA, a], [idB, b]] = entries
    const midpoint = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    gesture.current = {
      mode: 'pinch',
      pinchIds: [idA, idB],
      start: worldAt(midpoint, pinchView),
      screen: midpoint,
      base: history.current.current,
      ids: [],
      view: pinchView,
      distance: distance(a, b),
      midpoint,
    }
    setPanning(true); setCanvasHover(null); setMarquee(null); setLiveStroke(null); setGuides([]); setCanvasResizing(null)
  }

  function pointerDown(event: ReactPointerEvent<SVGSVGElement>) {
    if (busy || imageLoading || !imageLoaded || (event.button !== 0 && event.button !== 1)) return
    event.preventDefault(); focusCanvas()
    if (panel === 'tool') { setPanel(null); setPaint(null) }
    if (textId) finishText()
    const screen = pointOf(event, true)
    pointers.current.set(event.pointerId, screen)
    event.currentTarget.setPointerCapture(event.pointerId)
    if (pointers.current.size >= 2) {
      const prev = gesture.current
      if (prev?.mode === 'pinch') return
      if (frame.current !== null) { cancelAnimationFrame(frame.current); frame.current = null }
      if (prev?.mode === 'pan') {
        queuedMove.current?.()
        queuedMove.current = null
      } else {
        queuedMove.current = null
        if (docRef.current !== history.current.current) preview(history.current.current)
        if (prev?.previousSelection !== undefined) {
          selectedRef.current = prev.previousSelection
          setSelected(prev.previousSelection)
        }
        if (prev?.mode === 'pen') {
          penRef.current = prev.previousPen ?? null
          setPen(prev.previousPen ?? null)
        }
      }
      startPinch(viewRef.current)
      return
    }
    const start = worldAt(screen), base = docRef.current, currentView = viewRef.current
    if (space.current || tool === 'hand' || event.button === 1) {
      gesture.current = { mode: 'pan', pointerId: event.pointerId, start, screen, base, ids: [], view: currentView }; setPanning(true); setCanvasHover(null); return
    }
    const target = event.target as Element
    const handle = target.getAttribute('data-resize-handle') as ResizeHandle | null
    if (handle && bounds) { gesture.current = { mode: 'resize', pointerId: event.pointerId, start, screen, base, ids: selected, view: currentView, bounds, handle, object: selectedObjects.length === 1 ? selectedObjects[0] : undefined, targets: snapTargets(selected) }; return }
    if (target.closest('[data-rotate-handle]') && bounds) {
      const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
      gesture.current = { mode: 'rotate', pointerId: event.pointerId, start, screen, base, ids: selected, view: currentView, bounds, angle: Math.atan2(start.y - center.y, start.x - center.x) }; return
    }
    const canvasHandle = target.getAttribute('data-canvas-resize') as ResizeHandle | null
    if (canvasHandle && base.canvas) {
      setContext(null); setPaint(null); setPanel(null)
      setCanvasResizing(canvasHandle)
      gesture.current = { mode: 'resize-canvas', pointerId: event.pointerId, start, screen, base, ids: [], view: currentView, bounds: canvasBounds(base.canvas), handle: canvasHandle, targets: snapTargets() }
      return
    }
    const canvas = base.canvas ? canvasBounds(base.canvas) : null
    if (canvas && tool !== 'select' && (start.x < canvas.x || start.x > canvas.x + canvas.width || start.y < canvas.y || start.y > canvas.y + canvas.height)) return
    setContext(null); setPaint(null); setPanel(null)
    if (tool === 'freehand') {
      const previousSelection = selectedRef.current
      const samples = new FreehandSampler(currentView.zoom)
      samples.append(start)
      const object = createObject('path', { ...defaults, fill: 'none', x: 0, y: 0, width: 0, height: 0, points: [start] })
      const initialD = `M ${formatPathNumber(start.x)} ${formatPathNumber(start.y)}`
      setSelected([])
      setLiveStroke({ id: object.id, stroke: object.stroke, strokeWidth: object.strokeWidth, d: initialD })
      gesture.current = { mode: 'freehand', pointerId: event.pointerId, start, screen, base, ids: [], view: currentView, object, samples, livePathD: initialD, livePointCount: 1, previousSelection }; return
    }
    if (tool === 'path') {
      const previous = penRef.current
      if (previous && (previous.points?.length ?? 0) > 2 && distance(start, objectLocalToWorld(previous, previous.points![0])) < 10 / currentView.zoom) { finishPen(true); return }
      const targets = snapTargets(), at = snapped(start, event.altKey, targets)
      const next = previous ? { ...previous, points: [...previous.points!, at] } : createObject('path', { ...defaults, x: 0, y: 0, width: 0, height: 0, points: [at] })
      penRef.current = next; setPen(next)
      gesture.current = { mode: 'pen', pointerId: event.pointerId, start: at, screen, base, ids: [], view: currentView, targets, previousPen: previous }; return
    }
    if (tool === 'text') {
      const at = snapped(start, event.altKey, snapTargets())
      const object = createObject('text', { x: at.x, y: at.y, width: 200, height: 32, fill: defaults.fill === 'none' ? defaults.stroke : defaults.fill, stroke: 'none', fontFamily: 'Arial', ...(embedded && docRef.current.canvas ? { fontSize: Math.max(24, Math.round(Math.max(docRef.current.canvas.width, docRef.current.canvas.height) / 30)) } : {}) })
      preview(insert(base, object)); startText(object); return
    }
    if (tool !== 'select') {
      const previousSelection = selectedRef.current
      const targets = snapTargets(), at = snapped(start, event.altKey, targets)
      const object = createObject(tool, { ...defaults, x: at.x, y: at.y, width: 0, height: 0, ...(tool === 'line' ? { fill: 'none', points: [{ x: 0, y: 0 }, { x: 0, y: 0 }] } : {}) })
      preview(insert(base, object)); setSelected([object.id])
      gesture.current = { mode: 'draw', pointerId: event.pointerId, start: at, screen, base, ids: [object.id], object, view: currentView, targets, previousSelection }; return
    }
    const object = hit(start)
    if (object) {
      const previousSelection = selectedRef.current
      const group = expandSelection(base.objects, [object.id])
      const ids = event.shiftKey ? selected.includes(object.id) ? selected.filter(id => !group.includes(id)) : [...new Set([...selected, ...group])] : selected.includes(object.id) ? selected : group
      setSelected(ids)
      gesture.current = { mode: 'move', pointerId: event.pointerId, start, screen, base, ids, view: currentView, bounds: selectionBounds(base.objects, ids) ?? undefined, targets: snapTargets(ids), previousSelection }; return
    }
    const previousSelection = selectedRef.current
    const ids = event.shiftKey ? selected : []
    setSelected(ids); setMarquee({ x: start.x, y: start.y, width: 0, height: 0 })
    gesture.current = { mode: 'marquee', pointerId: event.pointerId, start, screen, base, ids, view: currentView, previousSelection }
  }

  function movePointer(event: { pointerId: number; screen: Point; shiftKey: boolean; altKey: boolean }) {
    const screen = event.screen
    const g = gesture.current
    if (!g) return
    if (g.mode === 'pinch') {
      const a = g.pinchIds ? pointers.current.get(g.pinchIds[0]) : undefined
      const b = g.pinchIds ? pointers.current.get(g.pinchIds[1]) : undefined
      if (!a || !b) return
      const zoom = boundedZoom(g.view.zoom * distance(a, b) / Math.max(1, g.distance!))
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, anchor = worldAt(g.midpoint!, g.view)
      const next = { zoom, x: mid.x - anchor.x * zoom, y: mid.y - anchor.y * zoom }
      if (selectedRef.current.length > 0 || textIdRef.current !== null || penRef.current !== null) commitView(next)
      else applyViewportDom(next)
      return
    }
    if (g.pointerId !== undefined && event.pointerId !== g.pointerId) return
    if (g.mode === 'pan') {
      const next = { ...g.view, x: g.view.x + screen.x - g.screen.x, y: g.view.y + screen.y - g.screen.y }
      if (selectedRef.current.length > 0 || textIdRef.current !== null || penRef.current !== null) commitView(next)
      else applyViewportDom(next)
      return
    }
    if (g.mode === 'freehand') {
      const points = g.samples!.points
      const previousCount = g.livePointCount ?? 0
      if (points.length > previousCount) {
        let addition = ''
        for (let i = previousCount; i < points.length; i++) {
          addition += ` L ${formatPathNumber(points[i].x)} ${formatPathNumber(points[i].y)}`
        }
        g.livePathD = (g.livePathD ?? '') + addition
        g.livePointCount = points.length
        liveStrokePathRef.current?.setAttribute('d', g.livePathD)
      }
      return
    }
    const world = worldAt(screen)
    if (g.mode === 'pen') {
      const current = penRef.current
      if (!current || distance(screen, g.screen) < 3) return
      const points = [...current.points!], last = points.at(-1)!
      points[points.length - 1] = { ...last, out: world, in: { x: 2 * last.x - world.x, y: 2 * last.y - world.y } }
      const next = { ...current, points }; penRef.current = next; setPen(next); return
    }
    if (g.mode === 'marquee') {
      const box = { x: Math.min(g.start.x, world.x), y: Math.min(g.start.y, world.y), width: Math.abs(world.x - g.start.x), height: Math.abs(world.y - g.start.y) }
      setMarquee(box)
      const ids = visibleObjects(g.base).filter(object => { const b = objectBounds(object); return b.x >= box.x && b.y >= box.y && b.x + b.width <= box.x + box.width && b.y + b.height <= box.y + box.height }).map(object => object.id)
      setSelected(expandSelection(g.base.objects, [...new Set([...g.ids, ...ids])]))
      return
    }
    if (g.mode === 'resize-canvas') {
      const b = g.bounds!, h = g.handle!
      const dx = world.x - g.start.x, dy = world.y - g.start.y
      let target: Point = {
        x: (h.includes('w') ? b.x : b.x + b.width) + dx,
        y: (h.includes('n') ? b.y : b.y + b.height) + dy,
      }
      if (!event.altKey && g.targets) {
        const snappedTarget = snapDrawingPoint(target, { ...docRef.current.grid, snap: false }, viewRef.current.zoom, g.targets)
        setGuides(snappedTarget.guides.filter(guide => guide.axis === 'x' ? (h.includes('w') || h.includes('e')) : (h.includes('n') || h.includes('s'))))
        target = {
          x: (h.includes('w') || h.includes('e')) ? snappedTarget.point.x : target.x,
          y: (h.includes('n') || h.includes('s')) ? snappedTarget.point.y : target.y,
        }
      } else {
        setGuides([])
      }
      preview({ ...g.base, canvas: resizeCanvasBounds(b, h, target, { preserveAspect: event.shiftKey }) })
      return
    }
    let objects = g.base.objects
    if (g.mode === 'draw') {
      const at = snapped(world, event.altKey, g.targets)
      let dx = at.x - g.start.x, dy = at.y - g.start.y
      if (event.shiftKey) {
        if (g.object!.type === 'line') { const angle = round(Math.atan2(dy, dx), Math.PI / 4), length = Math.hypot(dx, dy); dx = Math.cos(angle) * length; dy = Math.sin(angle) * length }
        else { const side = Math.max(Math.abs(dx), Math.abs(dy)); dx = (Math.sign(dx) || 1) * side; dy = (Math.sign(dy) || 1) * side }
      }
      const x = Math.min(g.start.x, g.start.x + dx), y = Math.min(g.start.y, g.start.y + dy)
      const object: DrawingObject = { ...g.object!, x, y, width: Math.abs(dx), height: Math.abs(dy), ...(g.object!.type === 'line' ? { points: [{ x: g.start.x - x, y: g.start.y - y }, { x: g.start.x + dx - x, y: g.start.y + dy - y }] } : {}) }
      preview(insert(g.base, object))
      return
    } else if (g.mode === 'move') {
      let delta = { x: world.x - g.start.x, y: world.y - g.start.y }
      let moveGuides: SnapGuide[] = []
      const b = g.bounds
      if (b && !event.altKey) {
        const result = snapDrawingBounds({ ...b, x: b.x + delta.x, y: b.y + delta.y }, docRef.current.grid, viewRef.current.zoom, g.targets)
        delta = { x: delta.x + result.delta.x, y: delta.y + result.delta.y }; moveGuides = result.guides
      }
      if (event.shiftKey) {
        if (Math.abs(delta.x) >= Math.abs(delta.y)) { delta.y = 0; moveGuides = moveGuides.filter(guide => guide.axis === 'x') }
        else { delta.x = 0; moveGuides = moveGuides.filter(guide => guide.axis === 'y') }
      }
      setGuides(moveGuides)
      objects = translateSelection(g.base.objects, g.ids, delta)
    } else if (g.mode === 'resize') {
      if (g.object) {
        const resized = resizeObjectFromHandle(g.object, g.handle!, snapped(world, event.altKey, g.targets), { preserveAspect: event.shiftKey })
        objects = objects.map(object => object.id === resized.id ? resized : object)
      } else {
        const b = g.bounds!, at = snapped(world, event.altKey, g.targets), h = g.handle!
        let x = h.includes('w') ? Math.min(at.x, b.x + b.width - 1) : b.x
        let y = h.includes('n') ? Math.min(at.y, b.y + b.height - 1) : b.y
        let width = h.includes('w') ? b.x + b.width - x : h.includes('e') ? Math.max(1, at.x - x) : b.width
        let height = h.includes('n') ? b.y + b.height - y : h.includes('s') ? Math.max(1, at.y - y) : b.height
        if (event.shiftKey) { const scale = Math.max(width / Math.max(1, b.width), height / Math.max(1, b.height)); width = b.width * scale; height = b.height * scale; if (h.includes('w')) x = b.x + b.width - width; if (h.includes('n')) y = b.y + b.height - height }
        objects = resizeSelection(objects, g.ids, b, { x, y, width, height })
      }
    } else if (g.mode === 'rotate') {
      const center = { x: g.bounds!.x + g.bounds!.width / 2, y: g.bounds!.y + g.bounds!.height / 2 }
      let angle = (Math.atan2(world.y - center.y, world.x - center.x) - g.angle!) * 180 / Math.PI
      if (event.shiftKey) angle = round(angle, 15)
      objects = rotateSelection(objects, g.ids, angle, center)
    }
    preview({ ...g.base, objects })
  }
  function pointerMove(event: ReactPointerEvent<SVGSVGElement>) {
    const tracked = pointers.current.has(event.pointerId)
    const active = gesture.current
    if (!tracked && !active) return
    const screen = pointOf(event)
    if (tracked) pointers.current.set(event.pointerId, screen)
    if (!active) return
    if (active.mode === 'pinch') {
      if (!active.pinchIds?.includes(event.pointerId)) return
    } else if (active.pointerId !== undefined && event.pointerId !== active.pointerId) {
      return
    }
    if (active.mode === 'freehand' && tracked) {
      for (const sample of event.nativeEvent.getCoalescedEvents?.() ?? []) active.samples!.append(worldAt(pointOf(sample)))
      active.samples!.append(worldAt(screen))
    }
    const snapshot = { pointerId: event.pointerId, screen, shiftKey: event.shiftKey, altKey: event.altKey }
    queuedMove.current = () => movePointer(snapshot)
    if (frame.current === null) frame.current = requestAnimationFrame(() => { frame.current = null; queuedMove.current?.(); queuedMove.current = null })
  }
  function pointerUp(event: ReactPointerEvent<SVGSVGElement>, cancelled = false) {
    const g = gesture.current
    if (g?.mode === 'pinch' && g.pinchIds && !g.pinchIds.includes(event.pointerId)) {
      pointers.current.delete(event.pointerId)
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
      return
    }
    if (g && g.mode !== 'pinch' && g.pointerId !== undefined && event.pointerId !== g.pointerId) {
      pointers.current.delete(event.pointerId)
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
      return
    }
    if (frame.current !== null) { cancelAnimationFrame(frame.current); frame.current = null }
    queuedMove.current?.(); queuedMove.current = null
    if (g?.mode === 'freehand' && !cancelled) g.samples!.append(worldAt(pointOf(event)))
    pointers.current.delete(event.pointerId)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    if (!g) return
    if (g.mode === 'pen') {
      if (cancelled) { penRef.current = g.previousPen ?? null; setPen(penRef.current) }
      else {
        const h = penHistory.current
        h.states = [...h.states.slice(0, h.cursor + 1), penRef.current]; h.cursor++
      }
    }
    if (cancelled) { preview(g.base); setMarquee(null) }
    else if (g.mode === 'freehand') {
      const object = finalizeFreehand(g.samples!.points, g.object)
      commit(insert(g.base, object))
    }
    else if (['draw', 'move', 'resize', 'rotate', 'resize-canvas'].includes(g.mode)) {
      let next = docRef.current
      if (g.mode === 'draw') {
        const object = next.objects.find(object => object.id === g.object!.id)!
        if (object && object.width < 2 && object.height < 2) {
          const width = 120, height = object.type === 'line' ? 0 : 80
          next = { ...next, objects: next.objects.map(item => item.id === object.id ? { ...item, width, height, ...(item.type === 'line' ? { points: [{ x: 0, y: 0 }, { x: width, y: height }] } : {}) } : item) }
        }
      }
      commit(next)
    }
    if (g.mode === 'pan' || g.mode === 'pinch') setView(viewRef.current)
    if (g.mode === 'marquee') setMarquee(null)
    gesture.current = null; setLiveStroke(null); setGuides([]); setPanning(false); setCanvasResizing(null)
    if (!cancelled && g.mode === 'pinch') {
      if (pointers.current.size >= 2) {
        startPinch(viewRef.current)
      } else if (pointers.current.size === 1) {
        const [[remainingId, remaining]] = [...pointers.current.entries()]
        gesture.current = { mode: 'pan', pointerId: remainingId, start: worldAt(remaining), screen: remaining, base: docRef.current, ids: [], view: viewRef.current }
        setPanning(true)
      }
    }
  }

  function patch(patch: Partial<DrawingObject>) {
    const ids = new Set(selected)
    updateObjects(docRef.current.objects.map(object => ids.has(object.id) ? measureText({ ...object, ...patch }) : object))
    if (patch.fontWeight || patch.fontFamily) for (const object of docRef.current.objects.filter(object => ids.has(object.id) && object.type === 'text')) void refreshTextFont(object)
  }
  async function refreshTextFont(object: DrawingObject) {
    try {
      await loadDrawingFont(object.fontFamily ?? 'Arial', object.text)
      if (gesture.current || busyRef.current) return
      const current = docRef.current.objects.find(item => item.id === object.id)
      if (!current || current.fontFamily !== object.fontFamily || current.text !== object.text) return
      const measured = measureText(current)
      if (Math.abs(measured.width - current.width) > .1 || Math.abs(measured.height - current.height) > .1) updateObjects(docRef.current.objects.map(item => item.id === measured.id ? measured : item))
    } catch (err) { setError(err instanceof Error ? err.message : uiText('글꼴을 불러오지 못했습니다.')) }
  }
  function changePaint(color: string) {
    const target = paint ?? 'fill'
    setDefaults(current => ({ ...current, [target]: color }))
    if (selected.length) patch({ [target]: color })
  }
  function changeStrokeWidth(strokeWidth: number) {
    setDefaults(current => ({ ...current, strokeWidth }))
    if (selected.length) patch({ strokeWidth })
  }
  function changeGeometry(field: 'x' | 'y' | 'width' | 'height' | 'rotation', value: number) {
    // Several edits can arrive between renders, so geometry is read from the live document.
    const objects = docRef.current.objects, bounds = selectionBounds(objects, selected)
    if (!bounds) return
    if (field === 'x' || field === 'y') { const delta = value - bounds[field] - bounds[field === 'x' ? 'width' : 'height'] / 2; updateObjects(translateSelection(objects, selected, { x: field === 'x' ? delta : 0, y: field === 'y' ? delta : 0 })); return }
    if (field === 'rotation') { updateObjects(rotateSelection(objects, selected, value - (selected.length === 1 ? objects.find(object => object.id === selected[0])!.rotation : 0))); return }
    if (selected.length === 1) {
      const object = objects.find(object => object.id === selected[0])!
      const next = resizeObject(object, field === 'width' ? value : object.width, field === 'height' ? value : object.height)
      updateObjects(objects.map(object => object.id === next.id ? next : object)); return
    }
    const next = { ...bounds, [field]: value, x: bounds.x - (field === 'width' ? (value - bounds.width) / 2 : 0), y: bounds.y - (field === 'height' ? (value - bounds.height) / 2 : 0) }
    updateObjects(resizeSelection(objects, selected, bounds, next))
  }
  function layer(action: LayerAction) { updateObjects(arrangeLayers(reorderObjects(docRef.current.objects, selected, action), drawingLayers(docRef.current))) }
  function remove() { updateObjects(docRef.current.objects.filter(object => !selected.includes(object.id))); setSelected([]) }
  function group(ungroup = false) {
    const id = drawingId(), top = docRef.current.objects.filter(object => selected.includes(object.id)).at(-1)
    if (!top) return
    // A group moves as one block, so its members share the topmost member's layer.
    updateObjects(arrangeLayers(docRef.current.objects.map(object => !selected.includes(object.id) ? object
      : ungroup ? { ...object, groupId: undefined } : { ...object, groupId: id, layerId: objectLayerId(top) }), drawingLayers(docRef.current)))
  }
  function undo(redo = false) {
    if (liveEditBase.current) return
    const cancelled = settleGesture(false)
    const h = penHistory.current
    if (tool === 'path' && (penRef.current || h.cursor < h.states.length - 1)) {
      if (redo ? h.cursor < h.states.length - 1 : h.cursor > 0) h.cursor += redo ? 1 : -1
      penRef.current = h.states[h.cursor]; setPen(penRef.current)
      return
    }
    if (textId) finishText()
    if (!cancelled) preview(redo ? history.current.redo() : history.current.undo())
    setSelected([]); setContext(null)
  }
  /** Without a layer, copies stay on the layer of their source. */
  function duplicate(objects = selectedObjects, layerId?: string) {
    const groups = new Map<string, string>()
    const copies = objects.map(object => {
      if (object.groupId && !groups.has(object.groupId)) groups.set(object.groupId, drawingId())
      return { ...object, id: drawingId(), x: object.x + 20, y: object.y + 20, groupId: object.groupId ? groups.get(object.groupId) : undefined }
    })
    commit(addObjects(docRef.current, copies, layerId)); setSelected(copies.map(object => object.id)); setTool('select')
  }
  function copy(cut = false) {
    copiedObjects = selectedObjects
    if (!copiedObjects.length) return
    void navigator.clipboard?.writeText(JSON.stringify({ type: DRAWING_MIME, document: { ...createDocument(), objects: copiedObjects } })).catch(() => {})
    if (cut) remove()
  }
  function pasteString(value: string): boolean {
    try {
      const parsed = JSON.parse(value)
      if (parsed.type !== DRAWING_MIME) return false
      const drawing = normalizeDocument(parsed.document)
      if (!drawing?.objects.length) return false
      duplicate(drawing.objects, activeLayerId()); return true
    } catch { return false }
  }
  async function paste() {
    try {
      if (navigator.clipboard?.read) {
        const items = await navigator.clipboard.read()
        for (const item of items) {
          const image = item.types.find(type => /^image\/(png|jpeg|webp)$/.test(type))
          if (image) { await insertImages([new File([await item.getType(image)], 'image', { type: image })]); return }
          if (item.types.includes('text/plain') && pasteString(await (await item.getType('text/plain')).text())) return
        }
      } else if (navigator.clipboard?.readText && pasteString(await navigator.clipboard.readText())) return
    } catch { /* The in-app clipboard remains available when OS clipboard access is unavailable. */ }
    if (copiedObjects.length) duplicate(copiedObjects, activeLayerId())
  }
  async function insertImages(files: File[], at?: Point) {
    if (busy) return
    setError('')
    try {
      const inserted: DrawingObject[] = []
      for (const file of files) {
        if (!/^image\/(png|jpe?g|webp|gif|avif)$/.test(file.type)) continue
        if (file.size > 20 * 1024 * 1024) throw new Error(uiText('이미지는 20MB 이하로 추가해 주세요.'))
        const src = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(file) })
        const image = new Image(); image.src = src; await image.decode()
        if (typeof createImageBitmap === 'function') {
          try { rememberDecodedBitmap(src, await createImageBitmap(image)) } catch { /* ignore */ }
        }
        const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight)), width = image.naturalWidth * scale, height = image.naturalHeight * scale
        const center = at ?? worldAt({ x: size.width / 2, y: size.height / 2 })
        const point = snapped({ x: center.x - width / 2 + inserted.length * 20, y: center.y - height / 2 + inserted.length * 20 })
        inserted.push(createObject('image', { ...point, width, height, src, fill: 'none', stroke: 'none' }))
      }
      if (inserted.length) { commit(insert(docRef.current, ...inserted)); setSelected(inserted.map(object => object.id)); setTool('select') }
    } catch (err) { setError(uiText('이미지를 추가하지 못했습니다.') + ' ' + (err instanceof Error ? err.message : '')) }
  }

  const exporting = useRef(Promise.resolve(true))
  function flush(finalize: boolean) {
    if (finalize) { settleGesture(true); finishText(); if (penRef.current) finishPen() }
    return exporting.current = exporting.current.then(async () => {
      const source = docRef.current
      if (!source.objects.length || sameDocument(source, savedDocRef.current)) return true
      try {
        const textObjects = source.objects.filter(object => object.type === 'text')
        await Promise.all(textObjects.map(object => loadDrawingFont(object.fontFamily ?? 'Arial', object.text)))
        const current = textObjects.length ? { ...source, objects: source.objects.map(measureText) } : source
        const fontCss = textObjects.length ? await embeddedDrawingFontCss(textObjects) : ''
        const blob = await rasterizeDocument(current, { padding: 24, fontCss, scale: 1, resolveImage: getCachedBitmap })
        await onSave(new File([blob], `${name || uiText('그림')}.png`, { type: 'image/png' }))
        savedDocRef.current = source
        return true
      } catch (err) { setError(err instanceof Error ? err.message : uiText('그림을 저장하지 못했습니다. 다시 시도해 주세요.')); return false }
    })
  }
  useEffect(() => {
    if (!embedded || !imageLoaded) return
    let timer = window.setTimeout(function emit() {
      if (gesture.current || liveEditBase.current) timer = window.setTimeout(emit, 300)
      else void flush(false)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [doc, imageLoaded])
  useEffect(() => {
    onHandle?.({ flush: () => flush(true), dismiss })
    return () => onHandle?.(null)
  })

  async function save() {
    if (embedded) { await flush(true); return }
    if (busyRef.current || imageLoading || !imageLoaded) return
    settleGesture(true)
    finishText(); if (penRef.current) finishPen()
    if (!docRef.current.objects.length) return
    busyRef.current = true; setBusy(true); setError('')
    try {
      let current = docRef.current
      const textObjects = current.objects.filter(object => object.type === 'text')
      if (textObjects.length) {
        await Promise.all(textObjects.map(object => loadDrawingFont(object.fontFamily ?? 'Arial', object.text)))
        const measured = { ...current, objects: current.objects.map(measureText) }
        if (measured.objects.some((object, index) => object.width !== current.objects[index].width || object.height !== current.objects[index].height)) commit(measured)
        current = docRef.current
      }
      const svgName = name.trim() || uiText('그림')
      let cached = savedExport.current
      if (!cached || !sameDocument(cached.doc, current) || cached.svgName !== svgName) {
        const fontCss = textObjects.length ? await embeddedDrawingFontCss(current.objects.filter(object => object.type === 'text')) : ''
        const blob = await rasterizeDocument(current, { padding: 24, fontCss, scale: 2, resolveImage: getCachedBitmap })
        let filename = `${svgName}.png`
        if (destination === 'agent') {
          const svg = serializeSvg(current, { padding: 24, fontCss })
          const scope = projectRoot.current ?? (await (scopePromise.current ?? getDrawingScope(requestedRoot))).projectRoot
          const record = await saveDrawing(svg, svgName, scope)
          setRecords(records => [record, ...records]); savedDocRef.current = current
          filename = `${record.id}.png`
        }
        cached = { doc: current, svgName, png: new File([blob], filename, { type: 'image/png' }) }
        savedExport.current = cached
      }
      await onSave(cached.png)
      savedDocRef.current = current
      onClose()
    } catch (err) { setError(err instanceof Error ? err.message : uiText('그림을 저장하지 못했습니다. 다시 시도해 주세요.')) }
    finally { busyRef.current = false; setBusy(false) }
  }
  async function reopen(record: DrawingSummary) {
    if (busy) return
    settleGesture(true); finishText()
    busyRef.current = true; setBusy(true); setError('')
    try {
      const stored = await loadDrawing(record.id, projectRoot.current ?? undefined), restored = parseSvgDocument(stored.svg)
      if (!restored) throw new Error(uiText('이 그림의 편집 데이터를 읽을 수 없습니다.'))
      commit(restored); savedDocRef.current = docRef.current; setName(record.name); setSelected([]); setPanel(null); setPen(null); fit(restored.objects)
      for (const object of restored.objects.filter(object => object.type === 'text')) void loadDrawingFont(object.fontFamily ?? 'Arial', object.text).catch(() => {})
    } catch (err) { setError(err instanceof Error ? err.message : uiText('그림을 불러오지 못했습니다.')) }
    finally { busyRef.current = false; setBusy(false) }
  }
  async function font(family: string) {
    patch({ fontFamily: family }); setError('')
    try { await loadDrawingFont(family, selectedObjects.map(object => object.text ?? '').join('')); for (const object of docRef.current.objects.filter(object => selected.includes(object.id) && object.type === 'text')) await refreshTextFont(object) }
    catch (err) { setError(err instanceof Error ? err.message : uiText('글꼴을 불러오지 못했습니다.')) }
  }
  function keyboard(event: ReactKeyboardEvent) {
    if (busy) return
    const editing = editable(event.target)
    if (event.nativeEvent.isComposing && editing) return
    const mod = event.ctrlKey || event.metaKey
    const key = shortcutKey(event)
    if (mod && key === 's') { event.preventDefault(); void save(); return }
    if (editing || (event.target as Element).closest('[role="menu"],[role="listbox"]')) return
    if (mod) {
      if (key === 'v') return
      if (!['a', 'c', 'x', 'd', 'z', 'y', 'g', '[', ']', 's', '0'].includes(key)) return
      event.preventDefault()
      if (key === 'a') setSelected(shownObjects.map(object => object.id))
      if (key === 'c' || key === 'x') copy(key === 'x')
      if (key === 'd') duplicate()
      if (key === 'z' || key === 'y') undo(key === 'y' || event.shiftKey)
      if (key === 'g') group(event.shiftKey)
      if (key === '[' || key === ']') layer(key === '[' ? event.shiftKey ? 'back' : 'backward' : event.shiftKey ? 'front' : 'forward')
      if (key === '0') commitView({ zoom: 1, x: size.width / 2, y: size.height / 2 })
      return
    }
    if (event.altKey) return
    if (paint && /^[0-9]$/.test(key)) { event.preventDefault(); if (key === '9') setPaintCustom(true); else changePaint(key === '0' ? 'none' : ['#1f2937', '#ffffff', '#ef4444', '#f59e0b', '#22c55e', '#06b6d4', '#3b82f6', '#a855f7'][Number(key) - 1]); return }
    if (TOOL_KEYS[key]) { event.preventDefault(); chooseTool(TOOL_KEYS[key]); return }
    if (key === ' ') { event.preventDefault(); space.current = true; setPanning(true); return }
    if (key === 'enter' && pen) { event.preventDefault(); finishPen(); return }
    if (key === 'delete' || key === 'backspace') { event.preventDefault(); remove(); return }
    if (key.startsWith('arrow') && selected.length) {
      event.preventDefault(); const amount = event.shiftKey ? 10 : 1
      updateObjects(translateSelection(doc.objects, selected, { x: key === 'arrowleft' ? -amount : key === 'arrowright' ? amount : 0, y: key === 'arrowup' ? -amount : key === 'arrowdown' ? amount : 0 })); return
    }
    if (key === '=' || key === '+' || key === '-') { event.preventDefault(); zoomAt(viewRef.current.zoom * (key === '-' ? 1 / 1.2 : 1.2)); return }
    if (key === '0') { event.preventDefault(); commitView({ ...viewRef.current, x: size.width / 2, y: size.height / 2 }); return }
    if (key === '1') { event.preventDefault(); fit(); return }
    if (key === '2' && selected.length) { event.preventDefault(); fit(selectedObjects); return }
    if (key === "'") { event.preventDefault(); commit({ ...doc, grid: { ...doc.grid, ...(event.shiftKey ? { snap: !doc.grid.snap } : { visible: !doc.grid.visible }) } }); return }
    if (key === 'f' || key === 'x') { event.preventDefault(); setPaint(key === 'f' ? 'fill' : 'stroke'); setPaintCustom(false); return }
    if (key === '?') { event.preventDefault(); setPanel(panel === 'shortcuts' ? null : 'shortcuts') }
  }
  function iconButton(label: string, icon: ReactNode, action: () => void, options: { shortcut?: string; active?: boolean; disabled?: boolean } = {}) {
    return <button type="button" className="drawing-icon" aria-label={label} data-tip={label + (options.shortcut ? ` · ${options.shortcut}` : '')} aria-pressed={options.active} disabled={busy || options.disabled} onClick={action}>{icon}</button>
  }
  const single = selectedObjects.length === 1 ? selectedObjects[0] : undefined
  const box = single ? { x: single.x, y: single.y, width: single.width, height: single.height } : bounds
  const rotation = single?.rotation ?? 0
  const worldTransform = worldTransformOf(view)
  const gridStepPx = gridPixelStep(doc.grid.size, view.zoom)
  const selectionTransform = box ? `translate(${box.x} ${box.y}) rotate(${rotation} ${box.width / 2} ${box.height / 2})` : ''
  const activeStrokeWidth = single?.strokeWidth ?? defaults.strokeWidth
  const showStrokeWidth = tool === 'freehand' || tool === 'path' || tool === 'line' || tool === 'rect' || tool === 'ellipse' || selectedObjects.some(object => object.type !== 'text' && object.type !== 'image')
  const canvasRect = doc.canvas ? canvasBounds(doc.canvas) : null
  const [loadedPreview, setLoadedPreview] = useState<string | null>(null)
  // Keep the editable layers live until the matching raster has decoded.
  const previewUrl = compressedPreview && sameDocument(doc, savedDocRef.current) ? compressedPreview : null
  const previewReady = !!previewUrl && loadedPreview === previewUrl
  const canResizeCanvas = !!canvasRect && !panning && tool !== 'hand' && !textId && !pen
  const activeCanvasHandle = canvasResizing ?? (canResizeCanvas ? canvasHover : null)
  const edgeOuter = 8 / view.zoom, edgeInner = tool === 'select' ? 4 / view.zoom : 0, edgeThickness = edgeOuter + edgeInner
  const cornerOuter = 10 / view.zoom, cornerInner = tool === 'select' ? 6 / view.zoom : 0, cornerSize = cornerOuter + cornerInner
  const canvasHandles: Array<{ handle: ResizeHandle; x: number; y: number; width: number; height: number }> = canvasRect ? [
    { handle: 'n', x: canvasRect.x + cornerInner, y: canvasRect.y - edgeOuter, width: Math.max(0, canvasRect.width - cornerInner * 2), height: edgeThickness },
    { handle: 's', x: canvasRect.x + cornerInner, y: canvasRect.y + canvasRect.height - edgeInner, width: Math.max(0, canvasRect.width - cornerInner * 2), height: edgeThickness },
    { handle: 'w', x: canvasRect.x - edgeOuter, y: canvasRect.y + cornerInner, width: edgeThickness, height: Math.max(0, canvasRect.height - cornerInner * 2) },
    { handle: 'e', x: canvasRect.x + canvasRect.width - edgeInner, y: canvasRect.y + cornerInner, width: edgeThickness, height: Math.max(0, canvasRect.height - cornerInner * 2) },
    { handle: 'nw', x: canvasRect.x - cornerOuter, y: canvasRect.y - cornerOuter, width: cornerSize, height: cornerSize },
    { handle: 'ne', x: canvasRect.x + canvasRect.width - cornerInner, y: canvasRect.y - cornerOuter, width: cornerSize, height: cornerSize },
    { handle: 'se', x: canvasRect.x + canvasRect.width - cornerInner, y: canvasRect.y + canvasRect.height - cornerInner, width: cornerSize, height: cornerSize },
    { handle: 'sw', x: canvasRect.x - cornerOuter, y: canvasRect.y + canvasRect.height - cornerInner, width: cornerSize, height: cornerSize },
  ] : []
  const canvasSizeTip = canvasResizing && canvasRect ? (() => {
    const ax = canvasResizing.includes('w') ? canvasRect.x : canvasResizing.includes('e') ? canvasRect.x + canvasRect.width : canvasRect.x + canvasRect.width / 2
    const ay = canvasResizing.includes('n') ? canvasRect.y : canvasResizing.includes('s') ? canvasRect.y + canvasRect.height : canvasRect.y + canvasRect.height / 2
    const ox = canvasResizing.includes('w') ? -52 : canvasResizing.includes('e') ? 14 : -42
    const oy = canvasResizing.includes('n') ? -34 : canvasResizing.includes('s') ? 14 : -13
    const left = Math.max(12, Math.min(Math.max(12, size.width - 108), ax * view.zoom + view.x + ox))
    const top = Math.max(58, Math.min(Math.max(58, size.height - 68), ay * view.zoom + view.y + oy))
    return { left, top }
  })() : null

  const paintControls = <>
    <PaintButtons fill={single?.fill ?? defaults.fill} stroke={single?.stroke ?? defaults.stroke} active={paint} onActive={target => { setPaint(paint === target ? null : target); setPaintCustom(false) }} />
    {paint && !context && <DrawingPaintPopover key={`${paint}-${paintCustom}`} target={paint} value={single?.[paint] ?? defaults[paint]} onChange={changePaint} onClose={() => setPaint(null)} custom={paintCustom} />}
  </>
  const viewControls = <>
    <div className="drawing-bottom-left">{iconButton(uiText('실행 취소'), <Undo />, () => undo(), { shortcut: '⌘/Ctrl Z', disabled: !(tool === 'path' && penHistory.current.cursor > 0) && !history.current.canUndo })}{iconButton(uiText('다시 실행'), <Redo />, () => undo(true), { shortcut: '⌘/Ctrl ⇧ Z', disabled: !(tool === 'path' && penHistory.current.cursor < penHistory.current.states.length - 1) && !history.current.canRedo })}</div>
    <div className="drawing-bottom-right">
      {iconButton(uiText('스냅 설정'), <Magnet />, () => setPanel(panel === 'grid' ? null : 'grid'), { active: panel === 'grid' })}
      {iconButton(uiText('원점으로'), <OnePointCircle />, () => commitView({ ...viewRef.current, x: size.width / 2, y: size.height / 2 }), { shortcut: '0' })}
      {iconButton(uiText('모두 보기'), <Maximize />, () => fit(), { shortcut: '1' })}
      <span className="drawing-toolbar-separator" />
      {iconButton(uiText('축소'), <Minus />, () => zoomAt(viewRef.current.zoom / 1.2), { shortcut: '−' })}
      <button ref={zoomButtonRef} type="button" className="drawing-zoom" aria-label={uiText('확대 비율 초기화')} onClick={() => zoomAt(1)}>{Math.round(view.zoom * 100)}%</button>
      {iconButton(uiText('확대'), <Plus />, () => zoomAt(viewRef.current.zoom * 1.2), { shortcut: '+' })}
      {iconButton(uiText('단축키'), <HelpCircle />, () => setPanel(panel === 'shortcuts' ? null : 'shortcuts'), { shortcut: '?' })}
      {iconButton(uiText('레이어'), <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinejoin="round" strokeLinecap="round"><path d="M12 4L20 8.5L12 13L4 8.5Z" /><path d="M4 12.25L12 16.75L20 12.25" /><path d="M4 16L12 20.5L20 16" /></svg>, () => setLayersOpen(!layersOpen), { active: layersOpen })}
    </div>
  </>
  const toolbar = <div className="drawing-toolbar" role="toolbar" aria-label={uiText('그리기 도구')} inert={busy || imageLoading || !imageLoaded}>
    <div className="drawing-tool-list">
      {iconButton(uiText('선택'), <CursorPointer />, () => chooseTool('select'), { shortcut: 'V', active: tool === 'select' })}
      {iconButton(uiText('이동'), <DragHandGesture />, () => chooseTool('hand'), { shortcut: 'H / Space', active: tool === 'hand' })}
      <span className="drawing-toolbar-separator" />
      {iconButton(uiText('직사각형'), <Square />, () => chooseTool('rect'), { shortcut: 'R', active: tool === 'rect' })}
      {iconButton(uiText('타원'), <Circle />, () => chooseTool('ellipse'), { shortcut: 'O', active: tool === 'ellipse' })}
      {iconButton(uiText('직선'), <svg viewBox="0 0 24 24"><path d="M5 19L19 5" /></svg>, () => chooseTool('line'), { shortcut: 'L', active: tool === 'line' })}
      {iconButton(uiText('펜'), <EditPencil />, () => chooseTool('freehand'), { shortcut: 'B', active: tool === 'freehand' })}
      {iconButton(uiText('곡선 펜'), <DesignNib />, () => chooseTool('path'), { shortcut: 'P', active: tool === 'path' })}
      {iconButton(uiText('텍스트'), <Text />, () => chooseTool('text'), { shortcut: 'T', active: tool === 'text' })}
    </div>
    {embedded
      ? <div className="drawing-view-controls">{viewControls}</div>
      : <><span className="drawing-toolbar-separator" />{paintControls}</>}
  </div>
  const Layer = embedded ? 'div' : HoverTipLayer
  const editor = <LiveEditContext value={liveEdit}><Layer className={embedded ? 'drawing-editor drawing-embedded' : 'drawing-editor'}>
      <div className="drawing-editor-content" onKeyDown={keyboard} onPaste={event => {
        if (editable(event.target) || busy) return
        const files = [...event.clipboardData.files].filter(file => file.type.startsWith('image/'))
        if (files.length) { event.preventDefault(); void insertImages(files) }
        else if (pasteString(event.clipboardData.getData('text/plain'))) event.preventDefault()
        else if (copiedObjects.length && !event.clipboardData.getData('text/plain')) { event.preventDefault(); duplicate(copiedObjects, activeLayerId()) }
      }}>
        {!embedded && <header className="drawing-header">
          <div className="drawing-heading"><DesignNib aria-hidden="true" /><h2 id={titleId}>{uiText('그림판')}</h2></div>
          <input className="drawing-name" aria-label={uiText('그림 이름')} placeholder={uiText('제목 없는 그림')} value={name} onChange={event => setName(event.target.value)} maxLength={120} disabled={busy} />
          <div className="drawing-header-actions">
            {canvasRect && <span className="drawing-dimensions" aria-hidden="true">{Math.round(canvasRect.width)} × {Math.round(canvasRect.height)}</span>}
            {destination === 'agent' && iconButton(uiText('그림 기록'), <ClockRotateRight />, () => setPanel(panel === 'history' ? null : 'history'), { active: panel === 'history' })}
            <button type="button" className="drawing-save" disabled={busy || imageLoading || !imageLoaded || !doc.objects.length && !pen} onClick={() => void save()}>
              {busy && <LoadingIndicator size={13} variant="spinner" />}
              <span>{uiText(busy ? '저장 중…' : '저장')}</span>
            </button>
            {iconButton(uiText('닫기'), <Xmark />, requestClose)}
          </div>
        </header>}
        {error && !(!imageLoading && !imageLoaded) && <div className="drawing-error" role="alert"><span>{error}</span><button type="button" aria-label={uiText('오류 닫기')} onClick={() => setError('')}><Xmark /></button></div>}
        {embedded && toolbar}
        <div ref={stageRef} className="drawing-stage" inert={busy || imageLoading || !imageLoaded} data-tool={tool} data-panning={panning || undefined} data-canvas-resize={canvasResizing || undefined} onDragOver={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy' } }} onDrop={event => { event.preventDefault(); void insertImages([...event.dataTransfer.files], worldAt(pointOf(event, true))) }}>
          {doc.grid.visible && <div ref={gridLayerRef} className="drawing-grid-layer" aria-hidden="true" style={{ backgroundSize: `${gridStepPx}px ${gridStepPx}px`, backgroundPosition: `${view.x}px ${view.y}px` }} />}
          <svg ref={svgRef} data-drawing-canvas tabIndex={0} aria-label={uiText('그림 캔버스')} role="application" onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={event => pointerUp(event)} onPointerCancel={event => pointerUp(event, true)}
            onDoubleClick={event => {
              if (penRef.current) { finishPen(); return }
              const object = hit(worldAt(pointOf(event, true)))
              if (object?.type === 'text') startText(object)
            }} onContextMenu={event => {
              event.preventDefault()
              if (busy) return
              finishText()
              const object = hit(worldAt(pointOf(event, true)))
              if (object && !selected.includes(object.id)) setSelected(expandSelection(doc.objects, [object.id]))
              if (!object) setSelected([])
              setContext({ x: event.clientX, y: event.clientY }); setPaint(null)
            }} onKeyDown={event => {
              if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') {
                event.preventDefault()
                const rect = event.currentTarget.getBoundingClientRect()
                setContext({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
              }
            }}>
            {canvasRect && <defs><clipPath id={clipId}><rect x={canvasRect.x} y={canvasRect.y} width={canvasRect.width} height={canvasRect.height} /></clipPath></defs>}
            <g ref={objectsGroupRef} transform={worldTransform} clipPath={canvasRect ? `url(#${clipId})` : undefined}>
              <g opacity={previewReady ? 0 : 1}>
                <DrawingObjectsLayer objects={shownObjects} />
              </g>
              {canvasRect && previewUrl && <image key={previewUrl} data-compressed-preview
                {...canvasRect} href={previewUrl} preserveAspectRatio="none" pointerEvents="none"
                opacity={previewReady ? 1 : 0} onLoad={() => setLoadedPreview(previewUrl)} />}
            </g>
            <g ref={liveStrokeGroupRef} transform={worldTransform} clipPath={canvasRect ? `url(#${clipId})` : undefined}>
              {liveStroke && <g data-drawing-object={liveStroke.id}><path ref={liveStrokePathRef} d={liveStroke.d} fill="none" stroke={liveStroke.stroke} strokeWidth={liveStroke.strokeWidth} strokeLinecap="round" strokeLinejoin="round" /></g>}
            </g>
            <g ref={overlayGroupRef} transform={worldTransform}>
              {canvasRect && <>
                <path className="drawing-canvas-outside" fillRule="evenodd" pointerEvents="none" d={`M${canvasRect.x - OUTSIDE_MARGIN} ${canvasRect.y - OUTSIDE_MARGIN}h${canvasRect.width + 2 * OUTSIDE_MARGIN}v${canvasRect.height + 2 * OUTSIDE_MARGIN}h${-canvasRect.width - 2 * OUTSIDE_MARGIN}ZM${canvasRect.x} ${canvasRect.y}h${canvasRect.width}v${canvasRect.height}h${-canvasRect.width}Z`} />
                <rect data-canvas-bounds x={canvasRect.x} y={canvasRect.y} width={canvasRect.width} height={canvasRect.height} fill="transparent" stroke="none" pointerEvents="none" />
                <rect className="drawing-canvas-frame" data-active={canvasResizing ? 'true' : undefined} x={canvasRect.x} y={canvasRect.y} width={canvasRect.width} height={canvasRect.height} fill="none" strokeWidth={(canvasResizing ? 1.5 : 1) / view.zoom} pointerEvents="none" />
                {canResizeCanvas && <g className="drawing-canvas-handles">
                  {canvasHandles.map(item => (
                    <rect
                      key={item.handle}
                      data-canvas-resize={item.handle}
                      x={item.x}
                      y={item.y}
                      width={item.width}
                      height={item.height}
                      fill="transparent"
                      onPointerEnter={() => setCanvasHover(item.handle)}
                      onPointerLeave={() => setCanvasHover(current => current === item.handle ? null : current)}
                    />
                  ))}
                  {activeCanvasHandle && <>
                    {activeCanvasHandle.includes('n') && <line x1={canvasRect.x} y1={canvasRect.y} x2={canvasRect.x + canvasRect.width} y2={canvasRect.y} stroke="var(--color-accent)" strokeWidth={2 / view.zoom} pointerEvents="none" />}
                    {activeCanvasHandle.includes('s') && <line x1={canvasRect.x} y1={canvasRect.y + canvasRect.height} x2={canvasRect.x + canvasRect.width} y2={canvasRect.y + canvasRect.height} stroke="var(--color-accent)" strokeWidth={2 / view.zoom} pointerEvents="none" />}
                    {activeCanvasHandle.includes('w') && <line x1={canvasRect.x} y1={canvasRect.y} x2={canvasRect.x} y2={canvasRect.y + canvasRect.height} stroke="var(--color-accent)" strokeWidth={2 / view.zoom} pointerEvents="none" />}
                    {activeCanvasHandle.includes('e') && <line x1={canvasRect.x + canvasRect.width} y1={canvasRect.y} x2={canvasRect.x + canvasRect.width} y2={canvasRect.y + canvasRect.height} stroke="var(--color-accent)" strokeWidth={2 / view.zoom} pointerEvents="none" />}
                    {(activeCanvasHandle === 'n' || activeCanvasHandle === 's') && (() => {
                      const pillW = Math.min(canvasRect.width * 0.5, 28 / view.zoom), pillH = 4 / view.zoom
                      const py = activeCanvasHandle === 'n' ? canvasRect.y : canvasRect.y + canvasRect.height
                      return <rect x={canvasRect.x + (canvasRect.width - pillW) / 2} y={py - pillH / 2} width={pillW} height={pillH} rx={pillH / 2} fill="var(--color-accent)" pointerEvents="none" />
                    })()}
                    {(activeCanvasHandle === 'w' || activeCanvasHandle === 'e') && (() => {
                      const pillH = Math.min(canvasRect.height * 0.5, 28 / view.zoom), pillW = 4 / view.zoom
                      const px = activeCanvasHandle === 'w' ? canvasRect.x : canvasRect.x + canvasRect.width
                      return <rect x={px - pillW / 2} y={canvasRect.y + (canvasRect.height - pillH) / 2} width={pillW} height={pillH} rx={pillW / 2} fill="var(--color-accent)" pointerEvents="none" />
                    })()}
                    {activeCanvasHandle.length === 2 && (() => {
                      const cx = activeCanvasHandle.includes('w') ? canvasRect.x : canvasRect.x + canvasRect.width
                      const cy = activeCanvasHandle.includes('n') ? canvasRect.y : canvasRect.y + canvasRect.height
                      const s = 8 / view.zoom
                      return <rect x={cx - s / 2} y={cy - s / 2} width={s} height={s} rx={1.5 / view.zoom} fill="var(--color-surface)" stroke="var(--color-accent)" strokeWidth={1.75 / view.zoom} pointerEvents="none" />
                    })()}
                  </>}
                </g>}
              </>}
              {pen && <><DrawingObjectView object={pen} />{pen.points?.map((point, index) => <g key={index}>
                {point.in && <path d={`M${point.in.x} ${point.in.y} L${point.x} ${point.y} L${point.out!.x} ${point.out!.y}`} fill="none" stroke="var(--color-accent)" strokeWidth={1 / view.zoom} />}
                <circle cx={point.x} cy={point.y} r={4 / view.zoom} fill="var(--color-surface)" stroke="var(--color-accent)" strokeWidth={1.5 / view.zoom} />
                {point.out && <circle cx={point.out.x} cy={point.out.y} r={2.5 / view.zoom} fill="var(--color-accent)" />}
              </g>)}</>}
              {guides.map((guide, index) => <line key={index} data-snap-guide x1={guide.axis === 'x' ? guide.value : guide.from - 12 / view.zoom} x2={guide.axis === 'x' ? guide.value : guide.to + 12 / view.zoom} y1={guide.axis === 'y' ? guide.value : guide.from - 12 / view.zoom} y2={guide.axis === 'y' ? guide.value : guide.to + 12 / view.zoom} stroke="var(--color-accent)" strokeWidth={1 / view.zoom} strokeDasharray={`${4 / view.zoom} ${3 / view.zoom}`} pointerEvents="none" />)}
              {marquee && <rect {...marquee} fill="color-mix(in srgb, var(--color-accent) 12%, transparent)" stroke="var(--color-accent)" strokeWidth={1 / view.zoom} />}
              {box && !textId && <g transform={selectionTransform} className="drawing-selection">
                <rect width={Math.max(1, box.width)} height={Math.max(1, box.height)} fill="none" stroke="var(--color-accent)" strokeWidth={1.25 / view.zoom} pointerEvents="none" />
                <line x1={box.width / 2} x2={box.width / 2} y1={0} y2={-27 / view.zoom} stroke="var(--color-accent)" strokeWidth={1 / view.zoom} pointerEvents="none" />
                <g data-rotate-handle transform={`translate(${box.width / 2} ${-33 / view.zoom}) scale(${1 / view.zoom})`} role="button" aria-label={uiText('회전')}>
                  <circle r={17} fill="transparent" />
                  <circle className="drawing-rotate-disc" r={12.5} />
                  <path d="M5 -2a5.5 5.5 0 1 0 0 4.5M5 -6v4H1" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
                </g>
                {HANDLES.map((handle, index) => <rect key={handle} data-resize-handle={handle} x={box.width * HANDLE_POSITIONS[index].x - 4 / view.zoom} y={box.height * HANDLE_POSITIONS[index].y - 4 / view.zoom} width={8 / view.zoom} height={8 / view.zoom} rx={1.5 / view.zoom} fill="var(--color-surface)" stroke="var(--color-accent)" strokeWidth={1.25 / view.zoom} />)}
              </g>}
            </g>
            <g ref={originGroupRef} className="drawing-origin" transform={`translate(${view.x} ${view.y})`} pointerEvents="none"><path d="M-12 0H12M0-12V12" /><circle r={3} /><text x={8} y={-8}>0, 0</text></g>
          </svg>
          {canvasSizeTip && canvasRect && <div className="drawing-canvas-size-tip" style={{ left: canvasSizeTip.left, top: canvasSizeTip.top }} aria-hidden="true">{Math.round(canvasRect.width)} × {Math.round(canvasRect.height)}</div>}
          {activeText && <div className="drawing-text-frame" style={{ left: activeText.x * view.zoom + view.x, top: activeText.y * view.zoom + view.y, width: activeText.width * view.zoom, height: activeText.height * view.zoom, transform: `rotate(${activeText.rotation}deg)` }}><textarea className="drawing-text-editor" aria-label={uiText('그림 텍스트')} autoFocus value={activeText.text ?? ''} spellCheck={false}
            style={{ left: 0, top: 0, width: Math.max(180, activeText.width / (activeText.textScaleX ?? 1) * view.zoom), minHeight: Math.max(40, activeText.height / (activeText.textScaleY ?? 1) * view.zoom), fontFamily: activeText.fontFamily, fontSize: (activeText.fontSize ?? 24) * view.zoom, fontWeight: activeText.fontWeight, color: activeText.fill === 'none' ? '#1f2937' : activeText.fill, transform: `scale(${activeText.textScaleX ?? 1}, ${activeText.textScaleY ?? 1})`, transformOrigin: '0 0' }}
            onChange={event => {
              const text = event.target.value
              preview({ ...docRef.current, objects: docRef.current.objects.map(object => object.id === textId ? measureText({ ...object, text }) : object) })
            }} onBlur={finishText} onKeyDown={event => { event.stopPropagation(); if ((event.ctrlKey || event.metaKey) && shortcutKey(event) === 's') { event.preventDefault(); void save() } else if (event.key === 'Escape' || (event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); finishText() } }} /></div>}
          {!embedded && toolbar}
          {(embedded ? panel === 'tool' : showStrokeWidth) && <div className="drawing-stroke-width">
            {embedded && paintControls}
            {showStrokeWidth && <>
              <div className="drawing-stroke-presets" role="group" aria-label={uiText('선 두께')}>
                {STROKE_PRESETS.map(preset => (
                  <button
                    key={preset}
                    type="button"
                    className="drawing-stroke-preset"
                    aria-label={`${preset}px`}
                    aria-pressed={activeStrokeWidth === preset}
                    data-tip={`${preset}px`}
                    onClick={() => changeStrokeWidth(preset)}
                  >
                    <span style={{ width: Math.min(13, Math.max(3, Math.round(preset * 0.75 + 2))), height: Math.min(13, Math.max(3, Math.round(preset * 0.75 + 2))) }} />
                  </button>
                ))}
              </div>
              <span className="drawing-toolbar-separator" />
              <NumberField label={uiText('선 두께')} value={activeStrokeWidth} min={.5} max={100} suffix="px" onChange={changeStrokeWidth} />
            </>}
          </div>}
          {!embedded && viewControls}
          {layersOpen && <DrawingLayers document={doc} activeId={activeLayerId()} selected={selected} onActivate={setActiveLayer} onEdit={editLayers} onClose={() => setLayersOpen(false)} />}
          {panel && panel !== 'tool' && <DrawingPanel onClose={() => setPanel(null)} type={panel}>
            <div className="drawing-panel-heading"><strong>{uiText(panel === 'grid' ? '스냅 설정' : panel === 'history' ? '그림 기록' : '단축키')}</strong><button type="button" className="drawing-icon" aria-label={uiText('닫기')} onClick={() => setPanel(null)}><Xmark /></button></div>
            {panel === 'grid' && <div className="drawing-grid-settings">
              <label><ViewGrid aria-hidden="true" /><input type="checkbox" checked={doc.grid.visible} onChange={event => commit({ ...doc, grid: { ...doc.grid, visible: event.target.checked } })} />{uiText('격자 표시')}</label>
              <label><input type="checkbox" checked={doc.grid.snap} onChange={event => commit({ ...doc, grid: { ...doc.grid, snap: event.target.checked } })} />{uiText('격자에 맞추기')}</label>
              <NumberField label={uiText('격자 간격')} value={doc.grid.size} min={2} max={1000} suffix="px" onChange={size => commit({ ...doc, grid: { ...doc.grid, size } })} />
              <label><input type="checkbox" checked={doc.grid.objectSnap ?? false} onChange={event => commit({ ...doc, grid: { ...doc.grid, objectSnap: event.target.checked } })} />{uiText('개체에 맞추기')}</label>
              <NumberField label={uiText('개체 스냅 거리')} value={doc.grid.snapTolerance ?? 6} min={1} max={24} suffix="px" onChange={snapTolerance => commit({ ...doc, grid: { ...doc.grid, snapTolerance } })} />
            </div>}
            {panel === 'history' && <div className="drawing-history-list">{recordsLoading ? <p role="status">{uiText('불러오는 중…')}</p> : records.length ? records.map(record => <button key={record.id} type="button" onClick={() => void reopen(record)} disabled={busy}><span>{record.name}</span><time>{new Date(record.createdAt).toLocaleString()}</time></button>) : <p>{uiText('저장한 그림이 없습니다.')}</p>}</div>}
            {panel === 'shortcuts' && <dl className="drawing-shortcuts">{[
              [uiText('선택 / 이동'), 'V / H · Space'], [uiText('직사각형 / 타원 / 직선'), 'R / O / L'], [uiText('펜'), 'B'], [uiText('텍스트 / 곡선 펜'), 'T / P'], [uiText('곡선 점 / 방향 조절'), uiText('클릭 / 드래그')], [uiText('곡선 완성'), 'Enter · ' + uiText('더블 클릭')], [uiText('다중 선택'), 'Shift + ' + uiText('클릭')], [uiText('비율 유지 / 15° 회전'), 'Shift + ' + uiText('드래그')], [uiText('스냅 일시 해제'), 'Alt'], [uiText('복사 / 잘라내기 / 붙여넣기'), '⌘/Ctrl C / X / V'], [uiText('복제 / 삭제'), '⌘/Ctrl D · Delete'], [uiText('그룹 / 그룹 해제'), '⌘/Ctrl G / ⇧ G'], [uiText('뒤로 / 앞으로'), '⌘/Ctrl [ / ]'], [uiText('맨 뒤로 / 맨 앞으로'), '⌘/Ctrl ⇧ [ / ]'], [uiText('실행 취소 / 다시 실행'), '⌘/Ctrl Z / ⇧ Z'], [uiText('채우기 / 선 팔레트'), 'F / X'], [uiText('색상 / 투명 / 사용자 색상'), '1–8 / 0 / 9'], [uiText('격자 표시 / 스냅'), "' / ⇧ '"], [uiText('원점 / 모두 보기 / 선택 보기'), '0 / 1 / 2'], [uiText('확대 / 축소'), '⌘/Ctrl + ' + uiText('휠') + ' · + / −'], [uiText('이동'), uiText('휠') + ' · Space + ' + uiText('드래그')], [uiText('숫자 조절 / 10배'), uiText('드래그') + ' / Shift + ' + uiText('드래그')], [uiText('저장'), '⌘/Ctrl S'],
            ].map(([label, shortcut]) => <div key={label}><dt>{label}</dt><dd>{shortcut}</dd></div>)}</dl>}
          </DrawingPanel>}
          {pen && <button type="button" className="drawing-pen-done" onClick={() => finishPen()}>{uiText('곡선 완성')}</button>}
        </div>
        {imageLoading && <div role="status" className="drawing-stage-overlay"><div className="drawing-stage-status"><LoadingIndicator size={16} variant="spinner" /><span>{uiText('불러오는 중…')}</span></div></div>}
        {initialImage && !imageLoading && !imageLoaded && <div role="alert" className="drawing-stage-overlay"><div className="drawing-stage-retry"><p>{error || uiText('이미지를 추가하지 못했습니다.')}</p><button type="button" className="drawing-retry-btn" onClick={() => setLoadAttempt(value => value + 1)}><Refresh aria-hidden="true" /><span>{uiText('다시 시도')}</span></button></div></div>}
        {context && <ActionMenu x={context.x} y={context.y} onClose={() => { setContext(null); setPaint(null) }} label={uiText('개체 편집')} trigger={svgRef.current}>
          {!!selectedObjects.length && bounds && <><DrawingInspector objects={selectedObjects} bounds={bounds} onPatch={patch} onGeometry={changeGeometry} onFont={family => void font(family)} paint={paint} setPaint={setPaint} /><ActionMenuSeparator /></>}
          <ActionMenuItem icon={<Copy />} disabled={!selected.length} hint="⌘/Ctrl C" onClick={() => copy()}>{uiText('복사')}</ActionMenuItem>
          <ActionMenuItem icon={<Copy />} hint="⌘/Ctrl V" onClick={() => void paste()}>{uiText('붙여넣기')}</ActionMenuItem>
          <ActionMenuItem icon={<Copy />} disabled={!selected.length} hint="⌘/Ctrl D" onClick={() => duplicate()}>{uiText('복제')}</ActionMenuItem>
          <ActionMenuSeparator />
          <ActionMenuItem icon={<Group />} disabled={selected.length < 2} hint="⌘/Ctrl G" onClick={() => group()}>{uiText('그룹')}</ActionMenuItem>
          <ActionMenuItem icon={<Group />} disabled={!selectedObjects.some(object => object.groupId)} hint="⌘/Ctrl ⇧ G" onClick={() => group(true)}>{uiText('그룹 해제')}</ActionMenuItem>
          <ActionMenuSeparator />
          <ActionMenuItem icon={<ArrowUp />} disabled={!selected.length} hint="⌘/Ctrl ]" onClick={() => layer('forward')}>{uiText('앞으로')}</ActionMenuItem>
          <ActionMenuItem icon={<ArrowDown />} disabled={!selected.length} hint="⌘/Ctrl [" onClick={() => layer('backward')}>{uiText('뒤로')}</ActionMenuItem>
          <ActionMenuItem icon={<ArrowUp />} disabled={!selected.length} onClick={() => layer('front')}>{uiText('맨 앞으로')}</ActionMenuItem>
          <ActionMenuItem icon={<ArrowDown />} disabled={!selected.length} onClick={() => layer('back')}>{uiText('맨 뒤로')}</ActionMenuItem>
          <ActionMenuSeparator />
          <ActionMenuItem icon={<Trash />} danger disabled={!selected.length} hint="Delete" onClick={remove}>{uiText('삭제')}</ActionMenuItem>
        </ActionMenu>}
      </div>
  </Layer></LiveEditContext>
  if (embedded) return editor
  return <DialogFrame labelledBy={titleId} onClose={requestClose} busy={busy} className="drawing-dialog">
    {editor}
    {confirmClose && <ConfirmDialog danger message={uiText('저장하지 않은 그림을 닫을까요?')} cancelLabel={uiText('계속 편집')} confirmLabel={uiText('닫기')} onCancel={() => setConfirmClose(false)} onConfirm={onClose} />}
  </DialogFrame>
}

function DrawingPanel({ children, onClose, type }: { children: ReactNode; onClose: () => void; type: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useOverlayDismiss(onClose, { outside: () => ref.current })
  return <div ref={ref} className={`drawing-panel drawing-panel-${type} mew-overlay-surface bg-surface`} data-drawing-panel>{children}</div>
}
