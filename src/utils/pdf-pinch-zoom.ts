import { pageAt } from './pdf-geometry.ts'

export const MIN_PDF_ZOOM = 0.25
export const MAX_PDF_ZOOM = 4

export type PdfPinchAnchor = {
  anchorPage: number
  withinY: number
  startPageHeight: number
  offsetFromCenterX: number
  startScale: number
  midX: number
  midY: number
}

export function clampPdfZoom(value: number, min = MIN_PDF_ZOOM): number {
  return Math.max(min, Math.min(MAX_PDF_ZOOM, value))
}

export function roundPdfZoom(value: number): number {
  return Math.round(value * 100) / 100
}

export function pinchPreviewTransform(originX: number, originY: number, deltaX: number, deltaY: number, ratio: number) {
  return {
    tx: deltaX + originX * (1 - ratio),
    ty: deltaY + originY * (1 - ratio),
    scale: ratio,
  }
}

export function pinchCommitScroll(input: {
  anchor: PdfPinchAnchor
  nextScale: number
  offsets: Float64Array
  pagesLeftInContent: number
  pagesTopInContent: number
  newPagesWidth: number
  scrollerLeft: number
  scrollerTop: number
}) {
  const { anchor, nextScale, offsets, pagesLeftInContent, pagesTopInContent, newPagesWidth, scrollerLeft, scrollerTop } = input
  const ratio = nextScale / anchor.startScale
  const scaledWithinY = anchor.withinY <= anchor.startPageHeight
    ? anchor.withinY * ratio
    : anchor.startPageHeight * ratio + (anchor.withinY - anchor.startPageHeight)
  const newOriginY = offsets[anchor.anchorPage] + scaledWithinY
  const newOriginX = newPagesWidth / 2 + anchor.offsetFromCenterX * ratio
  return {
    scrollLeft: Math.max(0, pagesLeftInContent + newOriginX - (anchor.midX - scrollerLeft)),
    scrollTop: Math.max(0, pagesTopInContent + newOriginY - (anchor.midY - scrollerTop)),
  }
}

export function capturePdfPinchAnchor(input: {
  originX: number
  originY: number
  pagesWidth: number
  offsets: Float64Array
  pageHeight: (pageNumber: number) => number
  scale: number
  midX: number
  midY: number
}): PdfPinchAnchor {
  const anchorPage = pageAt(input.offsets, input.originY)
  const withinY = input.originY - input.offsets[anchorPage]
  const startPageHeight = input.pageHeight(anchorPage + 1) * input.scale
  return {
    anchorPage,
    withinY,
    startPageHeight,
    offsetFromCenterX: input.originX - input.pagesWidth / 2,
    startScale: input.scale,
    midX: input.midX,
    midY: input.midY,
  }
}
