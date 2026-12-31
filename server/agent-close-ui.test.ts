import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('busy or scheduled agent sessions require confirmation for Alt+W and close buttons, idle sessions close immediately', { timeout: 40_000 }, async () => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {DockWorkspace} from '${root}/src/components/DockWorkspace.tsx';
import {writeAgentEventCache} from '${root}/src/utils/agentEventCache.ts';
import {I18nProvider} from '${root}/src/i18n.tsx';
import {closeFocusedTab} from '${root}/packages/shortcuts/src/index.ts';
import {onMewcatNotice} from '${root}/src/utils/mewcat-notifications.ts';
localStorage.setItem('mew:locale','ko');window.messages=[];window.notices=[];window.sockets={};window.fail=false;window.outsideClicks=0;
const tabs=['first','second'].map(id=>({id,label:id,renamed:true,runtime:'codex',cwd:'/workspace'}));
localStorage.setItem('mew:agent-tabs:'+JSON.stringify('/workspace'),JSON.stringify(tabs));
localStorage.setItem('mew:agent-active-tab:'+JSON.stringify('/workspace'),'first');
writeAgentEventCache('codex','first','/workspace',{sessionId:'first',events:[{type:'update',update:{sessionUpdate:'user_message_chunk',content:{type:'text',text:'Cached text must not flash'}}}]});
onMewcatNotice(notice=>window.notices.push(notice));
class Socket {
 static OPEN=1;readyState=0;
 constructor(url){this.tab=new URL(url).searchParams.get('tab');window.sockets[this.tab]=this;if(window.fail)setTimeout(()=>this.close(),20)}
 emit(value){this.onmessage?.({data:JSON.stringify(value)})}
 open(restore=true){this.readyState=1;this.onopen?.();if(!restore)return;this.emit({type:'replay',restored:true,events:[{type:'update',update:{sessionUpdate:'user_message_chunk',content:{type:'text',text:'Saved conversation'}}}]});this.emit({type:'meta',meta:{sessionId:this.tab,startedAt:new Date().toISOString(),turns:1,busy:false,queued:[],usage:null,canLoad:true,canList:true}})}
 send(raw){if(this.readyState!==1)throw new Error('sent while disconnected');window.messages.push({tab:this.tab,...JSON.parse(raw)})}
 close(){this.readyState=3;this.onclose?.()}
}
window.WebSocket=Socket;window.editorCloses=0;
window.addEventListener('keydown',event=>{if(event.altKey&&event.code==='KeyW')closeFocusedTab(event,()=>window.editorCloses++)},true);
function Fixture(){
 const [layout,setLayout]=React.useState({version:1,groups:[{id:'agent',kind:'agent'}],tabs:{},active:{},tree:{id:'agent'}});
 const panel=<AgentPanel project="test" workspacePath="/workspace" tree={[]} focusedFilePath={null} onOpenFile={()=>{}} onClose={()=>{}} />;
 return <><button id="outside" onClick={()=>window.outsideClicks++}>Outside panel</button><div style={{height:'calc(100% - 40px)',position:'relative',display:'flex'}}><DockWorkspace value={layout} onChange={setLayout} foreground="agent" apiRef={null} onEditorDrop={()=>'main'}>{panel}</DockWorkspace></div></>;
}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const bundle = await build({ input: 'virtual:connection.tsx', write: false, platform: 'browser', output: { format: 'iife', codeSplitting: false }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'fixture',
    async resolveId(id, importer) {
      if (id === 'virtual:connection.tsx') return id
      if (id === '@mew/tmux-term') return 'virtual:terminal'
      if (id.endsWith('.css')) return 'virtual:style'
      if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
    },
    async load(id) {
      if (id === 'virtual:connection.tsx') return source
      if (id === 'virtual:terminal') return 'export const isHiddenTmuxSession=()=>false;export function TmuxTerminal(){return null}'
      if (id === 'virtual:style') return ''
      if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
    },
  }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const content = (await Promise.all(['src/components/AgentPanel.tsx', 'src/components/agent-session-grid.tsx', 'src/components/MentionTextarea.tsx', 'src/components/DockWorkspace.tsx', 'packages/ui/src/ConfirmDialog.tsx', 'packages/ui/src/dialog-frame.tsx'].map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) for (const dark of [true, false]) {
      const page = await browser.newPage({ viewport: { width, height: 844 } })
      page.setDefaultTimeout(5000)
      const errors: string[] = []
      const stopped: string[] = []
      const scheduled: Record<string, number> = {}
      const cancelled: string[] = []
      let initialTabs = ['first', 'second', 'third'].map(id => ({ id, label: id, renamed: true, runtime: 'codex', cwd: '/workspace' }))
      let ledger: unknown = null
      page.on('pageerror', error => errors.push(error.message))
      await page.route('http://mew-close.test/**', async route => {
        const pathname = new URL(route.request().url()).pathname
        if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (pathname === '/api/user-ui/agent-tabs') {
          if (route.request().method() === 'PUT') { const { tabs, activeId } = route.request().postDataJSON(); ledger = { tabs, activeId } }
          return route.fulfill({ json: { state: ledger ?? { tabs: initialTabs, activeId: 'first' }, claims: [] } })
        }
        if (pathname === '/api/updates/status') return route.fulfill({ json: { items: [], job: { running: false, items: [] } } })
        if (pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
        if (pathname === '/api/projects') return route.fulfill({ json: [] })
        if (pathname === '/api/agent/commands') return route.fulfill({ json: { commands: [] } })
        if (pathname.startsWith('/api/agent/scheduled-prompts/tabs/')) {
          const tab = pathname.split('/').at(-1)!
          if (route.request().method() === 'DELETE') { cancelled.push(tab); return route.fulfill({ json: { cancelled: scheduled[tab] ?? 0 } }) }
          return route.fulfill({ json: { count: scheduled[tab] ?? 0 } })
        }
        if (pathname.includes('/stop-tab/')) { stopped.push(pathname.split('/').at(-1)!); return route.fulfill({ json: {} }) }
        if (pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [] } })
        return route.fulfill({ contentType: 'text/html', body: `<html class="${dark ? 'dark' : ''}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style></head><body><div id="root"></div><script src="/app.js"></script></body></html>` })
      })
      await page.goto('http://mew-close.test/')
      await page.waitForFunction('!!window.sockets?.first').catch(error => { throw new Error(`${error.message} ${JSON.stringify(errors)}`) })
      await page.evaluate('window.sockets.first.open()')
      const first = page.locator('[data-agent-session-card="first"]')
      const second = page.locator('[data-agent-session-card="second"]')
      const third = page.locator('[data-agent-session-card="third"]')
      const open = (card: typeof first) => card.locator('[data-agent-session-open]')
      const popupTabs = page.locator('[data-agent-popup-tabs]')
      const chat = page.locator('[data-agent-session-host="chat"]')
      const barFocused = () => page.locator('[data-agent-tab-bar="agent"]').evaluate(bar => bar === bar.ownerDocument.activeElement)
      const barRing = () => page.locator('[data-agent-tab-bar="agent"]').evaluate(bar => bar.ownerDocument.defaultView!.getComputedStyle(bar, '::after').content)
      await open(first).dblclick()
      await page.locator('[data-agent-composer] [contenteditable="true"]').focus()
      await page.keyboard.press('Alt+w')
      await first.waitFor({ state: 'detached' })
      assert.equal(await chat.count(), 1, 'closing an open popup tab via shortcut keeps the popup open on the right neighbor')
      assert.equal(await popupTabs.locator('[data-agent-popup-tab="second"]').getAttribute('aria-selected'), 'true')
      assert.equal(await chat.getAttribute('data-slide'), 'next')
      await popupTabs.locator('[data-agent-popup-tab="third"]').click()
      await page.waitForFunction('!!window.sockets?.third')
      await page.evaluate('window.sockets.third.open()')
      await page.keyboard.press('Alt+w')
      await third.waitFor({ state: 'detached' })
      assert.equal(await chat.count(), 1, 'closing the last popup tab via shortcut keeps the popup open on the left neighbor')
      assert.equal(await popupTabs.locator('[data-agent-popup-tab="second"]').getAttribute('aria-selected'), 'true')
      assert.equal(await chat.getAttribute('data-slide'), 'prev')
      await page.keyboard.press('Alt+w')
      await second.waitFor({ state: 'detached' })
      await chat.waitFor({ state: 'detached' })
      assert.equal(await barFocused(), true)
      assert.equal(await barRing(), 'none', 'closing the last session does not outline the agent top bar')
      await page.getByText('열린 세션이 없습니다', { exact: true }).waitFor()
      await page.keyboard.press('Alt+w')
      assert.equal(await page.evaluate('window.editorCloses'), 0)
      stopped.length = 0
      cancelled.length = 0
      // Let the tab ledger record the empty state before resetting the fixture; polling requests keep the network busy.
      for (const deadline = Date.now() + 5000; (ledger as { tabs?: unknown[] } | null)?.tabs?.length !== 0;) {
        assert.ok(Date.now() < deadline, 'the closed tabs were never saved')
        await page.waitForTimeout(50)
      }
      initialTabs = ['first', 'second'].map(id => ({ id, label: id, renamed: true, runtime: 'codex', cwd: '/workspace' }))
      ledger = null
      await page.reload()
      await page.waitForFunction('!!window.sockets?.first')
      await page.evaluate("window.sockets.first.open();window.sockets.first.emit({type:'meta',meta:{sessionId:'first',busy:true,queued:[]}})")
      await first.locator('[data-agent-session-state="running"]').waitFor()
      await open(first).focus()
      await page.keyboard.press('Alt+w')
      const dialog = page.getByRole('dialog')
      await dialog.waitFor()
      assert.match(await dialog.innerText(), /first 세션이 작업 중/)
      assert.equal(await dialog.getByRole('button', { name: '취소', exact: true }).evaluate(el => el === el.ownerDocument.activeElement), true)
      await page.keyboard.press('Alt+w')
      assert.equal(await page.evaluate('window.editorCloses'), 0)
      assert.equal(await page.evaluate("window.messages.filter(m=>m.type==='close_session').length"), 0)
      assert.deepEqual(stopped, [])
      await dialog.getByRole('button', { name: '취소', exact: true }).click()
      assert.equal(await first.count(), 1)
      await open(first).focus(); await page.keyboard.press('Alt+w')
      await dialog.waitFor(); await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(await first.count(), 1)
      await open(second).dblclick()
      await page.waitForFunction('!!window.sockets?.second')
      await page.evaluate('window.sockets.second.open()')
      await page.locator('[data-agent-popup-tabs] [aria-selected="true"]').press('Escape')
      await first.getByRole('button', { name: '세션 닫기', exact: true }).click()
      await dialog.waitFor()
      assert.match(await dialog.innerText(), /first 세션이 작업 중/)
      await dialog.getByRole('button', { name: '닫기', exact: true }).click()
      await first.waitFor({ state: 'detached' })
      assert.deepEqual(await page.evaluate("window.messages.filter(m=>m.type==='close_session').map(m=>m.tab)"), ['first'])
      assert.equal(await second.count(), 1)
      assert.equal(await barFocused(), true)
      assert.equal(await barRing(), 'none')
      scheduled.second = 2
      await open(second).focus()
      await page.keyboard.press('Alt+w')
      await dialog.waitFor()
      assert.match(await dialog.innerText(), /second 세션에 예약 메시지 2개가 남아 있습니다[\s\S]*예약 메시지 2개가 취소됩니다/)
      assert.deepEqual(cancelled, ['first'])
      await dialog.getByRole('button', { name: '닫기', exact: true }).click()
      await second.waitFor({ state: 'detached' })
      assert.equal(await barFocused(), true)
      assert.equal(await barRing(), 'none')
      await page.keyboard.press('Alt+w')
      assert.equal(await page.evaluate('window.editorCloses'), 0)
      assert.equal(await dialog.count(), 0)
      assert.deepEqual(await page.evaluate("window.messages.filter(m=>m.type==='close_session').map(m=>m.tab)"), ['first', 'second'])
      assert.deepEqual(stopped, ['first', 'second'])
      assert.deepEqual(cancelled, ['first', 'second'])
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await browser.close() }
})
