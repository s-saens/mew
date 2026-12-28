import assert from 'node:assert/strict'
import test from 'node:test'
import { pageLayout } from './pdf-geometry.ts'
import { capturePdfPinchAnchor, clampPdfZoom, pinchCommitScroll, pinchPreviewTransform, roundPdfZoom } from './pdf-pinch-zoom.ts'

test('PDF pinch zoom clamps and rounds to clean percentages', () => {
  assert.equal(clampPdfZoom(0.1), 0.25)
  assert.equal(clampPdfZoom(0.18, 0.18), 0.18)
  assert.equal(clampPdfZoom(6), 4)
  assert.equal(roundPdfZoom(1.474), 1.47)
  assert.equal(roundPdfZoom(1.004), 1)
})

test('PDF pinch preview transform keeps the gesture midpoint pinned under the fingers', () => {
  const { tx, ty, scale } = pinchPreviewTransform(200, 350, 15, -20, 2)
  assert.equal(scale, 2)
  assert.equal(tx + 200 * scale, 215)
  assert.equal(ty + 350 * scale, 330)
})

test('PDF pinch commit scroll preserves the exact document point across constant page gaps', () => {
  const known = new Map([[1, { width: 600, height: 800 }]])
  const fallback = { width: 600, height: 800 }
  const startOffsets = pageLayout(10, known, fallback, 1)
  const nextOffsets = pageLayout(10, known, fallback, 2)
  // Point on page 3 (index 2), 200px below page 3 top, 100px right of page center
  const originY = startOffsets[2] + 200
  const originX = 300 + 100
  const anchor = capturePdfPinchAnchor({
    originX,
    originY,
    pagesWidth: 600,
    offsets: startOffsets,
    pageHeight: () => 800,
    scale: 1,
    midX: 195,
    midY: 420,
  })
  const committed = pinchCommitScroll({
    anchor,
    nextScale: 2,
    offsets: nextOffsets,
    pagesLeftInContent: 16,
    pagesTopInContent: 12,
    newPagesWidth: 1200,
    scrollerLeft: 0,
    scrollerTop: 0,
  })
  assert.equal(committed.scrollLeft, 16 + (600 + 200) - 195)
  assert.equal(committed.scrollTop, 12 + (nextOffsets[2] + 400) - 420)
})
