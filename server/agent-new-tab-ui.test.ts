import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('new tab button and shortcuts open the runtime picker before creating an agent tab', { timeout: 90_000 }, async () => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {DockWorkspace} from '${root}/src/components/DockWorkspace.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
import {setBinding} from '${root}/packages/shortcuts/src/index.ts';
import {captureAppTabShortcuts} from '${root}/src/utils/app-tab-shortcuts.ts';
import {useFocusedWorkspacePanel} from '${root}/src/hooks/use-focused-workspace-panel.ts';
import {useMobilePanelSwipe} from '${root}/src/hooks/use-mobile-panel-swipe.ts';
import {startInputFocusTracking} from '${root}/packages/ui/src/input-focus.ts';
startInputFocusTracking();
localStorage.setItem('mew:locale','ko');window.messages=[];window.sockets={};
const tabs=['first','second'].map(id=>({id,label:id,renamed:true,runtime:'codex',cwd:'/workspace'}));
localStorage.setItem('mew:agent-tabs:'+JSON.stringify('/workspace'),JSON.stringify(tabs));
localStorage.setItem('mew:agent-active-tab:'+JSON.stringify('/workspace'),'first');
class Socket {
 static OPEN=1;readyState=0;
 constructor(url){this.url=url;this.tab=new URL(url).searchParams.get('tab');window.sockets[this.tab]=this}
 emit(value){this.onmessage?.({data:JSON.stringify(value)})}
 open(restore=true){this.readyState=1;this.onopen?.();if(!restore)return;this.emit({type:'replay',restored:true,events:[{type:'update',update:{sessionUpdate:'user_message_chunk',content:{type:'text',text:'Saved conversation'}}}]});this.emit({type:'meta',meta:{sessionId:new URL(this.url).searchParams.get('resume')||this.tab,startedAt:new Date().toISOString(),turns:1,busy:false,queued:[],usage:null,canLoad:true,canList:true}})}
 send(raw){if(this.readyState!==1)throw new Error('sent while disconnected');window.messages.push({tab:this.tab,...JSON.parse(raw)})}
 close(){this.readyState=3;this.onclose?.()}
}
window.WebSocket=Socket;
window.fileCreates=0;window.editorCloses=0;window.setNewBinding=keys=>setBinding('newTab',keys);
captureAppTabShortcuts({closeEditorTab(){window.editorCloses++},create(){window.fileCreates++}});
function Fixture({terminal=false}){
 useFocusedWorkspacePanel();
 const [next,setNext]=React.useState(0),[previous,setPrevious]=React.useState(0);
 const navigate=direction=>direction>0?setNext(value=>value+1):setPrevious(value=>value+1);
 window.moveAgentTab=navigate;
 const swipe=useMobilePanelSwipe((panel,direction)=>navigate(direction));
 const group=terminal?'terminal:restored':'agent:restored',kind=terminal?'terminal':'agent';
 const [layout,setLayout]=React.useState({version:1,groups:[{id:group,kind}],tabs:{[kind+':first']:group,[kind+':second']:group},active:{[group]:'first'},tree:{id:group}});
 const panel=<div ref={swipe} data-workspace-panel={kind} style={{height:'100%',width:'100%'}}><AgentPanel nextTabSignal={next} previousTabSignal={previous} terminalOpen={terminal} agentOpen={!terminal} project="test" workspacePath="/workspace" tree={[]} focusedFilePath={null} onOpenFile={()=>{}} onOpenGuidanceFile={()=>{}} onClose={()=>{}} /></div>;
 return <><button id="outside" data-sidebar data-workspace-panel="sidebar">Sidebar</button><input id="editor" data-workspace-panel="editor"/><div style={{height:'calc(100% - 40px)',position:'relative',display:'flex'}}>{matchMedia('(min-width:768px)').matches?<DockWorkspace value={layout} onChange={setLayout} foreground={kind} apiRef={null} onEditorDrop={()=>'main'}>{panel}</DockWorkspace>:panel}</div></>;
}
let rootView=createRoot(document.getElementById('root'));
rootView.render(<I18nProvider><Fixture/></I18nProvider>);
window.showTerminal=()=>{rootView.unmount();rootView=createRoot(document.getElementById('root'));rootView.render(<I18nProvider><Fixture terminal/></I18nProvider>)};`
  const bundle = await build({ input: 'virtual:connection.tsx', write: false, platform: 'browser', output: { format: 'iife', codeSplitting: false }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'fixture',
    async resolveId(id, importer) {
      if (id === 'virtual:connection.tsx') return id
      if (id === '@mew/tmux-term') return 'virtual:terminal.tsx'
      if (id.endsWith('.css')) return 'virtual:style'
      if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
    },
    async load(id) {
      if (id === 'virtual:connection.tsx') return source
      if (id === 'virtual:terminal.tsx') return 'export const isHiddenTmuxSession=()=>false;export function TmuxTerminal(){return <textarea data-test-terminal/>}'
      if (id === 'virtual:style') return ''
      if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
    },
  }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const content = (await Promise.all(['src/components/AgentPanel.tsx', 'src/components/MentionTextarea.tsx', 'src/components/DockWorkspace.tsx', 'packages/ui/src/ConfirmDialog.tsx', 'packages/ui/src/dialog-frame.tsx'].map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) for (const dark of [true, false]) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width < 768, isMobile: width < 768 })
      page.setDefaultTimeout(5000)
      const errors: string[] = []
      let terminalMode = false
      let ledger: unknown = null
      page.on('pageerror', error => errors.push(error.message)); page.on('console', message => { if (message.type() === 'error') errors.push(message.text().slice(0, 600)) })
      await page.route('http://mew-close.test/**', async route => {
        const pathname = new URL(route.request().url()).pathname
        if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (pathname === '/api/user-ui/agent-tabs') {
          const initial = { tabs: ['first', 'second'].map(id => ({ id, label: id, renamed: true, runtime: terminalMode ? 'tmux' : 'codex', cwd: '/workspace' })), activeId: 'first' }
          if (route.request().method() === 'PUT') { const { tabs, activeId } = route.request().postDataJSON(); ledger = { tabs, activeId }; return route.fulfill({ json: { state: ledger, claims: [] } }) }
          return route.fulfill({ json: { state: ledger ?? initial, claims: [] } })
        }
        if (pathname === '/api/terminal-backends') return route.fulfill({ json: { backends: [{ id: 'hc', label: 'herdr-core (hc)', installed: true }, { id: 'shell', label: 'Shell', installed: true }, { id: 'tmux', label: 'tmux', installed: true }, { id: 'zellij', label: 'Zellij', installed: false }, { id: 'screen', label: 'Screen', installed: true }] } })
        if (pathname === '/api/agent-runtimes') return route.fulfill({ json: { runtimes: [{ id: 'codex', installed: true }, { id: 'tmux', installed: true }] } })
        if (/^\/api\/agent-runtimes\/(tmux|shell|screen|hc)\/terminal\//.test(pathname)) return route.fulfill({ json: { ok: true, session: 'fixture-shell' } })
        if (pathname === '/api/updates/status') return route.fulfill({ json: { items: [], job: { running: false, items: [] } } })
        if (pathname === '/api/agent/history/search') return route.fulfill({ json: {
          sessions: [{ sessionId: 'past', runtime: 'codex', title: 'Past conversation' }],
        } })
        if (pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
        if (pathname === '/api/projects') return route.fulfill({ json: [] })
        if (pathname === '/api/agent/commands') return route.fulfill({ json: { commands: [] } })
        if (pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [] } })
        return route.fulfill({ contentType: 'text/html', body: `<html class="${dark ? 'dark' : ''}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style></head><body><div id="root"></div><script src="/app.js"></script></body></html>` })
      })
      await page.goto('http://mew-close.test/')
      await page.waitForFunction('!!window.sockets?.first').catch(error => { throw new Error(`${error.message} ${JSON.stringify(errors)}`) })
      assert.equal(await page.locator('[data-agent-composer] [contenteditable="true"]:focus').count(), 0, 'restored tabs do not autofocus the composer')
      await page.evaluate('window.sockets.first.open()')
      const first = page.getByRole('tab', { name: /first/ })
      const add = page.getByRole('button', { name: '새 탭', exact: true })
      const expectPositions = async (count: number) => {
        await page.waitForFunction(`[...document.querySelectorAll('[role=tab] [data-tab-position]')].map(el => el.textContent).join() === '${Array.from({ length: count }, (_, index) => index + 1).join()}'`)
        assert.deepEqual(await page.getByRole('tab').locator('[data-tab-position]').allTextContents(), Array.from({ length: count }, (_, index) => String(index + 1)))
        assert.equal(await page.getByRole('tab').evaluateAll((tabs, terminal) => tabs.every(tab => {
          const number = tab.querySelector('[data-tab-position]')!
          const close = number.nextElementSibling!
          const style = tab.ownerDocument.defaultView!.getComputedStyle(number)
          return number.getAttribute('aria-hidden') === 'true' && close.tagName === 'BUTTON'
            && (terminal ? !tab.querySelector('[data-agent-tab-runtime]') : style.color === tab.ownerDocument.defaultView!.getComputedStyle(tab.querySelector('span[title][aria-label]')!).color)
            && number.getBoundingClientRect().right <= close.getBoundingClientRect().left
        }), terminalMode), true, 'positions use muted text immediately before close without changing tab names')
      }
      await expectPositions(2)
      const moveTab = async (direction: number, selected: string | null) => {
        if (width === 390) {
          const cdp = await page.context().newCDPSession(page)
          const x = direction > 0 ? 270 : 70, y = 300
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
          for (let step = 1; step <= 6; step++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - direction * 100 * step / 6, y }] })
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
          await cdp.detach()
        } else await page.evaluate(`window.moveAgentTab(${direction})`)
        if (selected === null) {
          await page.locator('[aria-label="새 탭"][aria-pressed="true"]').waitFor()
          assert.equal(await page.getByRole('tab', { selected: true }).count(), 0, 'only the picker is selected')
        } else {
          await page.getByRole('tab', { name: new RegExp(selected), selected: true }).waitFor()
          assert.equal(await add.getAttribute('aria-pressed'), 'false')
        }
      }
      await first.click()
      await moveTab(1, 'second')
      await moveTab(1, 'first')
      await moveTab(-1, 'second')
      await moveTab(-1, 'first')
      assert.equal(await page.getByRole('tab').count(), 2, 'agent swipes wrap without creating a tab')
      await page.evaluate("window.sockets.first.emit({type:'meta',meta:{sessionId:'first',busy:true,queued:[],canLoad:true,canList:true}})")
      await page.locator('[data-agent-composer] [contenteditable="true"]:visible').focus()
      await page.keyboard.press('Control+2')
      await page.waitForFunction("[...document.querySelectorAll('[role=tab]')].find(tab=>tab.textContent.includes('second'))?.getAttribute('aria-selected')==='true'")
      await page.waitForFunction('!!window.sockets.second')
      await page.evaluate('window.sockets.second.open()')
      await page.keyboard.press('Control+1')
      assert.equal(await first.evaluate(el => el === el.ownerDocument.activeElement), true, 'keyboard switching retains focus on the agent tab')
      await page.keyboard.press('Control+w')
      await page.getByRole('dialog').waitFor()
      await page.keyboard.press('Alt+n')
      assert.equal(await page.evaluate('window.fileCreates'), 0, 'the modal blocks background creation')
      assert.equal(await add.getAttribute('aria-pressed'), 'false')
      await page.getByRole('button', { name: '취소', exact: true }).click()
      await first.focus(); await page.keyboard.press('Control+Shift+t')
      assert.equal(await page.getByRole('tab').count(), 2, 'cancelled close is not remembered')
      await page.evaluate("window.sockets.first.emit({type:'meta',meta:{sessionId:'first',busy:false,queued:[],canLoad:true,canList:true}})")
      await page.locator('[data-agent-composer] [contenteditable="true"]:visible').focus()
      await page.keyboard.press('Control+2')
      await page.keyboard.press('Control+1')
      await page.keyboard.press('Control+w')
      await first.waitFor({ state: 'detached' })
      await expectPositions(1)
      await page.waitForFunction('!!window.sockets.second')
      const second = page.getByRole('tab', { name: /second/ })
      await moveTab(1, 'second')
      await moveTab(-1, 'second')
      await second.focus(); await page.keyboard.press('Meta+w')
      await second.waitFor({ state: 'detached' })
      await page.waitForFunction("document.querySelectorAll('[role=tab]').length===0")
      await page.locator('[data-runtime-id=codex]:visible').waitFor()
      const toolbar = page.locator('[data-agent-new-toolbar]:visible')
      await toolbar.waitFor()
      const historyButton = toolbar.getByRole('button', { name: '히스토리' })
      await historyButton.click()
      await toolbar.getByRole('button', { name: /Past conversation/ }).waitFor()
      await historyButton.click()
      assert.equal(await toolbar.getByRole('button', { name: '세션 정보 · 계정 · 사용량' }).isDisabled(), true)
      assert.equal(await toolbar.getByRole('button', { name: '대화 비우기' }).count(), 0)
      for (const name of ['Skills 관리', 'MCP 관리', '에이전트 기본 지침']) assert.equal(await toolbar.getByRole('button', { name }).isEnabled(), true)
      const emptyBar = page.locator('[data-agent-tab-bar]:visible')
      await emptyBar.focus(); await page.keyboard.press('Meta+Shift+t')
      await second.waitFor()
      await page.waitForFunction("Object.values(window.sockets).some(s=>new URL(s.url).searchParams.get('resume')==='second')")
      await page.evaluate("Object.values(window.sockets).find(s=>new URL(s.url).searchParams.get('resume')==='second').open()")
      await page.locator('[data-agent-composer] [contenteditable="true"]:visible').focus()
      await page.keyboard.press('Control+Shift+t')
      await first.waitFor()
      await page.waitForFunction("Object.values(window.sockets).some(s=>new URL(s.url).searchParams.get('resume')==='first')")
      const restored = await page.evaluate("Object.values(window.sockets).find(s=>new URL(s.url).searchParams.get('resume')==='first').tab")
      assert.notEqual(restored, 'first', 'restored host does not reuse the closing host ID')
      await page.evaluate("Object.values(window.sockets).find(s=>new URL(s.url).searchParams.get('resume')==='first').open()")
      assert.deepEqual((await page.getByRole('tab').locator('span.truncate').allTextContents()).sort(), ['first', 'second'])
      await expectPositions(2)
      await first.focus(); await page.keyboard.press('Control+Shift+t')
      assert.equal(await page.getByRole('tab').count(), 2, 'empty history cannot create duplicates')
      await expectPositions(2)
      const tabCount = (count: number) => page.waitForFunction(`document.querySelectorAll('[role=tab]').length===${count}`)
      const closeNewTabs = async () => {
        for (let count = await page.getByRole('tab').count(); count > 2; count--) {
          await page.getByRole('tab').last().getByRole('button', { name: '탭 닫기', exact: true }).click()
          await tabCount(count - 1)
        }
      }
      const chooseRuntime = async (count: number) => {
        const codex = page.locator('[data-runtime-id="codex"]:visible').getByRole('button', { name: 'Codex', exact: true })
        await codex.waitFor()
        assert.equal(await add.getAttribute('aria-pressed'), 'true')
        assert.equal(await page.getByRole('tab').count(), count, 'no agent tab exists before runtime selection')
        await codex.click()
        await tabCount(count + 1)
      }
      let shortcutTabs = 2
      for (const surface of [page.locator('[data-agent-composer] [contenteditable="true"]:visible'), first]) for (const combo of ['Alt+n', 'Control+n', 'Control+t', 'Meta+t', 'Meta+n']) {
        await surface.focus(); await page.keyboard.press(combo)
        await chooseRuntime(shortcutTabs++)
        assert.equal(await page.getByRole('tab').last().locator('span.truncate').count(), 0, 'new agent tabs show no name')
        assert.equal(await page.evaluate('window.fileCreates'), 0)
        await first.click()
        await page.getByRole('tab', { name: /first/, selected: true }).waitFor()
      }
      await closeNewTabs()
      await first.focus()
      for (const extra of [{ repeat: true }, { isComposing: true }]) {
        await first.evaluate((el, extra) => el.dispatchEvent(new el.ownerDocument.defaultView!.KeyboardEvent('keydown', { key: 'n', code: 'KeyN', altKey: true, bubbles: true, cancelable: true, ...extra })), extra)
      }
      assert.equal(await page.getByRole('tab').count(), 2, 'repeated or composing shortcuts do not open tabs')
      await page.evaluate("window.setNewBinding('Alt+M')")
      await first.focus(); await page.keyboard.press('Alt+m')
      await chooseRuntime(2)
      await first.click()
      await closeNewTabs()
      await first.click()
      for (const selector of ['#outside', '#editor']) {
        await page.locator(selector).focus(); await page.keyboard.press('Alt+m')
      }
      assert.equal(await page.evaluate('window.fileCreates'), 2, 'sidebar and editor keep file creation')
      assert.equal(await page.getByRole('tab').count(), 2)
      const socketCount = await page.evaluate('Object.keys(window.sockets).length')
      await add.click()
      const rows = page.locator('[data-runtime-id]:visible')
      const codexRow = rows.and(page.locator('[data-runtime-id="codex"]'))
      const kimiRow = rows.and(page.locator('[data-runtime-id="kimi"]'))
      await codexRow.waitFor()
      assert.equal(await page.evaluate('Object.keys(window.sockets).length'), socketCount)
      await first.click()
      await codexRow.waitFor({ state: 'hidden' })
      assert.equal(await page.getByRole('tab').count(), 2, 'leaving the picker creates no tab')
      await add.click()
      await codexRow.waitFor()
      assert.deepEqual((await rows.evaluateAll(els => els.map(el => el.getAttribute('data-runtime-id')))).slice(0, 3), ['codex', 'claude', 'kimi'])
      const handle = codexRow.getByRole('button', { name: /드래그해서 순서 변경/ })
      const start = (await handle.boundingBox())!, end = (await kimiRow.boundingBox())!
      await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
      await page.mouse.down()
      await page.mouse.move(start.x + start.width / 2, end.y + end.height * 0.8, { steps: 5 })
      await page.locator('[data-tab-drag-preview]').waitFor()
      assert.equal(await rows.evaluateAll(els => els.some(el => el.getAnimations().length > 0)), true, 'rows animate while reordering')
      await page.mouse.up()
      await page.locator('[data-tab-drag-preview]').waitFor({ state: 'detached' })
      assert.deepEqual((await rows.evaluateAll(els => els.map(el => el.getAttribute('data-runtime-id')))).slice(0, 3), ['claude', 'kimi', 'codex'])
      assert.equal(await codexRow.locator('kbd').textContent(), '3')
      await handle.focus(); await page.keyboard.press('ArrowUp')
      assert.equal(await codexRow.locator('kbd').textContent(), '2')
      await page.waitForFunction("[...document.querySelectorAll('[data-runtime-id]')].every(el => el.getAnimations().length === 0)")
      const touchHandle = (await handle.boundingBox())!, touchEnd = (await kimiRow.boundingBox())!
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: touchHandle.x + touchHandle.width / 2, y: touchHandle.y + touchHandle.height / 2 }] })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: touchHandle.x + touchHandle.width / 2, y: touchEnd.y + touchEnd.height * 0.8 }] })
      await page.locator('[data-tab-drag-preview]').waitFor()
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await cdp.detach()
      assert.equal(await codexRow.locator('kbd').textContent(), '3', 'touch handle reorders without long press')
      await page.waitForFunction("[...document.querySelectorAll('[data-runtime-id]')].every(el => el.getAnimations().length === 0)")
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await handle.focus(); await page.keyboard.press('ArrowUp')
      assert.equal(await rows.evaluateAll(els => els.some(el => el.getAnimations().length > 0)), false)
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await first.click()
      await codexRow.waitFor({ state: 'hidden' })
      await add.click()
      assert.equal(await codexRow.locator('kbd').textContent(), '2', 'order survives picker remount')
      if ((width === 1100 && dark) || (width === 390 && !dark)) await page.screenshot({ path: `/tmp/mew-runtime-picker-${width}.png` })
      // Uninstalled choices and modified/repeated/composing keys must not change the runtime.
      await page.keyboard.press('1')
      for (const extra of [{ repeat: true }, { isComposing: true }, { altKey: true }]) {
        await codexRow.evaluate((el, extra) => el.dispatchEvent(new el.ownerDocument.defaultView!.KeyboardEvent('keydown', { key: '2', bubbles: true, cancelable: true, ...extra })), extra)
      }
      assert.equal(await add.getAttribute('aria-pressed'), 'true')
      assert.equal(await page.getByRole('tab').count(), 2)
      await page.keyboard.press('2')
      await codexRow.waitFor({ state: 'hidden' })
      await tabCount(3)
      assert.deepEqual((await page.getByRole('tab').locator('span.truncate').allTextContents()).sort(), ['first', 'second'])
      const composer = page.locator('[data-agent-composer] [contenteditable="true"]:visible')
      await composer.waitFor()
      assert.equal(await composer.evaluate(el => el === el.ownerDocument.activeElement), true, 'a new tab focuses its composer')
      await page.keyboard.type('New conversation draft')
      assert.equal(await composer.textContent(), 'New conversation draft', 'typing works before the runtime connects')
      await first.click()
      assert.equal(await page.locator('[data-agent-composer] [contenteditable="true"]:focus').count(), 0, 'switching back preserves tab focus')
      if (width < 768) await add.tap()
      else await add.click()
      await chooseRuntime(3)
      assert.deepEqual((await page.getByRole('tab').locator('span.truncate').allTextContents()).sort(), ['first', 'second'])
      await expectPositions(4)
      await composer.waitFor()
      assert.equal(await composer.evaluate(el => el === el.ownerDocument.activeElement), true, 'click or touch retains autofocus after keyboard use')
      await add.click()
      await chooseRuntime(4)
      assert.deepEqual((await page.getByRole('tab').locator('span.truncate').allTextContents()).sort(), ['first', 'second'])
      await expectPositions(5)
      await second.getByRole('button', { name: '탭 닫기', exact: true }).click()
      await second.waitFor({ state: 'detached' })
      await expectPositions(4)
      assert.equal(await page.getByRole('tab').nth(2).locator('[data-tab-position]').textContent(), '3', 'the former fourth tab becomes third when the second closes')
      await first.focus(); await page.keyboard.press('Control+Shift+t')
      await second.waitFor()
      await expectPositions(5)
      // Reordering must change the position of each tab, independently of its stored label.
      await first.scrollIntoViewIfNeeded()
      const dragStart = (await first.boundingBox())!, dragEnd = (await second.boundingBox())!
      await page.mouse.move(dragStart.x + dragStart.width / 2, dragStart.y + dragStart.height / 2)
      await page.mouse.down()
      await page.mouse.move(dragEnd.x + dragEnd.width * 0.8, dragEnd.y + dragEnd.height / 2, { steps: 6 })
      await page.mouse.up()
      assert.deepEqual((await page.getByRole('tab').locator('span.truncate').allTextContents()).slice(0, 2), ['second', 'first'])
      await expectPositions(5)
      await page.getByRole('tab').last().click()
      await expectPositions(5)
      await page.screenshot({ path: `/tmp/mew-agent-tab-positions-${width}-${dark ? 'dark' : 'light'}.png` })
      assert.equal(await page.evaluate('window.fileCreates'), 2)
      if (width === 1100) {
        terminalMode = true
        ledger = null
        await page.evaluate('window.showTerminal()')
        await page.locator('[data-test-terminal]:visible').waitFor()
        await page.waitForFunction('document.querySelectorAll("[role=tab]").length===2')
        await expectPositions(2)
        await page.getByRole('tab', { name: /first/ }).click()
        await moveTab(1, 'second')
        await moveTab(1, 'first')
        await moveTab(-1, 'second')
        assert.equal(await page.getByRole('tab').count(), 2, 'terminal navigation wraps without creating a shell')
        let count = 2
        for (const surface of [page.getByRole('tab', { name: /first/ }), page.locator('[data-test-terminal]:visible')]) for (const combo of ['Control+t', 'Meta+t']) {
          await surface.focus(); await page.keyboard.press(combo)
          await page.waitForFunction('document.querySelectorAll("[role=tab]").length===' + ++count)
          assert.equal(await page.evaluate('window.fileCreates'), 2, 'terminal bar and PTY create terminal tabs instead of files')
        }
        while (count > 2) {
          const tab = page.getByRole('tab').filter({ hasNotText: /first|second/ }).first()
          await tab.click({ position: { x: 4, y: 4 } }); await tab.focus(); await page.keyboard.press('Control+w')
          count--
          await page.waitForFunction('document.querySelectorAll("[role=tab]").length===' + count)
        }
        // Closing the last terminal tab closes the panel, so reopen while another tab stays.
        for (const [surface, combo] of [[page.locator('[data-agent-tab-bar]:visible'), 'Meta+Shift+t'], [page.locator('[data-test-terminal]:visible'), 'Control+Shift+t']] as const) {
          const tab = page.getByRole('tab', { name: /first/ })
          await tab.click(); await tab.focus(); await page.keyboard.press('Control+w')
          await tab.waitFor({ state: 'detached' })
          await surface.focus(); await page.keyboard.press(combo)
          await tab.waitFor()
        }
        assert.equal(await page.getByRole('tab').count(), count)
        assert.equal(await page.evaluate('window.fileCreates'), 2, 'restoring does not create files')
      }
      assert.deepEqual(errors, [])
      assert.equal(await page.evaluate('window.editorCloses'), 0, 'agent tab commands never close the editor')
      await page.close()
    }
  } finally { await browser.close() }
})
