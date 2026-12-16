import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { build } from 'rolldown'
import { chromium } from 'playwright-core'
import { domBrowserExecutable } from '../../server/browser-dom-executable.ts'

test('images are drawn on inside the media preparation dialog', { skip: !domBrowserExecutable(), timeout: 30000 }, async () => {
  const source = `
import React from ${JSON.stringify(import.meta.resolve('react'))};
import {createRoot} from ${JSON.stringify(import.meta.resolve('react-dom/client'))};
import {AgentMediaPrepDialog} from ${JSON.stringify(new URL('./AgentMediaPrepDialog.tsx', import.meta.url).pathname)};
const nativeFetch = window.fetch;
window.fetch = (url, options) => String(url).startsWith('blob:') ? Promise.reject(new TypeError('Failed to fetch')) : nativeFetch(url, options);
const canvas=document.createElement('canvas');canvas.width=30;canvas.height=20;canvas.getContext('2d').fillRect(0,0,30,20);
canvas.toBlob(blob=>{const files=[new File([blob],'input.png',{type:'image/png'}),new File(['hello'],'notes.txt',{type:'text/plain'})];createRoot(document.getElementById('root')).render(<React.StrictMode><AgentMediaPrepDialog files={files} onCancel={()=>{}} onConfirm={files=>{window.result=files.map(f=>({name:f.name,type:f.type,size:f.size}));files[0].arrayBuffer().then(b=>createImageBitmap(new Blob([b],{type:files[0].type}))).then(i=>{window.dims=[i.width,i.height];const c=new OffscreenCanvas(i.width,i.height).getContext('2d');c.drawImage(i,0,0);const d=c.getImageData(0,0,i.width,i.height).data;window.red=d.some((v,k)=>k%4===0&&v>150&&d[k+1]<110)})}}/></React.StrictMode>)});`
  const result = await build({ input: 'virtual:media.tsx', write: false, platform: 'browser', output: { format: 'esm' }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('development') } }, onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning) }, plugins: [{ name: 'fixture', resolveId(id) { if (id === 'virtual:media.tsx') return id; if (id.endsWith('.css')) return 'virtual:style' }, load(id) { if (id === 'virtual:media.tsx') return source; if (id === 'virtual:style') return '' } }] })
  const chunks = result.output.filter(item => item.type === 'chunk'), entry = chunks.find(item => item.isEntry)!
  // The canvas needs its real layout to receive pointer input.
  const css = readFileSync(new URL('./drawing/drawing.css', import.meta.url), 'utf8')
  const browser = await chromium.launch({ executablePath: domBrowserExecutable(), chromiumSandbox: true })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    await page.route('http://media.test/**', route => { const chunk = chunks.find(item => `/${item.fileName}` === new URL(route.request().url()).pathname); return chunk ? route.fulfill({ contentType: 'text/javascript', body: chunk.code }) : route.fulfill({ contentType: 'text/html', body: `<style>${css}[data-media-prep-canvas]{height:400px;width:100%}</style><div id="root"></div><script type="module" src="/${entry.fileName}"></script>` }) })
    await page.goto('http://media.test/')
    // The canvas is part of the preparation dialog: no edit button, no second dialog.
    const canvas = page.locator('[data-media-prep-canvas] [data-drawing-canvas]')
    await page.locator('[data-media-prep-canvas] .drawing-stage:not([inert])').waitFor()
    assert.equal(await page.locator('[role="dialog"]').count(), 1)
    assert.equal(await page.locator('.drawing-toolbar .drawing-paint-buttons').count(), 0)
    assert.equal(await page.locator('[role="group"] button[aria-pressed]').count(), 0)
    const toolbar = page.locator('.drawing-toolbar')
    const history = toolbar.locator('.drawing-bottom-left button')
    const view = toolbar.locator('.drawing-bottom-right button')
    assert.equal(await history.count(), 2)
    assert.equal(await view.count(), 7)
    for (const width of [900, 340, 390]) {
      await page.setViewportSize({ width, height: 844 })
      const bar = (await toolbar.boundingBox())!
      const stage = (await canvas.boundingBox())!
      assert.equal(bar.x, stage.x)
      assert.equal(bar.width, stage.width)
      assert.equal(bar.y + bar.height, stage.y)
      assert.equal(await toolbar.locator('button').evaluateAll(buttons => buttons.every(button => {
        const rect = button.getBoundingClientRect()
        const parent = button.closest('[role="toolbar"]')!.getBoundingClientRect()
        return rect.left >= parent.left && rect.right <= parent.right && rect.bottom <= parent.bottom
      })), true)
      const tools = (await toolbar.locator('.drawing-tool-list').boundingBox())!
      const controls = (await view.first().boundingBox())!
      assert.equal(controls.y >= tools.y + tools.height, width < 900)
    }
    await view.first().click()
    assert.equal(await page.locator('.drawing-grid-settings').isVisible(), true)
    await view.first().click()
    await view.nth(5).click()
    assert.equal(await toolbar.locator('.drawing-zoom').textContent(), '120%')
    await toolbar.locator('.drawing-zoom').click()
    const widths = page.locator('.drawing-stroke-presets')
    assert.equal(await widths.count(), 0)
    const tools = page.locator('.drawing-tool-list button')
    for (const index of [5, 2, 3, 4, 6, 5]) {
      await tools.nth(index).click()
      assert.equal(await widths.isVisible(), true)
    }
    await widths.locator('button').nth(1).click()
    const box = (await canvas.locator('[data-canvas-bounds]').boundingBox())!
    const stageBox = (await canvas.boundingBox())!
    assert.ok(Math.abs(box.x + box.width / 2 - stageBox.x - stageBox.width / 2) < 1)
    assert.ok(Math.abs(box.y + box.height / 2 - stageBox.y - stageBox.height / 2) < 1)
    await page.mouse.move(box.x + box.width / 2 - 5, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + 5, box.y + box.height / 2, { steps: 4 })
    await page.mouse.up()
    assert.equal(await widths.count(), 0)
    // Attach immediately, before the debounced export, so confirm must flush the stroke itself.
    await page.locator('[data-dialog-autofocus]').click()
    await page.waitForFunction('window.result')
    const files = await page.evaluate('window.result') as Array<{name: string; type: string; size: number}>
    assert.equal(files.length, 2)
    assert.equal(files[0].type, 'image/png')
    assert.equal(files[1].name, 'notes.txt')
    await page.waitForFunction('window.dims')
    assert.deepEqual(await page.evaluate('window.dims'), [30, 20])
    assert.equal(await page.evaluate('window.red'), true)
  } finally { await browser.close() }
})
