import { mewFetch } from '../../utils/remote-transport'
import { uiText } from '@mew/ui/i18n-core'
import { createObject, type DrawingObject } from './model'

const EMBEDDED_RASTER_MIME = /^image\/(?:png|jpe?g|webp|gif|avif)$/i
const MAX_CACHED_IMAGES = 12
const decodedBitmapCache = new Map<string, ImageBitmap>()

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Image read failed'))
    reader.onerror = () => reject(reader.error ?? new Error('Image read failed'))
    reader.readAsDataURL(blob)
  })
}

function canvasToBlob(canvas: HTMLCanvasElement, type = 'image/png'): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Image encode failed')), type)
  })
}

export function rememberDecodedBitmap(src: string, bitmap: ImageBitmap) {
  const existing = decodedBitmapCache.get(src)
  if (existing) {
    if (existing !== bitmap) existing.close()
    decodedBitmapCache.delete(src)
  } else if (decodedBitmapCache.size >= MAX_CACHED_IMAGES) {
    const oldest = decodedBitmapCache.keys().next().value
    if (oldest !== undefined) {
      decodedBitmapCache.get(oldest)?.close()
      decodedBitmapCache.delete(oldest)
    }
  }
  decodedBitmapCache.set(src, bitmap)
}

export function getCachedBitmap(src: string): ImageBitmap | undefined {
  const hit = decodedBitmapCache.get(src)
  if (!hit) return undefined
  decodedBitmapCache.delete(src)
  decodedBitmapCache.set(src, hit)
  return hit
}

async function fetchDrawingImage(src: string, signal?: AbortSignal) {
  const response = await (src.startsWith('blob:') ? fetch(src, { signal }) : mewFetch(src, { signal }))
  if (!response.ok) throw new Error(uiText('이미지를 추가하지 못했습니다.'))
  return response.blob()
}

export async function loadDrawingImage(src: string | File, signal?: AbortSignal): Promise<DrawingObject> {
  const blob = typeof src === 'string' ? await fetchDrawingImage(src, signal) : src
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  if (blob.size > 20 * 1024 * 1024) throw new Error(uiText('이미지는 20MB 이하로 추가해 주세요.'))
  // Rasterizing also accepts SVG previews while keeping drawing metadata portable.
  const url = URL.createObjectURL(blob)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    if (!image.naturalWidth || !image.naturalHeight) throw new Error(uiText('이미지를 추가하지 못했습니다.'))
    const scale = Math.min(1, 8192 / image.naturalWidth, 8192 / image.naturalHeight, Math.sqrt(16_777_216 / (image.naturalWidth * image.naturalHeight)))
    const width = Math.max(1, Math.round(image.naturalWidth * scale))
    const height = Math.max(1, Math.round(image.naturalHeight * scale))
    let dataUrl: string
    if (scale === 1 && EMBEDDED_RASTER_MIME.test(blob.type)) {
      dataUrl = await blobToDataUrl(blob)
      if (typeof createImageBitmap === 'function') {
        try { rememberDecodedBitmap(dataUrl, await createImageBitmap(image)) } catch { /* ignore */ }
      }
    } else {
      const canvas = document.createElement('canvas')
      canvas.width = width; canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) throw new Error(uiText('이미지를 추가하지 못했습니다.'))
      context.drawImage(image, 0, 0, width, height)
      const encoded = await canvasToBlob(canvas, 'image/png')
      dataUrl = await blobToDataUrl(encoded)
      if (typeof createImageBitmap === 'function') {
        try { rememberDecodedBitmap(dataUrl, await createImageBitmap(canvas)) } catch { /* ignore */ }
      }
    }
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    return createObject('image', { x: -width / 2, y: -height / 2, width, height, fill: 'none', stroke: 'none', src: dataUrl })
  } finally { URL.revokeObjectURL(url) }
}
