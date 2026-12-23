import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'rolldown'
import { chromium } from 'playwright-core'
import { domBrowserExecutable } from '../../server/browser-dom-executable.ts'

const path = (name: string) => JSON.stringify(new URL(name, import.meta.url).pathname)

test('video settings show a compressed frame at once, then the compressed video', { skip: !domBrowserExecutable(), timeout: 60000 }, async () => {
  const source = `
import React from ${JSON.stringify(import.meta.resolve('react'))};
import {createRoot} from ${JSON.stringify(import.meta.resolve('react-dom/client'))};
import {AgentMediaPrepDialog} from ${path('./AgentMediaPrepDialog.tsx')};
import {muxWebm} from ${path('../utils/webm-muxer.ts')};
const W=640,H=360,FPS=30,SECONDS=3,blocks=[];
const encoder=new VideoEncoder({output:c=>{const data=new Uint8Array(c.byteLength);c.copyTo(data);blocks.push({track:'video',timestampMs:Math.round(c.timestamp/1000),isKey:c.type==='key',data})},error:e=>{window.failure=String(e)}});
encoder.configure({codec:'vp8',width:W,height:H,bitrate:8e6,framerate:FPS});
const canvas=new OffscreenCanvas(W,H),ctx=canvas.getContext('2d');
let seed=7;const random=()=>(seed=seed*16807%2147483647)/2147483647;
const dots=Array.from({length:1500},()=>[random()*W,random()*H,random()*360]);
(async()=>{
  for(let i=0;i<FPS*SECONDS;i++){
    ctx.fillStyle='#222';ctx.fillRect(0,0,W,H);
    for(const [x,y,h] of dots){ctx.fillStyle='hsl('+h+' 80% 60%)';ctx.fillRect((x+i*3)%W,y,6,6)}
    ctx.fillStyle='#fff';ctx.font='60px sans-serif';ctx.fillText(String(i),40,200);
    const frame=new VideoFrame(canvas,{timestamp:Math.round(i/FPS*1e6)});encoder.encode(frame,{keyFrame:i%30===0});frame.close();
  }
  await encoder.flush();
  const file=new File([muxWebm({video:{codec:'V_VP8',width:W,height:H},blocks,durationMs:SECONDS*1000})],'clip.webm',{type:'video/webm'});
  window.inputSize=file.size;
  const create=URL.createObjectURL.bind(URL);window.blobs=new Map();URL.createObjectURL=b=>{const u=create(b);window.blobs.set(u,b);return u};
  createRoot(document.getElementById('root')).render(<React.StrictMode><AgentMediaPrepDialog files={[file]} onCancel={()=>{}} onConfirm={files=>{window.result=files[0]}}/></React.StrictMode>);
})();`
  const result = await build({ input: 'virtual:media.tsx', write: false, platform: 'browser', output: { format: 'esm' }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('development') } }, onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning) }, plugins: [{ name: 'fixture', resolveId(id) { if (id === 'virtual:media.tsx') return id; if (id.endsWith('.css')) return 'virtual:style' }, load(id) { if (id === 'virtual:media.tsx') return source; if (id === 'virtual:style') return '' } }] })
  const chunks = result.output.filter(item => item.type === 'chunk'), entry = chunks.find(item => item.isEntry)!
  const css = '.absolute{position:absolute}.relative{position:relative}.inset-0{inset:0}.h-full{height:100%}.w-full{width:100%}.object-contain{object-fit:contain}.invisible{visibility:hidden}'
  const browser = await chromium.launch({ executablePath: domBrowserExecutable(), chromiumSandbox: true })
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 900 } })
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    // WebCodecs needs a secure context.
    await page.route('https://media.test/**', route => { const chunk = chunks.find(item => `/${item.fileName}` === new URL(route.request().url()).pathname); return chunk ? route.fulfill({ contentType: 'text/javascript', body: chunk.code }) : route.fulfill({ contentType: 'text/html', body: `<style>${css}</style><div id="root"></div><script type="module" src="/${entry.fileName}"></script>` }) })
    await page.goto('https://media.test/')
    const stage = page.locator('[data-media-prep-video]')
    const state = (value: string) => page.locator(`[data-media-prep-video][data-preview="${value}"]`).waitFor({ timeout: 8000 }).catch(async error => {
      const detail = await page.evaluate(`JSON.stringify({ previews: window.previews, failure: window.failure, text: document.querySelector('[data-media-prep-dialog]')?.innerText, videos: [...document.querySelectorAll('video')].map(v => [v.currentTime, v.paused, v.readyState]) })`)
      throw new Error(`Preview never became ${value}: ${detail} ${errors.join('; ')}`, { cause: error })
    })
    const sliders = page.locator('input[type="range"]')
    const setSlider = (index: number, value: string) => sliders.nth(index).evaluate((el, next) => {
      const input = el as HTMLInputElement
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!
      setter.call(input, next)
      input.dispatchEvent(new (input.ownerDocument.defaultView as unknown as { Event: typeof Event }).Event('input', { bubbles: true }))
    }, value)

    // Default settings are previewed too.
    await state('compressed')
    const videos = stage.locator('video')
    assert.equal(await videos.count(), 2)
    const width = (await stage.boundingBox())!.width

    // Changing quality while playing pauses at the playhead and never falls back to the original.
    await videos.nth(1).evaluate(el => { const video = el as HTMLVideoElement; video.currentTime = 1; return video.play() })
    await page.waitForTimeout(400)
    await stage.evaluate(el => {
      const log: string[] = [el.getAttribute('data-preview')!]
      const view = el.ownerDocument.defaultView as unknown as { previews: string[]; MutationObserver: typeof MutationObserver }
      view.previews = log
      new view.MutationObserver(() => log.push(el.getAttribute('data-preview')!)).observe(el, { attributes: true, attributeFilter: ['data-preview'] })
    })
    await setSlider(0, '40')
    await setSlider(1, '20')
    await state('frame')
    assert.equal(await videos.first().evaluate(el => (el as HTMLVideoElement).paused), true)
    // The held picture is replaced by a frame encoded at the reduced output size.
    await page.waitForFunction(`document.querySelector('[data-media-prep-video] canvas').width === 256`)
    const held = await videos.first().evaluate(el => (el as HTMLVideoElement).currentTime)
    assert.ok(held > 0.9 && held < 2.9, `playhead ${held}`)
    await page.evaluate(`{const c=document.querySelector('[data-media-prep-video] canvas');window.still=c.getContext('2d').getImageData(0,0,c.width,c.height).data}`)
    await state('compressed')
    assert.deepEqual([...new Set(await page.evaluate('window.previews') as string[])], ['compressed', 'frame'])
    assert.ok(Math.abs((await stage.boundingBox())!.width - width) < 1)
    assert.ok(Math.abs(await videos.nth(1).evaluate(el => (el as HTMLVideoElement).currentTime) - held) < 0.1)

    // The still resembles the final encode more than the uncompressed picture does.
    const [stillError, sourceError] = await page.evaluate(`(()=>{
      const [original,compressed]=document.querySelectorAll('[data-media-prep-video] video');
      const read=v=>{const c=new OffscreenCanvas(256,144).getContext('2d');c.drawImage(v,0,0,256,144);return c.getImageData(0,0,256,144).data};
      const error=(a,b)=>{let sum=0;for(let i=0;i<a.length;i++)sum+=(a[i]-b[i])**2;return sum/a.length};
      const final=read(compressed);return [error(window.still,final),error(read(original),final)]})()`) as [number, number]
    assert.ok(stillError < sourceError, `${stillError} < ${sourceError}`)

    // Comparison keeps the playhead.
    await page.getByRole('button', { name: /원본 보기|Show original/ }).click()
    await state('original')
    assert.ok(Math.abs(await videos.first().evaluate(el => (el as HTMLVideoElement).currentTime) - held) < 0.1)
    await page.getByRole('button', { name: /압축 결과 보기|Show compressed result/ }).click()
    await state('compressed')

    // Speed changes map the playhead; attaching reuses the previewed file.
    await setSlider(2, '2')
    await state('frame')
    await state('compressed')
    assert.ok(Math.abs(await videos.nth(1).evaluate(el => (el as HTMLVideoElement).currentTime) * 2 - held) < 0.15)
    await page.locator('[data-dialog-autofocus]').click()
    await page.waitForFunction('window.result')
    assert.equal(await page.evaluate(`window.blobs.get(document.querySelectorAll('[data-media-prep-video] video')[1].src) === window.result`), true)
    assert.ok(await page.evaluate('window.result.size < window.inputSize'))


    // Attaching mid-encode adopts the background encode, including after a trim.
    await page.reload()
    await state('compressed')
    await page.locator('[role="slider"]').first().press('ArrowRight')
    await state('frame')
    await page.waitForFunction(`/[1-9]/.test(document.querySelector('[data-media-prep-encoding]')?.textContent ?? '')`)
    await page.locator('[data-dialog-autofocus]').click()
    await page.waitForFunction('window.result')
    await page.waitForFunction('[...window.blobs.values()].includes(window.result)')
    assert.equal(await page.evaluate('window.result.type'), 'video/webm')
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})
