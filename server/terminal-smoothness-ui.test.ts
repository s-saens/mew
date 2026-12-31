import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('terminal keeps composed Hangul in place and avoids redundant redraws, resizes and scroll jumps', { timeout: 30_000 }, async () => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {TmuxTerminal} from '${root}/packages/tmux-term/src/TmuxTerminal.tsx';
window.sent=[];
class Socket {static OPEN=1;readyState=0;constructor(){window.socket=this;setTimeout(()=>{this.readyState=1;this.onopen?.();this.emit('$ ')})}emit(data){this.onmessage?.({data:new TextEncoder().encode(data).buffer})}send(data){window.sent.push(JSON.parse(data))}close(){}}
window.WebSocket=Socket;
createRoot(document.getElementById('root')).render(<TmuxTerminal sessionName="smooth-fixture" inputPlaceholder="Message"/>);`
  const bundle = await build({ input: 'virtual:smooth.tsx', write: false, platform: 'browser', logLevel: 'silent', output: { format: 'iife', codeSplitting: false }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{ name: 'fixture', resolveId(id) { if (id === 'virtual:smooth.tsx') return id; if (id.endsWith('.css')) return 'virtual:style' }, load(id) { if (id === 'virtual:smooth.tsx') return source; if (id === 'virtual:style') return '' } }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const css = (await Promise.all(['node_modules/@xterm/xterm/css/xterm.css', 'packages/tmux-term/src/terminal.css'].map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const browser = await connectTestBrowser()
  try {
    const page = await browser.newPage({ viewport: { width: 600, height: 500 }, hasTouch: true })
    page.setDefaultTimeout(3000)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('http://mew-smooth.test/**', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="dark" style="--color-surface-deep:#101010;--color-ink:#eeeeee"><meta charset="utf-8"><style>${css}\nhtml,body{margin:0}#root{width:600px;height:400px}.mew-tmux-terminal,.mew-tmux-terminal>div:first-child>div:first-child{height:100%}.mew-tmux-terminal{display:flex;flex-direction:column}.mew-tmux-terminal>div:first-child{flex:1;min-height:0;overflow:hidden}</style><div id="root"></div><script>${chunk.code}</script></html>` }))
    await page.goto('http://mew-smooth.test/')
    const cdp = await page.context().newCDPSession(page)
    const settle = () => page.evaluate('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))')
    const emit = async (data: string) => { await page.evaluate(`socket.emit(${JSON.stringify(data)})`); await settle() }
    const compose = (text: string) => cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
    const box = (selector: string) => page.evaluate(`(()=>{const r=document.querySelector('${selector}').getBoundingClientRect();return {left:r.left,right:r.right,width:r.width}})()`) as Promise<{ left: number; right: number; width: number }>
    const near = (a: number, b: number, message: string) => assert.ok(Math.abs(a - b) < 1, `${message}: ${a} / ${b}`)
    const pending = page.locator('.mew-pending-echo')

    await page.locator('.xterm-rows').getByText('$').waitFor()
    await settle()
    await page.locator('.xterm-helper-textarea').focus()
    await compose('한')
    const first = await box('.composition-view')
    assert.equal(await page.locator('.composition-view').evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).backgroundColor), 'rgb(16, 16, 16)')
    await cdp.send('Input.insertText', { text: '한' })
    await compose('글')
    await settle()
    assert.equal(await pending.textContent(), '한', 'the committed syllable stays visible before the server echoes it')
    near((await box('.mew-pending-echo')).left, first.left, 'the committed syllable does not move')
    const next = await box('.composition-view')
    const cellWidth = (await box('.mew-pending-echo')).width / 2
    near(next.left, (await box('.mew-pending-echo')).right, 'the next syllable is composed after the committed one')
    await emit('한')
    assert.equal(await pending.isHidden(), true, 'the echo replaces the local text')
    near((await box('.composition-view')).left, next.left, 'the echo does not shift the syllable being composed')
    await cdp.send('Input.insertText', { text: '글' })
    await settle()
    assert.equal(await pending.textContent(), '글')
    await page.keyboard.press('Enter')
    await settle()
    assert.equal(await pending.isHidden(), true, 'a control key discards the local text')
    await compose('암')
    await cdp.send('Input.insertText', { text: '암' })
    await settle()
    assert.equal(await pending.isVisible(), true)
    await page.waitForTimeout(1100)
    assert.equal(await pending.isHidden(), true, 'text that is never echoed does not stay on screen')

    // 루트 style 변경은 색이 달라질 때만 터미널을 다시 칠한다
    await page.evaluate(`window.styles=0;new MutationObserver(()=>window.styles++).observe(document.querySelector('.xterm-screen'),{subtree:true,childList:true,characterData:true,attributes:false})`)
    await page.evaluate(`for(let i=0;i<5;i++)document.documentElement.style.setProperty('--app-height',i+'px')`)
    await settle()
    assert.equal(await page.evaluate('window.styles'), 0, 'viewport changes do not reapply the theme')
    await page.evaluate(`document.documentElement.style.setProperty('--color-ink','#ff0000')`)
    await settle()
    assert.notEqual(await page.evaluate('window.styles'), 0, 'a color change still reaches the terminal')

    // 연속 크기 변화는 처음과 마지막만 서버로 간다
    await page.waitForTimeout(120)
    await page.evaluate(`window.sent=[];(async()=>{for(let i=1;i<=12;i++){document.getElementById('root').style.width=600-i*20+'px';await new Promise(requestAnimationFrame)}})()`)
    await page.waitForTimeout(400)
    const resizes = await page.evaluate(`sent.filter(m=>m.type==='resize')`) as { cols: number }[]
    assert.ok(resizes.length >= 1 && resizes.length <= 2, `resize messages: ${resizes.length}`)
    near(await page.evaluate(`document.querySelector('.xterm-screen').offsetWidth/${resizes.at(-1)!.cols}`) as number, cellWidth, 'the final size fills the panel')

    // 스크롤백: 손가락을 따라가고, 튕기면 이어서 미끄러지고, 휠은 중간 줄을 거친다
    await emit(Array.from({ length: 300 }, (_, i) => `row${i}`).join('\r\n'))
    const top = async () => Number((await page.locator('.xterm-rows > div').first().textContent())!.replace('row', ''))
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x: 100, y }] })
    const rowHeight = await page.locator('.xterm-rows > div').first().evaluate(el => el.getBoundingClientRect().height)
    const start = await top()
    await touch('touchStart', 60)
    for (let y = 70; y <= 160; y += 10) await touch('touchMove', y)
    await page.waitForTimeout(100)
    await touch('touchEnd')
    await settle()
    assert.ok(Math.abs(start - await top() - 100 / rowHeight) <= 1, 'a held drag moves by the finger distance')
    const held = await top()
    await page.waitForTimeout(100)
    assert.equal(await top(), held, 'releasing a held finger does not glide')
    await touch('touchStart', 60)
    for (let y = 80; y <= 200; y += 20) await touch('touchMove', y)
    await touch('touchEnd')
    await page.waitForTimeout(400)
    assert.ok(held - await top() > 140 / rowHeight + 2, 'a flick keeps gliding')
    await page.reload()
    await page.locator('.xterm-rows').getByText('$').waitFor()
    await emit(Array.from({ length: 300 }, (_, i) => `row${i}`).join('\r\n'))
    await page.evaluate(`window.tops=new Set();(function sample(){tops.add(document.querySelector('.xterm-rows > div').textContent);requestAnimationFrame(sample)})()`)
    await page.mouse.move(100, 100)
    await page.mouse.wheel(0, -120)
    await page.waitForTimeout(300)
    assert.ok(await page.evaluate('tops.size') as number > 2, 'a wheel notch passes through intermediate rows')
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})
