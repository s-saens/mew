import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('switching the runtime keeps the conversation on screen and continues it in a new session', { timeout: 40_000 }, async () => {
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
 constructor(url){this.url=url;(window.urls??=[]).push(url);this.tab=new URL(url).searchParams.get('tab');window.sockets[this.tab]=this;if(window.fail)setTimeout(()=>this.close(),20)}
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
  const content = (await Promise.all(['src/components/AgentPanel.tsx', 'src/components/MentionTextarea.tsx', 'src/components/DockWorkspace.tsx', 'packages/ui/src/ConfirmDialog.tsx', 'packages/ui/src/dialog-frame.tsx'].map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 844 } })
      page.setDefaultTimeout(5000)
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.addInitScript(() => localStorage.setItem('mew:locale', 'ko'))
      let savedTabs: unknown = null
      const defaultWrites: unknown[] = []
      await page.route('http://mew-switch.test/**', route => {
        const pathname = new URL(route.request().url()).pathname
        if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (pathname === '/api/user-ui/agent-tabs') {
          const initial = { tabs: [{ id: 'first', label: 'first', renamed: true, runtime: 'codex', cwd: '/workspace', sessionIds: { '["codex","/workspace"]': 'first' } }], activeId: 'first' }
          const sent = route.request().method() === 'PUT' ? route.request().postDataJSON() : null
          if (sent) savedTabs = { tabs: sent.tabs, activeId: sent.activeId }
          return route.fulfill({ json: { state: savedTabs ?? initial, claims: [] } })
        }
        if (pathname === '/api/agent/runtimes' || pathname === '/api/agent-runtimes') return route.fulfill({ json: { runtimes: [{ id: 'codex', installed: true }, { id: 'claude', installed: true }] } })
        if (pathname === '/api/agent-runtimes/claude/models') return route.fulfill({ json: {
          models: [{ modelId: 'opus', name: 'Opus 5.6' }, { modelId: 'sonnet', name: 'Sonnet 5.6' }],
          thinking: { configId: 'effort', options: [{ id: 'high', name: 'High' }, { id: 'xhigh', name: 'Extra High' }] },
          defaults: { modelId: 'opus', thinkingId: 'high', modeId: 'claude-auto', modeName: 'Auto' },
        } })
        if (pathname === '/api/agent-defaults/claude' && route.request().method() === 'PUT') defaultWrites.push(route.request().postDataJSON())
        if (pathname === '/api/agent-runtimes/claude/account') return route.fulfill({ json: { account: { runtime: 'claude', quota: [{ remainingPercent: 42, windowMinutes: 300, resetsAt: null }] } } })
        if (pathname === '/api/updates/status') return route.fulfill({ json: { items: [], job: { running: false, items: [] } } })
        if (pathname === '/api/projects') return route.fulfill({ json: [] })
        if (pathname === '/api/git/worktree-pool') return route.fulfill({ json: { supported: false, slots: [], primaryDirtyFiles: [] } })
        if (pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [{ id: 'codex', installed: true }, { id: 'claude', installed: true }] } })
        return route.fulfill({ contentType: 'text/html', body: `<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style></head><body><div id="root"></div><script src="/app.js"></script></body></html>` })
      })
      await page.goto('http://mew-switch.test/')
      await page.waitForFunction('!!window.sockets?.first')
      await page.evaluate('window.sockets.first.open()')
      await page.locator('[data-agent-session-card="first"] [data-agent-session-open]').dblclick()
      const question = page.locator('[data-agent-question]')
      await question.getByText('Saved conversation').waitFor()
      const draft = page.locator('[data-agent-composer] [contenteditable="true"]:visible')
      await draft.fill('keep this draft')
      await draft.evaluate(el => { (el as unknown as { mounted: boolean }).mounted = true })
      await page.evaluate("window.sockets.first.emit({type:'meta',meta:{sessionId:'first',busy:true,queued:[],turns:1}})")
      await page.getByRole('combobox', { name: '에이전트: Codex', exact: true }).click()
      assert.equal(await page.getByRole('option', { name: 'Claude Agent', exact: true }).locator('svg').count() > 0, true, 'runtime options show their icon')
      await page.getByRole('option', { name: 'Claude Agent', exact: true }).click()
      await page.getByRole('combobox', { name: '에이전트: Claude Agent', exact: true }).waitFor()
      await page.locator('[data-agent-composer]').getByRole('meter', { name: 'Claude Agent · 구독 한도 5시간 · 42% 남음' }).waitFor()
      const settings = page.locator('[data-composer-settings]:visible')
      const picker = (name: string) => settings.getByRole('combobox', { name, exact: true })
      await picker('모델').getByText('Opus 5.6', { exact: true }).waitFor()
      assert.equal((await picker('사고').textContent())?.trim(), 'High', 'the pending runtime names its real default effort')
      assert.equal((await picker('권한').textContent())?.trim(), 'Auto', 'the pending runtime names its real default permission')
      await picker('모델').click()
      assert.deepEqual(await page.getByRole('option').allTextContents(), ['Opus 5.6', 'Sonnet 5.6'], 'no vague default entry is offered')
      await page.getByRole('option', { name: 'Sonnet 5.6', exact: true }).click()
      await picker('모델').getByText('Sonnet 5.6', { exact: true }).waitFor()
      assert.deepEqual(defaultWrites.at(-1), { modelId: 'sonnet', thinkingId: 'high', modeId: 'claude-auto' }, 'picking a model keeps the other saved defaults')
      const switched = "window.urls.some(url => new URL(url).searchParams.get('runtime') === 'claude')"
      assert.equal(await page.evaluate(switched), false, 'choosing a runtime does not reconnect yet')
      assert.equal(await page.locator('[data-agent-session-card="first"] [data-agent-session-runtime]').getAttribute('data-agent-session-runtime'), 'claude', 'the card icon follows the chosen runtime before sending')
      await page.getByRole('button', { name: '전송', exact: true }).click()
      await page.waitForTimeout(100)
      const startupQueue = page.locator('[data-agent-startup-queue]')
      assert.equal(await startupQueue.getByText('대기 중', { exact: true }).count(), 0, 'the runtime switch queue has no separate waiting header')
      await startupQueue.getByRole('button', { name: 'keep this draft', exact: true }).click()
      const startupSettings = startupQueue.locator('[data-queue-settings]')
      assert.match(await startupSettings.getAttribute('aria-label') ?? '', /Claude Agent/, 'expanded queued work names the next runtime')
      assert.equal(await startupSettings.locator('[title="Claude Agent"]').count(), 1, 'the runtime is shown as its icon')
      assert.equal(await page.evaluate(switched), false, 'a busy turn finishes before the runtime switches')
      assert.equal(await page.evaluate("window.messages.filter(message => message.type === 'prompt').length"), 0, 'the old runtime does not receive the message')
      await page.evaluate("window.sockets.first.emit({type:'meta',meta:{sessionId:'first',busy:false,queued:[],turns:1}})")
      await page.waitForFunction("window.urls.some(url => new URL(url).searchParams.get('runtime') === 'claude')")
      const url = new URL(await page.evaluate("window.urls.find(url => new URL(url).searchParams.get('runtime') === 'claude')") as string)
      assert.equal(url.searchParams.get('continue'), 'codex:first')
      assert.equal(url.searchParams.get('resume'), null)
      assert.equal(await question.getByText('Saved conversation').count(), 1, 'the conversation stays while the new runtime connects')
      assert.equal(await draft.evaluate(el => (el as unknown as { mounted?: boolean }).mounted), true, 'the composer is not remounted')
      assert.doesNotMatch(await draft.textContent() ?? '', /keep this draft/, 'the sent draft waits in the startup queue')
      await page.evaluate(`const socket=window.sockets.first;socket.readyState=1;socket.onopen?.();socket.emit({type:'replay',restored:true,events:[
        {type:'update',carried:true,settings:{runtime:'codex',model:'GPT',thinking:'High',permission:'Auto'},update:{sessionUpdate:'user_message_chunk',content:{type:'text',text:'Saved conversation'}}},
        {type:'update',carried:true,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Earlier answer'}}},
        {type:'turn_end',carried:true,stopReason:'end_turn',durationMs:10},
        {type:'update',settings:{runtime:'claude',model:'Sonnet',thinking:'High',permission:'Auto'},update:{sessionUpdate:'user_message_chunk',content:{type:'text',text:'Next question'}}}]});
        socket.emit({type:'meta',meta:{sessionId:'second',busy:false,queued:[],turns:2}})`)
      await question.getByText('Next question').waitFor()
      await page.waitForFunction("window.messages.some(message => message.type === 'prompt' && message.text === 'keep this draft')")
      assert.equal(await page.evaluate("window.messages.filter(message => message.type === 'prompt').length"), 1)
      const lines = page.locator('[data-agent-settings-runtime]')
      const runtimes = await lines.evaluateAll(els => els.map(el => el.getAttribute('data-agent-settings-runtime')))
      assert.deepEqual(runtimes.slice(0, 2), ['codex', 'claude'])
      assert.ok(runtimes.slice(2).every(id => id === 'claude'), 'the queued message is shown under the new runtime')
      assert.match(await lines.nth(1).innerText(), /Claude.*Sonnet/)
      assert.match(await lines.first().innerText(), /Codex.*GPT.*High.*Auto/, 'the first question shows all four settings')
      assert.equal((await lines.nth(1).innerText()).includes('High'), false, 'unchanged effort and permission are not repeated')
      await page.evaluate(`window.sockets.first.emit({type:'turn_end',stopReason:'end_turn',durationMs:10});window.sockets.first.emit({type:'update',settings:{runtime:'claude',model:'Opus',thinking:'High',permission:'Auto'},update:{sessionUpdate:'user_message_chunk',content:{type:'text',text:'Model only'}}})`)
      await question.getByText('Model only').waitFor()
      assert.equal((await lines.last().innerText()).trim(), 'Opus', 'only the changed model is listed')
      assert.equal(await lines.last().locator('svg').count(), 0, 'the runtime icon is shown only when the runtime changes')
      assert.equal(await lines.nth(1).locator('svg').count() > 0, true, 'the runtime icon is shown when the runtime changes')
      const codexUrls = "window.urls.filter(url => new URL(url).searchParams.get('runtime') === 'codex').length"
      const before = await page.evaluate(codexUrls) as number
      await page.getByRole('combobox', { name: '에이전트: Claude Agent', exact: true }).click()
      await page.getByRole('option', { name: 'Codex', exact: true }).click()
      await page.waitForFunction(`${codexUrls} > ${before}`)
      assert.equal(await page.evaluate("window.messages.filter(message => message.type === 'prompt').length"), 1, 'an idle session switches at once without sending anything')
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await browser.close() }
})
