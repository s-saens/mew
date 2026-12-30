import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import express from 'express'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { PDFDocument, PDFDict, PDFName, degrees } from 'pdf-lib'
import { connectTestBrowser } from './test-browser.ts'
import { registerPdfRoutes } from './pdf.ts'
import { securityHeaders } from './security-headers.ts'

const root = path.resolve(import.meta.dirname, '..')

test('PDF viewer renders under production CSP, virtualizes pages, retains ink and writes portable PDF annotations', { timeout: 60_000 }, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mew-pdf-ui-'))
  const file = path.join(dir, 'fixture.pdf')
  const document = await PDFDocument.create()
  for (let index = 0; index < 500; index++) {
    const page = document.addPage(index === 1 ? [840, 600] : [600, 800])
    page.drawText(`PDF page ${index + 1}`, { x: 55, y: 720 > page.getHeight() ? 500 : 720, size: 24 })
    page.drawText('Selectable document text. Write a note in the margin.', { x: 55, y: 420, size: 15 })
    if (index === 1) { page.setRotation(degrees(90)); page.setCropBox(20, 25, 760, 550) }
  }
  await fs.writeFile(file, await document.save())
  const fixture = `import React,{useState} from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {I18nProvider} from '${root}/src/i18n.tsx';
import {startWorkspacePinchZoom} from '${root}/src/utils/workspace-pinch-zoom.ts';
import PdfViewer from '${root}/src/components/pdf-viewer.tsx';
startWorkspacePinchZoom();
function Fixture(){const [open,setOpen]=useState(true);const [host,setHost]=useState(null);return <I18nProvider><div style={{height:'100%',display:'flex',flexDirection:'column'}}><div data-editor-toolbar="" style={{display:'flex',height:32,alignItems:'center'}}><button id="toggle" onClick={()=>setOpen(!open)}>Toggle PDF</button><div data-pdf-toolbar-slot="" ref={setHost} style={{flex:1,minWidth:0}}/></div><div style={{flex:1,minHeight:0}}>{open&&<PdfViewer toolbarHost={host} src="/api/raw?path=fixture.pdf" download="/api/pdf?path=fixture.pdf" name="fixture.pdf" identity="test-user"/>}</div></div></I18nProvider>}
createRoot(document.getElementById('root')).render(<React.StrictMode><Fixture/></React.StrictMode>);`
  const bundle = await build({ input: { app: 'virtual:pdf-fixture.tsx', 'pdf-save-worker': `${root}/src/utils/pdf-save-worker.ts` }, write: false, platform: 'browser', output: { format: 'esm', entryFileNames: '[name].js', chunkFileNames: '[name]-[hash].js' }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{ name: 'pdf-fixture', resolveId(id) { if (id === 'virtual:pdf-fixture.tsx') return id; if (id.endsWith('.css')) return 'virtual:css' }, load(id) { if (id === 'virtual:pdf-fixture.tsx') return fixture; if (id === 'virtual:css') return '' } }] })
  const chunks = new Map(bundle.output.filter(item => item.type === 'chunk').map(item => [item.fileName, item.code]))
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8') + '\n' + await fs.readFile(`${root}/src/components/pdf-viewer.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const cssSources = await Promise.all([
    fs.readFile(`${root}/packages/ui/src/select-field.tsx`, 'utf8'),
    fs.readFile(`${root}/packages/ui/src/HoverTipLayer.tsx`, 'utf8'),
    fs.readFile(`${root}/src/components/pdf-viewer.tsx`, 'utf8'),
  ])
  const css = compiler.build([...new Set(cssSources.join('\n').match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
  const app = express()
  app.use(securityHeaders)
  const pdfRoutes = express()
  let conflict = false, readonly = false
  app.post('/test/conflict', (_req, res) => { conflict = true; res.end() })
  app.post('/test/readonly', (_req, res) => { readonly = true; res.end() })
  const reads: { method: string; range?: string; revision: unknown }[] = []
  let failRange = false
  pdfRoutes.use((req, res, next) => {
    if (req.method !== 'PUT') reads.push({ method: req.method, range: req.get('Range'), revision: req.query.revision })
    if ((req.method === 'PUT' && conflict) || (failRange && req.query.revision)) { res.status(409).end(); return }
    next()
  })
  registerPdfRoutes(pdfRoutes, () => ({ file, editable: !readonly }))
  app.use('/api', pdfRoutes)
  const pdfPackage = JSON.parse(await fs.readFile(`${root}/node_modules/pdfjs-dist/package.json`, 'utf8'))
  app.get(`/pdf-assets/${pdfPackage.version}/pdf.worker.mjs`, (_req, res) => { res.sendFile(`${root}/node_modules/pdfjs-dist/build/pdf.worker.min.mjs`) })
  app.use(`/pdf-assets/${pdfPackage.version}`, express.static(`${root}/node_modules/pdfjs-dist`))
  app.use((req, res) => {
    const chunk = chunks.get(req.path.slice(1).replace('pdf-save-worker.ts', 'pdf-save-worker.js'))
    if (chunk) { res.type('js').send(chunk); return }
    if (req.path === '/style.css') { res.type('css').send(css); return }
    res.type('html').send('<!doctype html><html class="dark"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>')
  })
  const server = app.listen(0, '127.0.0.1')
  await new Promise<void>(resolve => server.once('listening', resolve))
  const browser = await connectTestBrowser()
  t.after(async () => { await browser.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await fs.rm(dir, { recursive: true, force: true }) })
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } })
  page.setDefaultTimeout(8000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error' && !message.text().includes('status of 409')) errors.push(message.text()) })
  page.on('dialog', dialog => { void dialog.accept() })
  await page.addInitScript("localStorage.setItem('mew:locale','en')")
  const started = Date.now()
  await page.goto(origin)
  await page.locator('.pdf-page[data-page="1"] .pdf-paper canvas').waitFor()
  t.diagnostic(`First page visible: ${Date.now() - started} ms; fixture: 500 pages`)
  await page.locator('.pdf-text-layer').filter({ hasText: 'Selectable document text' }).first().waitFor()
  assert.equal(await page.locator('select, datalist').count(), 0)
  const checkTopBar = async (target: typeof page, fullscreen: boolean) => {
    const narrow = await target.locator('[data-pdf-toolbar-slot]').evaluate(el => el.clientWidth < 400)
    const selector = fullscreen ? '.pdf-fullscreen' : narrow ? '.pdf-viewer' : '[data-pdf-toolbar-slot]'
    const bar = target.locator(selector + ' .pdf-top-bar')
    await bar.waitFor()
    const bounds = await bar.evaluate(el => {
      const nav = el.querySelector('.pdf-controls')!.getBoundingClientRect()
      const ink = el.ownerDocument.querySelector('.pdf-tools')
      const edit = el.querySelector('[aria-label="Edit"]')!.getBoundingClientRect()
      const scroll = el.ownerDocument.querySelector('.pdf-scroll')!.getBoundingClientRect()
      return { height: el.clientHeight, visible: edit.left >= el.getBoundingClientRect().left && (edit.right <= nav.left || edit.bottom <= nav.top) && el.scrollWidth <= el.clientWidth, separate: !ink || (ink.getBoundingClientRect().top >= el.getBoundingClientRect().bottom && ink.getBoundingClientRect().bottom <= scroll.top && ink.scrollWidth <= ink.clientWidth), clear: el.getBoundingClientRect().bottom <= scroll.top }
    })
    assert.ok((narrow || bounds.height <= 32) && bounds.visible && bounds.separate && bounds.clear, JSON.stringify(bounds))
    assert.equal(await target.locator('.pdf-top-bar').count(), 1)
  }
  await checkTopBar(page, false)
  assert.equal(await page.locator('.pdf-top-bar button[title]').count(), 0, 'toolbar buttons use shared HoverTipLayer instead of native title')
  const edit = page.getByRole('button', { name: 'Edit', exact: true })
  assert.equal(await page.locator('.pdf-tools').count(), 0)
  const fitWidth = (await page.locator('.pdf-zoom-field').boundingBox())!.width
  assert.ok(await page.locator('.pdf-page').count() < 6, 'only viewport and adjacent pages are mounted')
  await page.locator('.pdf-page[data-page="2"] .pdf-paper canvas').waitFor()
  const initialRead = { method: 'GET', range: 'bytes=0-262143', revision: undefined }
  assert.deepEqual(reads, [initialRead], 'small PDF opens in one revision-bearing read')
  const pixels = await page.locator('canvas').evaluateAll(nodes => nodes.reduce((sum, canvas) => sum + canvas.width * canvas.height, 0))
  assert.ok(pixels <= 4_000_000, 'reading allocates only the two paper buffers')
  assert.equal(await page.locator('.pdf-ink:not([width="0"]), .pdf-live:not([width="0"])').count(), 0)
  assert.equal(await page.locator('.pdf-page[data-page="2"] .pdf-text-layer span').count(), 0)
  const jumps = await page.locator('.pdf-scroll').evaluate(async el => {
    const win = el.ownerDocument.defaultView!
    const first = el.querySelector('.pdf-page[data-page="1"]')!
    const second = el.querySelector('.pdf-page[data-page="2"]')!
    const stride = second.getBoundingClientRect().top - first.getBoundingClientRect().top
    const adjustment = second.getBoundingClientRect().height - first.getBoundingClientRect().height
    const times: number[] = []
    const order: number[] = []
    for (const target of [50, 100, 150, 200, 300, 1]) {
      const start = win.performance.now()
      await new Promise<void>((resolve, reject) => {
        const timer = win.setTimeout(() => { observer.disconnect(); reject(new Error('Missing page ' + target)) }, 3000)
        const observer = new win.MutationObserver(() => {
          const rendered = el.querySelector('.pdf-page[data-page="' + target + '"]') && el.querySelector('.pdf-paper canvas')
          if (rendered && order.length === times.length) order.push(Number(rendered.closest('.pdf-page')!.getAttribute('data-page')))
          if (!el.querySelector('.pdf-page[data-page="' + target + '"] .pdf-paper canvas')) return
          win.clearTimeout(timer)
          observer.disconnect()
          times.push(Math.round(win.performance.now() - start))
          resolve()
        })
        observer.observe(el, { childList: true, subtree: true })
        el.scrollTop = target === 1 ? 0 : stride * (target - 1) + adjustment
      })
    }
    return { times, order }
  })
  t.diagnostic(`Reading canvas pixels: ${pixels}; scroll to raster (ms): ${jumps.times}; first rendered: ${jumps.order}`)
  assert.deepEqual(jumps.order, [50, 100, 150, 200, 300, 1], 'each jump paints the reading page before either neighbor')
  await page.locator('.pdf-page[data-page="1"] .pdf-text-layer span').first().waitFor()
  await page.locator('.pdf-page[data-page="1"] .pdf-paper canvas').evaluate(el => el.setAttribute('data-first-paint', 'true'))
  const firstText = page.locator('.pdf-page[data-page="1"] .pdf-text-layer span').first()
  await firstText.evaluate(el => el.setAttribute('data-selected', 'true'))
  await page.getByRole('textbox', { name: 'Page', exact: true }).fill('2')
  await page.getByRole('textbox', { name: 'Page', exact: true }).press('Enter')
  await page.locator('.pdf-page[data-page="2"] .pdf-text-layer span').first().waitFor()
  assert.equal(await firstText.getAttribute('data-selected'), 'true', 'moving to an adjacent page preserves selectable text nodes')
  await page.getByRole('textbox', { name: 'Page', exact: true }).fill('250')
  await page.getByRole('textbox', { name: 'Page', exact: true }).press('Enter')
  await page.locator('.pdf-page[data-page="250"] .pdf-paper canvas').waitFor()
  assert.equal(await page.locator('.pdf-page[data-page="1"]').count(), 0)
  await checkTopBar(page, false)
  await page.getByRole('textbox', { name: 'Page', exact: true }).fill('1')
  await page.getByRole('textbox', { name: 'Page', exact: true }).press('Enter')
  await page.locator('.pdf-page[data-page="1"] canvas[data-first-paint]').waitFor()
  await page.getByRole('textbox', { name: 'Page', exact: true }).fill('250')
  await page.getByRole('textbox', { name: 'Page', exact: true }).press('Enter')
  await page.locator('.pdf-page[data-page="250"] .pdf-paper canvas').waitFor()
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).click()
  await page.getByRole('option', { name: '100%', exact: true }).click()
  await page.locator('.pdf-page[data-page="250"] .pdf-paper canvas[width="600"]').waitFor()
  assert.ok((await page.locator('.pdf-zoom-field').boundingBox())!.width < fitWidth)
  assert.equal(await page.getByRole('textbox', { name: 'Page', exact: true }).inputValue(), '250', 'zoom retains the reading page')
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).click()
  await page.getByRole('option', { name: 'Fit width', exact: true }).click()
  await page.getByRole('textbox', { name: 'Page', exact: true }).fill('1')
  await page.getByRole('textbox', { name: 'Page', exact: true }).press('Enter')
  await page.locator('.pdf-page[data-page="1"] .pdf-paper canvas').waitFor()
  await edit.click()
  await checkTopBar(page, false)
  await page.getByRole('button', { name: 'Pen', exact: true }).hover()
  await page.getByRole('tooltip').filter({ hasText: 'Pen' }).waitFor()
  let box = (await page.locator('.pdf-page[data-page="1"] .pdf-live').boundingBox())!
  await page.mouse.move(box.x + 90, box.y + 170); await page.mouse.down(); await page.mouse.move(box.x + 250, box.y + 210, { steps: 25 }); await page.mouse.up()
  await page.getByText('Unsaved annotations', { exact: true }).waitFor()
  await edit.click()
  assert.equal(await page.locator('.pdf-tools, .pdf-tool-pen').count(), 0)
  await page.locator('.pdf-scroll').focus()
  await page.keyboard.press('Control+z')
  assert.equal(await page.locator('.pdf-scroll').evaluate(el => el.scrollTop), 0)
  await edit.click()
  await page.getByRole('button', { name: 'Undo annotation', exact: true }).click()
  assert.equal(await page.getByRole('button', { name: 'Save PDF', exact: true }).isDisabled(), true)
  await page.getByRole('button', { name: 'Redo annotation', exact: true }).click()
  await page.getByRole('button', { name: 'Erase new strokes', exact: true }).click()
  box = (await page.locator('.pdf-page[data-page="1"] .pdf-live').boundingBox())!
  await page.mouse.move(box.x + 170, box.y + 190); await page.mouse.down(); await page.mouse.up()
  assert.equal(await page.getByRole('button', { name: 'Save PDF', exact: true }).isDisabled(), true)
  await page.getByRole('button', { name: 'Undo annotation', exact: true }).click()
  const workerBeforeFullscreen = page.workers()[0]
  await page.getByRole('button', { name: 'PDF fullscreen', exact: true }).click()
  await page.locator('.pdf-viewer:fullscreen').waitFor()
  await checkTopBar(page, true)
  const zoomField = page.getByRole('combobox', { name: 'Zoom', exact: true })
  await zoomField.click()
  await page.getByRole('option', { name: '100%', exact: true }).click()
  await zoomField.click(); await zoomField.press('Escape')
  assert.equal(await page.getByRole('listbox').count(), 0)
  assert.equal(await page.locator('.pdf-viewer:fullscreen').count(), 1, 'Escape dismisses the dropdown before fullscreen')
  const penWidth = page.getByRole('combobox', { name: 'Pen width', exact: true })
  await penWidth.click(); await page.getByRole('option', { name: 'Thick', exact: true }).click()
  assert.equal(await penWidth.innerText(), 'Thick')
  assert.equal(await page.evaluate("document.elementFromPoint(8, 8)?.closest('.pdf-viewer') !== null"), true, 'app tabs and outer UI are covered')
  assert.equal(await page.getByRole('button', { name: 'Pen', exact: true }).isVisible(), true)
  await page.screenshot({ path: '/tmp/mew-pdf-fullscreen-desktop.png' })
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'PDF fullscreen', exact: true }).waitFor()
  assert.equal(page.workers()[0], workerBeforeFullscreen, 'fullscreen never reloads the PDF worker')
  await page.getByText('Unsaved annotations', { exact: true }).waitFor()
  await page.locator('#toggle').click(); await page.locator('#toggle').click()
  await page.locator('.pdf-page[data-page="1"] .pdf-paper canvas').waitFor()
  await page.getByText('Unsaved annotations', { exact: true }).waitFor()
  await page.reload()
  await page.locator('.pdf-page[data-page="1"] .pdf-paper canvas').waitFor()
  await page.getByText('Unsaved annotations', { exact: true }).waitFor()
  assert.equal(await page.locator('.pdf-tools').count(), 0)
  await edit.click()
  await page.getByRole('button', { name: 'Highlighter', exact: true }).click()
  box = (await page.locator('.pdf-page[data-page="1"] .pdf-live').boundingBox())!
  await page.mouse.move(box.x + 90, box.y + 240); await page.mouse.down(); await page.mouse.move(box.x + 270, box.y + 240, { steps: 18 }); await page.mouse.up()
  await page.screenshot({ path: '/tmp/mew-pdf-desktop.png' })
  await page.getByRole('button', { name: 'Save PDF', exact: true }).click()
  await page.getByText('Saved in PDF', { exact: true }).waitFor()
  await page.locator('.pdf-page[data-page="1"] .pdf-paper canvas').waitFor()
  const saved = await PDFDocument.load(await fs.readFile(file))
  assert.equal(saved.getPageCount(), 500)
  assert.equal(saved.getPage(0).node.Annots()!.size(), 2)
  assert.equal(saved.getPage(0).node.Annots()!.lookup(0, PDFDict).get(PDFName.of('Subtype'))!.toString(), '/Ink')
  const canvasPixels = await page.locator('canvas').evaluateAll(canvases => canvases.reduce((total, canvas) => total + canvas.width * canvas.height, 0))
  assert.ok(canvasPixels <= 16_000_000, `canvas pixel budget: ${canvasPixels}`)
  await page.getByRole('button', { name: 'Pen', exact: true }).click()
  box = (await page.locator('.pdf-page[data-page="1"] .pdf-live').boundingBox())!
  await page.mouse.move(box.x + 95, box.y + 310); await page.mouse.down(); await page.mouse.move(box.x + 230, box.y + 310, { steps: 12 }); await page.mouse.up()
  await page.request.post(`${origin}/test/conflict`)
  await page.getByRole('button', { name: 'Save PDF', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: 'changed on disk' }).waitFor()
  assert.equal((await PDFDocument.load(await fs.readFile(file))).getPage(0).node.Annots()!.size(), 2)
  const downloadEvent = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download annotated copy', exact: true }).click()
  const copy = await downloadEvent
  const exported = await PDFDocument.load(await fs.readFile((await copy.path())!))
  assert.equal(exported.getPage(0).node.Annots()!.size(), 3)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate("document.documentElement.classList.remove('dark')")
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).click()
  await page.getByRole('option', { name: 'Fit width', exact: true }).click()
  await page.screenshot({ path: '/tmp/mew-pdf-mobile.png' })
  assert.equal(await page.evaluate('document.documentElement.scrollWidth > innerWidth'), false)
  // Mobile browsers can reject element fullscreen. Modal top-layer fallback must still cover the app.
  await page.evaluate("document.querySelector('.pdf-viewer').requestFullscreen = () => Promise.reject(new Error('Fullscreen unavailable'))")
  await page.getByRole('button', { name: 'PDF fullscreen', exact: true }).click()
  await page.locator('.pdf-stage:modal').waitFor()
  await zoomField.click()
  await checkTopBar(page, true)
  const zoomList = page.getByRole('listbox', { name: 'Zoom', exact: true })
  const listBounds = await zoomList.boundingBox()
  assert.ok(listBounds && listBounds.x >= 0 && listBounds.x + listBounds.width <= 390 && listBounds.y >= 0 && listBounds.y + listBounds.height <= 844)
  await page.getByRole('option', { name: '75%', exact: true }).click()
  assert.equal(await zoomField.innerText(), '75%')
  await zoomField.click(); await page.evaluate('history.back()'); await zoomList.waitFor({ state: 'hidden' })
  assert.equal(await page.locator('.pdf-stage:modal').count(), 1, 'Back dismisses the dropdown before the modal fullscreen fallback')
  assert.equal(await page.evaluate("document.elementFromPoint(8, 8)?.closest('.pdf-viewer') !== null"), true)
  await page.screenshot({ path: '/tmp/mew-pdf-fullscreen-mobile.png' })
  await page.keyboard.press('Tab')
  assert.equal(await page.evaluate("document.activeElement.closest('.pdf-viewer') !== null"), true, 'focus stays in the PDF')
  await page.getByRole('button', { name: 'Exit PDF fullscreen', exact: true }).click()
  await page.locator('.pdf-stage[open]:not(:modal)').waitFor()
  await page.locator('#toggle').click(); await page.locator('#toggle').click()
  await page.locator('.pdf-page[data-page="1"] .pdf-paper canvas').waitFor()
  await page.getByText('Unsaved annotations', { exact: true }).waitFor()
  await edit.click()
  await page.setViewportSize({ width: 320, height: 640 })
  await checkTopBar(page, false)
  await page.getByRole('combobox', { name: 'Pen width', exact: true }).click()
  await page.getByRole('option', { name: 'Thin', exact: true }).click()
  assert.equal(await penWidth.innerText(), 'Thin', 'the narrow editing toolbar keeps pen width accessible')
  await page.request.post(`${origin}/test/readonly`)
  await page.reload(); await page.locator('.pdf-page[data-page="1"] .pdf-paper canvas').waitFor()
  assert.equal(await page.getByRole('button', { name: 'Save PDF', exact: true }).count(), 0)

  assert.equal(await edit.count(), 0)

  // Mobile pinch-to-zoom with workspace pinch suppression active
  const mobilePage = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  mobilePage.setDefaultTimeout(8000)
  mobilePage.on('pageerror', error => errors.push(error.message))
  await mobilePage.addInitScript("localStorage.setItem('mew:locale','en')")
  await mobilePage.goto(origin)
  await mobilePage.locator('.pdf-page[data-page="1"] .pdf-paper canvas').waitFor()
  const scroller = mobilePage.locator('.pdf-scroll')
  const mobileZoom = mobilePage.getByRole('combobox', { name: 'Zoom', exact: true })
  assert.equal(await mobileZoom.innerText(), 'Fit width')
  const beforeViewportScale = await scroller.evaluate(el => el.ownerDocument.defaultView!.visualViewport!.scale)
  const cdp = await mobilePage.context().newCDPSession(mobilePage)
  const pinchPoints = (distance: number) => [{ x: 195, y: 360 - distance / 2, id: 1 }, { x: 195, y: 360 + distance / 2, id: 2 }]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pinchPoints(100) })
  for (const distance of [120, 145, 175, 200]) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pinchPoints(distance) })
    await mobilePage.waitForTimeout(20)
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await mobileZoom.filter({ hasText: /^\d+%$/ }).waitFor()
  assert.ok(Number.parseInt(await mobileZoom.innerText(), 10) > 100, 'pinch increases zoom above 100%')
  assert.equal(await scroller.evaluate(el => el.ownerDocument.defaultView!.visualViewport!.scale), beforeViewportScale, 'pinch zooms the PDF without zooming the workspace viewport')
  assert.equal(await scroller.getAttribute('data-pdf-pinching'), null, 'pinch state clears on release')
  const emitTouch = (type: string, distance: number, count = 2) => scroller.evaluate((el, input) => {
    const win = el.ownerDocument.defaultView as any
    const touches = Array.from({ length: input.count }, (_, i) => new win.Touch({ identifier: i + 1, target: el, clientX: 195, clientY: 360 + (i ? 1 : -1) * input.distance / 2 }))
    const event = new win.TouchEvent(input.type, { bubbles: true, cancelable: true, touches, targetTouches: touches, changedTouches: touches })
    el.dispatchEvent(event)
    return event.defaultPrevented
  }, { type, distance, count })
  await emitTouch('touchstart', 100); await emitTouch('touchmove', 10000); await emitTouch('touchend', 0, 0)
  assert.equal(await mobileZoom.innerText(), '400%', 'pinch clamps at upper bound')
  await emitTouch('touchstart', 1000); await emitTouch('touchmove', 1); await emitTouch('touchend', 0, 0)
  assert.equal(await mobileZoom.innerText(), '25%', 'pinch clamps at lower bound')
  await emitTouch('touchstart', 100)
  assert.equal(await emitTouch('touchend', 100, 1), true, 'lifting one finger consumes trailing touch')
  assert.equal(await emitTouch('touchmove', 120, 1), true, 'remaining finger is consumed until lifted')
  await emitTouch('touchend', 0, 0)
  assert.equal(await emitTouch('touchstart', 100, 1), false, 'single-finger touch remains native after pinch')
  await emitTouch('touchend', 0, 0)
  await emitTouch('touchstart', 100); await emitTouch('touchcancel', 0, 0)
  assert.equal(await scroller.getAttribute('data-pdf-pinching'), null)
  await cdp.detach()
  await mobilePage.close()

  // A large unused stream separates the first page from the cross-reference table.
  const large = await PDFDocument.create()
  large.addPage([600, 800]).drawText('Range test')
  large.context.register(large.context.stream(new Uint8Array(3 * 1024 * 1024)))
  await fs.writeFile(file, await large.save())
  const largePage = await browser.newPage()
  largePage.setDefaultTimeout(8000)
  largePage.on('pageerror', error => errors.push(error.message))
  await largePage.addInitScript("localStorage.setItem('mew:locale','en')")
  readonly = false
  conflict = false
  failRange = true
  await largePage.goto(origin)
  await largePage.locator('.pdf-empty[role="alert"]').waitFor()
  failRange = false
  reads.length = 0
  await largePage.getByRole('button', { name: 'Retry', exact: true }).click()
  await largePage.locator('.pdf-text-layer').filter({ hasText: 'Range test' }).waitFor()
  assert.deepEqual(reads[0], initialRead)
  assert.ok(reads.length >= 2 && reads.length <= 3, JSON.stringify(reads))
  assert.ok(reads.slice(1).every(read => read.revision && read.range && read.range !== initialRead.range))
  await largePage.getByRole('button', { name: 'Edit', exact: true }).click()
  await largePage.locator('.pdf-live').click({ position: { x: 100, y: 100 } })
  failRange = true
  await largePage.getByRole('button', { name: 'Save PDF', exact: true }).click()
  await largePage.locator('.pdf-empty[role="alert"]').waitFor()
  failRange = false
  await largePage.getByRole('button', { name: 'Retry', exact: true }).click()
  await largePage.getByText('Unsaved annotations', { exact: true }).waitFor()
  await largePage.getByRole('button', { name: 'Save PDF', exact: true }).click()
  await largePage.getByText('Saved in PDF', { exact: true }).waitFor()
  assert.equal((await PDFDocument.load(await fs.readFile(file))).getPage(0).node.Annots()!.size(), 1)
  await largePage.close()

  assert.deepEqual(errors, [], 'no JavaScript or CSP errors')
  t.diagnostic(`Mounted pages: ${await page.locator('.pdf-page').count()}; canvas pixels: ${canvasPixels}`)
})
