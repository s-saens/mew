import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('a scheduled slot renders in the queue and can be moved, edited and cancelled', { timeout: 45_000 }, async () => {
  const at = new Date(Date.now() + 2 * 3_600_000).toISOString()
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');
window.sent=[];
class Socket {
 static OPEN=1;readyState=0;
 constructor(){setTimeout(()=>{this.readyState=1;this.onopen?.();this.emit({type:'replay',restored:true,events:[]});this.emit({type:'meta',meta:{sessionId:'conversation',startedAt:new Date().toISOString(),turns:0,busy:false,
  queued:['이어서 진행 [[.workspace:.mew/temp/assets/photo.png]]','[[.workspace:docs/ko/overview.md]] 에서 다음 작업'],queuedKinds:['scheduled','prompt'],queuedScheduled:[{id:'job',at:${JSON.stringify(at)}},null],backgroundTasks:[{id:'b1',kind:'local_bash',description:'npm test',startedAt:Date.now()}],usage:null,canLoad:true,canList:true}})},20)}
 emit(event){this.onmessage?.({data:JSON.stringify(event)})}send(data){window.sent.push(JSON.parse(data))}close(){this.readyState=3;this.onclose?.()}
}
window.WebSocket=Socket;
createRoot(document.getElementById('root')).render(<I18nProvider><div style={{height:'100vh',display:'flex'}}><AgentPanel cacheAccount="alice" project="test" workspacePath="/workspace" tree={[]} focusedFilePath={null} onOpenFile={()=>{}} onClose={()=>{}} /></div></I18nProvider>);`
  const bundle = await build({ input: 'virtual:queue.tsx', write: false, platform: 'browser', output: { format: 'iife' }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'scheduled-queue-fixture',
    async resolveId(id, importer) {
      if (id === 'virtual:queue.tsx') return id
      if (id === '@mew/tmux-term') return 'virtual:terminal'
      if (id.endsWith('.css')) return 'virtual:style'
      if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
    },
    async load(id) {
      if (id === 'virtual:queue.tsx') return source
      if (id === 'virtual:terminal') return 'export const isHiddenTmuxSession=()=>false;export function TmuxTerminal(){return null}'
      if (id === 'virtual:style') return ''
      if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
    },
  }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const content = (await Promise.all(['AgentPanel', 'agent-message-tags'].map(name => fs.readFile(`${root}/src/components/${name}.tsx`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) for (const dark of [false, true]) {
      const page = await browser.newPage({ viewport: { width, height: 844 } })
      page.setDefaultTimeout(5000)
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      const job = { id: 'job', runtime: 'codex', tab: 'scheduled', cwd: '/workspace', text: '이어서 진행', skills: [], at, createdAt: new Date().toISOString() }
      await page.route('http://mew-queue.test/**', async route => {
        const pathname = new URL(route.request().url()).pathname
        if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (pathname === '/api/user-ui/agent-tabs') return route.fulfill({ json: { state: { tabs: [{ id: 'scheduled', label: 'Scheduled', renamed: true, runtime: 'codex', cwd: '/workspace' }], activeId: 'scheduled' }, claims: [] } })
        if (pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
        if (pathname === '/api/projects') return route.fulfill({ json: [] })
        if (pathname.startsWith('/api/agent/scheduled-prompts')) return route.fulfill({ json: { jobs: [job] } })
        if (pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [] } })
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="${dark ? 'dark' : ''}" lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/app.js"></script></html>` })
      })
      await page.goto('http://mew-queue.test/')
      const queue = page.locator('[data-agent-queue]')
      const slot = queue.locator('[data-queue-slot="0"]')
      await slot.getByRole('button', { name: '예약 시간 수정', exact: true }).waitFor()
      assert.equal(await queue.locator('[data-queue-slot="1"]').getByRole('button', { name: '예약 시간 수정', exact: true }).count(), 0)
      assert.equal(await page.getByLabel('예약된 메시지', { exact: true }).count(), 0, 'a slotted schedule is not listed twice')
      const next = queue.locator('[data-queue-slot="1"]')
      assert.equal(await next.locator('[data-agent-message-tag="document"]').textContent(), 'overview.md')
      assert.equal(await slot.locator('[data-agent-message-tag="image"]').getAttribute('aria-label'), 'photo.png')
      assert.doesNotMatch((await queue.textContent())!, /\[\[/, 'queue rows show references as tags, not raw text')
      const tasks = page.locator('[data-agent-background-tasks]')
      for (const card of [tasks, queue]) {
        const alpha = await card.evaluate(el => {
          const canvas = el.ownerDocument.createElement('canvas').getContext('2d')!
          canvas.fillStyle = el.ownerDocument.defaultView!.getComputedStyle(el).backgroundColor
          canvas.fillRect(0, 0, 1, 1)
          return canvas.getImageData(0, 0, 1, 1).data[3]!
        })
        assert.ok(alpha > 0 && alpha < 255, 'background tasks and the queue are translucent cards')
      }
      await page.screenshot({ path: `/tmp/mew-scheduled-queue-${width}-${dark ? 'dark' : 'light'}.png` })

      await tasks.getByRole('button', { name: '접기', exact: true }).click()
      await tasks.getByText('npm test', { exact: true }).waitFor({ state: 'hidden' })
      await tasks.getByRole('button', { name: '펼치기', exact: true }).click()
      await tasks.getByText('npm test', { exact: true }).waitFor()

      await slot.getByRole('button', { name: '드래그해서 순서 변경', exact: true }).press('ArrowDown')
      assert.deepEqual(await page.evaluate('window.sent.at(-1)'), { type: 'move_queued', from: 0, to: 1 })

      await slot.getByRole('button', { name: '편집', exact: true }).click()
      await page.getByRole('textbox', { name: '예약 메시지 수정칸', exact: true }).waitFor()
      assert.equal(await page.evaluate('window.sent.some(message => message.type === "begin_edit_queued")'), false, 'scheduled text is edited through the schedule API')
      await page.getByRole('button', { name: '취소', exact: true }).first().click()

      await slot.getByRole('button', { name: '대기 메시지 취소', exact: true }).click()
      assert.deepEqual(await page.evaluate('window.sent.at(-1)'), { type: 'unqueue', index: 0 })
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await browser.close() }
})
