import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('agent panel toggles between grid view and the revived tab bar while preserving live sessions', { timeout: 90_000 }, async () => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {DockWorkspace} from '${root}/src/components/DockWorkspace.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');window.messages=[];window.sockets={};window.socketCount=0;
class Socket {
 static OPEN=1;readyState=0;
 constructor(url){this.url=url;this.tab=new URL(url).searchParams.get('tab');window.sockets[this.tab]=this;window.socketCount++;setTimeout(()=>this.open(),0)}
 emit(value){this.onmessage?.({data:JSON.stringify(value)})}
 open(){this.readyState=1;this.onopen?.();const text=(role,text)=>({type:'update',update:{sessionUpdate:role+'_message_chunk',content:{type:'text',text}}});
  this.emit({type:'replay',restored:true,events:[text('user','Live question of '+this.tab),{type:'turn_start'},text('agent','Live answer of '+this.tab),{type:'turn_end',stopReason:'end_turn'}]});
  this.meta()}
 meta(extra={}){this.emit({type:'meta',meta:{sessionId:new URL(this.url).searchParams.get('resume')||this.tab+'-session',startedAt:new Date().toISOString(),turns:1,busy:false,queued:[],usage:null,canLoad:true,canList:true,...extra}})}
 send(raw){window.messages.push({tab:this.tab,...JSON.parse(raw)})}
 close(){this.readyState=3;this.onclose?.()}
}
window.WebSocket=Socket;
function Fixture(){
 const [layout,setLayout]=React.useState({version:1,groups:[{id:'agent',kind:'agent'}],tabs:{},active:{},tree:{id:'agent'}});
 return <div style={{height:'100%',position:'relative',display:'flex'}}><DockWorkspace value={layout} onChange={setLayout} foreground="agent" apiRef={null} onEditorDrop={()=>'main'}><AgentPanel agentOpen project="test" workspacePath="/workspace" tree={[]} focusedFilePath={null} onOpenFile={()=>{}} onOpenGuidanceFile={()=>{}} onClose={()=>{}} /></DockWorkspace></div>;
}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const bundle = await build({ input: 'virtual:tab-view.tsx', write: false, platform: 'browser', onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning) }, output: { format: 'iife', codeSplitting: false }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'fixture',
    async resolveId(id, importer) {
      if (id === 'virtual:tab-view.tsx') return id
      if (id === '@mew/tmux-term') return 'virtual:terminal'
      if (id.endsWith('.css')) return 'virtual:style'
      if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
    },
    async load(id) {
      if (id === 'virtual:tab-view.tsx') return source
      if (id === 'virtual:terminal') return 'export const isHiddenTmuxSession=()=>false;export function TmuxTerminal(){return null}'
      if (id === 'virtual:style') return ''
      if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
    },
  }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const files = ['src/components/AgentPanel.tsx', 'src/components/agent-session-grid.tsx', 'src/components/agent-message-tags.tsx', 'src/components/agent-bubble-state.ts', 'src/components/MentionTextarea.tsx', 'src/components/DockWorkspace.tsx', 'packages/ui/src/HoverTipLayer.tsx', 'packages/ui/src/tab-scroll-area.tsx']
  const content = (await Promise.all(files.map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,+-]+/g))])
  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) {
      const phone = width < 768
      const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: phone, isMobile: phone })
      page.setDefaultTimeout(5000)
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text().slice(0, 600)) })
      const sessionIds = (id: string, runtime: string) => ({ [JSON.stringify([runtime, '/workspace'])]: `${id}-session` })
      type Tab = { id: string; label: string; runtime: string; cwd: string; title?: string; renamed?: boolean; sessionIds?: Record<string, string> }
      let ledger: { tabs: Tab[]; activeId: string | null } = { activeId: 'one', tabs: [
        { id: 'one', label: 'Claude', runtime: 'claude', cwd: '/workspace', title: 'Agent title', sessionIds: sessionIds('one', 'claude') },
        { id: 'two', label: 'Codex', runtime: 'codex', cwd: '/workspace', sessionIds: sessionIds('two', 'codex') },
        { id: 'three', label: 'Pinned tab', renamed: true, runtime: 'codex', cwd: '/workspace', title: 'Ignored title', sessionIds: sessionIds('three', 'codex') },
      ] }
      await page.route('http://mew-tab-view.test/**', async route => {
        const url = new URL(route.request().url())
        if (url.pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (url.pathname === '/api/user-ui/agent-tabs') {
          if (route.request().method() === 'PUT') { const { tabs, activeId } = route.request().postDataJSON(); ledger = { tabs, activeId } }
          return route.fulfill({ json: { state: ledger, claims: [] } })
        }
        if (url.pathname === '/api/user-ui/agent-tabs/history') {
          const tab = url.searchParams.get('tab')!
          const text = (role: string, value: string) => ({ type: 'update', update: { sessionUpdate: `${role}_message_chunk`, content: { type: 'text', text: value } } })
          return route.fulfill({ json: { preview: { sessionId: `${tab}-session`, start: 0, events: [text('user', `Saved question of ${tab}`), { type: 'turn_start' }, text('agent', `Saved answer of ${tab}`), { type: 'turn_end', stopReason: 'end_turn' }] } } })
        }
        if (url.pathname === '/api/agent-runtimes') return route.fulfill({ json: { runtimes: ['codex', 'claude'].map(id => ({ id, installed: true })) } })
        if (url.pathname === '/api/agent/history/search') return route.fulfill({ json: { sessions: [] } })
        if (url.pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
        if (url.pathname === '/api/updates/status') return route.fulfill({ json: { items: [], job: { running: false, items: [] } } })
        if (url.pathname === '/api/projects') return route.fulfill({ json: [] })
        if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [], count: 0 } })
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style></head><body><div id="root"></div><script src="/app.js"></script></body></html>` })
      })

      await page.goto('http://mew-tab-view.test/')
      const bar = page.locator('[data-agent-tab-bar="agent"]')
      const grid = page.locator('[data-agent-session-grid]')
      const toggle = bar.locator('[data-agent-view-toggle]')
      const tabs = bar.getByRole('tab')
      await grid.locator('[data-agent-session-card]').nth(2).waitFor()

      // Toggle button sits directly after the desktop grip (or first on mobile).
      const position = await bar.evaluate(el => {
        const grip = el.querySelector('[data-dock-grip]')
        const btn = el.querySelector('[data-agent-view-toggle]')
        return {
          mode: btn?.getAttribute('data-agent-view-toggle'),
          afterGrip: grip ? grip.nextElementSibling?.contains(btn!) : el.firstElementChild?.contains(btn!),
        }
      })
      assert.deepEqual(position, { mode: 'grid', afterGrip: true })
      assert.equal(await toggle.getAttribute('aria-pressed'), 'false')
      assert.equal(await toggle.getAttribute('aria-label'), '탭 뷰로 전환')
      const icon = toggle.locator('svg[aria-hidden="true"]')
      const tabIcon = await icon.innerHTML()
      assert.deepEqual(await icon.evaluate(svg => [svg.clientWidth, svg.clientHeight]), [16, 16])

      // Switch to tab view: active conversation stays mounted on the same socket.
      await page.waitForFunction('Object.keys(window.sockets).includes("one")')
      const socketsBefore = await page.evaluate('window.socketCount')
      await toggle.click()
      await tabs.first().waitFor()
      assert.equal(await bar.locator('[data-tab-overview-button]').count(), 0)
      assert.equal(await toggle.getAttribute('data-agent-view-toggle'), 'tabs')
      assert.equal(await toggle.getAttribute('aria-pressed'), 'true')
      assert.equal(await toggle.getAttribute('aria-label'), '그리드 뷰로 전환')
      assert.notEqual(await icon.innerHTML(), tabIcon)
      assert.equal(await grid.count(), 0)
      assert.equal(await tabs.count(), 3)
      assert.equal(await tabs.nth(0).getAttribute('aria-selected'), 'true')
      assert.match((await tabs.nth(0).textContent())!, /Agent title/)
      assert.equal(await tabs.nth(1).locator('span[title="두 번 눌러 이름 고치기"]').count(), 0, 'unnamed default runtime tab stays compact')
      assert.equal(await tabs.nth(1).locator('[data-tab-position]').textContent(), '2')
      assert.match((await tabs.nth(2).textContent())!, /Pinned tab/)
      const tabHost = page.locator('[data-agent-session-host="tab"]')
      await tabHost.getByText('Live answer of one').waitFor()
      assert.equal(await page.evaluate('window.socketCount'), socketsBefore, 'switching views keeps the existing session socket')
      assert.equal(await tabHost.locator('[data-agent-toolbar]').count(), 1, 'tab view shows the inline session toolbar')
      assert.equal(await tabHost.getByRole('button', { name: '대화창 닫기' }).count(), 0)
      assert.equal(await page.evaluate("localStorage.getItem('mew:agent-panel-view')"), 'tabs')

      // Only the open tab shows its title. Other titles slide open under the mouse and close when it leaves.
      const title = (index: number) => tabs.nth(index).locator('span[title="두 번 눌러 이름 고치기"]').locator('..')
      const titleWidth = (index: number) => title(index).evaluate(async el => {
        await Promise.all(el.getAnimations().map((animation: { finished: Promise<unknown> }) => animation.finished))
        return el.getBoundingClientRect().width
      })
      assert.ok(await titleWidth(0) > 40, 'the open tab shows its title')
      assert.equal(await titleWidth(2), 0, 'other tabs hide their titles')
      if (phone) {
        assert.equal(await tabs.nth(0).getByRole('button', { name: '탭 닫기' }).count(), 1)
        assert.equal(await tabs.nth(2).getByRole('button', { name: '탭 닫기' }).count(), 0, 'a tap on a tab without its title cannot close it')
      } else {
        const slide = (index: number) => title(index).evaluate(el => new Promise<number>(resolve => {
          el.addEventListener('transitionend', () => resolve(el.getBoundingClientRect().width), { once: true })
          setTimeout(() => resolve(-1), 3000)
        }))
        const opened = slide(2)
        await tabs.nth(2).hover()
        assert.ok(await opened > 40, 'the title slides open under the mouse')
        const closed = slide(2)
        await page.mouse.move(width / 2, 500)
        assert.equal(await closed, 0, 'the title slides closed when the mouse leaves')
      }

      // Draft survives toggling back to grid and returning to tab view.
      const input = tabHost.locator('[data-agent-composer] [contenteditable="true"]')
      await input.click()
      await page.keyboard.type('keep this draft')
      await toggle.click()
      await grid.waitFor()
      assert.equal(await tabs.count(), 0)
      assert.equal(await page.locator('[data-agent-session-host="chat"]').count(), 0, 'returning to grid hides the conversation popup')
      await toggle.click()
      await tabHost.waitFor()
      assert.match((await input.textContent())!, /keep this draft/)
      assert.equal(await page.evaluate('window.socketCount'), socketsBefore)

      // Return to the last session opened here even if another device selects a different tab.
      await toggle.click()
      const savedSelection = page.waitForResponse(response => response.url().endsWith('/api/user-ui/agent-tabs')
        && response.request().method() === 'PUT' && response.request().postDataJSON().activeId === 'two')
      await grid.locator('[data-agent-session-card="two"] [data-agent-session-open]').dblclick()
      const chat = page.locator('[data-agent-session-host="chat"]')
      await chat.getByText('Live answer of two').waitFor()
      await chat.locator('[data-agent-composer] [contenteditable="true"]').press('Escape')
      await chat.waitFor({ state: 'detached' })
      await savedSelection
      ledger.activeId = 'three'
      await page.evaluate(`window.dispatchEvent(new CustomEvent('mew:agent-tabs-changed', { detail: { workspacePath: '/workspace' } }))`)
      await page.waitForFunction(`localStorage.getItem('mew:agent-active-tab:"/workspace"') === 'three'`)
      await toggle.click()
      await tabHost.getByText('Live answer of two').waitFor()
      assert.equal(await tabs.nth(1).getAttribute('aria-selected'), 'true')
      assert.equal(await tabs.nth(1).evaluate(tab => tab.ownerDocument.activeElement === tab), true)

      // F2 acts on the focused tab immediately after switching views.
      await page.keyboard.press('F2')
      const renameInput = tabs.nth(1).getByRole('textbox', { name: '탭 이름' })
      await renameInput.fill('Cancelled')
      await renameInput.press('Escape')
      assert.equal(await renameInput.count(), 0)
      assert.equal(ledger.tabs.find(tab => tab.id === 'two')?.renamed, undefined)
      await tabs.nth(1).focus()
      await page.keyboard.press('F2')
      await tabs.nth(1).getByRole('textbox', { name: '탭 이름' }).fill('Renamed tab')
      await tabs.nth(1).getByRole('textbox', { name: '탭 이름' }).press('Enter')
      await tabs.nth(1).getByText('Renamed tab', { exact: true }).waitFor()
      await tabs.nth(0).focus()
      assert.ok(await titleWidth(0) > 40, 'keyboard focus opens the title')

      // Trailing + opens the inline runtime picker with history and toolbar controls.
      await bar.getByRole('button', { name: '새 탭', exact: true }).click()
      const picker = page.locator('[data-agent-new-session]')
      await picker.locator('[data-runtime-id="codex"]').waitFor()
      assert.equal(await page.locator('[data-agent-popup-backdrop]').count(), 0, 'tab view renders the picker inline')
      assert.equal(await picker.locator('[data-agent-new-toolbar]').getByRole('button', { name: '히스토리' }).count(), 1)
      await tabs.nth(0).click()
      await picker.waitFor({ state: 'detached' })

      // A later selection in the strip supersedes the previous grid session.
      await tabs.nth(2).click()
      await tabHost.getByText('Live answer of three').waitFor()
      await toggle.click()
      await grid.waitFor()
      await toggle.click()
      await tabHost.getByText('Live answer of three').waitFor()
      assert.equal(await tabs.nth(2).evaluate(tab => tab.ownerDocument.activeElement === tab), true)

      // Reload restores tab view from local storage.
      await page.reload()
      await bar.locator('[data-agent-view-toggle="tabs"]').waitFor()
      await bar.getByRole('tab').nth(2).waitFor()

      // Closing every tab in tab view opens the inline runtime picker.
      for (let remaining = 3; remaining > 0; remaining--) {
        if (phone) await tabs.first().tap() // On touch, only the open tab has a close button.
        await tabs.first().getByRole('button', { name: '탭 닫기' }).click()
      }
      await page.locator('[data-agent-new-session] [data-runtime-id="codex"]').waitFor()
      assert.equal(await bar.getByRole('tab').count(), 0)

      // Toggling back to grid view with zero tabs shows the empty grid instead of the inline picker.
      await bar.locator('[data-agent-view-toggle="tabs"]').click()
      await page.getByText('열린 세션이 없습니다', { exact: true }).waitFor()
      assert.equal(await page.locator('[data-agent-new-session]').count(), 0)

      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally {
    await browser.close()
  }
})
