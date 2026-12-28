import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { compile } from '@tailwindcss/node'
import { build } from 'rolldown'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('pressing a session card expands it in place over its composer, and a double press opens the conversation', { timeout: 60_000 }, async () => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {DockWorkspace} from '${root}/src/components/DockWorkspace.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');
const text=(role,text)=>({type:'update',update:{sessionUpdate:role+'_message_chunk',content:{type:'text',text}}});
window.WebSocket=class{static OPEN=1;readyState=1;
 constructor(url){const id=new URL(url,location.href).searchParams.get('resume')||'one-session';setTimeout(()=>{this.onopen?.();
  window.addEventListener('context-update',()=>this.emit({type:'update',update:{sessionUpdate:'usage_update',used:15600,size:1000000}}));
  this.emit({type:'replay',restored:true,events:[text('user','Question'),{type:'turn_start'},text('agent','Long answer\\n\\n'+'Another paragraph.\\n\\n'.repeat(80)),{type:'turn_end',stopReason:'end_turn'}]});
  this.emit({type:'meta',meta:{sessionId:id,startedAt:new Date().toISOString(),turns:1,busy:false,queued:[],usage:{used:258500,size:1000000},canLoad:true,canList:true}})},0)}
 emit(value){this.onmessage?.({data:JSON.stringify(value)})}
 send(raw){if(JSON.parse(raw).type==='clear_session')this.emit({type:'reset'})}
 close(){}};
function Fixture(){const [layout,setLayout]=React.useState({version:1,groups:[{id:'agent',kind:'agent'}],tabs:{},active:{},tree:{id:'agent'}});
 return <div style={{height:'100%',position:'relative',display:'flex'}}><DockWorkspace value={layout} onChange={setLayout} foreground="agent" apiRef={null} onEditorDrop={()=>'main'}><AgentPanel agentOpen project="test" workspacePath="/workspace" tree={[]} focusedFilePath={null} onOpenFile={()=>{}} onOpenGuidanceFile={()=>{}} onClose={()=>{}} /></DockWorkspace></div>}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const bundle = await build({ input: 'virtual:expand.tsx', write: false, platform: 'browser', onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning) }, output: { format: 'iife', codeSplitting: false }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'fixture',
    async resolveId(id, importer) {
      if (id === 'virtual:expand.tsx') return id
      if (id === '@mew/tmux-term') return 'virtual:terminal'
      if (id.endsWith('.css')) return 'virtual:style'
      if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
    },
    async load(id) {
      if (id === 'virtual:expand.tsx') return source
      if (id === 'virtual:terminal') return 'export const isHiddenTmuxSession=()=>false;export function TmuxTerminal(){return null}'
      if (id === 'virtual:style') return ''
      if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
    },
  }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const content = (await Promise.all(['AgentPanel', 'agent-session-grid', 'MentionTextarea', 'DockWorkspace'].map(name => fs.readFile(`${root}/src/components/${name}.tsx`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,+-]+/g))])
  const browser = await connectTestBrowser()
  try {
    const openPage = async (width: number, tabIds: string[]) => {
      const page = await browser.newPage({ viewport: { width, height: 700 }, hasTouch: width < 768, isMobile: width < 768 })
      page.setDefaultTimeout(5000)
      let state = { activeId: 'one', tabs: tabIds.map(id => ({ id, label: 'Codex', title: `Title of session ${id}`, runtime: 'codex', cwd: '/workspace', sessionIds: { [JSON.stringify(['codex', '/workspace'])]: `${id}-session` } })) }
      await page.route('http://mew-expand.test/**', route => {
        const { pathname } = new URL(route.request().url())
        if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (pathname === '/api/user-ui/agent-tabs') {
          if (route.request().method() === 'PUT') {
            const body = route.request().postDataJSON()
            state = { activeId: body.activeId, tabs: body.tabs }
          }
          return route.fulfill({ json: { state, claims: [] } })
        }
        if (pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
        if (pathname === '/api/agent-runtimes') return route.fulfill({ json: { runtimes: [{ id: 'codex', installed: true }] } })
        if (pathname === '/api/projects') return route.fulfill({ json: [] })
        if (pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [], items: [], job: { running: false, items: [] }, count: 0 } })
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="dark"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/app.js"></script></html>` })
      })
      return page
    }
    for (const width of [1100, 390]) {
      const page = await openPage(width, ['one', 'two', 'three', 'four', 'five', 'six', 'seven'])
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.goto('http://mew-expand.test/')
      const card = (id: string) => page.locator(`[data-agent-session-card="${id}"]`)
      const press = (id: string) => card(id).locator('[data-agent-session-open]')
      const chat = page.locator('[data-agent-session-host="chat"]')
      const composer = page.locator('[data-agent-session-host="composer"]')
      const expanded = page.locator('[data-agent-session-card][data-expanded]')
      const box = async (id: string) => (await card(id).boundingBox())!
      const settle = () => page.waitForFunction(`document.querySelector('[data-agent-session-grid]').getAnimations({subtree:true}).filter(a=>a instanceof Animation&&!(a instanceof CSSAnimation)&&!(a instanceof CSSTransition)).every(a=>a.playState==='finished')`)
      await card('seven').waitFor()
      const single = await box('two')
      const first = await box('one')
      assert.equal(first.y, single.y, 'both cards start in one row')

      // One press: composer only, and the card grows to the full row and two rows of height.
      await page.evaluate(`window.grown=[];const animate=Element.prototype.animate;Element.prototype.animate=function(frames,...rest){if(this.dataset.agentSessionCard&&frames[0]?.height)window.grown.push([this.dataset.agentSessionCard,...frames.map(frame=>parseFloat(frame.height))]);return animate.call(this,frames,...rest)}`)
      await press('two').click()
      await composer.waitFor()
      assert.equal(await chat.count(), 0, 'a single press opens no popup')
      await settle()
      assert.deepEqual(await page.evaluate('window.grown'), [['two', single.height, single.height * 2 + 8]], 'the pressed card animates from its old size')
      const grown = await box('two')
      const list = (await page.locator('[data-agent-session-grid] ul').boundingBox())!
      assert.ok(Math.abs(grown.width - list.width) < 1, 'the card takes the full width')
      assert.ok(Math.abs(grown.height - (single.height * 2 + 8)) < 1, 'the card is two rows tall')
      assert.ok(Math.abs(grown.y - single.y) < 1, 'the card grows from its own row')
      assert.ok((await box('one')).y >= grown.y + grown.height, 'cards beside it continue below')
      if (process.env.MEW_SHOTS) await page.screenshot({ path: `${process.env.MEW_SHOTS}/expanded-${width}.png` })
      const answer = (await card('two').locator('[data-agent-session-bubble="agent"]').boundingBox())!
      assert.ok(answer.height > 100, 'more of the latest answer shows')
      const footer = (await card('two').locator('[data-agent-session-number]').boundingBox())!
      assert.ok(answer.y + answer.height <= footer.y + 6, 'the answer stays above the footer')
      if (process.env.MEW_SHOTS) await page.screenshot({ path: `${process.env.MEW_SHOTS}/expanded-${width}.png` })

      // A later single press keeps it open; another card takes over; the last one stays above the composer.
      await page.waitForTimeout(450)
      await press('two').click()
      assert.equal(await expanded.count(), 1)
      assert.equal(await composer.count(), 1)
      if (width >= 768) {
        // Cards share one size during a drag, so the drop target is where it looks.
        const from = await box('four')
        await page.mouse.move(from.x + from.width / 2, from.y + 100)
        await page.mouse.down()
        await page.mouse.move(from.x + from.width / 2 + 10, from.y + 100)
        await expanded.waitFor({ state: 'detached' })
        await settle()
        const to = await box('three')
        await page.mouse.move(to.x + to.width / 2, to.y + 100, { steps: 5 })
        await page.mouse.up()
        await expanded.waitFor()
        await settle()
        const order = await page.locator('[data-agent-session-card]').evaluateAll(cards => cards.map(item => item.getAttribute('data-agent-session-card')))
        assert.deepEqual(order.slice(0, 5), ['one', 'two', 'four', 'three', 'five'])
      }
      await card('two').locator('[data-agent-session-compose]').click()
      await composer.waitFor({ state: 'detached' })
      await settle()
      assert.deepEqual(await box('two'), single, 'closing the composer returns the card to its size')
      await press('seven').click()
      await composer.waitFor()
      assert.equal(await expanded.getAttribute('data-agent-session-card'), 'seven')
      await page.waitForFunction(`(() => {
        const card = document.querySelector('[data-expanded]').getBoundingClientRect(), grid = document.querySelector('[data-agent-session-grid]').getBoundingClientRect()
        return card.top >= grid.top && card.bottom <= document.querySelector('[data-agent-session-host="composer"] [data-agent-composer]').getBoundingClientRect().top + 1
      })()`)
      await page.keyboard.press('Escape')
      await composer.waitFor({ state: 'detached' })
      await settle()

      // Two presses at one point open the popup even though the first one moves the grid and floats the composer.
      await page.waitForTimeout(450)
      const last = await box('seven')
      const point = { x: last.x + last.width / 2, y: Math.min(last.y + last.height / 2, 690) }
      if (width < 768) {
        await page.touchscreen.tap(point.x, point.y)
        await page.waitForTimeout(120)
        await page.touchscreen.tap(point.x, point.y)
      } else {
        await page.mouse.click(point.x, point.y)
        await page.waitForTimeout(120)
        await page.mouse.click(point.x, point.y, { clickCount: 2 })
      }
      await chat.waitFor()
      assert.equal(await chat.getAttribute('aria-label'), 'Title of session seven')
      assert.equal(await page.locator('[data-agent-session-title-input]').count(), 0, 'the second press starts no rename')
      assert.equal(await expanded.count(), 0)
      if (width < 768) assert.equal(await page.evaluate(`!!document.activeElement?.closest('[data-agent-composer]')`), false, 'a conversation opens without the touch keyboard')
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally {
    await browser.close()
  }
})
