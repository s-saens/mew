import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import http from 'node:http'
import { build } from 'rolldown'
import { attachCollabWebSocket } from './collab.ts'
import { yrsBrowserPlugin } from './yrs-browser-plugin.ts'
import { connectTestBrowser } from './test-browser.ts'

test('two paged Hotview clients edit distinct pages in the same Yrs source', { timeout: 60_000 }, async () => {
  const source = `
import React from 'react'
import {createRoot} from 'react-dom/client'
import {registerYrs} from '${new URL('../src/runtime/yrs.ts', import.meta.url).pathname}'
import {EditorPane} from '${new URL('../src/components/EditorPane.tsx', import.meta.url).pathname}'
import {I18nProvider} from '${new URL('../src/i18n.tsx', import.meta.url).pathname}'
registerYrs(() => import('ywasm'))
window.renders = 0
window.Worker = class extends Worker {
  constructor(...args) {
    super(...args)
    this.addEventListener('message', ({data}) => { if (data.html?.includes('<h1>Section')) window.renders++ })
  }
}
const noop=()=>{}
const callbacks=Object.fromEntries(['registerHandle','registerElement','registerTabBar','onFocus','onActivate','onPin','onCloseTab','onReorder','onOpenLink','onOpenHistory','onSetTocOpen','onOpenSidebar','onTabDragMove','onTabDrop'].map(k=>[k,noop]))
window.initial = Array.from({length: 1200}, (_, i) => '# Section ' + i + '\\n\\n' + '가나다😊'.repeat(200) + '\\n\\n').join('')
function Fixture(){
  const [value,setValue]=React.useState(window.initial)
  window.value=value
  return <EditorPane {...callbacks}
    pane={{id:'main',activePath:'large.md',tabs:[{path:'large.md',content:value,viewMode:'hotview',editable:true,preview:false}]}}
    onChangeContent={(_,v)=>setValue(v)} onSetViewMode={noop}
    role="owner" authEmail="owner@example.test" project="test${process.pid}" tree={[]} presence={{}} focused isGuest={false} showSidebarButton={false} tocOpen={false} dropZone={null}/>
}
window.sessionStart=performance.now()
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>)`
  const bundle = await build({
    input: 'virtual:paged.tsx', write: false, platform: 'browser', output: { format: 'esm' },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('production') } },
    onLog(level, log, report) { if (log.code !== 'MODULE_LEVEL_DIRECTIVE') report(level, log) },
    plugins: [yrsBrowserPlugin(), {
      name: 'paged-editor',
      resolveId(id) { if (id === 'virtual:paged.tsx') return id },
      async load(id) {
        if (id === 'virtual:paged.tsx') return source
        if (id.endsWith('.css')) return { code: '', moduleType: 'js' }
        if (id.endsWith('?raw')) return 'export default ' + JSON.stringify(await readFile(id.slice(0, -4), 'utf8'))
      },
    }],
  })
  for (const chunk of bundle.output) {
    if (chunk.type !== 'chunk') continue
    const legacy = chunk.moduleIds.filter(id => /node_modules\/(yjs|y-protocols|y-codemirror\.next|@tiptap\/y-tiptap)\//.test(id.replaceAll('\\', '/')))
    assert.deepEqual(legacy, [], 'editor chunks must not include a second CRDT implementation')
  }
  const scripts = new Map(bundle.output.flatMap(chunk => chunk.type === 'chunk' ? [['/' + chunk.fileName, chunk.code] as const] : []))
  const worker = await build({
    input: new URL('../packages/editor/src/editor/markdown.worker.ts', import.meta.url).pathname,
    write: false, platform: 'browser', output: { format: 'esm', codeSplitting: false },
  })
  scripts.set('/markdown.worker.ts', worker.output[0].code)
  const entry = bundle.output.find(chunk => chunk.type === 'chunk' && chunk.isEntry)!
  const server = http.createServer((req, res) => {
    const js = scripts.get(req.url?.split('?')[0] ?? '')
    res.setHeader('Content-Type', js ? 'text/javascript' : req.url === '/' ? 'text/html' : 'application/json')
    res.end(js ?? (req.url === '/' ? `<div id="root"></div><script type="module" src="/${entry.fileName}"></script>` : '{"threads":[],"members":[],"tables":[]}'))
  })
  attachCollabWebSocket(server as unknown as Parameters<typeof attachCollabWebSocket>[0])
  const browser = await connectTestBrowser()
  try {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const url = 'http://127.0.0.1:' + (server.address() as { port: number }).port
    const pages = await Promise.all([browser.newPage(), browser.newPage()])
    const errors: string[] = []
    const sizes: number[] = []
    await Promise.all(pages.map(async page => {
      page.setDefaultTimeout(8000)
      page.on('pageerror', error => errors.push(error.message))
      page.on('websocket', socket => {
        if (socket.url().includes('source-v1')) socket.on('framesent', frame => sizes.push(frame.payload.length))
      })
      await page.goto(url)
      await page.locator('.ProseMirror[contenteditable=true] h1').first().waitFor()
      assert.ok(await page.evaluate('window.value === window.initial'))
    }))
    const [a, b] = pages
    await b.waitForFunction('window.renders === 1')
    await b.locator('[data-hotview-next]').click()
    await b.waitForFunction('document.querySelector(".ProseMirror h1")?.textContent === "Section 99"')
    await b.waitForFunction('window.renders === 2')
    await b.locator('[data-hotview-pages] button').first().click()
    await b.waitForFunction('document.querySelector(".ProseMirror h1")?.textContent === "Section 0"')
    await b.locator('[data-hotview-next]').click()
    await b.waitForFunction('document.querySelector(".ProseMirror h1")?.textContent === "Section 99"')
    assert.equal(await b.evaluate('window.renders'), 2)
    await Promise.all(pages.map(async (page, i) => {
      await page.locator('.ProseMirror h1').first().evaluate(el => {
        (el.closest('.ProseMirror') as typeof el).focus()
        el.ownerDocument.getSelection()!.collapse(el.firstChild, 0)
      })
      await page.keyboard.insertText(i ? 'B🌏' : 'A')
    }))
    for (const page of pages) {
      await page.waitForFunction("window.value === window.initial.replace('# Section 0', '# ASection 0').replace('# Section 99', '# B🌏Section 99')")
    }
    await a.locator('[data-hotview-next]').click()
    await a.waitForFunction('document.querySelector(".ProseMirror h1")?.textContent === "B🌏Section 99"')
    await a.locator('.ProseMirror h1').first().evaluate(el => {
      (el.closest('.ProseMirror') as typeof el).focus()
      el.ownerDocument.getSelection()!.collapse(el.firstChild, 0)
    })
    await a.keyboard.insertText('live ')
    await b.waitForFunction('document.querySelector(".ProseMirror h1")?.textContent === "live B🌏Section 99"')
    assert.equal(await a.evaluate(`new Promise(resolve => {
      const socket = new WebSocket('ws://' + location.host + '/api/collab?room=test${process.pid}:large.md')
      socket.onclose = event => resolve(event.code)
      socket.onmessage = () => { socket.close(); resolve('unexpected sync') }
    })`), 1013, 'a rich fragment cannot join an existing source room')
    assert.equal(sizes.filter(size => size > 1_000_000).length, 1, 'one full upload for both clients')
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
    server.close()
  }
})
