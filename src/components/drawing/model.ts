export type DrawingObjectType = 'rect' | 'ellipse' | 'line' | 'path' | 'text' | 'image'
export interface Point { x: number; y: number }
export interface DrawingPoint extends Point { in?: Point; out?: Point }
export interface Bounds extends Point { width: number; height: number }
export interface DrawingObject extends Bounds {
  id: string
  type: DrawingObjectType
  rotation: number
  fill: string
  stroke: string
  strokeWidth: number
  groupId?: string
  layerId?: string
  text?: string
  fontFamily?: string
  fontSize?: number
  fontWeight?: number
  textScaleX?: number
  textScaleY?: number
  src?: string
  points?: DrawingPoint[]
  closed?: boolean
}
export interface DrawingGrid { size: number; visible: boolean; snap: boolean; objectSnap?: boolean; snapTolerance?: number }
export interface DrawingCanvas { x?: number; y?: number; width: number; height: number }
/** An empty name shows the localized default. */
export interface DrawingLayer { id: string; name: string; visible: boolean }
/** Layers run bottom to top. `objects` stays in paint order, so every layer is one contiguous run. */
export interface DrawingDocument { version: 1; objects: DrawingObject[]; grid: DrawingGrid; canvas?: DrawingCanvas; layers?: DrawingLayer[] }
export interface DrawingViewport extends Point { zoom: number }
export type Viewport = DrawingViewport
export type SelectionIds = readonly string[] | ReadonlySet<string>
export type LayerAction = 'forward' | 'backward' | 'front' | 'back'

export const DRAWING_PALETTE = ['#1f2937', '#ffffff', '#ef4444', '#f59e0b', '#22c55e', '#06b6d4', '#3b82f6', '#a855f7'] as const
export const DRAWING_MIME = 'application/x-mew-drawing+json'
const BASE_LAYER = 'base'
const DEFAULT_LAYERS: readonly DrawingLayer[] = [{ id: BASE_LAYER, name: '', visible: true }]
export const MAX_LAYERS = 200

function number(value: unknown, fallback: number, min = -10_000_000, max = 10_000_000): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
}

export function drawingId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `drawing-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

export function createObject(type: DrawingObjectType, overrides: Partial<DrawingObject> = {}): DrawingObject {
  return {
    id: drawingId(), type, x: 0, y: 0, width: 120, height: type === 'line' ? 0 : 80,
    rotation: 0, fill: type === 'line' || type === 'path' ? 'none' : type === 'text' ? '#1f2937' : '#dbeafe',
    stroke: type === 'text' || type === 'image' ? 'none' : '#3b82f6', strokeWidth: 2,
    ...(type === 'text' ? { text: '', fontFamily: 'Inter', fontSize: 24, fontWeight: 400, textScaleX: 1, textScaleY: 1 } : {}),
    ...overrides,
  }
}

export function createDocument(): DrawingDocument {
  return { version: 1, objects: [], grid: { size: 20, visible: true, snap: false } }
}

export function canvasBounds(canvas: DrawingCanvas): Bounds {
  return { x: canvas.x ?? -canvas.width / 2, y: canvas.y ?? -canvas.height / 2, width: canvas.width, height: canvas.height }
}

export function cloneObject(object: DrawingObject): DrawingObject {
  return { ...object, ...(object.points ? { points: object.points.map(p => ({ ...p, ...(p.in ? { in: { ...p.in } } : {}), ...(p.out ? { out: { ...p.out } } : {}) })) } : {}) }
}

export function cloneDocument(document: DrawingDocument): DrawingDocument {
  return { version: 1, ...(document.canvas ? { canvas: { ...document.canvas } } : {}), ...(document.layers ? { layers: document.layers.map(layer => ({ ...layer })) } : {}), grid: { ...document.grid }, objects: document.objects.map(cloneObject) }
}

function paint(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || value.length > 100) return fallback
  return /^(?:none|transparent|#[\da-f]{3,8}|[a-z]+|(?:rgba?|hsla?|oklch|oklab)\([\d\s.,%+\-/a-z]+\))$/i.test(value) ? value : fallback
}

const VALIDATED_IMAGES = new Set<string>()
const EMBEDDED_IMAGE_PREFIX = /^data:image\/(?:png|jpe?g|webp|gif|avif);base64,/i
const EMBEDDED_IMAGE_BODY = /^[a-z\d+/=\s]+$/i

/** Embedded raster images keep saved drawings portable and safe to render. */
export function isEmbeddedImage(value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (VALIDATED_IMAGES.has(value)) return true
  const prefix = EMBEDDED_IMAGE_PREFIX.exec(value)
  if (!prefix || prefix[0].length >= value.length) return false
  if (!EMBEDDED_IMAGE_BODY.test(value.slice(prefix[0].length))) return false
  if (VALIDATED_IMAGES.size >= 24) {
    const oldest = VALIDATED_IMAGES.values().next().value
    if (oldest !== undefined) VALIDATED_IMAGES.delete(oldest)
  }
  VALIDATED_IMAGES.add(value)
  return true
}

export function normalizeDocument(value: unknown): DrawingDocument | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  if (raw.version !== 1 || !Array.isArray(raw.objects) || raw.objects.length > 5000) return null
  const layers: DrawingLayer[] = []
  for (const entry of Array.isArray(raw.layers) ? raw.layers.slice(0, MAX_LAYERS) : []) {
    if (!entry || typeof entry !== 'object') continue
    const { id, name, visible } = entry as Record<string, unknown>
    if (typeof id !== 'string' || !id || id.length > 200 || layers.some(layer => layer.id === id)) continue
    layers.push({ id, name: typeof name === 'string' ? name.slice(0, 120) : '', visible: visible !== false })
  }
  const layerIds = new Set(layers.map(layer => layer.id))
  const seen = new Set<string>()
  const objects: DrawingObject[] = []
  for (const entry of raw.objects) {
    if (!entry || typeof entry !== 'object') return null
    const item = entry as Record<string, unknown>
    if (!['rect', 'ellipse', 'line', 'path', 'text', 'image'].includes(String(item.type))) return null
    const id = typeof item.id === 'string' && item.id.length <= 200 && !seen.has(item.id) ? item.id : drawingId()
    seen.add(id)
    const object = createObject(item.type as DrawingObjectType, {
      id, x: number(item.x, 0), y: number(item.y, 0), width: number(item.width, 1, 0, 1_000_000), height: number(item.height, 1, 0, 1_000_000),
      rotation: number(item.rotation, 0) % 360, fill: paint(item.fill, 'none'), stroke: paint(item.stroke, 'none'), strokeWidth: number(item.strokeWidth, 2, 0, 1000),
    })
    if (typeof item.groupId === 'string' && item.groupId.length <= 200) object.groupId = item.groupId
    if (layers.length) {
      const layerId = typeof item.layerId === 'string' ? item.layerId : BASE_LAYER
      object.layerId = layerIds.has(layerId) ? layerId : layers[0].id
    }
    if (object.type === 'text') {
      object.text = typeof item.text === 'string' ? item.text.slice(0, 100_000) : ''
      object.fontFamily = typeof item.fontFamily === 'string' ? item.fontFamily.slice(0, 200) : 'Inter'
      object.fontSize = number(item.fontSize, 24, 1, 2000)
      object.fontWeight = number(item.fontWeight, 400, 100, 900)
      object.textScaleX = number(item.textScaleX, 1, .01, 1000)
      object.textScaleY = number(item.textScaleY, 1, .01, 1000)
    }
    if (object.type === 'image') {
      if (!isEmbeddedImage(item.src)) return null
      object.src = item.src
    }
    if (Array.isArray(item.points)) {
      if (item.points.length > 10_000) return null
      object.points = item.points.map((value): DrawingPoint => {
        const point = value && typeof value === 'object' ? value as Record<string, unknown> : {}
        const result: DrawingPoint = { x: number(point.x, 0), y: number(point.y, 0) }
        for (const key of ['in', 'out'] as const) {
          if (point[key] && typeof point[key] === 'object') {
            const handle = point[key] as Record<string, unknown>
            result[key] = { x: number(handle.x, 0), y: number(handle.y, 0) }
          }
        }
        return result
      })
    }
    if (item.closed === true) object.closed = true
    objects.push(object)
  }
  const grid = raw.grid && typeof raw.grid === 'object' ? raw.grid as Record<string, unknown> : {}
  const canvas = raw.canvas as Record<string, unknown> | undefined
  const normalizedCanvas: DrawingCanvas | undefined = canvas && typeof canvas === 'object' ? {
    ...(canvas.x !== undefined ? { x: number(canvas.x, 0) } : {}),
    ...(canvas.y !== undefined ? { y: number(canvas.y, 0) } : {}),
    width: number(canvas.width, 512, 1, 1_000_000),
    height: number(canvas.height, 384, 1, 1_000_000),
  } : undefined
  return { version: 1, objects: arrangeLayers(objects, layers), ...(layers.length ? { layers } : {}), ...(normalizedCanvas ? { canvas: normalizedCanvas } : {}), grid: {
    size: number(grid.size, 20, 2, 1000), visible: grid.visible !== false, snap: grid.snap === true,
    ...(typeof grid.objectSnap === 'boolean' ? { objectSnap: grid.objectSnap } : {}),
    ...(grid.snapTolerance !== undefined ? { snapTolerance: number(grid.snapTolerance, 6, 1, 24) } : {}),
  } }
}

export function drawingLayers(document: DrawingDocument): readonly DrawingLayer[] {
  return document.layers?.length ? document.layers : DEFAULT_LAYERS
}

export function objectLayerId(object: DrawingObject): string { return object.layerId ?? BASE_LAYER }

/** Restores the layer paint order while keeping the relative order inside each layer. */
export function arrangeLayers(objects: DrawingObject[], layers: readonly DrawingLayer[]): DrawingObject[] {
  if (layers.length < 2) return objects
  const order = new Map(layers.map((layer, index) => [layer.id, index]))
  const indexOf = (object: DrawingObject) => order.get(objectLayerId(object)) ?? 0
  return [...objects].sort((a, b) => indexOf(a) - indexOf(b))
}

/** Adds objects on top of a layer, or of their own layers. A hidden target is revealed so new content is never lost from view. */
export function addObjects(document: DrawingDocument, added: readonly DrawingObject[], layerId?: string): DrawingDocument {
  const layers = drawingLayers(document)
  const placed = layerId ? added.map(object => ({ ...object, layerId })) : added
  const targets = new Set(placed.map(objectLayerId))
  const next = layers.some(layer => !layer.visible && targets.has(layer.id))
    ? { ...document, layers: layers.map(layer => targets.has(layer.id) ? { ...layer, visible: true } : layer) } : document
  return { ...next, objects: arrangeLayers([...document.objects, ...placed], layers) }
}

export function moveToLayer(document: DrawingDocument, ids: SelectionIds, layerId: string): DrawingDocument {
  const selected = selectionSet(ids)
  return addObjects({ ...document, objects: document.objects.filter(object => !selected.has(object.id)) },
    document.objects.filter(object => selected.has(object.id)), layerId)
}

/** Replaces the layer stack. Objects of removed layers are removed with it. */
export function setLayers(document: DrawingDocument, layers: DrawingLayer[]): DrawingDocument {
  const ids = new Set(layers.map(layer => layer.id))
  const objects = document.objects.filter(object => ids.has(objectLayerId(object)))
  return { ...document, layers, objects: arrangeLayers(objects.length === document.objects.length ? document.objects : objects, layers) }
}

export function moveLayer(document: DrawingDocument, id: string, index: number): DrawingDocument {
  const layers = [...drawingLayers(document)], from = layers.findIndex(layer => layer.id === id)
  if (from < 0) return document
  const [layer] = layers.splice(from, 1)
  layers.splice(index, 0, layer)
  return setLayers(document, layers)
}

/** Everything that is drawn, hit, snapped to, or exported. */
export function visibleObjects(document: DrawingDocument): DrawingObject[] {
  const hidden = new Set(document.layers?.filter(layer => !layer.visible).map(layer => layer.id))
  return hidden.size ? document.objects.filter(object => !hidden.has(objectLayerId(object))) : document.objects
}

export function selectionSet(ids: SelectionIds): ReadonlySet<string> { return ids instanceof Set ? ids : new Set(ids) }

export function expandSelection(objects: readonly DrawingObject[], ids: SelectionIds): string[] {
  const selected = selectionSet(ids)
  const groups = new Set(objects.filter(object => selected.has(object.id) && object.groupId).map(object => object.groupId))
  return objects.filter(object => selected.has(object.id) || (object.groupId && groups.has(object.groupId))).map(object => object.id)
}

/** Groups move as stable blocks, retaining the relative order of selected objects. */
export function reorderObjects(objects: readonly DrawingObject[], ids: SelectionIds, action: LayerAction): DrawingObject[] {
  const selected = new Set(expandSelection(objects, ids))
  if (!selected.size) return [...objects]
  const blocks: DrawingObject[][] = []
  const grouped = new Map<string, DrawingObject[]>()
  for (const object of objects) {
    if (object.groupId) {
      let block = grouped.get(object.groupId)
      if (!block) { block = []; grouped.set(object.groupId, block); blocks.push(block) }
      block.push(object)
    } else blocks.push([object])
  }
  const isSelected = (block: DrawingObject[]) => block.some(object => selected.has(object.id))
  if (action === 'front' || action === 'back') {
    const picked = blocks.filter(isSelected)
    const rest = blocks.filter(block => !isSelected(block))
    return (action === 'front' ? [...rest, ...picked] : [...picked, ...rest]).flat()
  }
  if (action === 'forward') {
    for (let index = blocks.length - 2; index >= 0; index--) {
      if (isSelected(blocks[index]) && !isSelected(blocks[index + 1])) [blocks[index], blocks[index + 1]] = [blocks[index + 1], blocks[index]]
    }
  } else {
    for (let index = 1; index < blocks.length; index++) {
      if (isSelected(blocks[index]) && !isSelected(blocks[index - 1])) [blocks[index], blocks[index - 1]] = [blocks[index - 1], blocks[index]]
    }
  }
  return blocks.flat()
}

export function sameDocument(a: DrawingDocument, b: DrawingDocument): boolean {
  if (a === b) return true
  if (Boolean(a.canvas) !== Boolean(b.canvas)) return false
  if (a.canvas && b.canvas) {
    const ac = canvasBounds(a.canvas), bc = canvasBounds(b.canvas)
    if (ac.x !== bc.x || ac.y !== bc.y || ac.width !== bc.width || ac.height !== bc.height) return false
  }
  if (a.objects.length !== b.objects.length || a.grid.size !== b.grid.size || a.grid.visible !== b.grid.visible || a.grid.snap !== b.grid.snap ||
    (a.grid.objectSnap ?? false) !== (b.grid.objectSnap ?? false) || (a.grid.snapTolerance ?? 6) !== (b.grid.snapTolerance ?? 6)) return false
  if (a.layers !== b.layers) {
    const left = drawingLayers(a), right = drawingLayers(b)
    if (left.length !== right.length || left.some((layer, index) => layer.id !== right[index].id || layer.name !== right[index].name || layer.visible !== right[index].visible)) return false
  }
  if (a.objects === b.objects) return true
  for (let index = 0; index < a.objects.length; index++) {
    const left = a.objects[index], right = b.objects[index]
    if (left === right) continue
    for (const key of ['id', 'type', 'x', 'y', 'width', 'height', 'rotation', 'fill', 'stroke', 'strokeWidth', 'groupId', 'text', 'fontFamily', 'fontSize', 'fontWeight', 'textScaleX', 'textScaleY', 'src', 'closed'] as const) {
      if (left[key] !== right[key]) return false
    }
    if (objectLayerId(left) !== objectLayerId(right)) return false
    if (left.points === right.points) continue
    if (left.points?.length !== right.points?.length) return false
    if (left.points && right.points) {
      for (let pointIndex = 0; pointIndex < left.points.length; pointIndex++) {
        const l = left.points[pointIndex], r = right.points[pointIndex]
        if (l === r) continue
        if (l.x !== r.x || l.y !== r.y || l.in?.x !== r.in?.x || l.in?.y !== r.in?.y || l.out?.x !== r.out?.x || l.out?.y !== r.out?.y) return false
      }
    }
  }
  return true
}

export class DrawingHistory {
  private states: DrawingDocument[]
  private cursor = 0
  private limit: number
  private immutable: boolean
  constructor(initial = createDocument(), limit = 80, options?: { immutable?: boolean }) {
    this.immutable = !!options?.immutable
    this.states = [this.snapshot(initial)]
    this.limit = Math.max(2, limit)
  }
  private snapshot(document: DrawingDocument): DrawingDocument {
    return this.immutable ? document : cloneDocument(document)
  }
  get current(): DrawingDocument { return this.snapshot(this.states[this.cursor]) }
  get canUndo(): boolean { return this.cursor > 0 }
  get canRedo(): boolean { return this.cursor < this.states.length - 1 }
  commit(document: DrawingDocument): DrawingDocument {
    if (sameDocument(this.states[this.cursor], document)) return this.current
    this.states = this.states.slice(0, this.cursor + 1)
    this.states.push(this.snapshot(document))
    if (this.states.length > this.limit) this.states.shift()
    this.cursor = this.states.length - 1
    return this.current
  }
  undo(): DrawingDocument { if (this.canUndo) this.cursor--; return this.current }
  redo(): DrawingDocument { if (this.canRedo) this.cursor++; return this.current }
  reset(document = createDocument()): DrawingDocument { this.states = [this.snapshot(document)]; this.cursor = 0; return this.current }
}
