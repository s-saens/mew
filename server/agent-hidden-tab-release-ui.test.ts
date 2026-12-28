import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('a hidden idle conversation closes its socket after 30 minutes and reconnects when opened; busy hidden sessions stay', { timeout: 40_000 }, async t => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {DockWorkspace} from '${root}/src/components/DockWorkspace.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');window.sockets={};window.socketAttempts={};
const message=(role,text)=>({type:'update',update:{sessionUpdate:role+'_message_chunk',content:{type:'text',text}}});
class Socket {
 static OPEN=1;static CLOSED=3;readyState=0;
 constructor(url){this.tab=new URL(url).searchParams.get('tab');window.socketAttempts[this.tab]=(window.socketAttempts[this.tab]??0)+1;window.sockets[this.tab]=this;setTimeout(()=>{this.readyState=1;this.onopen?.()},10)}
 emit(event){this.onmessage?.({data:JSON.stringify(event)})}
 finish(busy){const sessionId=this.tab+'-session',events=[message('user',this.tab+' question'),message('agent',this.tab+' answer')];this.emit({type:'history',page:{generation:'live-'+this.tab,sessionId,start:0,end:events.length,total:events.length,usersBefore:0,mode:'replace',events,controls:[]}});this.emit({type:'meta',meta:{sessionId,startedAt:new Date().toISOString(),turns:1,busy,queued:[],usage:null,canLoad:true,canList:true}})}
 send(){}
 close(){this.readyState=3;this.onclose?.()}
}
window.WebSocket=Socket;
createRoot(document.getElementById('root')).render(<I18nProvider><div style={{height:'100vh',display:'flex'}}><DockWorkspace value={null} onChange={()=>{}} foreground="agent" apiRef={null} onEditorDrop={()=>'main'}><AgentPanel cacheAccount="alice" project="test" workspacePath="/workspace" tree={[]} focusedFilePath={null} onOpenFile={()=>{}} onClose={()=>{}} /></DockWorkspace></div></I18nProvider>);`
  const bundle = await build({ input: 'virtual:hidden-release.tsx', write: false, platform: 'browser', onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning) }, output: { format: 'iife' }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'hidden-release-fixture',
    async resolveId(id, importer) {
      if (id === 'virtual:hidden-release.tsx') return id
      if (id === '@mew/tmux-term') return 'virtual:terminal'
      if (id.endsWith('.css')) return 'virtual:style'
      if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
    },
    async load(id) {
      if (id === 'virtual:hidden-release.tsx') return source
      if (id === 'virtual:terminal') return 'export const isHiddenTmuxSession=()=>false;export function TmuxTerminal(){return null}'
      if (id === 'virtual:style') return ''
      if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
    },
  }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const content = (await Promise.all(['AgentPanel', 'agent-session-grid', 'DockWorkspace'].map(name => fs.readFile(`${root}/src/components/${name}.tsx`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1100, height: 844 } })
  page.setDefaultTimeout(6000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const tabs = ['idle', 'busy', 'shown'].map(id => ({ id, label: id, renamed: true, runtime: 'codex', cwd: '/workspace', sessionIds: { [JSON.stringify(['codex', '/workspace'])]: `${id}-session` } }))
  let tabState = { tabs, activeId: 'idle' }
  await page.route('http://mew-hidden-release.test/**', async route => {
    const request = route.request(), url = new URL(request.url())
    if (url.pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
    if (url.pathname === '/api/user-ui/agent-tabs') {
      if (request.method() === 'PUT') tabState = request.postDataJSON()
      return route.fulfill({ json: { state: tabState, claims: [] } })
    }
    if (url.pathname === '/api/user-ui/agent-tabs/history') return route.fulfill({ json: { preview: null } })
    if (url.pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
    if (url.pathname === '/api/projects') return route.fulfill({ json: [] })
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [] } })
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><meta charset="utf-8"><style>${css}html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/app.js"></script></html>` })
  })
  await page.clock.install()
  await page.goto('http://mew-hidden-release.test/')
  const show = async (id: string) => {
    const activeTab = page.locator('[data-agent-popup-tabs] [aria-selected="true"]')
    if (await activeTab.count()) await activeTab.press('Escape')
    await page.locator(`[data-agent-session-card="${id}"] [data-agent-session-open]`).dblclick()
  }
  const chat = page.locator('[data-agent-session-host="chat"]')
  const open = async (id: string, busy: boolean) => {
    await show(id)
    await page.waitForFunction(`window.sockets.${id}?.readyState===1`)
    await page.evaluate(`window.sockets.${id}.finish(${busy})`)
    await chat.getByText(`${id} question`, { exact: true }).waitFor()
  }
  await open('idle', false)
  await open('busy', true)
  await open('shown', false)
  // One jump per minute fires the minute check once; runFor would also replay every 1-second UI timer.
  const minutes = async (count: number) => { for (let i = 0; i < count; i++) await page.clock.fastForward(60_000) }
  await minutes(29)
  assert.equal(await page.evaluate('window.sockets.idle.readyState'), 1, 'not released before 30 minutes')
  await minutes(3)
  await page.waitForFunction('window.sockets.idle.readyState===3')
  assert.equal(await page.evaluate('window.sockets.busy.readyState'), 1, 'a busy hidden conversation keeps its socket')
  assert.equal(await page.evaluate('window.sockets.shown.readyState'), 1, 'the visible conversation keeps its socket')
  const card = page.locator('[data-agent-session-card="idle"]')
  assert.equal(await card.getByText('idle question', { exact: true }).count(), 1, 'the released session keeps its last exchange on its card')
  await show('idle')
  await page.waitForFunction('window.socketAttempts.idle===2 && window.sockets.idle.readyState===1')
  await page.evaluate('window.sockets.idle.finish(false)')
  await chat.getByText('idle question', { exact: true }).waitFor({ state: 'visible' })
  assert.deepEqual(errors, [])
})
