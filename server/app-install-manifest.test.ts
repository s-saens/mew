import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { domBrowserExecutable } from './browser-dom-executable.ts'

const root = new URL('../', import.meta.url)

test('workspace icons retain Midnight artwork and launch icons show a borderless white mark on black', { skip: !domBrowserExecutable(), timeout: 15_000 }, async t => {
  const browser = await chromium.launch({ executablePath: domBrowserExecutable(), chromiumSandbox: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent('<canvas></canvas>')
  const files = ['favicon.svg', 'app-icon-180.png', 'app-icon-192.png', 'app-icon-512.png', 'app-icon-maskable-192.png', 'app-icon-maskable-512.png',
    'launch-any-192.png', 'launch-any-512.png', 'launch-maskable-192.png', 'launch-maskable-512.png']
  for (const file of files) {
    await t.test(file, async () => {
      const bytes = await readFile(new URL(`public/${file}`, root))
      const mime = file.endsWith('.svg') ? 'image/svg+xml' : 'image/png'
      const pixels = await page.$eval('canvas', async (canvas, src) => {
        const image = new canvas.ownerDocument.defaultView!.Image()
        image.src = src
        await image.decode()
        const size = image.naturalWidth
        canvas.width = canvas.height = size
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(image, 0, 0)
        const { data } = ctx.getImageData(0, 0, size, size)
        const pixel = (x: number, y: number): number[] => {
          const i = 4 * (Math.floor(y * (size - 1)) * size + Math.floor(x * (size - 1)))
          return Array.from(data.slice(i, i + 4))
        }
        let transparent = 0
        let outerInk = 0
        const markBounds = [size, size, 0, 0]
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 255) transparent++
          if (data[i] <= 128 || data[i + 3] <= 128) continue
          const x = i / 4 % size
          const y = Math.floor(i / 4 / size)
          markBounds[0] = Math.min(markBounds[0], x)
          markBounds[1] = Math.min(markBounds[1], y)
          markBounds[2] = Math.max(markBounds[2], x + 1)
          markBounds[3] = Math.max(markBounds[3], y + 1)
          if (Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) > size * 0.4) outerInk++
        }
        return {
          transparent, outerInk, size, markBounds,
          corners: [pixel(0, 0), pixel(1, 0), pixel(0, 1), pixel(1, 1)].map(rgba => rgba[3]),
          topEdge: pixel(0.15, 0)[3],
          teal: pixel(0.19, 0.19), purple: pixel(0.81, 0.81), mark: pixel(0.34, 0.4), workspaceMark: pixel(0.30, 0.4),
        }
      }, `data:${mime};base64,${bytes.toString('base64')}`)
      const maskable = file.includes('maskable')
      assert.deepEqual(pixels.corners, Array(4).fill(maskable ? 255 : 0))
      if (maskable) assert.equal(pixels.transparent, 0)
      assert.equal(pixels.topEdge, 255, 'rounding stays within the outer 15% of the tile')
      assert.equal(pixels.outerInk, 0, 'the edge has no pale frame and the mark fits the maskable safe zone')
      const bounds = file.startsWith('launch-') ? [20.48, 17.6, 43.52, 46.4] : [17.6, 14, 46.4, 50]
      const expectedBounds = bounds.map(edge => edge * pixels.size / 64)
      expectedBounds.forEach((edge, i) => assert.ok(Math.abs(pixels.markBounds[i] - edge) <= 1,
        `expected mark bounds ${expectedBounds}, got ${pixels.markBounds}`))
      if (file.startsWith('launch-')) {
        assert.deepEqual(pixels.mark, [255, 255, 255, 255])
        assert.deepEqual(pixels.teal, [0, 0, 0, 255])
        assert.deepEqual(pixels.purple, [0, 0, 0, 255])
        return
      }
      assert.deepEqual(pixels.workspaceMark, [219, 231, 245, 255])
      for (const [actual, expected] of [[pixels.teal, [18, 56, 65, 255]], [pixels.purple, [48, 38, 76, 255]]]) {
        assert.ok(actual.every((v, i) => Math.abs(v - expected[i]) <= 2), `Midnight gradient: ${actual}`)
      }
    })
  }
})

test('the Android status bar badge is a white mark on transparency', { skip: !domBrowserExecutable(), timeout: 15_000 }, async t => {
  const browser = await chromium.launch({ executablePath: domBrowserExecutable(), chromiumSandbox: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent('<canvas width="96" height="96"></canvas>')
  const bytes = await readFile(new URL('public/notification-badge-96.png', root))
  const result = await page.$eval('canvas', async (canvas, src) => {
    const image = new canvas.ownerDocument.defaultView!.Image()
    image.src = src
    await image.decode()
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(image, 0, 0)
    const { data } = ctx.getImageData(0, 0, 96, 96)
    const bounds = [96, 96, 0, 0]
    let ink = 0, colored = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] <= 128) continue
      ink++
      if (Math.min(data[i], data[i + 1], data[i + 2]) < 250) colored++
      const x = i / 4 % 96, y = Math.floor(i / 4 / 96)
      bounds[0] = Math.min(bounds[0], x); bounds[1] = Math.min(bounds[1], y)
      bounds[2] = Math.max(bounds[2], x + 1); bounds[3] = Math.max(bounds[3], y + 1)
    }
    return { size: [image.naturalWidth, image.naturalHeight], bounds, colored, coverage: ink / (96 * 96) }
  }, `data:image/png;base64,${bytes.toString('base64')}`)
  assert.deepEqual(result.size, [96, 96])
  assert.equal(result.colored, 0)
  assert.ok(result.coverage > 0.1 && result.coverage < 0.5, `an opaque tile would show as a plain square: ${result.coverage}`)
  const expected = [14.4, 6, 81.6, 90]
  expected.forEach((edge, i) => assert.ok(Math.abs(result.bounds[i] - edge) <= 1, `expected ${expected}, got ${result.bounds}`))
})

test('install metadata references an installable app and real maskable mobile icons', async () => {
  const [html, manifestText] = await Promise.all(['index.html', 'public/manifest.webmanifest'].map(path => readFile(new URL(path, root), 'utf8')))
  assert.match(html, /rel="manifest" href="\/manifest\.webmanifest"/)
  assert.match(html, /name="apple-mobile-web-app-capable" content="yes"/)
  assert.match(html, /rel="apple-touch-icon" sizes="180x180" href="\/app-icon-180\.png"/)
  assert.match(html, /name="apple-mobile-web-app-title" content="mew"/)
  const manifest = JSON.parse(manifestText)
  assert.equal(manifest.id, '/')
  assert.equal(manifest.start_url, '/')
  assert.equal(manifest.scope, '/')
  assert.equal(manifest.display, 'standalone')
  assert.deepEqual(manifest.display_override, ['fullscreen', 'standalone'])
  assert.equal(manifest.prefer_related_applications, false)
  assert.equal(manifest.name, 'mew')
  assert.equal(manifest.short_name, 'mew')
  assert.equal(manifest.background_color, '#000000')
  const expectedIcons = ['any', 'maskable'].flatMap(purpose => [192, 512].map(size => ({
    src: `/launch-${purpose}-${size}.png`,
    sizes: `${size}x${size}`, type: 'image/png', purpose,
  })))
  assert.deepEqual(manifest.icons, expectedIcons)
  for (const icon of [...expectedIcons, { src: '/app-icon-180.png', sizes: '180x180' }]) {
    const png = await readFile(new URL('public' + icon.src, root))
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    const [width, height] = icon.sizes.split('x').map(Number)
    assert.equal(png.readUInt32BE(16), width)
    assert.equal(png.readUInt32BE(20), height)
  }
})
