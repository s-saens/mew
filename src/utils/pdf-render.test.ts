import assert from 'node:assert/strict'
import test from 'node:test'
import { PdfPageCache, PdfRenderQueue } from './pdf-render.ts'
import { MAX_VIEW_PIXELS, pagePixelBudget } from './pdf-geometry.ts'

test('PDF budget stays stable as partial pages cross the viewport', () => {
  const budget = pagePixelBudget(500, 2, 900, 1442)
  for (const mounted of [3, 4]) assert.deepEqual(pagePixelBudget(500, mounted, 900, 1442), budget)
  for (const mounted of [2, 4, 10, 20]) {
    const pixels = pagePixelBudget(500, mounted, 900, 1442)
    assert.ok(mounted * (pixels.paper + 2 * pixels.ink) <= MAX_VIEW_PIXELS)
  }
  assert.equal(pagePixelBudget(1, 1, 900, 1442).paper, 4_000_000)
})

test('PDF queue prioritizes visible pages and drops stale work without waiting for old reads', async () => {
  const queue = new PdfRenderQueue()
  const order: number[] = []
  const { promise, resolve } = Promise.withResolvers<void>()
  const stop = queue.run(1, () => promise)
  await Promise.resolve()
  queue.focus(10, 10, 11)
  for (const number of [9, 11, 12, 10]) queue.run(number, async () => { order.push(number) })
  queue.run(13, async () => { order.push(13) })()
  stop()
  await new Promise<void>(done => setImmediate(done))
  assert.deepEqual(order, [10, 11, 12, 9])
  resolve()
})

test('paper cache transfers ownership, bounds pixels and discards mismatched or inactive buffers', () => {
  const cache = new PdfPageCache()
  const remember = (number: number, side: number) => {
    const canvas = { width: side, height: side, remove() {} }
    cache.remember(number, { canvas: canvas as HTMLCanvasElement, scale: 1, ratio: 1 })
    return canvas
  }
  cache.setReading(true)
  const oldest = remember(1, 1500)
  const next = remember(2, 1500)
  assert.equal(oldest.width, 0)
  assert.equal(cache.take(2, 1, 1), next)
  assert.equal(cache.take(2, 1, 1), undefined)
  const wrongScale = remember(3, 100)
  assert.equal(cache.take(3, 2, 1), undefined)
  assert.equal(wrongScale.width, 0)
  const wrongRatio = remember(4, 100)
  assert.equal(cache.take(4, 1, 2), undefined)
  assert.equal(wrongRatio.width, 0)
  const small = remember(5, 100)
  for (let page = 6; page <= 9; page++) remember(page, 100)
  assert.equal(small.width, 0)
  const last = remember(10, 100)
  cache.setReading(false)
  assert.equal(last.width, 0)
  assert.equal(remember(11, 100).width, 0)
  assert.equal(next.width, 1500)
})
