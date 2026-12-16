import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import type { Locator, Page, Route } from 'playwright-core'
import type { AgentTabsState } from '../shared/agent-tabs.ts'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

async function composerValue(input: Locator): Promise<string> {
  if (await input.locator('.cm-placeholder').count()) return ''
  return (await input.locator('.cm-line').allTextContents()).join('\n')
}

async function checkClaudeSignInCancellation(page: Page, session: Locator) {
  let cancelStatus = 403
  let starts = 0
  const auth = '**/api/agent-runtimes/claude/auth/mew-runtime-login'
  await page.route(auth + '/run*', route => {
    if (route.request().method() === 'DELETE') {
      assert.equal(route.request().postDataJSON().tab, 'first')
      return route.fulfill({ status: cancelStatus, json: cancelStatus === 403 ? { error: 'Permission denied' } : {} })
    }
    starts++
    return route.fulfill({ json: { session: 'fixture-claude', label: 'Claude', state: 'running' } })
  })
  await page.route(auth + '/status*', route => route.fulfill({ json: {
    state: 'running', verificationUrl: 'https://claude.ai/oauth/authorize?state=fixture', acceptsCode: true,
  } }))
  const login = session.getByRole('button', { name: 'Claude 계정으로 로그인', exact: true })
  const consoleLogin = session.getByRole('button', { name: 'Anthropic Console로 로그인', exact: true })
  const code = session.getByLabel('브라우저에 표시된 인증 코드')
  const cancel = session.getByRole('button', { name: '로그인 취소', exact: true })
  await login.click()
  await code.fill('fixture-code')
  await cancel.click()
  await session.getByRole('alert').getByText('Permission denied').waitFor()
  assert.equal(await code.inputValue(), 'fixture-code', 'keep the attempt available after a permission failure')

  let holdStatus!: (route: Route) => void
  const pendingPoll = new Promise<Route>(resolve => { holdStatus = resolve })
  await page.route(auth + '/status*', holdStatus, { times: 1 })
  const previousPoll = await pendingPoll
  for (const status of [404, 405, 200]) {
    cancelStatus = status
    if (status !== 404) {
      await login.click()
      await code.waitFor()
      assert.equal(await code.inputValue(), '')
    }
    await cancel.click()
    await cancel.waitFor({ state: 'detached' })
    if (status === 404) await previousPoll.fulfill({ json: { state: 'succeeded' } })
    assert.equal(await login.isEnabled(), true)
    assert.equal(await consoleLogin.isEnabled(), true)
    assert.equal(await code.count(), 0)
    assert.equal(await session.getByRole('link', { name: '내 브라우저에서 로그인' }).count(), 0)
    assert.equal(await session.getByRole('alert').count(), 0)
    assert.equal(await session.getByRole('status').filter({ hasText: '서버에서 취소를 확인하지 못했습니다' }).count(), status === 200 ? 0 : 1)
    assert.equal(await session.locator('[data-agent-input]').count(), 0)
    assert.equal(await page.evaluate("window.messages.filter(message => message.type === 'retry_auth').length"), 0)
  }
  assert.equal(starts, 3)
}

async function checkAntigravityInstructionChoice(page: Page, disable: boolean, remember: boolean, openNextChat: () => Promise<void>) {
  const session = page.locator('[data-agent-session]:visible')
  const question = session.getByRole('group', { name: 'Antigravity는 mew 기본 지침으로 인해 사용량이 빠르게 소진될 수 있습니다. 기본 지침을 해제하시겠습니까?' })
  const toggle = question.getByRole('switch', { name: '다음에도 적용' })
  await question.waitFor()
  const panel = (await session.locator('[data-agent-conversation]').boundingBox())!
  const box = (await question.boundingBox())!
  assert.ok(Math.abs(box.x + box.width / 2 - panel.x - panel.width / 2) < 2)
  assert.ok(Math.abs(box.y + box.height / 2 - panel.y - panel.height / 2) < 2)
  assert.equal(await toggle.isChecked(), false)
  const confirm = question.getByRole('button', { name: '확인', exact: true })
  const cancel = question.getByRole('button', { name: '취소', exact: true })
  await toggle.focus()
  if (remember) {
    await toggle.press('Space')
    assert.equal(await toggle.isChecked(), true)
  }
  await toggle.press('Tab')
  assert.equal(await confirm.evaluate(el => el.ownerDocument.activeElement === el), true)
  if (disable) await confirm.press('Enter')
  else {
    await confirm.press('Tab')
    assert.equal(await cancel.evaluate(el => el.ownerDocument.activeElement === el), true)
    await cancel.press('Enter')
  }
  await session.getByText('채팅을 시작하세요', { exact: true }).waitFor()
  assert.equal(await session.locator('[data-agent-conversation] [tabindex="0"]').first().evaluate(el => el.ownerDocument.activeElement === el), true)

  async function send(tab: string, disabled: boolean) {
    await page.waitForFunction(`!!window.sockets[${JSON.stringify(tab)}]`)
    await page.evaluate(`{const socket = window.sockets[${JSON.stringify(tab)}]; socket.open(false);
      socket.emit({type:'meta',meta:{sessionId:socket.tab,turns:0,busy:false,queued:[],usage:null,canLoad:true,canList:true}})}`)
    const input = session.locator('[contenteditable="true"][aria-placeholder="텍스트 입력"]')
    await input.fill('Question')
    await input.press('Control+Enter')
    await page.waitForFunction('window.messages.some(m => m.type === "prompt")')
    assert.equal(await page.evaluate('window.messages.find(m => m.type === "prompt").settings?.disableMewInstructions'), disabled ? true : undefined)
    assert.equal(await question.count(), 0)
  }
  await send('first', disable)
  await openNextChat()
  if (remember) {
    await session.getByText('채팅을 시작하세요', { exact: true }).waitFor()
    assert.equal(await question.count(), 0)
    await send('fresh', disable)
  } else {
    await question.waitFor()
    assert.equal(await toggle.isChecked(), false)
    await question.getByRole('button', { name: disable ? '취소' : '확인', exact: true }).click()
    await send('fresh', !disable)
  }
}

for (const mode of ['reply', 'sign-in', 'claude-auth', 'antigravity', 'clear', 'connection']) test(mode === 'reply'
  ? 'agent reply previews preserve the draft and send a compact reference that opens the original bubble'
  : mode === 'sign-in' ? 'agent browser sign-in supports retry, external approval, code entry, and cancellation'
    : mode === 'claude-auth' ? 'Claude shows the composer while checking authentication and opens sign-in before any prompt'
    : mode === 'antigravity' ? 'Antigravity empty conversations apply the chosen instructions for this chat and remember either choice on request'
    : mode === 'clear' ? 'idle Clear hides the transcript immediately and restores it on failure or queueing'
    : 'agent loading and clear feedback cover connection, history and startup queues, preserve drafts and respect reduced motion', { timeout: 60_000 }, async () => {
  const replyOnly = mode === 'reply'
  const runtime = mode === 'claude-auth' ? 'claude' : mode === 'antigravity' ? 'antigravity' : 'codex'
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {DockWorkspace} from '${root}/src/components/DockWorkspace.tsx';
import {writeAgentEventCache} from '${root}/src/utils/agentEventCache.ts';
import {I18nProvider} from '${root}/src/i18n.tsx';
import {onMewcatNotice,setNotificationPreferences} from '${root}/src/utils/mewcat-notifications.ts';
import {useMewcatNotifications} from '${root}/src/hooks/use-mewcat-notifications.ts';
import {useMobilePanelSwipe} from '${root}/src/hooks/use-mobile-panel-swipe.ts';
window.setNoticePreferences=setNotificationPreferences;
localStorage.setItem('mew:locale','ko');window.messages=[];window.clearTabs=[];window.notices=[];window.sockets={};window.socketAttempts={};window.fail=false;window.outsideClicks=0;window.panelSwipes=[];
const fresh=new URLSearchParams(location.search).has('fresh');
const tabs=(fresh?['fresh']:['first','second']).map(id=>({id,label:id,renamed:true,runtime:'${runtime}',cwd:'/workspace'}));
localStorage.setItem('mew:agent-tabs:'+JSON.stringify('/workspace'),JSON.stringify(tabs));
localStorage.setItem('mew:agent-active-tab:'+JSON.stringify('/workspace'),tabs[0].id);
if(!fresh && '${runtime}' === 'codex')writeAgentEventCache('codex','first','/workspace',{sessionId:'first',events:[{type:'update',update:{sessionUpdate:'user_message_chunk',content:{type:'text',text:'Cached text must not flash'}}}]});
onMewcatNotice(notice=>window.notices.push(notice));
class Socket {
 static OPEN=1;static CLOSED=3;readyState=0;bufferedAmount=0;
 constructor(url){this.tab=new URL(url).searchParams.get('tab');window.socketAttempts[this.tab]=(window.socketAttempts[this.tab]||0)+1;if(window.throwSocket)throw new Error('Socket construction unavailable');window.sockets[this.tab]=this;if(window.fail)setTimeout(()=>this.close(),20)}
 emit(value){this.onmessage?.({data:JSON.stringify(value)})}
 open(restore=true){this.readyState=1;this.onopen?.();if(!restore)return;this.emit({type:'replay',restored:true,events:[{type:'update',bubbleId:'original-question',update:{sessionUpdate:'user_message_chunk',content:{type:'text',text:'Saved conversation'}}}]});this.emit({type:'meta',meta:{sessionId:this.tab,startedAt:new Date().toISOString(),turns:1,busy:false,queued:[],usage:null,canLoad:true,canList:true}})}
 send(raw){if(this.readyState!==1)throw new Error('sent while disconnected');const message=JSON.parse(raw);window.messages.push(message);if(message.type==='clear_session'){window.clearTabs.push(this.tab);window.clearFeedbackAtSend=document.querySelector('[data-agent-session]:not([hidden]) [data-agent-clear-feedback]')?.dataset.agentClearFeedback;if(!window.holdClear){this.clearCount=(this.clearCount||0)+1;this.emit({type:'meta',meta:{sessionId:this.tab,busy:true,queued:Array(this.clearCount).fill('/clear'),queuedKinds:Array(this.clearCount).fill('clear'),canLoad:true,canList:true}})}}}
 close(){this.readyState=3;this.onclose?.()}
}
window.WebSocket=Socket;
function Fixture(){
 useMewcatNotifications(false,'connection-owner');
 const swipeRoot=useMobilePanelSwipe((panel,direction)=>window.panelSwipes.push([panel,direction]),${replyOnly});
 const [noticeTab,setNoticeTab]=React.useState();
 React.useEffect(()=>{const open=event=>setNoticeTab(event.detail.target.tabId);window.addEventListener('mew:open-notification',open);return()=>window.removeEventListener('mew:open-notification',open)},[]);
 const [layout,setLayout]=React.useState({version:1,groups:[{id:'agent:restored',kind:'agent'}],tabs:Object.fromEntries(tabs.map(tab=>['agent:'+tab.id,'agent:restored'])),active:{'agent:restored':tabs[0].id},tree:{id:'agent:restored'}});
 const panel=<AgentPanel requestedNoticeTab={noticeTab} onNoticeHandled={()=>setNoticeTab(undefined)} project="test" workspacePath="/workspace" tree={[]} focusedFilePath={null} onOpenFile={()=>{}} onClose={()=>{}} />;
 return <><button id="outside" onClick={()=>window.outsideClicks++}>Outside panel</button><button id="fullscreen" onClick={()=>document.documentElement.requestFullscreen()}>Fullscreen</button><div ref={swipeRoot} data-workspace-panel="agent" style={{height:'calc(100% - 40px)',position:'relative',display:'flex'}}>{matchMedia('(min-width:768px)').matches?<DockWorkspace value={layout} onChange={setLayout} foreground="agent" apiRef={null} onEditorDrop={()=>'main'}>{panel}</DockWorkspace>:panel}</div></>;
}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const bundle = await build({ input: 'virtual:connection.tsx', write: false, platform: 'browser', output: { format: 'iife' }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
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
  const content = (await Promise.all(['src/components/AgentPanel.tsx', 'src/components/antigravity-instruction-prompt.tsx', 'src/components/agent-auth-panel.tsx', 'src/components/agent-reply-preview.tsx', 'src/components/MentionTextarea.tsx', 'src/components/DockWorkspace.tsx', 'packages/ui/src/panel-notice.tsx'].map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
    + await fs.readFile(`${root}/packages/ui/src/loading-indicator.css`, 'utf8')
  const browser = await connectTestBrowser()
  try {
    for (const width of mode === 'sign-in' ? [390] : [1100, 390]) for (const dark of mode === 'sign-in' ? [true] : [true, false]) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: replyOnly && width === 390 })
      page.setDefaultTimeout(4000)
      await page.addInitScript(`(() => {
        const open = indexedDB.open.bind(indexedDB);
        window.historyDatabaseOpens = 0;
        indexedDB.open = (name, ...args) => {
          if (name === 'mew-agent-history') window.historyDatabaseOpens++;
          return open(name, ...args);
        };
      })()`)
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      let fresh = false
      const savedTabs = new Map<boolean, AgentTabsState>()
      let savedAntigravityInstructions: { disableMewInstructions: boolean } | null = null
      let failCommands = false
      let signInStarts = 0
      let failedStatusChecks = 0
      let cancelledSignIns = 0
      let hostBrowserRequests = 0
      let manualPromptReady = false
      let submittedCode: string | undefined
      let releaseTabs!: () => void
      const tabsReady = new Promise<void>(resolve => { releaseTabs = resolve })
      await page.route('http://mew-connection.test/**', async route => {
        const pathname = new URL(route.request().url()).pathname
        if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (pathname === '/api/upload-into') return route.fulfill({ json: { relPath: '.mew/assets/startup.png' } })
        if (pathname === '/api/user-ui/antigravity-instructions') {
          if (route.request().method() === 'PUT') {
            const payload = route.request().postDataJSON() as { state: { disableMewInstructions: boolean }; initialize?: boolean }
            if (!payload.initialize || !savedAntigravityInstructions) savedAntigravityInstructions = payload.state
          }
          return route.fulfill({ json: { state: savedAntigravityInstructions } })
        }
        if (pathname === '/api/user-ui/agent-tabs') {
          await tabsReady
          if (route.request().method() === 'PUT') {
            const { tabs, activeId } = route.request().postDataJSON() as AgentTabsState
            savedTabs.set(fresh, { tabs, activeId })
          }
          const state = savedTabs.get(fresh) ?? {
            tabs: (fresh ? ['fresh'] : ['first', 'second']).map(id => ({ id, label: id, renamed: true, runtime, cwd: '/workspace', ...(!fresh && runtime === 'codex' ? { sessionIds: { [JSON.stringify(['codex', '/workspace'])]: id } } : {}) })),
            activeId: fresh ? 'fresh' : 'first',
          }
          return route.fulfill({ json: { state, claims: [] } })
        }
        if (pathname === '/api/agent/commands' && failCommands) return route.abort()
        if (/^\/api\/agent-runtimes\/codex\/auth\/(browser|manual)-fixture\/run$/.test(pathname) && route.request().method() === 'DELETE') {
          cancelledSignIns += 1
          return route.fulfill({ json: { ok: true } })
        }
        if (pathname === '/api/agent-runtimes/codex/auth/browser-fixture/run') {
          signInStarts += 1
          return route.fulfill({ json: { session: 'fixture-sign-in', label: 'Sign-in', state: 'running' } })
        }
        if (pathname === '/api/agent-runtimes/codex/auth/browser-fixture/status') {
          if (signInStarts === 1) {
            failedStatusChecks += 1
            return route.fulfill({ status: 503, json: { error: 'Temporarily unavailable' } })
          }
          if (signInStarts === 2) return route.fulfill({ json: { state: 'failed', exitCode: 1, errorMessage: 'Provider refused the sign-in' } })
          return route.fulfill({ json: {
            state: 'running', browserTarget: 'external', verificationUrl: 'https://auth.openai.com/codex/device',
            verificationCode: 'ABCD-EFGHI',
          } })
        }
        if (pathname === '/api/agent-runtimes/codex/auth/manual-fixture/run') {
          return route.fulfill({ json: { session: 'fixture-manual', label: 'Manual code', state: 'running' } })
        }
        if (pathname === '/api/agent-runtimes/codex/auth/manual-fixture/status') {
          return route.fulfill({ json: submittedCode ? { state: 'succeeded' } : {
            state: 'running', browserTarget: 'external', verificationUrl: 'https://claude.ai/oauth/authorize?state=fixture',
            acceptsCode: manualPromptReady,
          } })
        }
        if (pathname === '/api/agent-runtimes/codex/auth/manual-fixture/input') {
          submittedCode = route.request().postDataJSON().input
          return route.fulfill({ json: { ok: true } })
        }
        if (pathname.endsWith('/browser')) {
          hostBrowserRequests += 1
          return route.fulfill({ status: 403, json: { error: 'Server browser unavailable' } })
        }
        if (pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
        if (pathname === '/api/projects') return route.fulfill({ json: [] })
        if (pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [] } })
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="${dark ? 'dark' : ''}" lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/app.js"></script></html>` })
      })
      await page.goto('http://mew-connection.test/')
      await page.locator('[data-agent-restoring]:visible .agent-loading-bubbles').waitFor()
      assert.equal(await page.getByText('Cached text must not flash', { exact: true }).count(), 0)
      assert.deepEqual(await page.evaluate('Object.keys(window.sockets)'), [], 'no connection before the server tab ledger resolves')
      releaseTabs()
      if (mode === 'antigravity') {
        await checkAntigravityInstructionChoice(page, width === 390, dark, async () => {
          fresh = true
          await page.evaluate('localStorage.clear()')
          await page.goto('http://mew-connection.test/?fresh')
        })
        assert.deepEqual(errors, [])
        await page.close()
        continue
      }
      const overlay = page.locator('[data-agent-loading]:visible')
      if (mode !== 'claude-auth') await overlay.waitFor().catch(error => { throw new Error(`${error.message}\n${JSON.stringify(errors)}`) })
      if (mode === 'claude-auth') {
        const session = page.locator('[data-agent-session]:visible')
        const composer = session.locator('[data-agent-input]')
        await composer.waitFor()
        await page.waitForFunction('!!window.sockets.first')
        await page.evaluate(`window.sockets.first.open(false);
          window.sockets.first.emit({type:'ready',cwd:'/workspace'})`)
        assert.equal(await composer.count(), 1, 'the composer does not wait for authentication')
        await page.evaluate(`window.sockets.first.emit({type:'auth',methods:[
          {id:'mew-runtime-login',name:'Claude 계정으로 로그인',kind:'terminal',surface:'browser',browserTarget:'external',browserInput:'authorization-code'},
          {id:'mew-claude-console-login',name:'Anthropic Console로 로그인',kind:'terminal',surface:'browser',browserTarget:'external',browserInput:'authorization-code'},
        ],authenticating:false,error:null})`)
        await session.getByRole('button', { name: 'Claude 계정으로 로그인', exact: true }).waitFor()
        assert.equal(await session.getByRole('button', { name: 'Anthropic Console로 로그인', exact: true }).isVisible(), true)
        assert.equal(await composer.count(), 0)
        assert.equal(await session.getByText('Authentication required', { exact: true }).count(), 0)
        assert.equal(await page.evaluate("window.messages.filter(message => message.type === 'prompt').length"), 0)

        await checkClaudeSignInCancellation(page, session)
        await page.evaluate("window.sockets.first.emit({type:'auth_complete'})")
        await composer.waitFor()
        await page.evaluate(`window.sockets.first.emit({type:'meta',meta:{sessionId:'signed-in',busy:false,queued:[],canLoad:true,canList:true}})`)
        await composer.waitFor()
        assert.equal(await session.getByRole('button', { name: 'Claude 계정으로 로그인', exact: true }).count(), 0)
        assert.equal(await page.evaluate("window.messages.filter(message => message.type === 'prompt').length"), 0)
        assert.deepEqual(errors, [])
        await page.close()
        continue
      }
      if (mode === 'sign-in') {
        await page.waitForFunction('!!window.sockets.first')
        await page.evaluate(`window.sockets.first.open(false);
          window.sockets.first.emit({type:'auth',methods:[
            {id:'browser-fixture',name:'Device login',kind:'terminal',surface:'browser',browserTarget:'external'},
            {id:'manual-fixture',name:'Manual code login',kind:'terminal',surface:'browser',browserTarget:'external',browserInput:'authorization-code'},
          ],authenticating:false,error:null})`)
        const login = page.getByRole('button', { name: 'Device login' })
        await login.click()
        await page.getByText('로그인 준비 중…').waitFor()
        assert.equal(await login.isDisabled(), true)
        await page.getByText('로그인 상태를 확인하지 못했습니다. 다시 시도하세요.').waitFor()
        assert.equal(failedStatusChecks, 3)
        assert.equal(await login.isEnabled(), true)
        await login.click()
        await page.getByText('Provider refused the sign-in').waitFor()
        assert.equal(signInStarts, 2)
        assert.equal(await login.isEnabled(), true)
        await login.click()
        const external = page.getByRole('link', { name: '내 브라우저에서 로그인' })
        await external.waitFor()
        assert.equal(await external.getAttribute('href'), 'https://auth.openai.com/codex/device')
        assert.equal(await external.getAttribute('target'), '_blank')
        assert.equal(await external.getAttribute('rel'), 'noopener noreferrer')
        assert.equal(await page.getByText('ABCD-EFGHI', { exact: true }).isVisible(), true)
        assert.equal(await page.getByRole('button', { name: '서버 브라우저에서 로그인' }).count(), 0)
        assert.equal(hostBrowserRequests, 0)
        await page.getByRole('button', { name: '로그인 취소' }).click()
        await external.waitFor({ state: 'detached' })
        assert.equal(cancelledSignIns, 1)

        await page.getByRole('button', { name: 'Manual code login' }).click()
        await external.waitFor()
        assert.equal(await page.getByLabel('브라우저에 표시된 인증 코드').count(), 0)
        assert.equal(hostBrowserRequests, 0)
        assert.equal(await external.getAttribute('target'), '_blank')
        assert.equal(await page.getByRole('button', { name: '서버 브라우저에서 로그인' }).count(), 0)
        manualPromptReady = true
        await page.getByLabel('브라우저에 표시된 인증 코드').fill('fixture-manual-code#state')
        await page.getByRole('button', { name: '코드 전송' }).click()
        await page.waitForFunction("window.messages.some(message => message.type === 'retry_auth' && message.methodId === 'manual-fixture')")
        assert.equal(submittedCode, 'fixture-manual-code#state')
        await external.waitFor({ state: 'detached' })
        assert.equal(await page.getByLabel('브라우저에 표시된 인증 코드').count(), 0)
        assert.equal(await page.evaluate("window.messages.filter(message => message.type === 'retry_auth').length"), 1)

        const authorizeUrl = 'https://provider.example.test/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A40123%2Fcallback'
        await page.evaluate(url => {
          const socket = (globalThis as unknown as { sockets: { first: { emit(event: object): void } } }).sockets.first
          socket.emit({ type: 'auth', methods: [], authenticating: true, error: null })
          socket.emit({ type: 'auth_url', id: 'loopback', url, message: '' })
        }, authorizeUrl)
        const approval = page.getByRole('link', { name: '로그인 페이지 열기' })
        await approval.waitFor()
        assert.equal(await approval.getAttribute('href'), authorizeUrl)
        assert.equal(await approval.getAttribute('target'), '_blank')
        assert.ok(await page.getByText('이 로그인 주소는 Mew 호스트의 브라우저에서 열어야 합니다.').isVisible())
        await page.evaluate("Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copiedLoginUrl = text } }, configurable:true })")
        await page.getByRole('button', { name: '주소 복사' }).click()
        await page.waitForFunction("window.messages.some(message => message.type === 'auth_url_response' && message.id === 'loopback' && message.action === 'accept')")
        assert.equal(await page.evaluate('window.copiedLoginUrl'), authorizeUrl)
        await page.close()
        continue
      }
      assert.equal(await overlay.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)', 'loading overlay lets the panel background show through')
      assert.equal(await overlay.getByRole('status').getAttribute('aria-label'), '불러오는 중…')
      assert.equal(await overlay.locator('.mew-loading-dot').count(), 3)
      assert.equal(await overlay.locator('.mew-loading-logo').count(), 0, 'conversation loading uses quiet dots instead of the entry logo')
      assert.equal(await overlay.locator('.animate-spin').count(), 0)
      assert.equal(await page.getByText('Cached text must not flash', { exact: true }).isVisible(), false)
      // The restored dock group has no input focus yet. Its visible loading must still move.
      const dots = overlay.locator('.mew-loading-dot')
      const dot = dots.first()
      const motion = await dot.evaluate(async element => {
        const view = element.ownerDocument.defaultView!
        const animation = element.getAnimations()[0]
        const before = Number(animation.currentTime)
        const transform = () => view.getComputedStyle(element).transform
        const initial = transform()
        await new Promise<void>(resolve => view.setTimeout(resolve, 150))
        const advanced = Number(animation.currentTime) > before
        const moved = transform() !== initial
        animation.pause()
        const scales: number[] = []
        for (let time = 0; time < 1200; time += 150) {
          animation.currentTime = time
          scales.push(Number(transform().slice(7).split(',')[0]))
        }
        animation.play()
        return { advanced, moved, growsAndShrinks: Math.max(...scales) - Math.min(...scales) > .3, state: animation.playState }
      })
      assert.deepEqual(motion, { advanced: true, moved: true, growsAndShrinks: true, state: 'running' })
      const phases = await dots.evaluateAll(elements => elements.map(element => element.ownerDocument.defaultView!.getComputedStyle(element).animationDelay))
      assert.equal(new Set(phases).size, 3, 'each dot has a distinct pulse phase')
      const placement = await overlay.locator('.mew-loading-dots').evaluate(element => {
        const box = element.getBoundingClientRect(), panel = element.parentElement!.getBoundingClientRect()
        return { x: Math.abs(box.x + box.width / 2 - panel.x - panel.width / 2), y: Math.abs(box.y + box.height / 2 - panel.y - panel.height / 2) }
      })
      assert.ok(placement.x < 1 && placement.y < 1, 'compact dots stay centered in the available conversation area')
      const session = page.locator('[data-agent-session]:visible')
      const draft = session.locator('[contenteditable="true"][aria-placeholder="텍스트 입력"]')
      const send = session.getByRole('button', { name: '전송', exact: true })
      await draft.fill('Draft before first connection')
      assert.equal(await send.isDisabled(), true)
      await page.evaluate('window.sockets.first.open(false)')
      assert.equal(await overlay.isVisible(), true, 'socket open still waits for the conversation')
      await page.evaluate('window.sockets.first.open()')
      await overlay.waitFor({ state: 'hidden' })
      if (replyOnly) {
        assert.equal(await session.getByRole('button', { name: '음성 인식', exact: true }).count(), 0)
        const original = session.getByText('Saved conversation', { exact: true })
        await original.waitFor()
        const preview = session.locator('[data-agent-reply-preview]')
        const bounds = (await original.boundingBox())!
        const x = Math.round(bounds.x + bounds.width / 2)
        const y = Math.round(bounds.y + bounds.height / 2)
        if (width === 390) {
          const touch = await page.context().newCDPSession(page)
          await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
          await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - 65, y }] })
          await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
          await touch.detach()
        } else {
          await page.mouse.move(x, y)
          await page.mouse.down()
          await page.mouse.move(x - 65, y, { steps: 4 })
          await page.mouse.up()
        }
        assert.equal(await preview.count(), 0, 'a horizontal swipe does not select a reply')
        assert.deepEqual(await page.evaluate('window.panelSwipes'), width === 390 ? [['agent', 1]] : [])
        const questionReply = session.locator('[data-agent-question]').getByRole('button', { name: '답글 달기' })
        if (width === 390) await questionReply.tap()
        else await questionReply.click()
        await preview.getByText('Saved conversation', { exact: true }).waitFor()
        assert.equal(await composerValue(draft), 'Draft before first connection')
        assert.equal(await draft.evaluate(el => el.ownerDocument.activeElement === el), true)
        assert.ok((await preview.boundingBox())!.y < (await draft.boundingBox())!.y)
        const dismissReply = preview.getByRole('button', { name: '답장 취소' })
        const editorFocused = () => draft.evaluate(el => el.ownerDocument.activeElement === el)
        if (width === 390) {
          // Android Back can dismiss the OS keyboard while leaving the editor focused.
          await dismissReply.tap()
          assert.equal(await editorFocused(), false, 'a touch close drops stale focus when the keyboard is hidden')
          await questionReply.tap()
          await preview.waitFor()
          await draft.evaluate(el => el.blur())
          await dismissReply.tap()
          assert.equal(await editorFocused(), false, 'closing a preview never focuses an unfocused mobile editor')

          // Both viewports can already be smaller before a reply preview is shown.
          await draft.focus()
          await draft.evaluate(el => {
            const win = el.ownerDocument.defaultView!
            Object.defineProperty(win, 'innerHeight', { configurable: true, value: 600 })
            Object.defineProperty(win.visualViewport!, 'height', { configurable: true, value: 600 })
            win.visualViewport!.dispatchEvent(new win.Event('resize'))
            return new Promise<void>(resolve => win.requestAnimationFrame(() => win.requestAnimationFrame(() => resolve())))
          })
          await questionReply.tap()
          await preview.waitFor()
          await dismissReply.tap()
          assert.equal(await editorFocused(), true, 'closing a preview keeps focus when the keyboard was already open')
          await draft.evaluate(el => {
            const win = el.ownerDocument.defaultView!
            Reflect.deleteProperty(win, 'innerHeight')
            Reflect.deleteProperty(win.visualViewport!, 'height')
            win.visualViewport!.dispatchEvent(new win.Event('resize'))
          })
        } else {
          await dismissReply.click()
          assert.equal(await editorFocused(), true)
        }
        await preview.waitFor({ state: 'hidden' })
        assert.equal(await composerValue(draft), 'Draft before first connection')

        await page.evaluate(`(() => {
          const socket = window.sockets.first;
          socket.emit({type:'turn_start',bubbleId:'original-answer'});
          socket.emit({type:'update',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Agent answer'}}});
          socket.emit({type:'turn_end',stopReason:'end_turn'});
        })()`)
        const answer = session.locator('[data-agent-turn]').filter({ hasText: 'Agent answer' })
        const answerReply = answer.locator('..').locator(':scope > [data-agent-turn-actions]').getByRole('button', { name: '답글 달기' })
        await answerReply.focus()
        await answerReply.press('Enter')
        await preview.getByText('Agent answer', { exact: true }).waitFor()
        assert.equal(await answer.locator('button[aria-expanded="false"]').count(), 1)
        await draft.fill('')
        assert.equal(await send.isDisabled(), true, 'a reply target alone cannot be sent')
        await draft.fill('! Keep this in the reply')
        assert.equal(await composerValue(draft), '! Keep this in the reply')
        await preview.getByRole('button', { name: /답장 원문 보기/ }).click()
        assert.equal(await composerValue(draft), '! Keep this in the reply')
        await send.click()
        const sent = await page.evaluate<{ text: string; displayText: string; reply: unknown }>('window.messages.at(-1)')
        assert.equal(sent.text, '! Keep this in the reply')
        assert.equal(sent.displayText, sent.text)
        assert.deepEqual(sent.reply, { targetId: 'original-answer', kind: 'turn', excerpt: 'Agent answer', sessionId: 'first' })
        assert.equal(await composerValue(draft), '')
        await preview.waitFor({ state: 'hidden' })
        const reply = session.getByRole('button', { name: /답장 원문 보기/ })
        await reply.waitFor()
        assert.equal(await session.getByText('! Keep this in the reply', { exact: true }).count(), 1)
        await page.evaluate(`(() => {
          const socket = window.sockets.first;
          const {text,reply} = window.messages.at(-1);
          socket.emit({type:'update',bubbleId:'sent-reply',reply,update:{sessionUpdate:'user_message_chunk',content:{type:'text',text}}});
          socket.emit({type:'turn_start'});
        })()`)
        await session.locator('[data-agent-message-id="sent-reply"]').getByRole('button', { name: /답장 원문 보기/ }).click()
        await page.waitForFunction("document.activeElement?.getAttribute('data-agent-message-id') === 'original-answer'")
        assert.deepEqual(errors, [])
        await page.close()
        continue
      }
      assert.equal(await composerValue(draft), 'Draft before first connection')
      await draft.fill('Keep this unsent draft')
      await session.getByText('Saved conversation', { exact: true }).waitFor()
      if (mode === 'clear') {
        const saved = session.getByText('Saved conversation', { exact: true })
        await page.evaluate('window.holdClear=true')
        const clear = session.getByRole('button', { name: '대화 비우기', exact: true })
        await clear.click()
        assert.equal(await saved.isVisible(), false, 'idle Clear hides the transcript before the server replies')
        await page.evaluate("window.sockets.first.emit({type:'meta',meta:{sessionId:'first',busy:true,queued:[]}})")
        await page.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
        assert.equal(await saved.isVisible(), false, 'session initialization keeps the transcript hidden')
        await page.evaluate("window.sockets.first.emit({type:'error',message:'Clear failed'})")
        await saved.waitFor()

        await clear.click()
        assert.equal(await saved.isVisible(), true, 'busy Clear keeps the conversation visible')
        await page.evaluate("window.sockets.first.emit({type:'meta',meta:{sessionId:'first',busy:true,queued:['/clear']}})")
        await session.locator('[data-agent-clear-feedback="queued"]').waitFor()
        await page.evaluate('window.sockets.first.open()')
        await draft.press('Control+r')
        assert.equal(await saved.isVisible(), false)
        await page.evaluate("window.sockets.first.emit({type:'meta',meta:{sessionId:'first',busy:true,queued:['/clear']}})")
        await saved.waitFor()
        assert.equal(await composerValue(draft), 'Keep this unsent draft')
        assert.deepEqual(errors, [])
        await page.close()
        continue
      }
      failCommands = true
      const recovery = session.locator('[data-agent-recovering]')
      await recovery.waitFor()
      assert.equal(await recovery.locator('.mew-loading-dot').count(), 3)
      assert.ok(await recovery.evaluate(el => !!el.parentElement?.querySelector('button[aria-label="히스토리"]')), 'recovery dots sit beside History')
      assert.equal(await session.locator('[data-agent-conversation] [data-agent-recovering]').count(), 0)
      assert.equal(await recovery.getByRole('status').getAttribute('aria-label'), '불러오는 중…')
      failCommands = false
      await recovery.waitFor({ state: 'hidden' })
      const clearCount = () => page.evaluate<number>('window.messages.filter(message=>message.type==="clear_session").length')
      const beforeClear = await clearCount()
      await draft.press('Control+r')
      await draft.press('Meta+r')
      assert.equal(await clearCount(), beforeClear + 2, 'both platform shortcuts clear the focused conversation')
      assert.equal(await composerValue(draft), 'Keep this unsent draft')
      const dispatchRefresh = (selector: string, options: Record<string, unknown>) => page.locator(selector).evaluate((element, options) => {
        const event = new element.ownerDocument.defaultView!.KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'r', code: 'KeyR', ctrlKey: true, ...options })
        element.dispatchEvent(event)
        return event.defaultPrevented
      }, options)
      assert.equal(await dispatchRefresh('[data-agent-session]:visible [contenteditable="true"]', { repeat: true }), true)
      assert.equal(await clearCount(), beforeClear + 2, 'holding refresh does not enqueue repeated clears')
      for (const options of [{ shiftKey: true }, { altKey: true }, { isComposing: true }]) {
        assert.equal(await dispatchRefresh('[data-agent-session]:visible [contenteditable="true"]', options), false)
      }
      assert.equal(await dispatchRefresh('#outside', {}), false, 'refresh outside the conversation keeps its default behavior')
      assert.equal(await clearCount(), beforeClear + 2)
      const tabBar = page.locator('[data-agent-tab-bar]:visible')
      await tabBar.focus()
      await page.keyboard.press('Control+r')
      assert.equal(await clearCount(), beforeClear + 3, 'tab bar refresh clears its selected conversation')
      await page.locator('#fullscreen').click()
      await page.waitForFunction('!!document.fullscreenElement')
      await tabBar.focus()
      await page.keyboard.press('Meta+r')
      assert.equal(await clearCount(), beforeClear + 4, 'fullscreen tab bar refresh stays in the app')
      await page.keyboard.press('Control+r')
      assert.equal(await clearCount(), beforeClear + 5, 'fullscreen Control refresh stays in the app')
      await session.click({ position: { x: 2, y: 2 } })
      await page.evaluate('document.activeElement.blur()')
      assert.equal(await dispatchRefresh('body', {}), true, 'a panel click remains the target after DOM focus moves to body')
      await page.keyboard.press('Control+r')
      assert.equal(await clearCount(), beforeClear + 7)
      assert.deepEqual(await page.evaluate('window.clearTabs'), Array(7).fill('first'), 'background conversations receive no clear request')
      assert.equal(await composerValue(draft), 'Keep this unsent draft')
      const clearFeedback = session.locator('[data-agent-clear-feedback]')
      assert.equal(await page.evaluate('window.clearFeedbackAtSend'), 'clearing', 'feedback DOM exists before sending any clear request')
      await page.evaluate('window.holdClear=true')
      await session.getByRole('button', { name: '대화 비우기', exact: true }).click()
      assert.equal(await clearFeedback.getAttribute('data-agent-clear-feedback'), 'clearing')
      assert.equal(await clearFeedback.innerText(), '대화 비우는 중…')
      assert.equal(await session.getByRole('button', { name: '대화 비우기', exact: true }).isDisabled(), true)
      await page.evaluate("window.sockets.first.emit({type:'meta',meta:{sessionId:'first',busy:true,queued:Array(7).fill('/clear'),queuedKinds:Array(7).fill('clear')}})")
      assert.equal(await clearFeedback.getAttribute('data-agent-clear-feedback'), 'clearing', 'an unrelated meta update cannot acknowledge clear')
      await draft.press('Control+r')
      assert.equal(await clearCount(), beforeClear + 8, 'an unacknowledged request cannot be sent twice')
      assert.equal(await composerValue(draft), 'Keep this unsent draft')
      await page.screenshot({ path: `/tmp/mew-clear-${width}-${dark ? 'dark' : 'light'}.png` })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      assert.equal(await clearFeedback.locator('span[aria-hidden]').evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).animationName), 'none')
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await page.evaluate("window.sockets.first.emit({type:'meta',meta:{sessionId:'first',busy:true,queued:Array(8).fill('/clear'),queuedKinds:Array(8).fill('clear')}})")
      await clearFeedback.filter({ hasText: '/clear를 대기열에 추가했습니다' }).waitFor()
      await clearFeedback.waitFor({ state: 'hidden' })
      await draft.fill('/clear')
      await send.click()
      assert.equal(await clearCount(), beforeClear + 9, '/clear uses the same feedback path')
      assert.equal(await composerValue(draft), '')
      await page.evaluate("window.sockets.first.emit({type:'reset'});window.sockets.first.open()")
      await clearFeedback.filter({ hasText: '대화를 비웠습니다' }).waitFor()
      await clearFeedback.waitFor({ state: 'hidden' })
      await session.getByRole('button', { name: '대화 비우기', exact: true }).click()
      await clearFeedback.filter({ hasText: '대화 비우는 중…' }).waitFor()
      await page.evaluate("window.sockets.first.emit({type:'error',message:'Clear failed'})")
      await clearFeedback.waitFor({ state: 'hidden' })
      await page.evaluate('window.holdClear=false;window.sockets.first.open()')
      await draft.fill('Keep this unsent draft')
      await page.evaluate('document.exitFullscreen()')
      await page.waitForFunction('!document.fullscreenElement')
      await page.locator('[role="tab"]', { hasText: 'second' }).click()
      await page.locator('[role="tab"][aria-selected="true"]', { hasText: 'second' }).waitFor()
      // Approval events change both indicators without a new busy/meta snapshot.
      await page.evaluate(`window.sockets.first.emit({type:'meta',meta:{sessionId:'first',startedAt:new Date().toISOString(),turns:1,busy:true,queued:[],usage:null,canLoad:true,canList:true}});
        window.sockets.first.emit({type:'permission',id:'approval-one',toolCall:{title:'Run approved command'},options:[{optionId:'allow-once',name:'이번 작업 허용',kind:'allow_once'},{optionId:'deny',name:'거절',kind:'reject_once'}]});
        window.sockets.first.emit({type:'permission',id:'approval-two',toolCall:{title:'Run another command'},options:[]})`)
      const approvalTab = page.locator('[role="tab"]', { hasText: 'first' })
      const approvalHeader = session.locator('[data-agent-turn-header]').last()
      const assertApprovalDot = async (scope: Locator) => {
        const dot = scope.locator('span[aria-label="승인 대기"]')
        await dot.waitFor()
        assert.ok((await dot.getAttribute('class'))?.includes('bg-orange-500'))
        assert.equal(await dot.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).animationName), 'none')
      }
      await assertApprovalDot(approvalTab)
      await page.locator('[role="tab"][aria-selected="true"]', { hasText: 'first' }).waitFor()
      await assertApprovalDot(approvalHeader)
      await page.locator('[role="tab"]', { hasText: 'second' }).click()
      await assertApprovalDot(approvalTab)
      await approvalTab.click()
      assert.equal(await approvalHeader.locator('button[aria-expanded]').getAttribute('aria-expanded'), 'true', 'new approval requests reveal their action buttons')
      await assertApprovalDot(approvalHeader)
      await page.screenshot({ path: `/tmp/mew-approval-${width}-${dark ? 'dark' : 'light'}.png` })
      await session.getByRole('button', { name: '이번 작업 허용', exact: true }).click()
      assert.deepEqual(await page.evaluate('window.messages.at(-1)'), { type: 'permission', id: 'approval-one', optionId: 'allow-once' })
      await approvalHeader.locator('button[aria-expanded]').click()
      await page.evaluate("window.sockets.first.emit({type:'update',update:{sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'Still waiting for approval'}}})")
      await page.waitForTimeout(50)
      assert.equal(await approvalHeader.locator('button[aria-expanded]').getAttribute('aria-expanded'), 'false', 'streaming does not reopen the same pending request')
      await page.evaluate("window.sockets.first.emit({type:'permission',id:'approval-three',toolCall:{title:'New approval'},options:[]})")
      await session.getByText('New approval', { exact: true }).waitFor()
      assert.equal(await approvalHeader.locator('button[aria-expanded]').getAttribute('aria-expanded'), 'true', 'a new request reveals its actions again')
      await page.evaluate("window.sockets.first.emit({type:'permission_done',id:'approval-one'})")
      await assertApprovalDot(approvalTab)
      await page.evaluate("window.sockets.first.emit({type:'permission_done',id:'approval-three'});window.sockets.first.emit({type:'permission_done',id:'approval-two'})")
      await approvalTab.locator('span[aria-label="작업 중"]').waitFor()
      await approvalHeader.locator('span[aria-label="작업 중"]').waitFor()
      assert.ok((await approvalTab.locator('span[aria-label="작업 중"]').getAttribute('class'))?.includes('agent-tab-working'))
      await page.evaluate("window.setNoticePreferences({autoOpenApproval:false})")
      const otherTab = page.locator('[role="tab"]', { hasText: 'second' })
      await otherTab.click()
      await page.locator('[role="tab"][aria-selected="true"]', { hasText: 'second' }).waitFor()
      await page.evaluate("window.sockets.first.emit({type:'permission',id:'manual-approval',toolCall:{title:'Manual approval'},options:[]})")
      await assertApprovalDot(approvalTab)
      assert.equal(await otherTab.getAttribute('aria-selected'), 'true', 'disabled automatic switching preserves the current tab')
      await approvalTab.click()
      await page.evaluate('window.setNoticePreferences({autoOpenApproval:true});window.sockets.first.open();window.notices=[]')
      await page.evaluate('window.holdClear=true')
      await draft.press('Control+r')
      await clearFeedback.filter({ hasText: '대화 비우는 중…' }).waitFor()
      await page.clock.install()
      await page.clock.pauseAt(new Date(await page.evaluate<number>('Date.now() + 1000')))
      const beforeRemoteRecovery = await page.evaluate<number>('window.socketAttempts.first')
      const messagesBeforeRemoteRecovery = await page.evaluate<number>('window.messages.length')
      await page.evaluate('window.sockets.first.close()')
      assert.equal(await page.evaluate('window.socketAttempts.first'), beforeRemoteRecovery, 'a disconnected socket waits for its scheduled retry')
      await page.evaluate(`window.dispatchEvent(new Event('mew:remote-reconnected'));window.dispatchEvent(new Event('mew:remote-reconnected'));window.dispatchEvent(new Event('online'));document.dispatchEvent(new Event('visibilitychange'))`)
      assert.equal(await page.evaluate('window.socketAttempts.first'), beforeRemoteRecovery + 1, 'verified remote recovery opens immediately without advancing the retry clock')
      assert.equal(await page.evaluate('window.sockets.first.readyState'), 0, 'a recovery burst leaves one connecting socket')
      assert.equal(await page.evaluate('window.messages.length'), messagesBeforeRemoteRecovery, 'recovery never resends a pending clear or prompt')
      await page.evaluate('window.sockets.first.open()')
      await overlay.waitFor({ state: 'hidden' })
      await page.clock.runFor(1000)
      assert.equal(await page.evaluate('window.socketAttempts.first'), beforeRemoteRecovery + 1, 'the displaced retry timer cannot create a second socket')
      assert.equal(await composerValue(draft), 'Keep this unsent draft')
      await page.evaluate('window.fail=true;window.sockets.first.close()')
      await overlay.waitFor()
      await clearFeedback.waitFor({ state: 'hidden' })
      const assertOverlayBounds = async () => {
        const shade = (await overlay.boundingBox())!
        const panel = (await session.boundingBox())!
        const composer = (await session.locator('[data-keep-keyboard]').boundingBox())!
        assert.equal(shade.x, panel.x)
        assert.equal(shade.y, panel.y + 32, 'loading starts below the session toolbar')
        assert.equal(shade.width, panel.width)
        assert.equal(shade.y + shade.height, composer.y, 'shade ends above the composer')
      }
      await assertOverlayBounds()
      const resize = session.getByRole('separator', { name: '입력창 높이 조절' })
      const previousHeight = await resize.getAttribute('aria-valuenow')
      await resize.focus()
      await page.keyboard.press('ArrowUp')
      assert.notEqual(await resize.getAttribute('aria-valuenow'), previousHeight)
      await assertOverlayBounds()
      assert.equal(await overlay.evaluate(element => element.ownerDocument.defaultView!.getComputedStyle(element).backgroundColor), 'rgba(0, 0, 0, 0)', 'loading stays transparent after resizing the composer')
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const reduced = await dots.evaluateAll(elements => elements.map(element => {
        const view = element.ownerDocument.defaultView!
        const style = view.getComputedStyle(element)
        return { stationary: element.getAnimations().length === 0, visible: Number(style.opacity) > 0 && element.getBoundingClientRect().width > 0 }
      }))
      assert.deepEqual(reduced, Array(3).fill({ stationary: true, visible: true }), 'reduced motion preserves three visible static dots')
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      assert.equal(await dot.evaluate(element => element.getAnimations().length), 1)
      assert.equal(await session.locator('[data-agent-conversation] > [tabindex="0"][inert]').count(), 1)
      assert.equal(await draft.evaluate(element => element.closest('[inert]') === null), true)
      assert.equal(await send.isDisabled(), true)
      assert.equal(await session.getByRole('button', { name: '추가', exact: true }).isEnabled(), true)
      await draft.fill('Edited while connecting')
      const sentBefore = await page.evaluate('window.messages.length')
      await draft.press('Control+r')
      assert.equal(await page.evaluate('window.messages.length'), sentBefore, 'disconnected refresh does not send a clear')
      await draft.press('Control+Enter')
      assert.equal(await page.evaluate('window.messages.length'), sentBefore)
      assert.equal(await composerValue(draft), 'Edited while connecting')
      assert.equal(await session.getByText('Saved conversation', { exact: true }).count(), 1)
      await page.clock.runFor(9000)
      assert.deepEqual(await page.evaluate('window.notices'), [], 'even prolonged retry failure produces no notification or sound/desktop delivery')
      await page.screenshot({ path: `/tmp/mew-agent-connection-${width}-${dark ? 'dark' : 'light'}.png` })
      await page.getByRole('tab', { name: 'second', exact: false }).click()
      await page.evaluate('window.fail=false;window.sockets.second.open()')
      await overlay.waitFor({ state: 'hidden' })
      assert.equal(await page.locator('[data-agent-loading]').count(), 1, 'the disconnected background tab keeps its own loading state')
      assert.deepEqual(await page.locator('[data-agent-loading] .mew-loading-dot').evaluateAll(elements => elements.map(element => element.ownerDocument.defaultView!.getComputedStyle(element).animationPlayState)), Array(3).fill('paused'), 'hidden conversation dots stop animating')
      await page.getByRole('tab', { name: 'first', exact: false }).click()
      await overlay.waitFor()
      await page.evaluate('window.sockets.first.open()')
      await overlay.waitFor({ state: 'hidden' })
      assert.equal(await composerValue(draft), 'Edited while connecting')
      assert.equal(await session.locator('[data-agent-conversation] > [tabindex="0"][inert]').count(), 0)
      assert.equal(await send.isEnabled(), true)
      const previousAttempts = await page.evaluate<number>('window.socketAttempts.first')
      const previousMessages = await page.evaluate<number>('window.messages.length')
      await page.evaluate('window.fail=false;window.sockets.first.close()')
      await overlay.waitFor()
      assert.equal(await session.getByRole('alert').count(), 0, 'recoverable connection loss only shows loading')
      const recoveryDelays = [0, 250, 500, 1000, 2000, 3000, 3000, 3000, 3000, 3000, 3000]
      for (let attempt = 1; attempt <= recoveryDelays.length; attempt++) {
        const delay = recoveryDelays[attempt - 1]!
        if (delay) {
          await page.clock.runFor(delay - 1)
          assert.equal(await page.evaluate('window.socketAttempts.first'), previousAttempts + attempt - 1)
          await page.clock.runFor(1)
        } else await page.clock.runFor(0)
        assert.equal(await page.evaluate('window.socketAttempts.first'), previousAttempts + attempt)
        await page.evaluate('window.sockets.first.close()')
      }
      await page.clock.runFor(2999)
      assert.equal(await page.evaluate('window.socketAttempts.first'), previousAttempts + 11, 'a prolonged outage keeps a three-second retry cap')
      await page.clock.runFor(1)
      assert.equal(await page.evaluate('window.socketAttempts.first'), previousAttempts + 12, 'the twelfth retry remains automatic')
      for (const delay of [3000, 3000, 3000, 3000, 3000]) {
        const attempts = await page.evaluate<number>('window.socketAttempts.first')
        await page.evaluate('window.sockets.first.close()')
        await page.clock.runFor(delay - 1)
        assert.equal(await page.evaluate('window.socketAttempts.first'), attempts)
        await page.clock.runFor(1)
        assert.equal(await page.evaluate('window.socketAttempts.first'), attempts + 1, 'retry backoff stays capped at three seconds')
      }
      await page.evaluate('window.sockets.first.close();document.dispatchEvent(new Event("visibilitychange"));window.dispatchEvent(new Event("online"));window.dispatchEvent(new Event("mew:remote-reconnected"))')
      assert.equal(await page.evaluate('window.socketAttempts.first'), previousAttempts + 18, 'foreground return wakes the pending retry and event bursts keep one socket')
      assert.equal(await session.getByRole('alert').count(), 0, 'a long outage never changes loading dots into a reconnect banner')
      assert.equal(await session.getByRole('button', { name: '다시 연결', exact: true }).count(), 0)
      assert.equal(await page.evaluate('window.messages.length'), previousMessages, 'recovery never resends prompts or clear requests')
      assert.equal(await composerValue(draft), 'Edited while connecting')
      assert.deepEqual(await page.evaluate('window.notices'), [], 'prolonged recovery stays silent')
      await page.evaluate('window.fail=false;window.throwSocket=true;window.previousSocket=window.sockets.first')
      await page.evaluate('window.sockets.first.close();window.dispatchEvent(new Event("online"))')
      assert.equal(await page.evaluate('window.socketAttempts.first'), previousAttempts + 19, 'network return immediately retries a disconnected socket')
      await overlay.waitFor()
      assert.equal(await session.getByRole('alert').count(), 0, 'a thrown socket constructor is recovered without a false failure alert')
      await page.evaluate('window.throwSocket=false')
      await page.clock.runFor(3000)
      await page.waitForFunction('window.sockets.first!==window.previousSocket')
      await page.evaluate('window.sockets.first.open()')
      await overlay.waitFor({ state: 'hidden' })
      assert.equal(await composerValue(draft), 'Edited while connecting', 'automatic recovery preserves the unsent draft')
      const resetAttempts = await page.evaluate<number>('window.socketAttempts.first')
      await page.evaluate('window.sockets.first.close()')
      assert.equal(await page.evaluate('window.socketAttempts.first'), resetAttempts)
      await page.clock.runFor(0)
      assert.equal(await page.evaluate('window.socketAttempts.first'), resetAttempts + 1, 'successful synchronization resets recovery to an immediate retry')
      await page.evaluate('window.sockets.first.open()')
      await overlay.waitFor({ state: 'hidden' })
      await send.click()
      assert.equal(await page.evaluate('window.messages.at(-1).text'), 'Edited while connecting')
      assert.equal(await composerValue(draft), '')
      await draft.fill('Draft while loading history')
      const openHistory = async (id: string) => {
        await session.getByRole('button', { name: '히스토리', exact: true }).click()
        await session.getByRole('region', { name: '지난 세션' }).locator('.agent-loading-bubbles[data-compact="true"]').waitFor()
        await session.getByRole('textbox', { name: '대화 검색', exact: true }).fill(id)
        await session.getByRole('button', { name: '검색', exact: true }).click()
        await page.evaluate(id => {
          const fixture = globalThis as unknown as { messages: { type: string; query?: string; requestId?: string }[]; sockets: { first: { emit: (event: object) => void } } }
          const request = fixture.messages.findLast(message => message.type === 'list_sessions' && message.query === id)!
          fixture.sockets.first.emit({ type: 'sessions', requestId: request.requestId, sessions: [{ sessionId: id, title: id, cwd: '/workspace', updatedAt: null }] })
        }, id)
        await session.getByRole('button', { name: id, exact: false }).click()
        await overlay.waitFor()
        assert.equal(await session.locator('[data-agent-conversation]').getAttribute('aria-busy'), 'true')
        assert.equal(await send.isDisabled(), true)
        const before = await page.evaluate('window.messages.length')
        await draft.press('Control+Enter')
        assert.equal(await page.evaluate('window.messages.length'), before)
        assert.equal(await composerValue(draft), 'Draft while loading history')
      }
      await openHistory('history-replay')
      await page.evaluate("window.sockets.first.emit({type:'replay',events:[]});window.sockets.first.emit({type:'meta',meta:{sessionId:'history-replay',startedAt:new Date().toISOString(),turns:0,busy:false,queued:[],usage:null,canLoad:true,canList:true}})")
      await overlay.waitFor({ state: 'hidden' })
      assert.equal(await session.getByText('Saved conversation', { exact: true }).count(), 0)
      assert.equal(await send.isEnabled(), true)
      await openHistory('history-reset')
      await page.evaluate("window.sockets.first.emit({type:'reset'})")
      await overlay.waitFor({ state: 'hidden' })
      await openHistory('history-error')
      await page.evaluate("window.sockets.first.emit({type:'error',message:'History load failed'})")
      await overlay.waitFor({ state: 'hidden' })
      assert.equal(await send.isEnabled(), true)
      assert.equal(await composerValue(draft), 'Draft while loading history')
      await draft.fill('Typing after recovery')
      await page.evaluate("window.sockets.first.emit({type:'error',message:'Actual agent failure'})")
      assert.equal(await page.evaluate('window.notices.at(-1).kind'), 'error', 'actual agent errors still notify')
      await page.clock.resume()
      // Runtime background tasks are listed with live progress; a new conversation ends the runtime, so it asks first.
      await page.evaluate("window.sockets.first.emit({type:'meta',meta:{sessionId:'history-replay',startedAt:new Date().toISOString(),turns:0,busy:false,queued:[],usage:null,canLoad:true,canList:true,backgroundTasks:[{id:'b1',kind:'local_bash',description:'npm test',startedAt:Date.now()-65000,lastTool:'Bash',progress:'Running Playwright checks'},{id:'a1',kind:'local_agent',description:'Review diff',startedAt:Date.now(),lastTool:'Read',progress:'Checking agentAcp.ts',toolUses:3}]}})")
      const backgroundTasks = session.getByRole('status', { name: '백그라운드 작업', exact: true })
      await backgroundTasks.getByText('npm test', { exact: true }).waitFor()
      await backgroundTasks.getByText('하위 에이전트 · Review diff', { exact: true }).waitFor()
      await backgroundTasks.getByText('Running Playwright checks', { exact: true }).waitFor()
      await backgroundTasks.getByText('Checking agentAcp.ts', { exact: true }).waitFor()
      await backgroundTasks.getByText('도구 3회', { exact: true }).waitFor()
      await backgroundTasks.getByText(/^1분 \d+초$/).waitFor()
      await page.screenshot({ path: `/tmp/mew-agent-background-tasks-${width}-${dark ? 'dark' : 'light'}.png` })
      await backgroundTasks.getByRole('button', { name: '접기', exact: true }).click()
      await backgroundTasks.getByText('npm test', { exact: true }).waitFor({ state: 'hidden' })
      await backgroundTasks.getByRole('button', { name: '펼치기', exact: true }).click()
      await backgroundTasks.getByText('npm test', { exact: true }).waitFor()
      const closeSessions = () => page.evaluate<number>("window.messages.filter(message => message.type === 'close_session').length")
      const beforeNewConversation = await closeSessions()
      await session.getByRole('button', { name: '히스토리', exact: true }).click()
      await session.getByRole('button', { name: '새 대화', exact: true }).click()
      const newConversationConfirm = page.getByRole('dialog', { name: '백그라운드 작업 2개가 실행 중입니다. 새 대화를 시작할까요?' })
      await newConversationConfirm.getByText('새 대화를 시작하면 이 세션의 백그라운드 작업이 종료됩니다.', { exact: true }).waitFor()
      await newConversationConfirm.getByRole('button', { name: '취소', exact: true }).click()
      await newConversationConfirm.waitFor({ state: 'hidden' })
      assert.equal(await closeSessions(), beforeNewConversation, 'cancelling keeps the runtime and its background tasks')
      await page.locator('[data-agent-tab-bar]:visible').getByRole('button', { name: '탭 닫기', exact: true }).first().click()
      const closeConfirm = page.getByRole('dialog')
      await closeConfirm.getByText('탭을 닫으면 진행 중인 작업과 백그라운드 작업 2개가 종료됩니다.', { exact: true }).waitFor()
      await closeConfirm.getByRole('button', { name: '취소', exact: true }).click()
      await closeConfirm.waitFor({ state: 'hidden' })
      assert.equal(await closeSessions(), beforeNewConversation, 'an idle tab with background tasks asks before closing')
      await page.evaluate("window.sockets.first.emit({type:'meta',meta:{sessionId:'history-replay',startedAt:new Date().toISOString(),turns:0,busy:false,queued:[],usage:null,canLoad:true,canList:true,backgroundTasks:[]}})")
      await backgroundTasks.waitFor({ state: 'hidden' })
      // New conversation clears immediately even when list/close/ready never reply.
      await page.evaluate("window.sockets.first.emit({type:'update',update:{sessionUpdate:'user_message_chunk',content:{type:'text',text:'Old conversation to clear'}}})")
      await session.getByText('Old conversation to clear', { exact: true }).waitFor()
      await session.getByRole('button', { name: '히스토리', exact: true }).click()
      await session.getByRole('button', { name: '새 대화', exact: true }).click()
      assert.equal(await session.getByText('Old conversation to clear', { exact: true }).count(), 0)
      assert.equal(await session.locator('[data-agent-loading]').count(), 0)
      assert.equal(await page.evaluate('window.messages.at(-1).type'), 'close_session')
      await page.evaluate('window.sockets.first.close()')
      assert.equal(await session.locator('[data-agent-loading]').count(), 0, 'reconnect must not cover the cleared UI')
      assert.equal(await send.isEnabled(), true, 'a newly cleared conversation can accept a prompt while its runtime reconnects')
      assert.equal(await composerValue(draft), 'Typing after recovery')
      await page.evaluate('window.sockets.first.open();window.sockets.first.emit({type:"fatal",message:"Runtime access revoked"})')
      await session.getByText('Runtime access revoked', { exact: true }).waitFor()
      assert.equal(await session.locator('[data-agent-loading], [data-agent-recovering]').count(), 0, 'permanent runtime errors stop connection indicators')
      const fatalAttempts = await page.evaluate<number>('window.socketAttempts.first')
      await page.evaluate('window.sockets.first.close();window.dispatchEvent(new Event("online"));window.dispatchEvent(new Event("mew:remote-reconnected"));document.dispatchEvent(new Event("visibilitychange"))')
      await page.clock.pauseAt(new Date(await page.evaluate<number>('Date.now() + 1000')))
      await page.clock.runFor(60_000)
      assert.equal(await page.evaluate('window.socketAttempts.first'), fatalAttempts, 'permanent runtime errors never restart automatically')
      assert.equal(await session.getByRole('button', { name: '다시 연결', exact: true }).count(), 0, 'the actual runtime cause replaces generic reconnect notices')
      await page.clock.resume()
      // A fresh tab prepares the runtime without loading a saved conversation or its cache.
      fresh = true
      await page.goto('http://mew-connection.test/?fresh')
      await page.waitForFunction('!!window.sockets.fresh')
      const freshSession = page.locator('[data-agent-session]:visible')
      const freshDraft = freshSession.locator('[contenteditable="true"][aria-placeholder="텍스트 입력"]')
      const freshSend = freshSession.getByRole('button', { name: '전송', exact: true })
      await freshSession.getByText('채팅을 시작하세요', { exact: true }).waitFor()
      assert.equal(await freshSession.locator('[data-agent-loading]').count(), 0, 'a new tab has no conversation skeleton before the socket opens')
      assert.equal(await freshSession.locator('[data-agent-conversation]').getAttribute('aria-busy'), 'false')
      assert.equal(await page.evaluate('window.historyDatabaseOpens'), 0, 'a new tab skips saved conversation and queue cache reads')
      await freshDraft.fill('First question while the runtime starts')
      assert.equal(await composerValue(freshDraft), 'First question while the runtime starts')
      assert.equal(await freshSend.isEnabled(), true, 'a new tab accepts a prompt before its socket opens')
      await freshDraft.press('Control+Enter')
      const startupQueue = freshSession.locator('[data-agent-startup-queue]')
      const startupRows = startupQueue.locator('[data-startup-prompt]')
      await startupQueue.getByText('First question while the runtime starts', { exact: true }).waitFor()
      assert.equal(await freshSession.getByText('채팅을 시작하세요', { exact: true }).count(), 0, 'accepted startup work replaces the empty conversation hint')
      assert.equal(await composerValue(freshDraft), '', 'accepted startup prompts leave the composer immediately')
      assert.deepEqual(await page.evaluate('window.messages'), [])
      await freshDraft.fill('Cancel before startup')
      await freshSend.click()
      await startupRows.filter({ hasText: 'Cancel before startup' }).getByRole('button', { name: '대기 메시지 취소', exact: true }).click()
      assert.equal(await startupRows.count(), 1, 'cancelling an unsent startup prompt removes only that item')
      await page.locator('[data-agent-tab-bar]:visible').getByRole('button', { name: '탭 닫기', exact: true }).click()
      await page.getByRole('dialog').waitFor()
      await page.getByRole('button', { name: '취소', exact: true }).click()
      assert.equal(await startupRows.count(), 1, 'closing a tab with accepted startup work asks before discarding it')
      await page.evaluate('window.sockets.fresh.open(false)')
      assert.equal(await freshSession.locator('[data-agent-loading]').count(), 0, 'runtime initialization never covers a new conversation')
      assert.equal(await freshSession.locator('[data-agent-conversation]').getAttribute('aria-busy'), 'false')
      await page.evaluate("window.sockets.fresh.emit({type:'ready',cwd:'/workspace'});window.sockets.fresh.emit({type:'meta',meta:{sessionId:'',busy:false,queued:[]}})")
      assert.deepEqual(await page.evaluate('window.messages.filter(message=>message.type==="prompt")'), [], 'socket open, ready and an empty session ID do not drain startup prompts')
      await page.evaluate(`window.sockets.fresh.emit({type:'models',models:{currentModelId:'alpha[high]',availableModels:[{modelId:'alpha[high]',name:'Alpha'},{modelId:'beta[low]',name:'Beta'}]}});
        window.sockets.fresh.emit({type:'thinking',thinking:{configId:'effort',currentValue:'high',options:[{id:'high',name:'High'},{id:'low',name:'Low'}]}});
        window.sockets.fresh.emit({type:'modes',modes:{currentModeId:'default',availableModes:[{id:'default',name:'Default'},{id:'bypassPermissions',name:'Bypass'}]}})`)
      await freshDraft.fill('Second question with an attachment')
      const attachmentPicker = page.waitForEvent('filechooser')
      await freshSession.getByRole('button', { name: '추가', exact: true }).click()
      await page.getByRole('menuitem', { name: '파일 첨부', exact: true }).click()
      const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
      await (await attachmentPicker).setFiles({ name: 'startup.png', mimeType: 'image/png', buffer: image })
      await page.getByRole('dialog').getByRole('button', { name: '첨부', exact: true }).click()
      await freshSession.getByRole('button', { name: 'png 첨부 제거', exact: true }).waitFor()
      await freshSend.click()
      assert.equal(await composerValue(freshDraft), '')
      assert.equal(await startupRows.count(), 2)
      await page.evaluate(`window.sockets.fresh.emit({type:'models',models:{currentModelId:'beta[low]',availableModels:[{modelId:'alpha[high]',name:'Alpha'},{modelId:'beta[low]',name:'Beta'}]}});
        window.sockets.fresh.emit({type:'thinking',thinking:{configId:'effort',currentValue:'low',options:[{id:'high',name:'High'},{id:'low',name:'Low'}]}});
        window.sockets.fresh.emit({type:'modes',modes:{currentModeId:'bypassPermissions',availableModes:[{id:'default',name:'Default'},{id:'bypassPermissions',name:'Bypass'}]}})`)
      await page.screenshot({ path: `/tmp/mew-agent-startup-queue-${width}-${dark ? 'dark' : 'light'}.png` })
      const queueBounds = (await startupQueue.boundingBox())!
      assert.ok(queueBounds.x >= 0 && queueBounds.x + queueBounds.width <= width, 'startup queue stays within desktop and mobile viewports')
      await page.evaluate('window.previousFreshSocket=window.sockets.fresh;window.sockets.fresh.close()')
      assert.equal(await startupRows.count(), 2, 'unsubmitted startup prompts survive a connection close')
      await page.waitForFunction('window.sockets.fresh!==window.previousFreshSocket')
      await page.evaluate('window.sockets.fresh.open(false)')
      assert.deepEqual(await page.evaluate('window.messages.filter(message=>message.type==="prompt")'), [], 'reopening a socket still waits for initialization')
      await page.evaluate("window.sockets.fresh.emit({type:'error',message:'Fresh runtime startup failed'})")
      await freshSession.getByText('Fresh runtime startup failed', { exact: true }).waitFor()
      assert.equal(await freshSession.locator('[data-agent-loading]').count(), 0, 'startup errors remain visible')
      assert.equal(await startupRows.count(), 2, 'initialization errors do not discard accepted prompts')
      await page.evaluate("window.sockets.fresh.emit({type:'auth',methods:[{id:'login',name:'Fresh runtime login',kind:'agent'}],authenticating:false,error:null})")
      await freshSession.getByRole('button', { name: 'Fresh runtime login', exact: false }).waitFor()
      assert.equal(await freshSession.locator('[data-agent-loading]').count(), 0, 'the login panel remains visible during startup')
      assert.equal(await startupRows.count(), 2, 'authentication preserves startup prompts')
      await page.evaluate("window.sockets.fresh.emit({type:'meta',meta:{sessionId:'stale-before-auth',busy:false,queued:[]}})")
      assert.deepEqual(await page.evaluate('window.messages.filter(message=>message.type==="prompt")'), [], 'a late meta snapshot cannot bypass required authentication')
      await page.evaluate("window.sockets.fresh.emit({type:'auth_complete'})")
      await freshSession.getByRole('button', { name: 'Fresh runtime login', exact: false }).waitFor({ state: 'hidden' })
      assert.deepEqual(await page.evaluate('window.messages.filter(message=>message.type==="prompt")'), [], 'authentication completion alone does not confirm a prepared session')
      await page.evaluate("window.sockets.fresh.emit({type:'meta',meta:{sessionId:'fresh-ready',startedAt:new Date().toISOString(),turns:0,busy:false,queued:[],usage:null,canLoad:true,canList:true}})")
      await startupQueue.waitFor({ state: 'hidden' })
      const submitted = await page.evaluate<Array<{ text: string; displayText: string; images: Array<{ data: string; mimeType: string }>; imageRefs: unknown[]; attachments: unknown[]; settings: Record<string, unknown> }>>('window.messages.filter(message=>message.type==="prompt")')
      assert.equal(submitted.length, 2)
      assert.equal(submitted[0].text, 'First question while the runtime starts')
      assert.equal(submitted[0].settings.uiLocale, 'ko')
      assert.equal(submitted[0].settings.modelId, undefined, 'an unadvertised model keeps the server default instead of capturing a later draft selection')
      assert.equal(submitted[0].settings.thinkingId, undefined)
      assert.equal(submitted[0].settings.modeId, undefined)
      assert.match(submitted[1].text, /^Second question with an attachment\[\[\.workspace:\.mew\/assets\/startup\.png\]\]$/)
      assert.equal(submitted[1].displayText, submitted[1].text)
      assert.deepEqual(submitted[1].images, [{ data: image.toString('base64'), mimeType: 'image/png' }], 'startup submission keeps image bytes')
      assert.deepEqual(submitted[1].attachments, [{ project: '.workspace', path: '.mew/assets/startup.png', mimeType: 'image/png' }])
      assert.deepEqual(submitted[1].imageRefs, [{ path: '.mew/assets/startup.png', mimeType: 'image/png' }])
      assert.equal(submitted[1].settings.modelId, 'alpha[high]', 'later draft model changes do not rewrite the queued selection')
      assert.equal(submitted[1].settings.thinkingId, 'high')
      assert.equal(submitted[1].settings.thinkingConfigId, 'effort')
      assert.equal(submitted[1].settings.modeId, 'default')
      await page.evaluate("window.sockets.fresh.emit({type:'meta',meta:{sessionId:'fresh-ready',busy:true,queued:[],canLoad:true,canList:true}})")
      assert.equal(await page.evaluate('window.messages.filter(message=>message.type==="prompt").length'), 2, 'later meta snapshots do not submit accepted prompts again')
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await browser.close() }
})
