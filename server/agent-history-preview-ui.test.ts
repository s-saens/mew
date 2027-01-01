import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

async function historyFixture() {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {DockWorkspace} from '${root}/src/components/DockWorkspace.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');window.messages=[];
Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text}}});
const message=(role,text)=>({type:'update',update:{sessionUpdate:role+'_message_chunk',content:{type:'text',text}}});
const current=[message('user','Current question'),message('agent','Current answer')];
const saved=[message('user','Saved question'),{type:'turn_start'},message('agent','Saved answer'),{type:'permission',id:'saved-approval',toolCall:{title:'Saved approval'},options:[{optionId:'allow',name:'Allow saved approval',kind:'allow_once'}]}];
const page=(id,events)=>({generation:'live-'+id,sessionId:id,start:0,end:events.length,total:events.length,usersBefore:0,mode:'replace',events,controls:[]});
const meta=id=>({type:'meta',meta:{sessionId:id,startedAt:new Date().toISOString(),turns:1,busy:false,queued:[],usage:null,canLoad:true,canList:true}});
class Socket {
 static OPEN=1;readyState=0;
 constructor(url){window.socket=this;const id=new URL(url).searchParams.get('resume');setTimeout(()=>{this.readyState=1;this.onopen?.();window.finishInitial=()=>{this.emit({type:'history',page:page(id,current)});this.emit(meta(id))};if(location.search.includes('restoring'))this.emit({type:'history_preview',preview:{sessionId:id,start:100,events:saved}});else window.finishInitial()},10)}
 emit(event){this.onmessage?.({data:JSON.stringify(event)})}
 send(raw){window.messages.push(JSON.parse(raw))}
 close(){this.readyState=3;this.onclose?.()}
}
window.WebSocket=Socket;
function Fixture(){
 const [layout,setLayout]=React.useState({version:1,groups:[{id:'agent',kind:'agent'}],tabs:{'agent:history':'agent'},active:{agent:'history'},tree:{id:'agent'}});
 return <div style={{height:'100vh',display:'flex'}}><DockWorkspace value={layout} onChange={setLayout} foreground="agent" apiRef={null} onEditorDrop={()=>'main'}><AgentPanel cacheAccount="alice" project="test" workspacePath="/workspace" tree={[]} focusedFilePath={null} onOpenFile={()=>{}} onClose={()=>{}} /></DockWorkspace></div>
}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const bundle = await build({ input: 'virtual:preview.tsx', write: false, platform: 'browser', output: { format: 'iife' }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning) }, plugins: [{
    name: 'history-preview-fixture',
    async resolveId(id, importer) {
      if (id === 'virtual:preview.tsx') return id
      if (id === '@mew/tmux-term') return 'virtual:terminal'
      if (id.endsWith('.css')) return 'virtual:style'
      if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
    },
    async load(id) {
      if (id === 'virtual:preview.tsx') return source
      if (id === 'virtual:terminal') return 'export const isHiddenTmuxSession=()=>false;export function TmuxTerminal(){return null}'
      if (id === 'virtual:style') return ''
      if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
    },
  }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const content = (await Promise.all(['src/components/AgentPanel.tsx', 'src/components/agent-session-grid.tsx', 'src/components/DockWorkspace.tsx'].map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
  return { code: chunk.code, css }
}

test('new-session history searches past sessions, protects claimed ones, and keeps the latest result', { timeout: 60_000 }, async () => {
  const { code, css } = await historyFixture()
  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 844 } })
      page.setDefaultTimeout(6000)
      const errors: string[] = [], queries: string[] = [], pending: { query: string; finish: (json?: unknown) => void }[] = []
      let holdClaims = false, holdSearch = false, releaseClaims: (() => void) | undefined
      let state: unknown = { tabs: [{ id: 'history', label: 'History', renamed: true, runtime: 'codex', cwd: '/workspace', sessionIds: { [JSON.stringify(['codex', '/workspace'])]: 'current' } }], activeId: 'history' }
      const found = (query: string) => ({ sessions: query ? [{ sessionId: query, runtime: 'codex', title: `Found ${query} [[.workspace:.mew/temp/assets/photo.jpg]] [[mew-document:docs:guide.md|Guide]]`, snippet: 'Matched conversation content [[docs:.mew/assets/clip.mp4]] [[docs:.mew/files/voice.mp3]] [[docs:guide.md]]' }]
        : [{ sessionId: 'available', runtime: 'codex', title: 'Available conversation' }, { sessionId: 'taken', runtime: 'codex', title: 'Occupied conversation' }] })
      page.on('pageerror', error => errors.push(error.message))
      await page.route('http://mew-history-preview.test/**', async route => {
        const request = route.request(), pathname = new URL(request.url()).pathname
        if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: code })
        if (pathname === '/api/user-ui/agent-tabs') {
          if (request.method() === 'PUT') state = request.postDataJSON()
          else if (holdClaims) await new Promise<void>(resolve => { releaseClaims = resolve })
          return route.fulfill({ json: { state, claims: [{ workspacePath: '/other-workspace', tabId: 'occupied', sessionId: 'taken' }] } })
        }
        if (pathname === '/api/agent/history/search') {
          const { query } = request.postDataJSON() as { query: string }
          queries.push(query)
          const json = holdSearch ? await new Promise<unknown>(resolve => pending.push({ query, finish: resolve })) : undefined
          return route.fulfill({ json: json ?? found(query) })
        }
        if (pathname === '/api/updates/status') return route.fulfill({ json: { items: [], job: { running: false, items: [] } } })
        if (pathname === '/api/git/worktree-pool') return route.fulfill({ json: { supported: false, slots: [], primaryDirtyFiles: [] } })
        if (pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
        if (pathname === '/api/projects') return route.fulfill({ json: [] })
        if (pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [] } })
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/app.js"></script></html>` })
      })
      const heldSearch = async (query: string) => {
        for (let i = 0; i < 60; i++) {
          const request = pending.findLast(item => item.query === query)
          if (request) return request
          await new Promise(resolve => setTimeout(resolve, 50))
        }
        assert.fail(`no search request for ${query}`)
      }
      await page.goto('http://mew-history-preview.test/')
      const cards = page.locator('[data-agent-session-card]')
      await cards.getByText('Current question', { exact: true }).waitFor()
      await page.locator('[data-agent-session-add]').click()
      const popup = page.locator('[data-agent-new-session]')
      const history = popup.getByRole('button', { name: '히스토리', exact: true })
      const list = popup.getByRole('region', { name: '지난 세션', exact: true })
      const available = list.getByRole('button', { name: 'Available conversation' })
      const occupied = list.getByRole('button', { name: 'Occupied conversation' })
      const input = list.getByLabel('대화 검색', { exact: true })
      const submit = list.getByRole('button', { name: '검색', exact: true })

      holdClaims = true
      holdSearch = true
      await history.click()
      await list.getByRole('status', { name: '불러오는 중…', exact: true }).waitFor()
      ;(await heldSearch('')).finish()
      await available.waitFor()
      assert.equal(await input.isEnabled(), true, 'search stays available while claims are checked')
      assert.equal(await available.isDisabled(), true, 'past sessions cannot be opened before claims arrive')
      holdClaims = false
      holdSearch = false
      assert.ok(releaseClaims, 'opening history refreshes the claims')
      releaseClaims()
      await page.waitForFunction("Array.from(document.querySelectorAll('button')).some(button=>button.textContent.includes('Available conversation')&&!button.disabled)")
      assert.equal(await occupied.isDisabled(), true, 'another workspace keeps its session')
      assert.match(await occupied.innerText(), /이미 열려 있음/)
      const panel = (await page.locator('[data-dock-panel="agent"]').boundingBox())!, dropdown = (await list.boundingBox())!
      assert.ok(dropdown.x >= panel.x && dropdown.x + dropdown.width <= panel.x + panel.width && dropdown.y + dropdown.height <= panel.y + panel.height, 'history stays within the panel')

      const beforeComposition = queries.length
      await input.dispatchEvent('compositionstart')
      await input.fill('에이전트')
      await page.waitForTimeout(300)
      assert.equal(queries.length, beforeComposition, 'IME composition does not send incomplete search terms')
      await input.dispatchEvent('compositionend')
      await input.fill('에이전트패널')
      await list.getByRole('button', { name: 'Found 에이전트패널' }).waitFor()
      assert.equal(await list.getByText('Matched conversation content (비디오) (음성) (문서)', { exact: true }).isVisible(), true)
      assert.equal(await list.getByText('Found 에이전트패널 (사진) (문서)', { exact: true }).isVisible(), true)
      assert.equal(await cards.count(), 1, 'searching opens nothing')
      for (const id of ['taken', 'current']) {
        await input.fill(id)
        await input.press('Enter')
        const result = list.getByRole('button', { name: `Found ${id}` })
        await result.waitFor()
        assert.equal(await result.isDisabled(), true, 'session ID search keeps open sessions protected')
      }

      holdSearch = true
      await input.fill('older query')
      await input.press('Enter')
      const older = await heldSearch('older query')
      await input.fill('newer query')
      await input.press('Enter')
      ;(await heldSearch('newer query')).finish()
      await list.getByRole('button', { name: 'Found newer query' }).waitFor()
      older.finish({ sessions: [{ sessionId: 'stale', runtime: 'codex', title: 'Stale search result' }] })
      await page.waitForTimeout(100)
      assert.equal(await list.getByRole('button', { name: 'Found newer query' }).isVisible(), true, 'late responses do not replace the latest query')
      assert.equal(await list.getByText('Stale search result').count(), 0)

      await input.fill('partial query')
      await input.press('Enter')
      ;(await heldSearch('partial query')).finish({ sessions: [{ sessionId: 'partial', runtime: 'codex', title: 'Partial result' }], error: 'source unavailable' })
      await list.getByRole('alert').waitFor()
      assert.equal(await list.getByRole('button', { name: 'Partial result' }).isEnabled(), true, 'partial failures preserve available results')
      holdSearch = false
      await submit.click()
      await list.getByRole('button', { name: 'Found partial query' }).waitFor()
      assert.equal(await list.getByRole('alert').count(), 0, 'retry clears the search error')

      await list.getByRole('button', { name: 'Found partial query' }).click()
      await page.locator('[data-agent-session-host="chat"]').getByText('Current question', { exact: true }).waitFor()
      assert.equal(await popup.count(), 0, 'opening a past session closes the new-session popup')
      assert.equal(await cards.count(), 2)
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await browser.close() }
})

test('a saved conversation is readable but inert while its session restores', { timeout: 60_000 }, async () => {
  const { code, css } = await historyFixture()
  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 844 } })
      page.setDefaultTimeout(6000)
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      let state: unknown = { tabs: [{ id: 'history', label: 'History', renamed: true, runtime: 'codex', cwd: '/workspace', sessionIds: { [JSON.stringify(['codex', '/workspace'])]: 'current' } }], activeId: 'history' }
      await page.route('http://mew-history-preview.test/**', async route => {
        const request = route.request(), pathname = new URL(request.url()).pathname
        if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: code })
        if (pathname === '/api/user-ui/agent-tabs') {
          if (request.method() === 'PUT') state = request.postDataJSON()
          return route.fulfill({ json: { state, claims: [] } })
        }
        if (pathname === '/api/git/worktree-pool') return route.fulfill({ json: { supported: false, slots: [], primaryDirtyFiles: [] } })
        if (pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
        if (pathname === '/api/projects') return route.fulfill({ json: [] })
        if (pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [] } })
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/app.js"></script></html>` })
      })
      await page.goto('http://mew-history-preview.test/?restoring')
      const card = page.locator('[data-agent-session-card]')
      await card.getByText('Saved question', { exact: true }).waitFor()
      await card.locator('[data-agent-session-open]').dblclick()
      const chat = page.locator('[data-agent-session-host="chat"]')
      const preview = chat.locator('[data-agent-history-preview]')
      await chat.getByText('Saved question', { exact: true }).waitFor()
      assert.equal(await preview.count(), 1, 'saved records appear during automatic restoration')
      assert.equal(await chat.locator('[data-agent-conversation]').getAttribute('aria-busy'), 'true')
      const composer = chat.locator('[data-keep-keyboard] [contenteditable="true"]')
      const send = chat.getByRole('button', { name: '전송', exact: true })
      await composer.fill('Draft during restoration')
      assert.equal(await send.isDisabled(), true, 'a preview cannot send into an unconfirmed session')
      await composer.press('Control+Enter')
      assert.equal(await page.evaluate('window.messages.length'), 0)
      assert.equal(await composer.innerText(), 'Draft during restoration')

      const savedTurn = chat.locator('[data-agent-turn]').filter({ hasText: 'Saved answer' })
      const actions = savedTurn.locator('..').locator(':scope > [data-agent-turn-actions]')
      assert.equal(await actions.locator('[data-agent-reply-button]').count(), 0, 'read-only previews hide Reply')
      await actions.getByRole('button', { name: '이 답변 복사', exact: true }).click()
      assert.equal(await page.evaluate('window.copied'), 'Saved answer')
      await savedTurn.locator('[data-agent-turn-header] button[aria-expanded="false"]').press('Enter')
      assert.equal(await chat.getByRole('button', { name: 'Allow saved approval', exact: true }).isDisabled(), true)
      await page.evaluate("window.socket.emit({type:'history',page:{generation:'live-current',sessionId:'current',start:0,end:3,total:3,usersBefore:0,mode:'replace',events:[],controls:[]}})")
      assert.equal(await preview.count(), 1, 'a missing final range keeps the preview while retrying')
      assert.equal(await send.isDisabled(), true)

      await page.evaluate('window.finishInitial()')
      await chat.getByText('Current question', { exact: true }).waitFor()
      assert.equal(await preview.count(), 0)
      assert.equal(await send.isEnabled(), true)
      assert.equal(await chat.locator('[data-agent-conversation]').getAttribute('aria-busy'), 'false')
      await page.evaluate("window.socket.emit({type:'history_preview',preview:{sessionId:'current',start:0,events:[{type:'update',update:{sessionUpdate:'user_message_chunk',content:{type:'text',text:'Late stale preview'}}}]}})")
      assert.equal(await page.getByText('Late stale preview', { exact: true }).count(), 0)
      assert.equal(await composer.innerText(), 'Draft during restoration')
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await browser.close() }
})
