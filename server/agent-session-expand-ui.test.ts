import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { compile } from '@tailwindcss/node'
import { build } from 'rolldown'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('clicking a session card opens its conversation popup without expanding, and the message button keeps the card size', { timeout: 60_000 }, async () => {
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
      await card('seven').waitFor()
      const single = await box('two')
      const first = await box('one')
      assert.equal(first.y, single.y, 'both cards start in one row')

      // Clicking a card opens its conversation popup immediately without expanding the card.
      await press('two').click()
      await chat.waitFor()
      assert.equal(await chat.getAttribute('aria-label'), 'Title of session two')
      assert.equal(await expanded.count(), 0, 'cards do not expand')
      assert.equal(await composer.count(), 0, 'clicking a card opens no floating composer')
      assert.deepEqual(await box('two'), single, 'the card keeps its normal size')
      if (width < 768) assert.equal(await page.evaluate(`!!document.activeElement?.closest('[data-agent-composer]')`), false, 'a conversation opens without the touch keyboard')
      await page.locator('[data-agent-popup-tabs] [aria-selected="true"]').press('Escape')
      await chat.waitFor({ state: 'detached' })

      // The message button opens the floating composer without expanding the card, and scrolls the last card above it.
      await card('seven').locator('[data-agent-session-compose]').click()
      await composer.waitFor()
      assert.equal(await expanded.count(), 0, 'composer mode does not expand the card')
      assert.equal(await chat.count(), 0, 'the message button opens no popup')
      const highlighted = await box('seven')
      assert.ok(Math.abs(highlighted.width - single.width) < 1 && Math.abs(highlighted.height - single.height) < 1, 'the highlighted card keeps its normal size')
      await page.waitForFunction(`(() => {
        const card = document.querySelector('[data-agent-session-card="seven"][data-highlighted]').getBoundingClientRect()
        const grid = document.querySelector('[data-agent-session-grid]').getBoundingClientRect()
        return card.top >= grid.top && card.bottom <= document.querySelector('[data-agent-session-host="composer"] [data-agent-composer]').getBoundingClientRect().top + 1
      })()`)
      await page.keyboard.press('Escape')
      await composer.waitFor({ state: 'detached' })
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally {
    await browser.close()
  }
})
