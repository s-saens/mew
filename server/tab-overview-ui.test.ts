import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

async function bundle(source: string) {
  const output = await build({ input: 'virtual:tab-overview.tsx', write: false, platform: 'browser', output: { format: 'iife' },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning) },
    plugins: [{
      name: 'tab-overview-fixture',
      async resolveId(id, importer) {
        if (id === 'virtual:tab-overview.tsx') return id
        if (id === '@mew/tmux-term') return 'virtual:terminal'
        if (id.endsWith('.css')) return 'virtual:style'
        if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
      },
      async load(id) {
        if (id === 'virtual:tab-overview.tsx') return source
        if (id === 'virtual:terminal') return 'export const isHiddenTmuxSession=()=>false;export function TmuxTerminal(){return null}'
        if (id === 'virtual:style') return ''
        if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
      },
    }] })
  return output.output.filter(item => item.type === 'chunk').map(item => item.code).join('\n')
}

async function styles(source: string, files: string[]) {
  const contents = await Promise.all(files.map(file => fs.readFile(`${root}/${file}`, 'utf8')))
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  return compiler.build([...new Set((source + contents.join('\n')).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
}

test('the editor tab overview covers its pane, selects by number or click, reorders, and closes with Esc', { timeout: 30_000 }, async t => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {TabBar} from '${root}/src/components/TabBar.tsx';
window.activations=[];window.reorders=[];
function Fixture(){
  const [active,setActive]=React.useState('2');
  const tabs=Array.from({length:12},(_,i)=>({id:String(i+1),path:'docs/note-'+(i+1)+'.md',preview:false}));
  return <div id="pane" data-tab-overview-host style={{position:'relative',height:320,display:'flex',flexDirection:'column'}}>
    <div style={{display:'flex',height:36,opacity:.6}}><TabBar tabs={tabs} activeId={active} activePath={null} presence={{}}
      onActivate={(_,id)=>{window.activations.push(id);setActive(id)}} onPin={()=>{}} onClose={()=>{}} onReorder={(a,b)=>window.reorders.push([a,b])}/></div>
    <textarea id="body" aria-label="Body" style={{flex:1}}/>
  </div>
}
createRoot(document.getElementById('root')).render(<React.StrictMode><Fixture/></React.StrictMode>);`
  const code = await bundle(source)
  const css = await styles(source, ['src/components/TabBar.tsx', 'src/components/tab-overview.tsx', 'packages/ui/src/tab-scroll-area.tsx'])
  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  for (const width of [1000, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 480 }, hasTouch: width < 500 })
    page.setDefaultTimeout(3000)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.setContent(`<!doctype html><html class="${width > 500 ? 'dark' : ''}"><meta charset="utf-8"><style>${css} body{margin:0} #root{width:${width > 500 ? 520 : 360}px}</style><div id="root"></div></html>`)
    await page.addScriptTag({ content: code })
    const button = page.locator('[data-tab-overview-button]')
    const strip = page.locator('.mew-tab-scroll-viewport')
    const buttonBox = (await button.boundingBox())!, stripBox = (await strip.boundingBox())!
    assert.ok(buttonBox.x + buttonBox.width <= stripBox.x + 0.5, 'the button sits left of the scrolling strip')
    assert.equal(await strip.locator('[data-tab-overview-button]').count(), 0, 'the button does not scroll with tabs')
    const count = button.locator('[data-tab-count]')
    assert.equal(await count.innerText(), '12', 'the button shows the number of tabs')
    const countBox = (await count.boundingBox())!
    assert.deepEqual([countBox.width, countBox.height], [18, 18], 'a two-digit count keeps the icon square')

    await button.click()
    const overview = page.locator('[data-tab-overview]')
    const cover = (await overview.boundingBox())!, pane = (await page.locator('#pane').boundingBox())!
    assert.deepEqual([cover.x, cover.y, cover.width, cover.height], [pane.x, pane.y, pane.width, pane.height], 'the overview covers the tab bar and body')
    assert.equal(await overview.evaluate(element => element.ownerDocument.defaultView!.getComputedStyle(element.parentElement!).opacity), '1', 'tab-bar dimming does not apply to the cover')
    const close = overview.getByRole('button', { name: '전체 탭 보기' })
    assert.ok(Math.abs((await close.boundingBox())!.x - buttonBox.x) < 1, 'the close toggle replaces the opening button in place')
    const rows = overview.locator('[data-tab-overview-item]')
    assert.equal(await rows.count(), 12)
    assert.deepEqual(await rows.locator('kbd').allTextContents(), Array.from({ length: 12 }, (_, i) => String(i + 1)))
    assert.equal(await overview.locator('[aria-current="true"]').getAttribute('data-tab-overview-item'), '2')
    assert.equal(await overview.evaluate(element => element.ownerDocument.activeElement?.closest('[data-tab-overview-item]')?.getAttribute('data-tab-overview-item')), '2', 'focus starts on the current tab')

    await page.keyboard.press('ArrowDown')
    await rows.nth(0).getByRole('button', { name: /드래그해서 순서 변경/ }).press('ArrowDown')
    assert.deepEqual(await page.evaluate('window.reorders'), [[0, 1]], 'the row handle reorders tabs from the keyboard')

    await page.keyboard.press('Escape')
    assert.equal(await overview.count(), 0)
    assert.equal(await button.evaluate(element => element.ownerDocument.activeElement === element), true, 'Esc returns focus to the button')

    await button.click()
    await page.keyboard.press('7')
    assert.equal(await overview.count(), 0, 'choosing a number closes the overview')
    await button.click()
    await overview.locator('[data-tab-overview-item="11"] [data-tab-overview-select]').click()
    assert.deepEqual(await page.evaluate('window.activations'), ['7', '11'])
    await button.click()
    await close.click()
    assert.equal(await overview.count(), 0, 'the toggle closes the overview')
    assert.deepEqual(errors, [])
    await page.close()
  }
})

test('agent tab overview shows question start, answer end, and live bubble state for opened and saved tabs', { timeout: 40_000 }, async t => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {DockWorkspace} from '${root}/src/components/DockWorkspace.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');window.sockets={};
const message=(role,text)=>({type:'update',update:{sessionUpdate:role+'_message_chunk',content:{type:'text',text}}});
class Socket {
 static OPEN=1;static CLOSED=3;readyState=0;
 constructor(url){this.tab=new URL(url).searchParams.get('tab');window.sockets[this.tab]=this;setTimeout(()=>{this.readyState=1;this.onopen?.()},10)}
 emit(event){this.onmessage?.({data:JSON.stringify(event)})}
 meta(busy){this.emit({type:'meta',meta:{sessionId:this.tab+'-session',startedAt:new Date().toISOString(),turns:1,busy,queued:[],usage:null,canLoad:true,canList:true}})}
 finish(){const events=[message('user','Please review the first module and list every risky change'),{type:'turn_start'},message('agent','I checked it and the final verdict is all clear now'),{type:'turn_end',stopReason:'end_turn'}];this.emit({type:'history',page:{generation:'live',sessionId:this.tab+'-session',start:0,end:events.length,total:events.length,usersBefore:0,mode:'replace',events,controls:[]}});this.meta(false)}
 send(){}
 close(){this.readyState=3;this.onclose?.()}
}
window.WebSocket=Socket;
function Fixture(){
 const [layout,setLayout]=React.useState({version:1,groups:[{id:'agent',kind:'agent'}],tabs:{'agent:first':'agent','agent:second':'agent'},active:{agent:'first'},tree:{id:'agent'}});
 const panel=<AgentPanel cacheAccount="alice" project="test" workspacePath="/workspace" tree={[]} focusedFilePath={null} onOpenFile={()=>{}} onClose={()=>{}} />;
 return <div style={{height:'100vh',position:'relative',display:'flex'}}>{location.search.includes('dock')?<DockWorkspace value={layout} onChange={setLayout} foreground="agent" apiRef={null} onEditorDrop={()=>'main'}>{panel}</DockWorkspace>:panel}</div>;
}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const code = await bundle(source)
  const css = await styles(source, ['src/components/AgentPanel.tsx', 'src/components/tab-overview.tsx', 'src/components/DockWorkspace.tsx'])
  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  for (const [width, query] of [[900, ''], [1000, '?dock'], [390, '?dock']] as const) await t.test(`${width}px ${query ? 'docked' : 'embedded'}`, async () => {
  const page = await browser.newPage({ viewport: { width, height: 700 }, hasTouch: width < 500 })
  page.setDefaultTimeout(6000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const tabs = ['first', 'second'].map(id => ({ id, label: id, renamed: true, runtime: 'codex', cwd: '/workspace', sessionIds: { [JSON.stringify(['codex', '/workspace'])]: `${id}-session` } }))
  let tabState = { tabs, activeId: 'first' }
  let previewServed!: () => void
  const secondPreview = new Promise<void>(resolve => { previewServed = resolve })
  await page.route('http://mew-tab-overview.test/**', async route => {
    const url = new URL(route.request().url())
    if (url.pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: code })
    if (url.pathname === '/api/user-ui/agent-tabs') {
      if (route.request().method() === 'PUT') tabState = route.request().postDataJSON()
      return route.fulfill({ json: { state: tabState, claims: [] } })
    }
    if (url.pathname === '/api/user-ui/agent-tabs/history') {
      const tab = url.searchParams.get('tab')!
      if (tab === 'second') setTimeout(previewServed, 50)
      return route.fulfill({ json: { preview: tab !== 'second' ? null : { sessionId: 'second-session', start: 0, events: [
        { type: 'update', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Saved question about deployment' } } },
        { type: 'turn_start' },
        { type: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Saved answer that ended when the user stopped it' } } },
        { type: 'turn_end', stopReason: 'cancelled' },
      ] } } })
    }
    if (url.pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
    if (url.pathname === '/api/projects') return route.fulfill({ json: [] })
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [] } })
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><meta charset="utf-8"><style>${css}html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/app.js"></script></html>` })
  })
  await page.goto(`http://mew-tab-overview.test/${query}`)
  await page.waitForFunction('!!window.sockets.first && window.sockets.first.readyState===1')
  await page.evaluate('window.sockets.first.finish()')
  await page.getByText('I checked it and the final verdict is all clear now').waitFor()
  await secondPreview

  await page.locator('[data-agent-tab-bar]:visible [data-tab-overview-button]').click()
  const overview = page.locator('[data-tab-overview]')
  const tabBar = (await page.locator('[data-agent-tab-bar]:visible').boundingBox())!, cover = (await overview.boundingBox())!
  assert.ok(cover.y <= tabBar.y && cover.height > tabBar.height * 4, 'the overview covers the agent tab bar and conversation')
  for (const y of [tabBar.y + tabBar.height / 2, cover.y + cover.height * 0.8]) {
    assert.equal(await overview.evaluate((element, [x, y]) => !!element.ownerDocument.elementFromPoint(x, y)?.closest('[data-tab-overview]'), [cover.x + cover.width / 2, y]), true,
      'the cover stays above the tab bar and the portaled conversation body')
  }
  const first = overview.locator('[data-tab-overview-item="first"]')
  const second = overview.locator('[data-tab-overview-item="second"]')
  assert.equal(await first.locator('[data-tab-overview-question]').innerText(), 'Please review the first module and…')
  assert.equal(await first.locator('[data-tab-overview-answer]').innerText(), '…final verdict is all clear now')
  assert.equal(await first.locator('[data-tab-overview-state]').getAttribute('data-tab-overview-state'), 'done')
  assert.equal(await second.locator('[data-tab-overview-question]').innerText(), 'Saved question about deployment')
  assert.equal(await second.locator('[data-tab-overview-answer]').innerText(), '…ended when the user stopped it')
  assert.equal(await second.locator('[data-tab-overview-state]').getAttribute('data-tab-overview-state'), 'cancelled', 'unopened tabs use their saved preview')
  assert.deepEqual(await page.evaluate('Object.keys(window.sockets)'), ['first'], 'the overview does not open agent connections')

  await page.evaluate(`window.sockets.first.emit({type:'update',update:{sessionUpdate:'user_message_chunk',content:{type:'text',text:'Waiting for the next reply'}}})`)
  await page.getByText('Waiting for the next reply').waitFor()
  await page.evaluate('window.sockets.first.meta(true)')
  await first.locator('[data-tab-overview-state="running"]').waitFor()
  assert.equal(await first.locator('[data-tab-overview-question]').innerText(), 'Waiting for the next reply')
  assert.equal(await first.locator('[data-tab-overview-answer]').innerText(), '작업 중', 'a pending reply shows the status label beside the dot')
  await page.evaluate(`window.sockets.first.emit({type:'permission',id:'approve',toolCall:{title:'Edit'},options:[{optionId:'allow',name:'Allow',kind:'allow_once'}]})`)
  await first.locator('[data-tab-overview-state="awaitingApproval"]').waitFor()
  assert.equal(await first.locator('[data-tab-overview-state]').evaluate(element => element.className.includes('bg-orange-500')), true, 'the dot reuses the answer bubble color')
  assert.equal(await first.locator('[data-tab-overview-answer]').innerText(), '승인 대기', 'awaiting approval without an answer shows its status label')

  await second.locator('[data-tab-overview-select]').click()
  assert.equal(await overview.count(), 0)
  await page.waitForFunction('!!window.sockets.second')
  await page.locator('[data-agent-tab-bar]:visible [role="tab"][aria-selected="true"]').filter({ hasText: 'second' }).waitFor()
  assert.deepEqual(errors, [])
  await page.close()
  })
})
