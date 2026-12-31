import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('terminal recovery stays neutral and extra keys preserve the composer draft and focus', { timeout: 30_000 }, async () => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {TmuxTerminal} from '${root}/packages/tmux-term/src/TmuxTerminal.tsx';
window.inputs=[];
window.sockets=[];
class Socket {static OPEN=1;readyState=0;constructor(){window.sockets.push(this)}connect(){this.readyState=1;this.onopen?.();this.onmessage?.({data:'$ terminal ready\\r\\n'})}disconnect(code){this.readyState=3;this.onclose?.(code ? {code} : undefined)}send(data){const value=JSON.parse(data);if(value.type==='input')window.inputs.push(value.data)}close(){this.readyState=3}}
window.WebSocket=Socket;
createRoot(document.getElementById('root')).render(<TmuxTerminal sessionName="keybar-fixture" inputPlaceholder="Message"/>);`
  const bundle = await build({ input: 'virtual:keys.tsx', write: false, platform: 'browser', output: { format: 'iife', codeSplitting: false }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{ name: 'fixture', resolveId(id) { if (id === 'virtual:keys.tsx') return id; if (id.endsWith('.css')) return 'virtual:style' }, load(id) { if (id === 'virtual:keys.tsx') return source; if (id === 'virtual:style') return '' } }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const content = (await Promise.all(['packages/tmux-term/src/TmuxTerminal.tsx', 'packages/mobile-keys/src/MobileKeyBar.tsx', 'packages/ui/src/HoverTipLayer.tsx'].map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@:/.[\]()%,-]+/g))])
  const xterm = (await Promise.all(['node_modules/@xterm/xterm/css/xterm.css', 'packages/tmux-term/src/terminal.css', 'packages/ui/src/loading-indicator.css'].map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const browser = await connectTestBrowser()
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 700 }, hasTouch: true })
    page.setDefaultTimeout(3000)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('http://mew-keys.test/**', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="dark"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}\n${xterm}\nhtml,body,#root{height:100%;margin:0}</style><div id="root"></div><script>${chunk.code}</script></html>` }))
    await page.goto('http://mew-keys.test/')
    const bar = page.locator('[data-mobile-key-bar]')
    await bar.waitFor()
    const loading = page.getByRole('status', { name: '불러오는 중…', exact: true })
    await loading.waitFor()
    assert.equal(await loading.innerText(), '', 'initial terminal connection shows only an indicator')
    assert.equal(await loading.locator('.mew-loading-dots').count(), 1)
    await page.evaluate('window.sockets[0].connect()')
    await loading.waitFor({ state: 'detached' })
    const draft = page.getByPlaceholder('Message')
    await draft.fill('keep this draft')
    await page.evaluate('window.sockets[0].disconnect()')
    await loading.waitFor()
    assert.equal(await loading.innerText(), '', 'automatic terminal recovery has no reconnect warning')
    assert.equal(await page.getByRole('alert').count(), 0)
    assert.equal(await draft.inputValue(), 'keep this draft')
    await page.evaluate('window.dispatchEvent(new Event("online"))')
    assert.equal(await page.evaluate('window.sockets.length'), 2)
    await page.evaluate('window.sockets[1].connect()')
    await loading.waitFor({ state: 'detached' })
    assert.equal(await draft.inputValue(), 'keep this draft', 'successful recovery keeps the pending input')
    await draft.evaluate(el => { const win = el.ownerDocument.defaultView! as any; win.focusCalls = 0; const focus = el.focus.bind(el); el.focus = (...args: Parameters<typeof el.focus>) => { win.focusCalls++; return focus(...args) } })
    for (const [label, sequence] of [['Home', '\x1b[H'], ['End', '\x1b[F'], ['Ctrl+C', '\x03'], ['Esc', '\x1b'], ['Tab', '\t'], ['←', '\x1b[D']]) {
      await bar.getByRole('button', { name: label, exact: true }).tap()
      assert.equal(await page.evaluate('window.inputs.at(-1)'), sequence)
      assert.equal(await draft.inputValue(), 'keep this draft')
      assert.equal(await draft.evaluate(el => el === el.ownerDocument.activeElement), true, 'key press keeps the composer focused')
    }
    assert.equal(await page.evaluate('window.focusCalls'), 0, 'keys do not request focus even when a dismissed keyboard leaves the input focused')
    await bar.getByRole('button', { name: 'Ctrl', exact: true }).tap()
    await bar.getByRole('button', { name: 'Shift', exact: true }).tap()
    await bar.getByRole('button', { name: 'Home', exact: true }).tap()
    assert.equal(await page.evaluate('window.inputs.at(-1)'), '\x1b[1;6H')
    assert.equal(await bar.getByRole('button', { name: 'Ctrl', exact: true }).getAttribute('aria-pressed'), 'false')
    assert.equal(await bar.getByRole('button', { name: 'Shift', exact: true }).getAttribute('aria-pressed'), 'false')
    for (const width of [320, 390, 767]) for (const dark of [false, true]) {
      await page.setViewportSize({ width, height: 700 })
      await page.evaluate(`document.documentElement.classList.toggle('dark', ${dark})`)
      for (const selector of ['.xterm', '.xterm-viewport', '.xterm-scrollable-element']) {
        assert.equal(await page.locator(selector).evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)', 'terminal default background stays transparent after theme changes')
      }
      assert.equal(await page.locator('.xterm').evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el.parentElement!).backgroundColor), 'rgba(0, 0, 0, 0)', 'terminal padding does not cover the panel background')
      const box = (await bar.boundingBox())!, composer = (await draft.boundingBox())!
      assert.ok(box.y + box.height <= composer.y, 'bar is above the text input')
      assert.equal(await bar.getByRole('button').count(), 11)
      const keys = await bar.getByRole('button').evaluateAll(els => els.map(el => {
        const box = el.getBoundingClientRect()
        const style = el.ownerDocument.defaultView!.getComputedStyle(el)
        return {
          label: el.getAttribute('aria-label'),
          left: box.left, top: box.top, right: box.right, bottom: box.bottom,
          width: box.width, height: box.height,
          shadow: style.boxShadow,
          radius: parseFloat(style.borderTopLeftRadius),
        }
      }))
      const byLabel = (label: string) => keys.find(key => key.label === label)!
      assert.ok(keys.every(key => key.height >= 32 && key.width >= 24 && key.radius >= 8 && key.shadow !== 'none'), 'terminal keys share the editor floating key style')
      assert.ok(byLabel('↑').bottom <= byLabel('↓').top, 'Up sits above Down in an inverted T')
      assert.ok(Math.abs(byLabel('←').top - byLabel('↓').top) < 0.5 && Math.abs(byLabel('→').top - byLabel('↓').top) < 0.5, 'Left, Down and Right share the lower row')
      assert.ok(['Esc', 'Tab', 'Ctrl', 'Shift', 'Home', 'End', 'Ctrl+C'].every(label => Math.abs(byLabel(label).bottom - byLabel('↓').bottom) < 0.5), 'action keys align with the lower arrow row')
      assert.ok(keys.every(key => key.right <= box.x + box.width + 0.5), 'keys stay inside the bar width')
      assert.equal(await bar.evaluate(el => el.scrollWidth <= el.clientWidth), true)
      assert.equal(await bar.evaluate(el => el.scrollHeight <= el.clientHeight), true, 'key bar has no vertical overflow')
      assert.equal(await bar.evaluate(el => {
        const style = el.ownerDocument.defaultView!.getComputedStyle(el)
        const box = el.getBoundingClientRect()
        const top = box.top + parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop)
        const bottom = box.bottom - parseFloat(style.borderBottomWidth) - parseFloat(style.paddingBottom)
        return [...el.querySelectorAll('button')].every(button => {
          const key = button.getBoundingClientRect()
          return key.top >= top && key.bottom <= bottom
        })
      }), true, 'bar fits the buttons and vertical padding without clipping')
      await page.screenshot({ path: `/tmp/mew-terminal-keys-${width}-${dark ? 'dark' : 'light'}.png` })
    }
    await page.setViewportSize({ width: 390, height: 400 })
    assert.ok((await bar.boundingBox())!.y + (await bar.boundingBox())!.height <= (await draft.boundingBox())!.y)
    await page.setViewportSize({ width: 1024, height: 700 })
    await bar.waitFor({ state: 'detached' })
    await page.locator('#root').evaluate(el => {
      const win = el.ownerDocument.defaultView as unknown as {
        copied?: string[]
        navigator: { clipboard?: { writeText: (text: string) => Promise<void> } }
        sockets: Array<{ onmessage?: (event: { data: string }) => void }>
      }
      win.copied = []
      Object.defineProperty(win.navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async (text: string) => { win.copied!.push(text) } },
      })
      win.sockets[1].onmessage?.({ data: 'line one\r\nline two\r\n' })
    })
    await page.getByRole('button', { name: '터미널 전체 복사', exact: true }).click()
    await page.waitForFunction('window.copied && window.copied.length === 1')
    const copiedAll = await page.evaluate('window.copied[0]') as string
    assert.match(copiedAll, /\$ terminal ready/)
    assert.match(copiedAll, /line one\nline two/)
    await page.getByRole('button', { name: '선택 모드', exact: true }).click()
    await page.locator('pre').evaluate(el => {
      const doc = el.ownerDocument
      const range = doc.createRange()
      const textNode = el.firstChild!
      const start = textNode.textContent!.indexOf('line one')
      range.setStart(textNode, start)
      range.setEnd(textNode, start + 'line one'.length)
      const sel = doc.defaultView!.getSelection()!
      sel.removeAllRanges()
      sel.addRange(range)
    })
    await page.getByRole('button', { name: '선택 영역 또는 터미널 전체 복사', exact: true }).click()
    await page.waitForFunction('window.copied && window.copied.length === 2')
    assert.equal(await page.evaluate('window.copied[1]'), 'line one', 'selection mode copies active selection first')
    await page.getByRole('button', { name: '선택 모드', exact: true }).click()
    await page.evaluate('window.sockets[1].disconnect(4001)')
    await page.getByRole('status').getByText('터미널이 종료되었습니다').waitFor()
    await page.evaluate('window.dispatchEvent(new Event("online"))')
    assert.equal(await page.evaluate('window.sockets.length'), 2, 'an exited terminal is not reconnected')
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})
