import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { compile } from '@tailwindcss/node'
import { build } from 'rolldown'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('an approval explains the command, shows it, and asks before the buttons', { timeout: 60_000 }, async () => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {DockWorkspace} from '${root}/src/components/DockWorkspace.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');
const text=(role,text)=>({type:'update',update:{sessionUpdate:role+'_message_chunk',content:{type:'text',text}}});
window.sent=[];const options=[{optionId:'no',name:'Deny',kind:'reject_once'},{optionId:'yes',name:'Allow Once',kind:'allow_once'}];
window.WebSocket=class{static OPEN=1;readyState=1;
 constructor(){setTimeout(()=>{this.onopen?.();
  this.emit({type:'replay',restored:true,events:[text('user','Question'),{type:'turn_start'},
   {type:'permission',id:'explained',options,toolCall:{title:'rm -rf dist',kind:'execute',rawInput:{command:'rm -rf dist',description:'빌드 결과물 폴더 삭제'}}},
   {type:'permission',id:'bare',options:[],toolCall:{kind:'execute',rawInput:{command:'npm install'}}},
   {type:'permission',id:'edit',options:[],toolCall:{title:'Edit notes.md',kind:'edit'}}]});
  this.emit({type:'meta',meta:{sessionId:'one-session',startedAt:new Date().toISOString(),turns:1,busy:true,queued:[],usage:{used:258500,size:1000000},canLoad:true,canList:true}})},0)}
 emit(value){this.onmessage?.({data:JSON.stringify(value)})} send(data){window.sent.push(JSON.parse(data))} close(){}};
function Fixture(){const [layout,setLayout]=React.useState({version:1,groups:[{id:'agent',kind:'agent'}],tabs:{},active:{},tree:{id:'agent'}});
 return <div style={{height:'100%',position:'relative',display:'flex'}}><DockWorkspace value={layout} onChange={setLayout} foreground="agent" apiRef={null} onEditorDrop={()=>'main'}><AgentPanel agentOpen project="test" workspacePath="/workspace" tree={[]} focusedFilePath={null} onOpenFile={()=>{}} onOpenGuidanceFile={()=>{}} onClose={()=>{}} /></DockWorkspace></div>}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const bundle = await build({ input: 'virtual:permission.tsx', write: false, platform: 'browser', onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning) }, output: { format: 'iife', codeSplitting: false }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'fixture',
    async resolveId(id, importer) {
      if (id === 'virtual:permission.tsx') return id
      if (id === '@mew/tmux-term') return 'virtual:terminal'
      if (id.endsWith('.css')) return 'virtual:style'
      if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
    },
    async load(id) {
      if (id === 'virtual:permission.tsx') return source
      if (id === 'virtual:terminal') return 'export const isHiddenTmuxSession=()=>false;export function TmuxTerminal(){return null}'
      if (id === 'virtual:style') return ''
      if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
    },
  }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const content = (await Promise.all(['AgentPanel', 'agent-permission-prompt', 'agent-session-grid', 'MentionTextarea', 'DockWorkspace'].map(name => fs.readFile(`${root}/src/components/${name}.tsx`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,+-]+/g))])
  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 700 } })
      page.setDefaultTimeout(5000)
      await page.route('http://mew-permission.test/**', route => {
        const { pathname } = new URL(route.request().url())
        if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (pathname === '/api/user-ui/agent-tabs') return route.fulfill({ json: { state: { activeId: 'one', tabs: [{ id: 'one', label: 'Codex', runtime: 'codex', cwd: '/workspace', sessionIds: { [JSON.stringify(['codex', '/workspace'])]: 'one-session' } }] }, claims: [] } })
        if (pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
        if (pathname === '/api/projects') return route.fulfill({ json: [] })
        if (pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [], items: [], job: { running: false, items: [] }, count: 0 } })
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="dark"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/app.js"></script></html>` })
      })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto('http://mew-permission.test/')
      await page.locator('[data-agent-session-open]').dblclick()
      const chat = page.locator('[data-agent-session-host="chat"]')
      const allow = chat.getByRole('button', { name: 'Allow Once', exact: true })
      await allow.waitFor()
      const explained = allow.locator('xpath=../..')
      assert.deepEqual((await explained.innerText()).split('\n').filter(Boolean), ['빌드 결과물 폴더 삭제', 'rm -rf dist', '이 명령어를 실행할까요?', 'Deny', 'Allow Once'])
      await chat.getByText('npm install', { exact: true }).waitFor()
      assert.equal(await chat.getByText('에이전트가 명령어 설명을 보내지 않았습니다. 내용을 직접 확인해 주세요.', { exact: true }).count(), 1, 'only the unexplained command says so')
      await chat.getByText('이 파일 변경을 허용할까요?', { exact: true }).waitFor()
      if (process.env.MEW_TEST_SCREENSHOTS) await page.screenshot({ path: `${process.env.MEW_TEST_SCREENSHOTS}/permission-${width}.png` })
      await allow.click()
      assert.deepEqual(await page.evaluate('window.sent.filter(message=>message.type==="permission")'), [{ type: 'permission', id: 'explained', optionId: 'yes' }])
      await page.close()
    }
  } finally { await browser.close() }
})
