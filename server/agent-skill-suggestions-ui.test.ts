import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { build } from 'rolldown'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('an open session lists known skills at once, then skills added outside the manager', { timeout: 60_000 }, async t => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');
window.WebSocket=class{static OPEN=1;readyState=1;
 constructor(){setTimeout(()=>{this.onopen?.();
  this.emit({type:'replay',restored:true,events:[]});
  this.emit({type:'meta',meta:{sessionId:'skills-test',startedAt:new Date().toISOString(),turns:0,busy:false,queued:[],usage:null,canLoad:false,canList:false}})},0)}
 emit(value){this.onmessage?.({data:JSON.stringify(value)})} send(){} close(){}};
createRoot(document.getElementById('root')).render(<I18nProvider><div style={{height:'100vh',display:'flex'}}>
 <AgentPanel project="test" workspacePath="/workspace" tree={[]} focusedFilePath={null} onOpenFile={()=>{}} onClose={()=>{}} />
</div></I18nProvider>);`
  const bundle = await build({ input: 'virtual:skills.tsx', write: false, platform: 'browser', onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning) }, output: { format: 'iife', codeSplitting: false }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'fixture',
    async resolveId(id, importer) {
      if (id === 'virtual:skills.tsx') return id
      if (id === '@mew/tmux-term') return 'virtual:terminal'
      if (id.endsWith('.css')) return 'virtual:style'
      if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
    },
    async load(id) {
      if (id === 'virtual:skills.tsx') return source
      if (id === 'virtual:terminal') return 'export const isHiddenTmuxSession=()=>false;export function TmuxTerminal(){return null}'
      if (id === 'virtual:style') return ''
      if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
    },
  }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1100, height: 700 } })
  page.setDefaultTimeout(5000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))

  const skill = (name: string) => ({ name, description: `${name} description`, path: `/${name}/SKILL.md` })
  let skills = [skill('commit')], requests = 0
  let held: Promise<void> | undefined
  await page.route('http://mew-skills.test/**', async route => {
    const { pathname } = new URL(route.request().url())
    if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
    if (pathname === '/api/skills') {
      requests++
      await held
      return route.fulfill({ json: { skills } })
    }
    if (pathname === '/api/user-ui/agent-tabs') return route.fulfill({ json: { state: { tabs: [{ id: 'skills', label: 'Codex', runtime: 'codex', cwd: '/workspace' }], activeId: 'skills' }, claims: [] } })
    if (pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
    if (pathname === '/api/projects') return route.fulfill({ json: [] })
    if (pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [] } })
    return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><meta charset="utf-8"><div id="root"></div><script src="/app.js"></script></html>' })
  })
  const loaded = page.waitForResponse('**/api/skills?**')
  await page.goto('http://mew-skills.test/')
  await loaded
  const input = page.locator('[data-agent-session] [contenteditable="true"]').last()
  await input.waitFor()

  const before = requests
  let release!: () => void
  held = new Promise(resolve => { release = resolve })
  skills = [skill('commit'), skill('korean-writing')]
  await input.click()
  await page.keyboard.type('/')
  const added = page.getByRole('button', { name: /^korean-writing/ })
  await page.getByRole('button', { name: /^commit/ }).waitFor()
  assert.equal(await added.count(), 0, 'known skills are shown while the reread is pending')
  release()
  await added.waitFor()
  await page.keyboard.type('writ')
  assert.equal(requests, before + 1, 'typing a query does not reread the list')
  await page.keyboard.press('Enter')
  assert.equal((await input.innerText()).trim(), '/korean-writing')
  assert.deepEqual(errors, [])
})
