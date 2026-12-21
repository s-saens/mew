import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')
const initialMarkdown = 'Before image\n\n<img src="/original.png" alt="Sample photo" title="Original title" width="180">\n\nAfter image'

test('attachment editing uses the real drawing canvas, preserves image attributes and rejects stale saves', { timeout: 90_000 }, async t => {
  const source = `
import React from 'react';import {createRoot} from 'react-dom/client';
import {Editor} from '${root}/packages/editor/src/Editor.tsx';
import {useEditorMediaPreparation} from '${root}/src/components/use-editor-media-preparation.tsx';
import {AttachmentMediaEditor} from '${root}/src/components/AttachmentMediaEditor.tsx';
import {DrawingEditor} from '${root}/src/components/drawing/DrawingEditor.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');
const shared=location.search==='?shared';
const initial=${JSON.stringify(initialMarkdown)}.replace('/original.png',shared?'/api/raw?path=assets%2Fphoto.png&project=.workspace':'/original.png');
function Fixture(){
 const [file,setFile]=React.useState('first.md'),[readOnly,setReadOnly]=React.useState(false),[documents,setDocuments]=React.useState({});
 const media=useEditorMediaPreparation(file);
 const api=React.useMemo(()=>({
  fetchFile:async()=>({path:'',content:'',editable:true}),fetchLinkPreview:async()=>({title:null,description:null}),db:{},
  uploadAsset:async file=>{const response=await fetch('/upload',{method:'POST',body:file});const body=await response.json();if(!response.ok)throw Error(body.error);return body}
 }),[]);
 return <div style={{height:'100dvh',display:'flex',flexDirection:'column'}}>
  <nav><button onClick={()=>setReadOnly(value=>!value)}>Readonly</button><button onClick={()=>setFile(value=>value==='first.md'?'second.md':'first.md')}>Switch file</button>
  <button onClick={()=>setDocuments({})}>Reset</button><output data-file>{file}</output></nav>
  <div style={{flex:1,minHeight:0}}><Editor path={file} api={api} readOnly={readOnly} showMobileKeyBar={false}
   value={documents[file]??initial} onChange={value=>setDocuments(previous=>({...previous,[file]:value}))}
   prepareMedia={media.prepareMedia}
   renderDrawingEditor={options=>shared?<AttachmentMediaEditor {...options} context="document" projectRoot="/workspace"/>:<DrawingEditor {...options} context="document" projectRoot="/workspace"/>}/></div>
  {media.dialog}<output data-markdown style={{display:'none'}}>{documents[file]??initial}</output>
 </div>
}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const candidates = [source], styles: string[] = []
  const bundle = await build({
    onLog(level, log, handler) { if (log.code !== 'MODULE_LEVEL_DIRECTIVE') handler(level, log) },
    input: 'virtual:image-editing.tsx', write: false, platform: 'browser', output: { format: 'esm' },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    plugins: [{ name: 'image-editing-fixture', resolveId(id) { if (id === 'virtual:image-editing.tsx') return id }, async load(id) {
      if (id === 'virtual:image-editing.tsx') return source
      if (id.endsWith('.tsx')) candidates.push(await fs.readFile(id, 'utf8'))
      if (id.endsWith('.css')) { styles.push(await fs.readFile(id, 'utf8')); return { code: '', moduleType: 'js' } }
    } }],
  })
  const chunks = bundle.output.filter(item => item.type === 'chunk'), entry = chunks.find(item => item.isEntry)!
  const scripts = new Map(chunks.map(item => [`/${item.fileName}`, item.code]))
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const css = compiler.build([...new Set(candidates.join('\n').match(/[A-Za-z0-9_@!&:/.[\]()%,-]+/g) ?? [])]) + styles.join('\n')
  const browser = await connectTestBrowser()
  t.after(() => browser.close())

  for (const width of [1100, 390]) await t.test(`${width}px`, async () => {
    const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width === 390, locale: 'ko-KR', reducedMotion: 'reduce' })
    page.setDefaultTimeout(5000)
    const errors: string[] = [], uploads: Buffer[] = [], drawingRequests: string[] = []
    const replacements: string[] = []
    let deny = false, hold = false, releaseUpload: (() => void) | undefined
    page.on('pageerror', error => errors.push(error.message))
    await page.setContent('<div id="png-fixture"></div>')
    const png = Buffer.from(await page.locator('#png-fixture').evaluate(element => {
      const canvas = element.ownerDocument.createElement('canvas')
      canvas.width = 240; canvas.height = 160
      const context = canvas.getContext('2d')!
      context.fillStyle = '#e53935'; context.fillRect(0, 0, 120, 160)
      context.fillStyle = '#1e88e5'; context.fillRect(120, 0, 120, 160)
      return canvas.toDataURL('image/png').split(',')[1]
    }), 'base64')
    await page.route('https://mew-image-editing.test/**', async route => {
      const url = new URL(route.request().url())
      if (url.pathname === '/upload') {
        uploads.push(route.request().postDataBuffer()!)
        if (hold) { hold = false; await new Promise<void>(resolve => { releaseUpload = resolve }) }
        return deny ? route.fulfill({ status: 503, json: { error: 'Photo upload unavailable' } })
          : route.fulfill({ json: { url: `/edited.png?attempt=${uploads.length}`, name: 'edited.png', mimetype: 'image/png' } })
      }
      if (url.pathname === '/api/upload-into') {
        replacements.push(route.request().postDataBuffer()!.toString('latin1'))
        return route.fulfill({ json: { relPath: 'assets/photo.png' } })
      }
      if (url.pathname === '/api/raw' || url.pathname === '/original.png') return route.fulfill({ contentType: 'image/png', body: png })
      if (url.pathname === '/edited.png') return route.fulfill({ contentType: 'image/png', body: uploads[Number(url.searchParams.get('attempt')) - 1] })
      if (scripts.has(url.pathname)) return route.fulfill({ contentType: 'text/javascript', body: scripts.get(url.pathname)! })
      if (url.pathname.startsWith('/api/')) {
        if (url.pathname.startsWith('/api/agent/drawings')) drawingRequests.push(url.pathname)
        return route.fulfill({ json: { drawings: [], projectRoot: '/workspace' } })
      }
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="dark" lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}\nhtml,body,#root{height:100%;margin:0}</style><div id="root"></div><script type="module" src="/${entry.fileName}"></script></html>` })
    })
    const editor = page.locator('.tiptap'), image = editor.getByRole('img', { name: 'Sample photo', exact: true })
    const preview = page.getByRole('dialog', { name: 'Sample photo 사진 미리보기', exact: true })
    const drawing = page.getByRole('dialog', { name: '그림판', exact: true }), canvas = drawing.locator('[data-drawing-canvas]')
    const enlarge = page.getByRole('button', { name: '사진 확대', exact: true })
    const openDrawing = async () => {
      await enlarge.click(); await preview.waitFor()
      await preview.getByRole('button', { name: '사진 편집', exact: true }).click()
      await drawing.waitFor()
      await canvas.locator('[data-drawing-object] image').waitFor()
      await drawing.getByRole('button', { name: '저장', exact: true }).waitFor({ state: 'visible' })
    }
    const closePreview = async () => {
      await preview.waitFor()
      await preview.getByRole('button', { name: '사진 미리보기 닫기', exact: true }).click()
      await preview.waitFor({ state: 'detached' })
    }
    try {
      await page.goto('https://mew-image-editing.test/')
      await image.waitFor()
      await page.getByRole('button', { name: 'Readonly', exact: true }).click()
      assert.equal(await editor.getAttribute('contenteditable'), 'false')
      await enlarge.click(); await preview.waitFor()
      assert.equal(await preview.getByRole('button', { name: '사진 편집', exact: true }).count(), 0)
      await closePreview()
      await page.getByRole('button', { name: 'Readonly', exact: true }).click()

      await openDrawing()
      const bounds = canvas.locator('[data-canvas-bounds]')
      assert.deepEqual(await bounds.evaluate(element => Object.fromEntries(['x', 'y', 'width', 'height'].map(key => [key, Number(element.getAttribute(key))]))), { x: -120, y: -80, width: 240, height: 160 })
      assert.equal(await canvas.locator('[data-drawing-object] image').getAttribute('width'), '240')
      assert.equal(await canvas.locator('[data-drawing-object] image').getAttribute('height'), '160')
      assert.match(await canvas.locator('[data-drawing-object] image').getAttribute('href') ?? '', /^data:image\/png;base64,/)
      await drawing.getByRole('button', { name: '닫기', exact: true }).click()
      await drawing.waitFor({ state: 'detached' })
      assert.equal(await image.getAttribute('src'), '/original.png')
      assert.equal(uploads.length, 0)
      await closePreview()

      await openDrawing()
      await canvas.press('b')
      const box = await bounds.boundingBox(); assert.ok(box)
      await page.mouse.move(box.x + 30, box.y + 30); await page.mouse.down()
      await page.mouse.move(box.x + 90, box.y + 60, { steps: 8 }); await page.mouse.up()
      assert.equal(await canvas.locator('[data-drawing-object]').count(), 2)
      await page.screenshot({ path: `/tmp/mew-image-editing-${width}.png` })
      await drawing.getByRole('button', { name: '저장', exact: true }).click()
      await drawing.waitFor({ state: 'detached' })
      await closePreview()
      assert.equal(await image.getAttribute('src'), '/edited.png?attempt=1')
      assert.equal(await image.getAttribute('alt'), 'Sample photo')
      assert.equal(await image.getAttribute('title'), 'Original title')
      assert.equal(await image.evaluate(element => (element as unknown as { style: { width: string } }).style.width), '180px')
      assert.equal(uploads[0].readUInt32BE(16), 480, 'PNG export uses the source canvas width at scale 2 without padding')
      assert.equal(uploads[0].readUInt32BE(20), 320, 'PNG export uses the source canvas height at scale 2 without padding')
      const markdown = await page.locator('[data-markdown]').textContent() ?? ''
      assert.match(markdown, /<img src="\/edited\.png\?attempt=1" alt="Sample photo" title="Original title" width="180">/)

      await page.getByRole('button', { name: 'Reset', exact: true }).click()
      await openDrawing()
      deny = true
      await drawing.getByRole('button', { name: '저장', exact: true }).click()
      await drawing.getByRole('alert').getByText('Photo upload unavailable', { exact: true }).waitFor()
      assert.equal(await drawing.count(), 1)
      assert.equal(await image.getAttribute('src'), '/original.png')
      assert.equal(await canvas.locator('[data-drawing-object]').count(), 1)
      deny = false
      await drawing.getByRole('button', { name: '저장', exact: true }).click()
      await drawing.waitFor({ state: 'detached' })
      await closePreview()
      assert.equal(await image.getAttribute('src'), '/edited.png?attempt=3')

      await page.getByRole('button', { name: 'Reset', exact: true }).click()
      await openDrawing()
      hold = true
      const requested = page.waitForRequest('**/upload')
      await drawing.getByRole('button', { name: '저장', exact: true }).click()
      await requested
      await page.getByRole('button', { name: 'Switch file', exact: true }).evaluate(element => (element as unknown as { click: () => void }).click())
      await drawing.waitFor({ state: 'detached' })
      assert.equal(await page.locator('[data-file]').textContent(), 'second.md')
      const completed = page.waitForResponse('**/upload')
      assert.ok(releaseUpload); releaseUpload()
      await completed
      await page.waitForTimeout(50)
      assert.equal(await image.getAttribute('src'), '/original.png', 'a late upload cannot replace an image in the next file with the same stable API')
      await page.getByRole('button', { name: 'Switch file', exact: true }).click()
      assert.equal(await image.getAttribute('src'), '/original.png', 'the stale upload also leaves the original file unchanged')

      hold = false
      await openDrawing()
      const handleCursor = (dir: string) => canvas.locator(`[data-canvas-resize="${dir}"]`).evaluate(el => (el.ownerDocument.defaultView as unknown as { getComputedStyle: (node: unknown) => { cursor: string } }).getComputedStyle(el).cursor)
      assert.equal(await handleCursor('e'), 'ew-resize')
      assert.equal(await handleCursor('s'), 'ns-resize')
      assert.equal(await handleCursor('se'), 'nwse-resize')
      assert.equal(await handleCursor('ne'), 'nesw-resize')

      const samplePngPixel = (pngBuf: Buffer, side: 'left' | 'right') => page.locator('body').evaluate(async (body, args) => {
        const doc = body.ownerDocument
        const img = doc.createElement('img') as unknown as { src: string; decode: () => Promise<void>; naturalWidth: number; naturalHeight: number }
        img.src = `data:image/png;base64,${args.base64}`
        await img.decode()
        const c = doc.createElement('canvas')
        c.width = img.naturalWidth; c.height = img.naturalHeight
        const ctx = c.getContext('2d')!
        ctx.drawImage(img as never, 0, 0)
        const px = args.side === 'right' ? c.width - 4 : 4
        return [...ctx.getImageData(px, Math.floor(c.height / 2), 1, 1).data]
      }, { base64: pngBuf.toString('base64'), side })

      const readCanvasBounds = () => bounds.evaluate(element => Object.fromEntries(['x', 'y', 'width', 'height'].map(key => [key, Number(element.getAttribute(key))])))
      const cropBox = await bounds.boundingBox(); assert.ok(cropBox)
      const eastHandle = await canvas.locator('[data-canvas-resize="e"]').boundingBox(); assert.ok(eastHandle)
      const dragStartX = eastHandle.x + eastHandle.width / 2
      const dragStartY = eastHandle.y + eastHandle.height / 2
      await page.mouse.move(dragStartX, dragStartY)
      await page.mouse.down()
      await page.mouse.move(dragStartX - cropBox.width / 2, dragStartY, { steps: 6 })
      await drawing.locator('.drawing-canvas-size-tip').waitFor()
      await page.mouse.up()

      const cropped = await readCanvasBounds()
      assert.equal(cropped.x, -120, 'dragging the right border keeps the left edge anchored')
      assert.equal(cropped.y, -80)
      assert.equal(cropped.height, 160)
      assert.ok(cropped.width >= 100 && cropped.width <= 130, `expected cropped width near 120, got ${cropped.width}`)

      await canvas.press('Control+z')
      assert.deepEqual(await readCanvasBounds(), { x: -120, y: -80, width: 240, height: 160 }, 'undo restores uncropped canvas')
      await canvas.press('Control+Shift+z')
      assert.deepEqual(await readCanvasBounds(), cropped, 'redo re-applies canvas crop')

      const uploadsBeforeCrop = uploads.length
      await drawing.getByRole('button', { name: '저장', exact: true }).click()
      await drawing.waitFor({ state: 'detached' })
      await closePreview()
      assert.equal(uploads.length, uploadsBeforeCrop + 1)
      const croppedPng = uploads[uploads.length - 1]
      assert.equal(croppedPng.readUInt32BE(16), cropped.width * 2, 'exported PNG width matches cropped canvas width at scale 2')
      assert.equal(croppedPng.readUInt32BE(20), 320, 'exported PNG height matches cropped canvas height at scale 2')
      const rightEdgePixel = await samplePngPixel(croppedPng, 'right')
      assert.ok(rightEdgePixel[0] > 200 && rightEdgePixel[1] < 100 && rightEdgePixel[2] < 100, `expected cropped image to contain only left red half, got rgba(${rightEdgePixel.join(',')})`)

      await page.getByRole('button', { name: 'Reset', exact: true }).click()
      await openDrawing()
      const westBox = await bounds.boundingBox(); assert.ok(westBox)
      const westHandle = await canvas.locator('[data-canvas-resize="w"]').boundingBox(); assert.ok(westHandle)
      const westStartX = westHandle.x + westHandle.width / 2
      const westStartY = westHandle.y + westHandle.height / 2
      await page.mouse.move(westStartX, westStartY)
      await page.mouse.down()
      await page.mouse.move(westStartX + westBox.width / 2, westStartY, { steps: 6 })
      await page.mouse.up()
      const westCropped = await readCanvasBounds()
      assert.equal(westCropped.x + westCropped.width, 120, 'dragging the left border keeps the right edge anchored at 120')
      assert.ok(westCropped.x >= -10 && westCropped.x <= 15, `expected left edge shifted near 0, got ${westCropped.x}`)
      await drawing.getByRole('button', { name: '저장', exact: true }).click()
      await drawing.waitFor({ state: 'detached' })
      await closePreview()
      const blueCropPng = uploads[uploads.length - 1]
      assert.equal(blueCropPng.readUInt32BE(16), westCropped.width * 2)
      assert.equal(blueCropPng.readUInt32BE(20), 320)
      const leftEdgePixel = await samplePngPixel(blueCropPng, 'left')
      assert.ok(leftEdgePixel[2] > 200 && leftEdgePixel[0] < 80, `expected west-cropped image to contain only right blue half, got rgba(${leftEdgePixel.join(',')})`)

      if (width === 390) {
        await page.getByRole('button', { name: 'Reset', exact: true }).click()
        await openDrawing()
        const readView = () => canvas.locator(':scope > g').first().evaluate(el => {
          const match = (el.getAttribute('transform') ?? '').match(/translate\(([-\d.]+)\s+([-\d.]+)\)\s+scale\(([-\d.]+)\)/)
          if (!match) throw new Error(`unexpected world transform: ${el.getAttribute('transform')}`)
          return { x: Number(match[1]), y: Number(match[2]), zoom: Number(match[3]) }
        })
        const imageObject = canvas.locator('[data-drawing-object]').first()
        const initialObjectTransform = await imageObject.getAttribute('transform')
        const initialView = await readView()
        const stageBox = await bounds.boundingBox()
        assert.ok(stageBox)
        const cx = stageBox.x + stageBox.width / 2
        const cy = stageBox.y + stageBox.height / 2
        const session = await page.context().newCDPSession(page)
        try {
          // 1. Staggered 2-finger pan directly on top of the image: finger 1 lands & nudges slightly before finger 2.
          await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx - 35, y: cy - 10, id: 1 }] })
          await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx - 32, y: cy - 8, id: 1 }] })
          await page.waitForTimeout(25)
          await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx - 32, y: cy - 8, id: 1 }, { x: cx + 35, y: cy + 10, id: 2 }] })
          for (let step = 1; step <= 8; step++) {
            const dx = (40 * step) / 8
            const dy = (55 * step) / 8
            await session.send('Input.dispatchTouchEvent', {
              type: 'touchMove',
              touchPoints: [
                { x: cx - 32 + dx, y: cy - 8 + dy, id: 1 },
                { x: cx + 35 + dx, y: cy + 10 + dy, id: 2 },
              ],
            })
          }
          // Lift finger 2 first, then pan slightly with remaining finger 1 before lifting (smooth handoff, no teleport).
          await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: cx + 35 + 40, y: cy + 10 + 55, id: 2 }] })
          for (let step = 1; step <= 3; step++) {
            await session.send('Input.dispatchTouchEvent', {
              type: 'touchMove',
              touchPoints: [{ x: cx - 32 + 40 + (15 * step) / 3, y: cy - 8 + 55 - (10 * step) / 3, id: 1 }],
            })
          }
          await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
          await page.waitForTimeout(30)

          const afterPan = await readView()
          assert.equal(await canvas.locator('[data-resize-handle]').count(), 0, 'two-finger pan on image does not leave image selected')
          assert.equal(await imageObject.getAttribute('transform'), initialObjectTransform, 'two-finger pan does not move the image in world space')
          assert.ok(Math.abs(afterPan.zoom - initialView.zoom) < 0.02, `parallel two-finger pan keeps zoom stable: ${initialView.zoom} -> ${afterPan.zoom}`)
          assert.ok(Math.abs((afterPan.x - initialView.x) - 55) < 5, `expected viewport x delta near +55, got ${afterPan.x - initialView.x}`)
          assert.ok(Math.abs((afterPan.y - initialView.y) - 45) < 5, `expected viewport y delta near +45, got ${afterPan.y - initialView.y}`)

          // 2. Two-finger pinch zoom with an unrelated 3rd finger touch that must not break the active pinch.
          const canvasBox = await canvas.boundingBox()
          assert.ok(canvasBox)
          const midX = canvasBox.x + canvasBox.width / 2
          const midY = canvasBox.y + canvasBox.height / 2
          const beforePinch = await readView()
          const anchorWorldX = (midX - canvasBox.x - beforePinch.x) / beforePinch.zoom
          const anchorWorldY = (midY - canvasBox.y - beforePinch.y) / beforePinch.zoom

          await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: midX - 30, y: midY, id: 10 }] })
          await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: midX - 30, y: midY, id: 10 }, { x: midX + 30, y: midY, id: 11 }] })
          for (let step = 1; step <= 6; step++) {
            const half = 30 + (30 * step) / 6
            await session.send('Input.dispatchTouchEvent', {
              type: 'touchMove',
              touchPoints: [
                { x: midX - half, y: midY, id: 10 },
                { x: midX + half, y: midY, id: 11 },
              ],
            })
          }
          // Unrelated 3rd finger touches down, moves, and lifts during pinch.
          await session.send('Input.dispatchTouchEvent', {
            type: 'touchStart',
            touchPoints: [
              { x: midX - 60, y: midY, id: 10 },
              { x: midX + 60, y: midY, id: 11 },
              { x: midX, y: midY + 90, id: 12 },
            ],
          })
          await session.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [
              { x: midX - 60, y: midY, id: 10 },
              { x: midX + 60, y: midY, id: 11 },
              { x: midX + 20, y: midY + 110, id: 12 },
            ],
          })
          await session.send('Input.dispatchTouchEvent', {
            type: 'touchEnd',
            touchPoints: [{ x: midX + 20, y: midY + 110, id: 12 }],
          })
          await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: midX + 60, y: midY, id: 11 }] })
          await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
          await page.waitForTimeout(30)

          const afterPinch = await readView()
          const expectedZoom = beforePinch.zoom * 2
          assert.ok(Math.abs(afterPinch.zoom - expectedZoom) < 0.05 * expectedZoom, `expected 2x pinch zoom (${expectedZoom}), got ${afterPinch.zoom}`)
          const anchoredScreenX = canvasBox.x + afterPinch.x + anchorWorldX * afterPinch.zoom
          const anchoredScreenY = canvasBox.y + afterPinch.y + anchorWorldY * afterPinch.zoom
          assert.ok(Math.abs(anchoredScreenX - midX) < 4, `pinch midpoint x drifted: ${anchoredScreenX} vs ${midX}`)
          assert.ok(Math.abs(anchoredScreenY - midY) < 4, `pinch midpoint y drifted: ${anchoredScreenY} vs ${midY}`)
          assert.equal(await canvas.locator('[data-drawing-object]').count(), 1)
          assert.equal(await canvas.locator('[data-resize-handle]').count(), 0)
        } finally {
          await session.detach()
        }
        await drawing.getByRole('button', { name: '닫기', exact: true }).click()
        await drawing.waitFor({ state: 'detached' })
        await closePreview()
      }

      await page.goto('https://mew-image-editing.test/?shared')
      await enlarge.click()
      await preview.getByRole('button', { name: '사진 편집' }).click()
      const prep = page.locator('[data-media-prep-dialog]')
      await prep.locator('[data-drawing-object] image').waitFor()
      if (width === 390) {
        const session = await page.context().newCDPSession(page)
        try {
          for (const zoom of ['90%', '125%']) {
            await prep.evaluate((el, value) => { el.ownerDocument.documentElement.style.zoom = value }, zoom)
            await prep.getByRole('button', { name: '모두 보기', exact: true }).click()
            const photo = await prep.locator('[data-drawing-object] image').boundingBox()
            assert.ok(photo)
            const start = { x: photo.x + photo.width * .35, y: photo.y + photo.height * .35 }
            const end = { x: photo.x + photo.width * .7, y: photo.y + photo.height * .7 }
            const stroke = prep.locator('[data-drawing-object] path')
            const checkStroke = async (phase: string) => {
              const rect = await stroke.evaluate(el => el.getBoundingClientRect().toJSON())
              assert.ok(Math.hypot(rect.left - start.x, rect.top - start.y) < 1,
                `${zoom} ${phase} start (${rect.left}, ${rect.top}) should match touch (${start.x}, ${start.y})`)
              assert.ok(Math.hypot(rect.right - end.x, rect.bottom - end.y) < 1,
                `${zoom} ${phase} end (${rect.right}, ${rect.bottom}) should match touch (${end.x}, ${end.y})`)
            }
            await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] })
            await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [end] })
            await stroke.waitFor()
            await checkStroke('preview')
            await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
            await prep.locator('[data-drawing-object][transform] path').waitFor()
            await checkStroke('committed')
            await prep.getByRole('button', { name: '실행 취소', exact: true }).click()
          }
        } finally {
          await session.detach()
          await prep.evaluate(el => { el.ownerDocument.documentElement.style.zoom = '' })
        }
      }
      const scale = prep.locator('input[type=range]').first()
      await scale.press('Home')
      const compressed = prep.locator('[data-compressed-preview][opacity="1"]')
      await compressed.waitFor()
      const frame = await compressed.boundingBox()
      await prep.getByRole('button', { name: '원본 보기', exact: true }).click()
      await compressed.waitFor({ state: 'detached' })
      assert.deepEqual(await prep.locator('[data-canvas-bounds]').boundingBox(), frame)
      await prep.getByRole('button', { name: '압축 결과 보기', exact: true }).click()
      await compressed.waitFor()
      assert.ok(frame)
      const previousUrl = await compressed.getAttribute('href')
      await prep.locator('[data-drawing-canvas]').press('r')
      await page.mouse.move(frame.x + 30, frame.y + 65)
      await page.mouse.down()
      await page.mouse.move(frame.x + 190, frame.y + 105)
      await page.mouse.up()
      await prep.locator('[data-rotate-handle]').waitFor()
      await compressed.waitFor()
      assert.notEqual(await compressed.getAttribute('href'), previousUrl, 'annotations refresh the compressed canvas')
      await prep.locator('[data-dialog-autofocus]').click()
      await preview.waitFor()
      assert.equal(replacements.length, 1)
      assert.match(replacements[0], /name="replaceAsset"\s+assets\/photo.png/)
      assert.match(replacements[0], /Content-Type: image\/png/i)
      assert.match(await image.getAttribute('src') ?? '', /revision=/)
      assert.match(await page.locator('[data-markdown]').textContent() ?? '', /assets%2Fphoto.png/)
      await closePreview()
      const count = uploads.length
      await editor.evaluate(async element => {
        const win = element.ownerDocument.defaultView!
        const clipboardData = new win.DataTransfer()
        const blob = await (await win.fetch('/original.png')).blob()
        clipboardData.items.add(new win.File([blob], 'paste.png', { type: blob.type }))
        const frame = element.ownerDocument.createElement('canvas')
        const stream = frame.captureStream(25)
        const recorder = new win.MediaRecorder(stream, { mimeType: 'video/webm' })
        const recorded = new Promise<File>(resolve => {
          recorder.ondataavailable = (event: { data: Blob }) => resolve(new win.File([event.data], 'movie.webm', { type: 'video/webm' }))
        })
        recorder.start()
        frame.getContext('2d')!.fillRect(0, 0, 20, 20)
        await new Promise(resolve => win.setTimeout(resolve, 180))
        recorder.stop()
        clipboardData.items.add(await recorded)
        for (const track of stream.getTracks()) track.stop()
        element.dispatchEvent(new win.ClipboardEvent('paste', { bubbles: true, clipboardData }))
      })
      await prep.locator('[data-media-prep-canvas]').waitFor()
      await prep.getByText('movie.webm', { exact: true }).first().click()
      await prep.locator('video').first().waitFor()
      await prep.getByRole('button', { name: '취소', exact: true }).click()
      await prep.waitFor({ state: 'detached' })
      assert.equal(uploads.length, count)
      assert.deepEqual(drawingRequests, [], 'document attachment editing never uses agent drawing history')
      assert.deepEqual(errors, [])
    } catch (error) {
      await page.screenshot({ path: `/tmp/mew-image-editing-failure-${width}.png` })
      throw error
    } finally { releaseUpload?.(); await page.close() }
  })
})
