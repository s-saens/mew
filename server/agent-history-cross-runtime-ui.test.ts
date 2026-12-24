import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('History lists sessions of every runtime and opens the chosen one as a new session', { timeout: 40_000 }, async () => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {DockWorkspace} from '${root}/src/components/DockWorkspace.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');window.messages=[];window.urls=[];
const message=(role,text)=>({type:'update',update:{sessionUpdate:role+'_message_chunk',content:{type:'text',text}}});
const page=(id,events)=>({generation:'live-'+id,sessionId:id,start:0,end:events.length,total:events.length,usersBefore:0,mode:'replace',events,controls:[]});
const meta=id=>({type:'meta',meta:{sessionId:id,startedAt:new Date().toISOString(),turns:1,busy:false,queued:[],usage:null,canLoad:true,canList:true}});
class Socket {
 static OPEN=1;readyState=0;
 constructor(url){window.urls.push(url);const params=new URL(url,location.href).searchParams;const id=params.get('resume')||'current';
  setTimeout(()=>{this.readyState=1;this.onopen?.();this.emit({type:'history',page:page(id,[message('user',id+' question')])});this.emit(meta(id))},10)}
 emit(event){this.onmessage?.({data:JSON.stringify(event)})}
 send(raw){const request=JSON.parse(raw);window.messages.push(request);
  if(request.type==='list_sessions')this.emit({type:'sessions',requestId:request.requestId,query:request.query,sessions:[{sessionId:'claude-old',runtime:'claude',title:'Claude conversation'},{sessionId:'codex-old',runtime:'codex',title:'Codex conversation'}]})}
 close(){this.readyState=3;this.onclose?.()}
}
window.WebSocket=Socket;
createRoot(document.getElementById('root')).render(<I18nProvider><div style={{height:'100vh',display:'flex'}}><DockWorkspace value={null} onChange={()=>{}} foreground="agent" apiRef={null} onEditorDrop={()=>'main'}><AgentPanel cacheAccount="alice" project="test" workspacePath="/workspace" tree={[]} focusedFilePath={null} onOpenFile={()=>{}} onClose={()=>{}} /></DockWorkspace></div></I18nProvider>);`
  const bundle = await build({ input: 'virtual:cross.tsx', write: false, platform: 'browser', output: { format: 'iife' }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'history-cross-runtime-fixture',
    async resolveId(id, importer) {
      if (id === 'virtual:cross.tsx') return id
      if (id === '@mew/tmux-term') return 'virtual:terminal'
      if (id.endsWith('.css')) return 'virtual:style'
      if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
    },
    async load(id) {
      if (id === 'virtual:cross.tsx') return source
      if (id === 'virtual:terminal') return 'export const isHiddenTmuxSession=()=>false;export function TmuxTerminal(){return null}'
      if (id === 'virtual:style') return ''
      if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
    },
  }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const browser = await connectTestBrowser()
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 844 } })
    page.setDefaultTimeout(6000)
    let state: unknown = { tabs: [{ id: 'history', label: 'History', renamed: true, runtime: 'codex', cwd: '/workspace', sessionIds: { [JSON.stringify(['codex', '/workspace'])]: 'current' } }], activeId: 'history' }
    const errors: string[] = [], savedTabs: { runtime?: string; sessionIds?: Record<string, string> }[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('http://mew-history-cross.test/**', async route => {
      const request = route.request(), pathname = new URL(request.url()).pathname
      if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
      if (pathname === '/api/user-ui/agent-tabs') {
        if (request.method() === 'PUT') { state = request.postDataJSON(); savedTabs.push(...(request.postDataJSON()?.tabs ?? [])) }
        return route.fulfill({ json: { state, claims: [] } })
      }
      if (pathname === '/api/agent/history/search') return route.fulfill({ json: {
        sessions: [{ sessionId: 'claude-old', runtime: 'claude', title: 'Claude conversation' }, { sessionId: 'codex-old', runtime: 'codex', title: 'Codex conversation' }],
      } })
      if (pathname === '/api/updates/status') return route.fulfill({ json: { items: [], job: { running: false, items: [] } } })
      if (pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
      if (pathname === '/api/projects') return route.fulfill({ json: [] })
      if (pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [] } })
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><meta charset="utf-8"><style>html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/app.js"></script></html>' })
    })
    await page.goto('http://mew-history-cross.test/')
    const cards = page.locator('[data-agent-session-card]')
    await cards.getByText('current question', { exact: true }).first().waitFor()
    await page.getByRole('button', { name: '새 세션', exact: true }).click()
    const toolbar = page.locator('[data-agent-new-toolbar]')
    await toolbar.getByRole('button', { name: '히스토리' }).click()
    await toolbar.getByRole('button', { name: /Codex conversation/ }).waitFor()
    await toolbar.getByRole('button', { name: /Claude conversation/ }).click()
    await page.locator('[data-agent-session-host="chat"]').getByText('claude-old question', { exact: true }).waitFor()
    const urls = await page.evaluate('window.urls') as string[]
    const last = new URL(urls.at(-1)!, 'http://mew-history-cross.test/').searchParams
    assert.equal(last.get('runtime'), 'claude')
    assert.equal(last.get('resume'), 'claude-old')
    const messages = await page.evaluate('window.messages') as { type: string }[]
    assert.equal(messages.some(message => message.type === 'load_session'), false, 'another runtime session resumes in its own session, not inside the codex session')
    for (let i = 0; i < 50 && !savedTabs.some(tab => tab.runtime === 'claude'); i++) await new Promise(resolve => setTimeout(resolve, 100))
    const saved = savedTabs.findLast(tab => tab.runtime === 'claude')
    assert.equal(saved?.sessionIds?.[JSON.stringify(['claude', '/workspace'])], 'claude-old')
    assert.equal(await cards.count(), 2)
    assert.equal(await cards.nth(1).locator('[data-agent-session-title]').textContent(), 'Claude conversation')
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})
