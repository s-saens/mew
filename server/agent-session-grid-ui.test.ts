import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')
const shots = process.env.MEW_TEST_SCREENSHOTS

test('the agent panel shows sessions as numbered cards that open a chat popup or a floating composer', { timeout: 90_000 }, async () => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {DockWorkspace} from '${root}/src/components/DockWorkspace.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');window.messages=[];window.sockets={};window.panelCloses=0;
class Socket {
 static OPEN=1;readyState=0;
 constructor(url){this.url=url;this.tab=new URL(url).searchParams.get('tab');window.sockets[this.tab]=this;setTimeout(()=>this.open(),0)}
 emit(value){this.onmessage?.({data:JSON.stringify(value)})}
 open(){this.readyState=1;this.onopen?.();const text=(role,text)=>({type:'update',update:{sessionUpdate:role+'_message_chunk',content:{type:'text',text}}});
  if(['one','two','three'].includes(this.tab))this.emit({type:'replay',restored:true,events:[text('user','Live question of '+this.tab),{type:'turn_start'},text('agent','Live answer of '+this.tab),{type:'turn_end',stopReason:'end_turn'}]});
  this.meta()}
 meta(extra={}){this.emit({type:'meta',meta:{sessionId:new URL(this.url).searchParams.get('resume')||this.tab+'-session',startedAt:new Date().toISOString(),turns:1,busy:false,queued:[],usage:null,canLoad:true,canList:true,...extra}})}
 send(raw){window.messages.push({tab:this.tab,...JSON.parse(raw)})}
 close(){this.readyState=3;this.onclose?.()}
}
window.WebSocket=Socket;
function Fixture(){
 const [layout,setLayout]=React.useState({version:1,groups:[{id:'agent',kind:'agent'}],tabs:{},active:{},tree:{id:'agent'}});
 return <div style={{height:'100%',position:'relative',display:'flex'}}><DockWorkspace value={layout} onChange={setLayout} foreground="agent" apiRef={null} onEditorDrop={()=>'main'}><AgentPanel agentOpen project="test" workspacePath="/workspace" tree={[]} focusedFilePath={null} onOpenFile={()=>{}} onOpenGuidanceFile={()=>{}} onClose={()=>{window.panelCloses++}} /></DockWorkspace></div>;
}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const bundle = await build({ input: 'virtual:grid.tsx', write: false, platform: 'browser', onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning) }, output: { format: 'iife', codeSplitting: false }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'fixture',
    async resolveId(id, importer) {
      if (id === 'virtual:grid.tsx') return id
      if (id === '@mew/tmux-term') return 'virtual:terminal'
      if (id.endsWith('.css')) return 'virtual:style'
      if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
    },
    async load(id) {
      if (id === 'virtual:grid.tsx') return source
      if (id === 'virtual:terminal') return 'export const isHiddenTmuxSession=()=>false;export function TmuxTerminal(){return null}'
      if (id === 'virtual:style') return ''
      if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
    },
  }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const files = ['src/components/AgentPanel.tsx', 'src/components/AgentUsageBar.tsx', 'src/components/runtime-account-section.tsx', 'src/components/runtime-update-actions.tsx', 'src/components/RuntimeInstallProgress.tsx', 'src/components/RuntimeSettingsModal.tsx', 'src/components/AgentAccountCard.tsx', 'src/components/agentRuntimeIcons.tsx', 'src/components/AgentQuotaBattery.tsx', 'src/components/agent-session-grid.tsx', 'src/components/agent-session-waiting.tsx', 'src/components/agent-message-tags.tsx', 'src/components/agent-bubble-state.ts', 'src/components/panel-title.tsx', 'src/components/MentionTextarea.tsx', 'src/components/DockWorkspace.tsx', 'packages/ui/src/HoverTipLayer.tsx', 'packages/ui/src/ConfirmDialog.tsx', 'packages/ui/src/dialog-frame.tsx']
  const content = (await Promise.all(files.map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!&*:/.[\]()%,+-]+/g))])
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
      const queueReads: string[] = []
      let codexSignedOut = false
      type Tab = { id: string; label: string; runtime: string; cwd: string; title?: string; renamed?: boolean; sessionIds?: Record<string, string> }
      let ledger: { tabs: Tab[]; activeId: string | null } = { activeId: 'one', tabs: [
        { id: 'one', label: 'Claude', runtime: 'claude', cwd: '/workspace', title: 'Agent-written title', sessionIds: sessionIds('one', 'claude') },
        { id: 'two', label: 'Codex', runtime: 'codex', cwd: '/workspace', sessionIds: sessionIds('two', 'codex') },
        { id: 'three', label: 'Pinned name', renamed: true, runtime: 'codex', cwd: '/workspace', title: 'Ignored title', sessionIds: sessionIds('three', 'codex') },
      ] }
      await page.route('http://mew-grid.test/**', async route => {
        const url = new URL(route.request().url())
        if (url.pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (url.pathname === '/api/user-ui/agent-tabs') {
          if (route.request().method() === 'PUT') { const { tabs, activeId } = route.request().postDataJSON(); ledger = { tabs, activeId } }
          return route.fulfill({ json: { state: ledger, claims: [] } })
        }
        if (url.pathname === '/api/user-ui/agent-tabs/history') {
          const tab = url.searchParams.get('tab')!
          const text = (role: string, value: string) => ({ type: 'update', update: { sessionUpdate: `${role}_message_chunk`, content: { type: 'text', text: value } } })
          return route.fulfill({ json: { preview: { sessionId: `${tab}-session`, start: 0, events: [text('user', `Saved question of ${tab}, long enough to need a second line inside a narrow card and then some more`), { type: 'turn_start' }, { type: 'update', update: { sessionUpdate: 'tool_call', toolCallId: 'edit', title: 'Edit', status: 'completed', display: { diff: { added: 19, removed: 2 } } } }, text('agent', `Saved **answer** of ${tab}. ${'It keeps going for several lines so the card has to clamp it. '.repeat(4)}`), { type: 'turn_end', stopReason: 'end_turn' }] } } })
        }
        if (url.pathname === '/api/user-ui/agent-tabs/queue') {
          const tab = url.searchParams.get('tab')!
          queueReads.push(tab)
          if (tab === 'three') return route.fulfill({ status: 503, json: { error: 'busy' } })
          return route.fulfill({ json: { queue: { queued: ['Queued by another device', 'Slot text', 'npm test'], queuedKinds: ['prompt', 'scheduled', 'cli'], queuedScheduled: [null, { id: 'slot', at: '2030-01-02T03:04:00Z' }, null] } } })
        }
        if (url.pathname === '/api/agent/scheduled-prompts') {
          const job = (id: string, text: string) => ({ id, text, runtime: 'codex', tab: 'two', cwd: '/workspace', at: '2030-01-02T03:04:00Z', createdAt: '2029-01-01T00:00:00Z' })
          return route.fulfill({ json: { jobs: url.searchParams.get('tab') === 'two' ? [job('slot', 'Slot text'), job('later', 'Later message')] : [] } })
        }
        if (url.pathname === '/api/agent-runtimes') return route.fulfill({ json: { runtimes: [...['codex', 'claude', 'kimi', 'cursor', 'antigravity'].map(id => ({ id, installed: true, logoutable: true })), { id: 'opencode', installed: false, installable: true }] } })
        if (url.pathname === '/api/agent-runtimes/codex/logout') { codexSignedOut = true; return route.fulfill({ json: { output: '' } }) }
        if (url.pathname.endsWith('/account')) {
          if (codexSignedOut && url.pathname.includes('/codex/')) return route.fulfill({ json: { account: { runtime: 'codex', authentication: 'signed_out', subscription: 'unknown', quota: [] } } })
          const runtime = url.pathname.split('/')[3]
          const api = runtime === 'claude'
          const quotaByRuntime: Record<string, number> = { kimi: 96, codex: 36, cursor: 8, antigravity: 20 }
          return route.fulfill({ json: { account: { runtime, authentication: api ? 'api_key' : 'connected', subscription: 'paid',
            quota: api ? [] : [{ remainingPercent: quotaByRuntime[runtime] ?? 62, windowMinutes: 300, resetsAt: null }] } } })
        }
        if (url.pathname === '/api/agent/history/search') return route.fulfill({ json: { sessions: [{ sessionId: 'past', runtime: 'codex', title: 'Past conversation' }, { sessionId: 'two-session', runtime: 'codex', title: 'Taken conversation' }] } })
        if (url.pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
        if (url.pathname === '/api/updates/status') return route.fulfill({ json: { checkedAt: 1, items: [{ id: 'agent:kimi', label: 'Kimi Code', category: 'agent', current: '1.0.0', latest: '1.1.0', available: true, canUpdate: true, error: null }], job: { running: false, items: [] } } })
        if (url.pathname === '/api/projects') return route.fulfill({ json: [] })
        if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [], count: 0 } })
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="${phone ? 'dark' : ''}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style></head><body><div id="root"></div><script src="/app.js"></script></body></html>` })
      })
      const shoot = async (name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}-${width}.png` }) }
      await page.addInitScript("localStorage.setItem('mew:agent-usage-recent:local', JSON.stringify(['kimi','codex']))")
      await page.goto('http://mew-grid.test/')
      const cards = page.locator('[data-agent-session-card]')
      await cards.nth(2).waitFor().catch(error => { throw new Error(`${error.message} ${JSON.stringify(errors)}`) })
      const card = (id: string) => page.locator(`[data-agent-session-card="${id}"]`)
      const title = (id: string) => card(id).locator('[data-agent-session-title]')
      const chat = page.locator('[data-agent-session-host="chat"]')
      const composer = page.locator('[data-agent-session-host="composer"]')
      const input = page.locator('[data-agent-composer] [contenteditable="true"]:visible')
      const order = () => cards.evaluateAll(items => items.map(item => `${item.getAttribute('data-agent-session-card')}:${item.querySelector('[data-agent-session-number]')!.textContent}`))
      const addCell = page.locator('[data-agent-session-add]')
      const saved = (check: () => boolean, message: string) => assert.doesNotReject(async () => {
        for (let attempt = 0; !check(); attempt++) { if (attempt > 100) throw new Error(JSON.stringify(ledger)); await page.waitForTimeout(20) }
      }, message)

      // Cards: number, name, last question and last answer. Saved text needs no agent process.
      await card('two').locator('[data-agent-session-bubble="user"]').getByText(/Saved question of two/).waitFor()
      await card('two').locator('[data-agent-session-bubble="agent"]').getByText(/^Saved answer of two/).waitFor()
      await card('one').locator('[data-agent-session-bubble="agent"]').getByText('Live answer of one').waitFor()
      assert.deepEqual(await order(), ['one:1', 'two:2', 'three:3'])
      assert.deepEqual(await page.evaluate('Object.keys(window.sockets)'), ['one'], 'only the last used session connects behind the grid')
      assert.equal(await title('one').textContent(), 'Agent-written title')
      // Bubbles stay short, and even the narrowest phone shows two cards per row.
      const bubbleHeight = async (speaker: string) => (await card('two').locator(`[data-agent-session-bubble="${speaker}"]`).boundingBox())!.height
      assert.ok(await bubbleHeight('user') < 30, 'the question takes one line')
      assert.ok(await bubbleHeight('agent') < 30, 'the answer takes one line')
      if (phone) for (const size of [320, width]) {
        await page.setViewportSize({ width: size, height: 844 })
        const [first, second] = [(await card('one').boundingBox())!, (await card('two').boundingBox())!]
        assert.ok(first.y === second.y && second.x > first.x && second.x + second.width <= size, `two cards share a row at ${size}px`)
        if (size === 320) await shoot('grid-narrow')
      }
      assert.match((await title('two').textContent())!, /^Saved question of two/, 'an unnamed session uses its first question')
      assert.equal(await title('three').textContent(), 'Pinned name', 'a name set by the user wins over the agent')
      assert.equal(await page.getByRole('tab').count(), 0, 'the agent panel has no tabs')
      assert.equal(await page.locator('[data-agent-tab-bar="agent"]').getByRole('button', { name: '새 세션', exact: true }).count(), 0, 'the top bar omits the new session button')
      const usage = page.locator('[data-agent-tab-bar="agent"] [data-agent-usage]')
      await usage.getByRole('meter').nth(2).waitFor()
      const shown = () => usage.locator('[data-usage-runtime]').evaluateAll(items => items.map(item => item.getAttribute('data-usage-runtime')))
      assert.deepEqual(await shown(), ['kimi', 'codex', 'cursor'])
      assert.equal(await usage.locator('[data-composer-quota-pill]').count(), 0, 'the top bar uses glyph gauges instead of battery pills')
      const glyphMetrics = await usage.locator('[data-quota-glyph]').evaluateAll(items => items.map(item => {
        const view = item.ownerDocument.defaultView!
        const fill = item.lastElementChild!
        return {
          value: item.getAttribute('aria-valuenow'),
          clip: view.getComputedStyle(fill).clipPath,
          track: view.getComputedStyle(item).color,
          accent: view.getComputedStyle(fill).color,
          icons: [...item.querySelectorAll('svg')].map(svg => {
            const box = svg.getBoundingClientRect()
            const gauge = item.getBoundingClientRect()
            return [box.x - gauge.x, box.y - gauge.y, box.width, box.height]
          }),
        }
      }))
      assert.doesNotMatch(await usage.innerText(), /\d/)
      assert.deepEqual(glyphMetrics.map(m => [m.value, m.clip]), [
        ['96', 'inset(4% 0px 0px)'],
        ['36', 'inset(64% 0px 0px)'],
        ['8', 'inset(92% 0px 0px)'],
      ])
      for (const metric of glyphMetrics) {
        assert.deepEqual(metric.icons, [[0, 0, 14, 14], [0, 0, 14, 14]], 'both layers align at toolbar icon size')
        assert.notEqual(metric.track, metric.accent)
        assert.equal(metric.accent, glyphMetrics[0].accent)
      }
      await page.evaluate("window.sockets.one.meta({usage:{input:100,output:20,cacheRead:12,cacheWrite:0,cost:0.32,context:20}})")
      assert.ok(await usage.evaluate(button => button.scrollWidth <= button.clientWidth), 'three glyph gauges fit in the bar')
      await usage.click()
      const overview = page.getByRole('dialog', { name: '에이전트 런타임 및 구독 한도' })
      const runtimeRow = (id: string) => overview.locator(`[data-usage-detail="${id}"]`)
      const expand = (id: string) => runtimeRow(id).locator('button[aria-expanded]').click()
      assert.equal(await overview.locator('section').count(), 9, 'every agent runtime is listed')
      assert.deepEqual(await overview.locator('section').evaluateAll(items => items.slice(0, 3).map(item => item.getAttribute('data-usage-detail'))), ['codex', 'claude', 'kimi'])
      await runtimeRow('codex').getByText('36%', { exact: true }).waitFor()
      await runtimeRow('opencode').getByText('설치되지 않음', { exact: true }).waitFor()
      await runtimeRow('opencode').getByRole('button', { name: '설치', exact: true }).waitFor()
      assert.equal(await overview.getByRole('checkbox').count(), 0, 'details stay folded at first')
      await shoot('runtimes-folded')
      await expand('claude')
      await overview.getByText('132', { exact: true }).waitFor()
      await overview.getByText('$0.3200', { exact: true }).waitFor()
      const toggle = async (id: string) => { await expand(id); return runtimeRow(id).getByRole('checkbox') }
      assert.equal(await runtimeRow('claude').getByRole('checkbox').isDisabled(), true)
      await runtimeRow('kimi').getByRole('button', { name: '업데이트', exact: true }).waitFor()
      await (await toggle('kimi')).uncheck()
      await runtimeRow('kimi').getByText('1.0.0 → 1.1.0', { exact: true }).waitFor()
      assert.equal(await overview.getByRole('checkbox').count(), 1, 'one runtime is open at a time')
      await (await toggle('cursor')).uncheck()
      assert.deepEqual(await shown(), ['codex'])
      await (await toggle('claude')).check()
      assert.deepEqual(await shown(), ['codex', 'claude'])
      assert.equal(await page.evaluate("localStorage.getItem('mew:agent-usage-selection:local')"), '["codex","claude"]')
      // Settings and confirmations open above the popup, and closing them returns to it.
      await expand('codex')
      await runtimeRow('codex').getByText('5시간', { exact: true }).waitFor()
      const codexLogout = runtimeRow('codex').getByRole('button', { name: '로그아웃', exact: true })
      await codexLogout.waitFor()
      const popupBox = (await overview.boundingBox())!
      assert.ok(popupBox.x >= 0 && popupBox.x + popupBox.width <= width && popupBox.y >= 0 && popupBox.y + popupBox.height <= 844)
      assert.ok(await overview.evaluate(element => element.scrollWidth <= element.clientWidth), 'the popup does not scroll sideways')
      assert.equal(await codexLogout.evaluate(element => element.ownerDocument.defaultView!.getComputedStyle(element).fontSize), '12px', 'account controls use the popup text size')
      await shoot('runtimes-expanded')
      await runtimeRow('codex').getByRole('button', { name: 'Codex 설정' }).click()
      const runtimeSettings = page.getByRole('dialog', { name: 'Codex 설정', exact: true })
      await runtimeSettings.getByRole('button', { name: '닫기', exact: true }).click()
      await runtimeSettings.waitFor({ state: 'hidden' })
      await codexLogout.click()
      await page.getByRole('dialog', { name: /로그아웃할까요/ }).getByRole('button', { name: '로그아웃', exact: true }).click()
      await runtimeRow('codex').getByRole('button', { name: '로그인', exact: true }).waitFor()
      await runtimeRow('codex').getByText('로그인 필요', { exact: true }).first().waitFor()
      assert.deepEqual(await shown(), ['claude'], 'the bar follows the new sign-in state at once')
      codexSignedOut = false
      await runtimeRow('codex').getByRole('button', { name: '다시 확인', exact: true }).click()
      await runtimeRow('codex').getByText('36%', { exact: true }).first().waitFor()
      await page.keyboard.press('Escape')
      await overview.waitFor({ state: 'hidden' })
      await usage.click()
      await overview.waitFor()
      await page.evaluate("window.dispatchEvent(new CustomEvent('mew:open-agent-runtime', { detail: 'unknown' }))")
      await overview.waitFor({ state: 'hidden' })
      assert.deepEqual(await shown(), ['codex', 'claude'])
      // Skills, MCP and instructions do not depend on a runtime, so they stay in the bar whatever is open below it.
      const bar = page.locator('[data-agent-tab-bar="agent"]')
      const barTools = async (state: string) => {
        for (const name of [/^Skills 관리/, /^MCP 관리/, /^에이전트 기본 지침/]) {
          await bar.getByRole('button', { name }).waitFor()
          assert.equal(await page.getByRole('button', { name }).count(), 1, `${name} appears only in the bar: ${state}`)
        }
      }
      await barTools('grid')
      const usagePlacement = await bar.evaluate(element => {
        const barRect = element.getBoundingClientRect()
        const usageRect = element.querySelector('[data-agent-usage]')!.getBoundingClientRect()
        const skillsRect = element.querySelector('button[aria-label^="Skills 관리"]')!.getBoundingClientRect()
        const grip = element.querySelector('[data-dock-grip]')?.getBoundingClientRect() ?? null
        return {
          leftOffset: usageRect.left - barRect.left,
          afterGrip: !grip || usageRect.left >= grip.right,
          leftOfTools: usageRect.right < skillsRect.left,
          nearLeftEdge: usageRect.left - barRect.left < barRect.width / 2,
          gapToTools: skillsRect.left - usageRect.right,
        }
      })
      assert.equal(usagePlacement.afterGrip, true, 'usage summary sits to the right of the desktop grip')
      assert.equal(usagePlacement.leftOfTools, true, 'usage summary sits to the left of bar tools')
      assert.equal(usagePlacement.nearLeftEdge, true, 'usage summary stays anchored on the left side of the bar')
      assert.ok(usagePlacement.leftOffset <= 40, `usage summary stays close to the left edge (${usagePlacement.leftOffset}px)`)
      const contextControls = page.locator('[data-agent-session-host="chat"] [data-agent-context-controls]')
      assert.equal(await contextControls.count(), 0)
      assert.equal(await card('two').locator('[data-agent-session-folder]').textContent(), 'workspace+19-2')
      const bounds = await card('two').evaluate(element => {
        const rect = (selector: string) => element.querySelector(selector)!.getBoundingClientRect(), own = element.getBoundingClientRect()
        const user = rect('[data-agent-session-bubble="user"]'), agent = rect('[data-agent-session-bubble="agent"]'), compose = rect('[data-agent-session-compose]'), waiting = rect('[data-agent-session-waiting]')
        const number = rect('[data-agent-session-number]'), folder = rect('[data-agent-session-folder]')
        return { order: user.bottom <= agent.top, right: own.right - user.right < 20, left: agent.left - own.left < 20, inside: compose.bottom <= own.bottom && agent.bottom <= own.bottom, clear: agent.bottom <= number.top && agent.bottom <= waiting.top && number.right <= folder.left && folder.right <= waiting.left && waiting.right <= compose.left }
      })
      assert.deepEqual(bounds, { order: true, right: true, left: true, inside: true, clear: true })
      // Bubble tails sit flush outside the bubble body with zero overlap so translucent backgrounds do not double-composite.
      const tailGeometry = await card('two').evaluate(element => {
        const view = element.ownerDocument.defaultView!
        const measure = (speaker: string) => {
          const bubble = element.querySelector(`[data-agent-session-bubble="${speaker}"]`)!
          const before = view.getComputedStyle(bubble, '::before')
          const width = parseFloat(before.width)
          const edge = speaker === 'user' ? parseFloat(before.left) : parseFloat(before.right)
          return {
            width,
            height: parseFloat(before.height),
            flushToOuterEdge: Math.abs(edge - bubble.getBoundingClientRect().width) < 0.5,
          }
        }
        return { user: measure('user'), agent: measure('agent') }
      })
      assert.deepEqual(tailGeometry, {
        user: { width: 6, height: 6, flushToOuterEdge: true },
        agent: { width: 6, height: 6, flushToOuterEdge: true },
      })
      await shoot('grid')

      // The clock lists queued and scheduled messages without opening the session.
      const waiting = page.locator('[data-agent-session-waiting-list]')
      const rows = () => waiting.locator('[data-waiting]').evaluateAll(items => items.map(item => `${item.getAttribute('data-waiting')}:${item.querySelector('button')!.textContent}`))
      const clock = (id: string) => card(id).locator('[data-agent-session-waiting]')
      await clock('two').click()
      await waiting.getByText('Later message').waitFor()
      assert.deepEqual(await rows(), ['prompt:Queued by another device', 'scheduled:Slot text', 'cli:$ npm test', 'scheduled:Later message'], 'a schedule that holds a queue slot appears once')
      assert.equal(await waiting.locator('time').count(), 2)
      const popup = (await waiting.boundingBox())!
      assert.ok(popup.x >= 0 && popup.x + popup.width <= width && popup.y >= 0 && popup.y + popup.height <= 844, 'the popup stays on screen')
      await shoot('waiting')
      await page.keyboard.press('1')
      assert.equal(await chat.count(), 0, 'number keys in the popup do not open a session')
      await page.keyboard.press('Escape')
      await waiting.waitFor({ state: 'detached' })
      assert.equal(await clock('two').evaluate(element => element === element.ownerDocument.activeElement), true, 'focus returns to the clock')
      await clock('three').click()
      await waiting.getByRole('alert').waitFor()
      assert.equal(await waiting.getByText('예약되거나 대기 중인 메시지가 없습니다').count(), 0, 'a failed read is not reported as empty')
      assert.match(errors.splice(0).join(), /503/)
      await page.keyboard.press('Escape')
      // A connected session shows its live queue and follows it while the popup is open.
      await clock('one').click()
      await waiting.getByText('예약되거나 대기 중인 메시지가 없습니다').waitFor()
      await page.evaluate(`window.sockets.one.meta({queued:['Live queued'],queuedKinds:['prompt']})`)
      await waiting.getByText('Live queued').waitFor()
      await page.evaluate(`window.sockets.one.meta()`)
      await waiting.getByText('Live queued').waitFor({ state: 'detached' })
      await clock('one').click()
      await waiting.waitFor({ state: 'detached' })
      assert.deepEqual(queueReads, ['two', 'three'], 'only sessions not connected here ask the server')
      assert.deepEqual(await page.evaluate('Object.keys(window.sockets)'), ['one'], 'looking at a queue connects no session')

      // Double-clicking a card opens its conversation as a popup originating from that card, without the history button.
      const cardOrigin = (id: string) => page.locator('[data-dock-inline-body="agent"]').evaluate((panel, cardId) => {
        const card = panel.querySelector(`[data-agent-session-card="${cardId}"]`)!
        const p = panel.getBoundingClientRect(), c = card.getBoundingClientRect()
        const x = ((c.left + c.width / 2 - p.left) / p.width) * 100
        const y = ((c.top + c.height / 2 - p.top) / p.height) * 100
        return `${x.toFixed(2)}% ${y.toFixed(2)}%`
      }, id)
      await page.evaluate(`window.scaled=[];document.addEventListener('transitionrun',event=>{if(event.propertyName==='scale')window.scaled.push(event.target.dataset.agentSessionHost)});const animate=Element.prototype.animate;Element.prototype.animate=function(frames,...rest){if(this.dataset?.agentSessionHost&&frames[0]?.scale)window.scaled.push(this.dataset.agentSessionHost);return animate.call(this,frames,...rest)}`)
      const expectedOriginTwo = await cardOrigin('two')
      await card('two').locator('[data-agent-session-open]').click()
      await chat.getByText('Live answer of two').waitFor()
      assert.equal(await page.getByRole('tablist', { name: '에이전트 세션 탭' }).count(), 1)
      assert.equal(await chat.evaluate(element => element.style.transformOrigin), expectedOriginTwo, 'the popup scales from the opened session card')
      await page.waitForFunction(`window.scaled.includes('chat')`)
      await chat.evaluate(element => Promise.all(element.getAnimations().map((animation: { finished: Promise<unknown> }) => animation.finished)))
      assert.equal(await chat.evaluate(element => element.ownerDocument.defaultView!.getComputedStyle(element).scale), 'none', 'the popup settles at full size')
      assert.equal(await chat.getByRole('button', { name: '히스토리' }).count(), 0)
      await barTools('conversation')
      // The conversation and the composer are separate cards of the same width.
      const layout = await chat.evaluate(element => {
        const [talk, write] = ['[data-agent-chat-card]', '[data-agent-input]'].map(selector => element.querySelector(selector)!.getBoundingClientRect())
        const toggles = element.querySelector('[data-agent-composer-toggles]')!.getBoundingClientRect()
        return { gap: toggles.top - talk.bottom, left: write.left - talk.left, right: write.right - talk.right, bottom: element.getBoundingClientRect().bottom - write.bottom }
      })
      assert.deepEqual(layout, { gap: 8, left: 0, right: 0, bottom: 0 })
      await contextControls.waitFor()
      assert.equal(await bar.locator('[data-agent-context-controls]').count(), 0)
      // The chat card omits its outline while the composer keeps its border.
      const cardChrome = await chat.evaluate(element => {
        const card = element.querySelector('[data-agent-chat-card]')!
        const inputCard = element.querySelector('[data-agent-input]')!
        const backdrop = element.ownerDocument.querySelector('[data-agent-popup-backdrop]')!
        const view = element.ownerDocument.defaultView!
        const panelBox = element.parentElement!.getBoundingClientRect()
        const backdropBox = backdrop.getBoundingClientRect()
        return {
          chatBorder: view.getComputedStyle(card).borderTopWidth,
          chatRadius: view.getComputedStyle(card).borderTopLeftRadius,
          chatBackground: view.getComputedStyle(card).backgroundColor,
          chatWrapperShadow: view.getComputedStyle(card.parentElement!, '::before').boxShadow,
          chatBlur: view.getComputedStyle(card).backdropFilter,
          composerBlur: view.getComputedStyle(inputCard).backdropFilter,
          composerHasOutlineShadow: view.getComputedStyle(inputCard).boxShadow.includes('0px 0px 0px 1px'),
          backdropBlur: view.getComputedStyle(backdrop).backdropFilter,
          backdropCoversPanel: backdropBox.width === panelBox.width && backdropBox.height === panelBox.height,
        }
      })
      assert.deepEqual(cardChrome, {
        chatBorder: '0px',
        chatRadius: '0px',
        chatBackground: 'rgba(0, 0, 0, 0)',
        chatWrapperShadow: 'none',
        chatBlur: 'none',
        composerBlur: 'none',
        composerHasOutlineShadow: true,
        backdropBlur: 'blur(16px)',
        backdropCoversPanel: true,
      })
      // The input's corner is concentric with the send button's, at every composer size.
      for (const composerWidth of ['', '320px', '240px']) {
        const corner = await chat.locator('[data-agent-composer]').evaluate((element, value) => {
          element.style.width = value
          const input = element.querySelector('[data-agent-input]')!, send = element.querySelector('[data-composer-send]')!
          const radius = (node: typeof input) => parseFloat(node.ownerDocument.defaultView!.getComputedStyle(node).borderBottomRightRadius)
          const outer = input.getBoundingClientRect(), inner = send.getBoundingClientRect()
          const result = { input: radius(input), send: radius(send), right: outer.right - inner.right, bottom: outer.bottom - inner.bottom }
          element.style.width = ''
          return result
        }, composerWidth)
        assert.ok(corner.send > 0 && Math.abs(corner.input - corner.send - corner.right) < 0.5 && Math.abs(corner.right - corner.bottom) < 0.5, JSON.stringify({ composerWidth, ...corner }))
      }
      await page.evaluate(`window.sockets.two.meta({mcpServers:['search'],usage:{context:20,input:20,output:0,cacheRead:0,cacheWrite:0}})`)
      await bar.locator('button[title*="search"]').waitFor()
      assert.equal(await page.locator('[data-agent-session-grid]').evaluate(grid => !!grid.closest('[inert]')), true, 'the covered grid takes no input')
      await shoot('chat')
      // Clicking the context count keeps the popup open. Empty space in the conversation dismisses it.
      await chat.getByText('Live answer of two').click()
      await chat.waitFor()
      await contextControls.locator('[data-agent-context-count]').click()
      await chat.waitFor()
      const chatScroll = chat.locator('[data-agent-conversation] > div').first()
      const chatScrollBox = (await chatScroll.boundingBox())!
      await chatScroll.click({ position: { x: chatScrollBox.width / 2, y: chatScrollBox.height / 2 } })
      await chat.waitFor({ state: 'detached' })
      assert.equal(await contextControls.count(), 0)
      await card('two').locator('[data-agent-session-open]').click()
      await chat.getByText('Live answer of two').waitFor()
      await page.locator('[data-agent-session-grid]').evaluate(grid => Promise.all(grid.getAnimations({ subtree: true }).filter((animation: { effect: { getTiming(): { iterations?: number } } | null }) => animation.effect?.getTiming().iterations === 1).map((animation: { finished: Promise<unknown> }) => animation.finished)))
      const reopenedBox = (await chat.locator('[data-agent-conversation] > div').first().boundingBox())!
      await page.mouse.click(reopenedBox.x + 8, reopenedBox.y + reopenedBox.height - 16)
      await chat.waitFor({ state: 'detached' })
      // Closing the chat popup plays the reverse scale/opacity exit animation before hiding, and reduced motion skips it.
      const closingChat = page.locator('[data-agent-session-host="closing"][data-closing="chat"]')
      assert.equal(await closingChat.count(), 1)
      assert.equal(await closingChat.evaluate(element => element.style.transformOrigin), expectedOriginTwo, 'closing shrinks back toward the session card')
      assert.equal(await page.locator('[data-agent-popup-backdrop-exiting]').count(), 1)
      await closingChat.waitFor({ state: 'detached' })
      // Opening a different card originates from that card's position.
      const expectedOriginOne = await cardOrigin('one')
      assert.notEqual(expectedOriginOne, expectedOriginTwo, 'cards in different positions use different scale origins')
      await card('one').locator('[data-agent-session-open]').click()
      await chat.getByText('Live answer of one').waitFor()
      assert.equal(await chat.evaluate(element => element.style.transformOrigin), expectedOriginOne, 'reopening from another card uses that card as the origin')
      await page.locator('[data-agent-popup-backdrop]').click({ position: { x: 2, y: 2 } })
      await chat.waitFor({ state: 'detached' })
      await closingChat.waitFor({ state: 'detached' })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await card('two').locator('[data-agent-session-open]').click()
      await chat.getByText('Live answer of two').waitFor()
      await page.mouse.click(reopenedBox.x + 8, reopenedBox.y + reopenedBox.height - 16)
      await chat.waitFor({ state: 'detached' })
      assert.equal(await closingChat.count(), 0, 'reduced motion closes the chat popup immediately')
      await page.emulateMedia({ reducedMotion: null })
      // Opening and closing the floating composer plays a vertical toast slide transition.
      await page.evaluate(`window.translated=[];document.addEventListener('transitionrun',event=>{if(event.propertyName==='translate')window.translated.push(event.target.dataset.agentSessionHost)})`)
      await card('one').locator('[data-agent-session-compose]').click()
      await composer.waitFor()
      await page.waitForFunction(`window.translated.includes('composer')`)
      await page.evaluate('window.translated.length=0')
      await card('one').locator('[data-agent-session-compose]').click()
      await composer.waitFor({ state: 'detached' })
      const closingComposer = page.locator('[data-agent-session-host="closing"][data-closing="composer"]')
      assert.equal(await closingComposer.count(), 1)
      await closingComposer.waitFor({ state: 'detached' })
      await card('two').locator('[data-agent-session-open]').click()
      await chat.getByText('Live answer of two').waitFor()
      await page.locator('[data-agent-popup-tabs] [aria-selected="true"]').press('Escape')
      await chat.waitFor({ state: 'detached' })
      await page.waitForFunction(`document.activeElement?.closest('[data-agent-session-card]')?.dataset.agentSessionCard === 'two'`)
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.evaluate('window.scaled.length=0')
      await card('two').locator('[data-agent-session-open]').click()
      await chat.waitFor()
      await page.waitForTimeout(100)
      assert.equal(await page.evaluate('window.scaled.length'), 0, 'reduced motion opens the popup at once')
      await page.locator('[data-agent-popup-tabs] [aria-selected="true"]').press('Escape')
      await chat.waitFor({ state: 'detached' })
      await page.emulateMedia({ reducedMotion: null })
      await page.waitForFunction(`document.activeElement?.closest('[data-agent-session-card]')?.dataset.agentSessionCard === 'two'`)
      await page.keyboard.press('2')
      await composer.waitFor()
      assert.equal(await chat.count(), 0)
      assert.equal(await card('two').getAttribute('data-highlighted'), 'true')
      assert.equal(await page.locator('[data-highlighted]').count(), 1)
      await card('two').locator('[data-agent-session-compose]').click()
      await composer.waitFor({ state: 'detached' })
      await card('one').locator('[data-agent-session-open]').click()
      await chat.getByText('Live answer of one').waitFor()
      await page.locator('[data-agent-popup-backdrop]').click({ position: { x: 2, y: 2 } })
      await chat.waitFor({ state: 'detached' })
      await card('one').locator('[data-agent-session-open]').click()
      await chat.waitFor()
      await page.evaluate('history.back()')
      await chat.waitFor({ state: 'detached' })

      if (phone) {
        // The keyboard can shrink the panel after the composer takes focus.
        await card('three').locator('[data-agent-session-compose]').click()
        await composer.waitFor()
        await input.focus()
        await page.setViewportSize({ width, height: 360 })
        await page.waitForFunction(`(() => {
          const grid = document.querySelector('[data-agent-session-grid]')
          const card = grid.querySelector('[data-agent-session-card="three"][data-highlighted]').getBoundingClientRect()
          const input = document.querySelector('[data-agent-session-host="composer"] [data-agent-composer]')
          return grid.scrollTop > 0 && card.top >= grid.getBoundingClientRect().top && card.bottom <= input.getBoundingClientRect().top
        })()`)
        await page.keyboard.press('Escape')
        await composer.waitFor({ state: 'detached' })
        await page.setViewportSize({ width, height: 844 })
      }

      // The chat button highlights the card and floats only the composer.
      await card('one').locator('[data-agent-session-compose]').click()
      await composer.waitFor()
      assert.equal(await composer.locator('[data-composer-quota-pill]').count(), 0)
      assert.equal(await card('one').getAttribute('data-highlighted'), 'true')
      await page.mouse.move(0, 0)
      const composeStyle = await card('one').locator('[data-agent-session-compose]').evaluate(button => {
        const view = button.ownerDocument.defaultView!
        const path = button.querySelector('svg path')!
        return {
          bg: view.getComputedStyle(button).backgroundColor,
          color: view.getComputedStyle(button).color,
          fill: path.getAttribute('fill'),
        }
      })
      assert.equal(composeStyle.bg, 'rgba(0, 0, 0, 0)', 'compose button keeps a transparent background when selected')
      assert.equal(composeStyle.fill, 'currentColor', 'only the chat bubble icon is filled when selected')
      const cardStyle = (id: string) => card(id).evaluate(element => {
        const style = element.ownerDocument.defaultView!.getComputedStyle(element)
        return { border: style.borderColor, shadow: style.boxShadow }
      })
      const highlighted = await cardStyle('one')
      const normal = await cardStyle('two')
      assert.equal(highlighted.border, normal.border)
      assert.match(highlighted.shadow, /0px 0px 8px 1px/)
      assert.notEqual(highlighted.shadow, normal.shadow)
      assert.equal(await page.locator('[data-highlighted]').count(), 1)
      assert.equal(await page.locator('[data-agent-conversation]:visible').count(), 0, 'the conversation stays hidden')
      assert.equal(await page.getByRole('button', { name: '대화창 닫기' }).count(), 0)
      assert.equal(await composer.locator('[data-agent-input]').evaluate(element => element.ownerDocument.defaultView!.getComputedStyle(element).borderTopWidth), '0px')
      assert.equal(await page.locator('[data-agent-session-grid]').evaluate(grid => !!grid.closest('[inert]')), false, 'the grid stays usable under the composer')
      await shoot('composer')
      await barTools('composer')
      assert.equal(await contextControls.count(), 0)
      await page.waitForFunction(`!!document.activeElement?.closest('[data-agent-composer]')`)
      await page.keyboard.type('Sent from the grid')
      await composer.getByRole('button', { name: '전송', exact: true }).click()
      await page.waitForFunction(`window.messages.some(message => message.tab === 'one' && message.type === 'prompt' && JSON.stringify(message).includes('Sent from the grid'))`)
      await composer.waitFor()
      await page.evaluate(`window.sockets.one.emit({type:'update',update:{sessionUpdate:'user_message_chunk',content:{type:'text',text:'Sent from the grid'}}});window.sockets.one.emit({type:'turn_start'});window.sockets.one.emit({type:'update',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Streaming reply'}}});window.sockets.one.meta({busy:true})`)
      await card('one').locator('[data-agent-session-bubble="agent"]').getByText('Streaming reply').waitFor()
      await card('one').locator('[data-agent-session-state="running"]').waitFor()
      await input.focus()
      await page.keyboard.type('Kept draft')
      await card('two').locator('[data-agent-session-compose]').click()
      await page.locator('[data-agent-session-card="two"][data-highlighted]').waitFor()
      assert.equal(await page.locator('[data-highlighted]').count(), 1)
      assert.notEqual(await input.textContent(), 'Kept draft', 'each session keeps its own draft')
      await card('two').locator('[data-agent-session-compose]').click()
      await composer.waitFor({ state: 'detached' })
      // Clicking empty space in the grid outside the composer and cards also dismisses composer mode.
      await card('two').locator('[data-agent-session-compose]').click()
      await composer.waitFor()
      await page.locator('[data-agent-session-grid]').click({ position: { x: 4, y: 4 } })
      await composer.waitFor({ state: 'detached' })
      assert.equal(await page.locator('[data-highlighted]').count(), 0)
      assert.equal(await card('two').locator('[data-agent-session-compose]').getAttribute('aria-pressed'), 'false')
      await card('one').locator('[data-agent-session-open]').click()
      await chat.getByText('Streaming reply').waitFor()
      assert.equal(await input.textContent(), 'Kept draft', 'the composer and the chat share one draft')
      await page.locator('[data-agent-popup-tabs] [aria-selected="true"]').press('Escape')

      // Names: the agent's tool updates the ledger, a manual name pins it, and an empty name gives it back.
      ledger = { ...ledger, tabs: ledger.tabs.map(tab => tab.id === 'one' ? { ...tab, title: 'Fresh agent title' } : tab) }
      await page.evaluate(`window.dispatchEvent(new CustomEvent('mew:agent-tabs-changed',{detail:{workspacePath:'/workspace'}}))`)
      await title('one').getByText('Fresh agent title').waitFor()
      const rename = page.locator('[data-agent-session-title-input]')
      await title('one').click()
      assert.equal(await rename.count(), 0, 'single-clicking the title does not start renaming')
      await title('one').dblclick()
      assert.equal(await chat.count(), 0, 'double-clicking the title edits it instead of opening the conversation')
      await rename.fill('My name')
      await rename.press('Enter')
      await title('one').getByText('My name').waitFor()
      await saved(() => ledger.tabs.some(tab => tab.id === 'one' && tab.label === 'My name' && !!tab.renamed), 'a manual name is stored')
      await title('one').dblclick()
      await rename.fill('Discarded')
      await rename.press('Escape')
      assert.equal(await title('one').textContent(), 'My name')
      await title('one').dblclick()
      await rename.fill('')
      await rename.press('Enter')
      await title('one').getByText('Fresh agent title').waitFor()

      // References in names and questions show as small tags, never as raw tokens.
      const image = '[[.workspace:.mew/temp/assets/Screenshot_20261224_221409_Brave.webp]]'
      const retitle = async (value: string) => {
        ledger = { ...ledger, tabs: ledger.tabs.map(tab => tab.id === 'one' ? { ...tab, title: value } : tab) }
        await page.evaluate(`window.dispatchEvent(new CustomEvent('mew:agent-tabs-changed',{detail:{workspacePath:'/workspace'}}))`)
      }
      const tags = (area: typeof cards) => area.locator('[data-agent-message-tag]').evaluateAll(items => items.map(item => `${item.getAttribute('data-agent-message-tag')}:${item.getAttribute('aria-label')}`))
      await retitle(`${image}제목 [[mew-document:docs:guide.md|안내서]]`)
      await title('one').locator('[data-agent-message-tag]').nth(1).waitFor()
      assert.deepEqual(await tags(title('one')), ['image:Screenshot_20261224_221409_Brave.webp', 'document:안내서'])
      assert.equal(await title('one').textContent(), '제목 안내서')
      await page.evaluate(`window.sockets.one.emit({type:'update',update:{sessionUpdate:'user_message_chunk',content:{type:'text',text:${JSON.stringify(`${image} 이 사진 봐줘`)}}}})`)
      const question = card('one').locator('[data-agent-session-bubble="user"]')
      await question.getByText('이 사진 봐줘').waitFor()
      assert.deepEqual(await tags(question), ['image:Screenshot_20261224_221409_Brave.webp'])
      assert.ok((await question.boundingBox())!.height < 30, 'a tag keeps the question on one line')
      await shoot('tags')
      await title('one').click()
      assert.equal(await rename.inputValue(), '제목 안내서', 'editing starts from words')
      await rename.press('Escape')
      await retitle('Fresh agent title')
      await title('one').getByText('Fresh agent title').waitFor()

      // The trailing + cell opens the runtime picker in a popup without history or bar tools.
      const picker = page.locator('[data-agent-new-session]')
      await addCell.click()
      await picker.locator('[data-runtime-id="codex"]').waitFor()
      await shoot('new')
      await barTools('new session')
      assert.equal(await picker.getByRole('button', { name: '히스토리' }).count(), 0)
      assert.equal(await picker.getByRole('button', { name: '세션 정보 · 계정 · 사용량' }).count(), 0)
      assert.equal(await cards.count(), 3, 'no session exists before a runtime is chosen')
      await picker.getByRole('button', { name: '닫기', exact: true }).click()
      await picker.waitFor({ state: 'detached' })
      // The trailing + cell keeps aria-pressed in sync without dismissing composer mode behind the popup.
      assert.equal(await addCell.getAttribute('aria-label'), '새 세션')
      assert.equal(await addCell.getAttribute('aria-pressed'), 'false')
      assert.equal(await page.locator('[data-agent-session-grid] ul > li:last-child [data-agent-session-add]').count(), 1)
      await addCell.click()
      await picker.locator('[data-runtime-id="codex"]').waitFor()
      assert.equal(await addCell.getAttribute('aria-pressed'), 'true')
      assert.equal(await cards.count(), 3, 'the + cell opens the picker without creating a session')
      await picker.getByRole('button', { name: '닫기', exact: true }).click()
      await picker.waitFor({ state: 'detached' })
      assert.equal(await addCell.getAttribute('aria-pressed'), 'false')
      await card('two').locator('[data-agent-session-compose]').click()
      await composer.waitFor()
      await addCell.click()
      await picker.locator('[data-runtime-id="codex"]').waitFor()
      await picker.getByRole('button', { name: '닫기', exact: true }).click()
      await picker.waitFor({ state: 'detached' })
      await card('two').locator('[data-agent-session-compose][aria-pressed="true"]').waitFor()
      await card('two').locator('[data-agent-session-compose]').click()
      await composer.waitFor({ state: 'detached' })
      await addCell.click()
      await picker.locator('[data-runtime-id="codex"]').getByRole('button', { name: 'Codex', exact: true }).click()
      await chat.waitFor()
      const typing = `!!document.activeElement?.closest('[data-agent-composer]')`
      if (phone) assert.equal(await page.evaluate(typing), false, 'opening a conversation does not raise the touch keyboard')
      else await page.waitForFunction(typing)
      assert.equal(await cards.nth(3).locator('[data-agent-session-number]').textContent(), '4')
      await page.locator('[data-agent-popup-tabs] [aria-selected="true"]').press('Escape')

      // Dragging a card changes its number.
      const from = (await card('one').boundingBox())!, to = (await card('two').boundingBox())!
      const center = (box: typeof from) => ({ x: box.x + box.width / 2, y: box.y + box.height * .7 })
      if (phone) {
        const cdp = await page.context().newCDPSession(page)
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [center(from)] })
        await page.waitForTimeout(700)
        for (let step = 1; step <= 6; step++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: center(from).x + (center(to).x - center(from).x) * step / 6, y: center(from).y + (center(to).y - center(from).y) * step / 6 }] })
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await cdp.detach()
      } else {
        await page.mouse.move(center(from).x, center(from).y)
        await page.mouse.down()
        await page.mouse.move(center(to).x, center(to).y, { steps: 6 })
        assert.equal(await page.locator('[data-agent-session-drag-preview] span.tabular-nums').textContent(), '2', 'the lifted card previews its new number')
        await page.mouse.up()
      }
      await page.waitForFunction(`document.querySelector('[data-agent-session-card]').dataset.agentSessionCard === 'two'`)
      assert.deepEqual((await order()).slice(0, 3), ['two:1', 'one:2', 'three:3'])
      assert.equal(await chat.count(), 0, 'a drag does not open the conversation')

      // Closing asks only while work is running; the last close leaves an empty grid.
      await card('one').getByRole('button', { name: '세션 닫기' }).click()
      await page.getByText('Fresh agent title 세션이 작업 중입니다. 세션을 닫을까요?').waitFor()
      await page.getByRole('dialog').getByRole('button', { name: '닫기', exact: true }).click()
      await card('one').waitFor({ state: 'detached' })
      for (let count = await cards.count(); count > 0; count--) {
        await cards.first().getByRole('button', { name: '세션 닫기' }).click()
        await page.waitForFunction(`document.querySelectorAll('[data-agent-session-card]').length === ${count - 1}`)
      }
      await page.getByText('열린 세션이 없습니다').waitFor()
      await page.waitForTimeout(100)
      assert.equal(await cards.count(), 0, 'an empty grid does not start a session by itself')
      assert.equal(await addCell.count(), 0, 'an empty grid uses its centered new-session button instead of the + cell')
      await page.getByRole('button', { name: '에이전트 닫기' }).click()
      assert.equal(await page.evaluate('window.panelCloses'), 1)
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await browser.close() }
})

test('returning to the agent panel replays no popup enter animation', { timeout: 60_000 }, async () => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {DockWorkspace} from '${root}/src/components/DockWorkspace.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');
class Socket {
 static OPEN=1;readyState=0;
 constructor(url){this.tab=new URL(url).searchParams.get('tab');setTimeout(()=>this.open(),0)}
 open(){this.readyState=1;this.onopen?.();this.onmessage?.({data:JSON.stringify({type:'meta',meta:{sessionId:this.tab+'-session',startedAt:new Date().toISOString(),turns:0,busy:false,queued:[],usage:null,canLoad:true,canList:true}})})}
 send(){}
 close(){this.readyState=3;this.onclose?.()}
}
window.WebSocket=Socket;
function Fixture(){
 const [layout,setLayout]=React.useState({version:1,groups:[{id:'agent',kind:'agent'}],tabs:{},active:{},tree:{id:'agent'}});
 const [foreground,setForeground]=React.useState('agent');
 window.setForeground=setForeground;
 return <div style={{height:'100%',position:'relative',display:'flex'}}><DockWorkspace value={layout} onChange={setLayout} foreground={foreground} apiRef={null} onEditorDrop={()=>'main'}><AgentPanel agentOpen project="test" workspacePath="/workspace" tree={[]} focusedFilePath={null} onOpenFile={()=>{}} onOpenGuidanceFile={()=>{}} onClose={()=>{}} /></DockWorkspace></div>;
}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const bundle = await build({ input: 'virtual:return.tsx', write: false, platform: 'browser', onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning) }, output: { format: 'iife', codeSplitting: false }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'fixture',
    async resolveId(id, importer) {
      if (id === 'virtual:return.tsx') return id
      if (id === '@mew/tmux-term') return 'virtual:terminal'
      if (id.endsWith('.css')) return 'virtual:style'
      if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
    },
    async load(id) {
      if (id === 'virtual:return.tsx') return source
      if (id === 'virtual:terminal') return 'export const isHiddenTmuxSession=()=>false;export function TmuxTerminal(){return null}'
      if (id === 'virtual:style') return ''
      if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
    },
  }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const files = ['src/components/AgentPanel.tsx', 'src/components/agent-session-grid.tsx', 'src/components/DockWorkspace.tsx']
  const content = (await Promise.all(files.map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,+-]+/g))])
  const browser = await connectTestBrowser()
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    page.setDefaultTimeout(5000)
    await page.route('http://mew-grid-return.test/**', async route => {
      const url = new URL(route.request().url())
      if (url.pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
      if (url.pathname === '/api/user-ui/agent-tabs') {
        return route.fulfill({ json: { state: { activeId: 'one', tabs: [{ id: 'one', label: 'Claude', runtime: 'claude', cwd: '/workspace' }] }, claims: [] } })
      }
      if (url.pathname === '/api/agent-runtimes') return route.fulfill({ json: { runtimes: [{ id: 'claude', installed: true }] } })
      if (url.pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
      if (url.pathname === '/api/projects') return route.fulfill({ json: [] })
      if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [], count: 0 } })
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style></head><body><div id="root"></div><script src="/app.js"></script></body></html>` })
    })
    await page.goto('http://mew-grid-return.test/')
    const openCard = page.locator('[data-agent-session-card="one"] [data-agent-session-open]')
    await openCard.waitFor()
    await page.evaluate(`window.events=[];document.addEventListener('transitionrun',event=>{const target=event.target;if(target instanceof Element&&(target.matches('[data-agent-session-host]')||target.matches('[data-agent-popup-backdrop]')||target.matches('[data-agent-popup-tabs-bar]')))window.events.push(target.tagName+':'+event.propertyName)})`)
    await openCard.click()
    const chat = page.locator('[data-agent-session-host="chat"]')
    await chat.waitFor()
    await page.waitForFunction(`window.events.some(entry => entry.includes('scale'))`)
    await chat.evaluate(element => Promise.all(element.getAnimations().map((animation: { finished: Promise<unknown> }) => animation.finished)))
    await page.evaluate(`window.events.length=0`)
    await page.evaluate(`window.setForeground('editor')`)
    await page.waitForFunction(`(() => { const panel = document.querySelector('[data-dock-panel="agent"]'); return panel && getComputedStyle(panel).display === 'none' })()`)
    await page.evaluate(`window.setForeground('agent')`)
    await page.waitForFunction(`(() => { const panel = document.querySelector('[data-dock-panel="agent"]'); return panel && getComputedStyle(panel).display === 'flex' })()`)
    await page.waitForTimeout(100)
    assert.deepEqual(await page.evaluate('window.events'), [], 'returning from another panel replays no popup enter animation')
    await page.close()
  } finally { await browser.close() }
})
