import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('agent controls update immediately through delayed responses, rapid arrows and failures on desktop and mobile', { timeout: 30_000 }, async () => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');window.messages=[];
const models=window.fixtureModels={currentModelId:'astra[high]',availableModels:[
 {modelId:'astra[low]',name:'Astra (low)'},{modelId:'astra[high]',name:'Astra (high)'},
 {modelId:'other[low]',name:'Other (low)'},{modelId:'other[medium]',name:'Other (medium)'}
]};
class Socket {
 static OPEN=1;readyState=1;
 constructor(){window.socket=this;setTimeout(()=>{this.onopen?.();this.emit({type:'replay',events:[]});this.emit({type:'models',models});this.emit({type:'thinking',thinking:{configId:'reasoning_effort',currentValue:'high',options:[{id:'low',name:'Low'},{id:'high',name:'High'}]}});this.emit({type:'meta',meta:{sessionId:'first',startedAt:new Date().toISOString(),turns:0,busy:false,queued:[],usage:null,canLoad:false,canList:false}})},20)}
 emit(value){this.onmessage?.({data:JSON.stringify(value)})}
 send(raw){window.messages.push(JSON.parse(raw))}
 close(){}
}
window.WebSocket=Socket;
createRoot(document.getElementById('root')).render(<I18nProvider><AgentPanel project="test" workspacePath="/workspace" tree={[]} focusedFilePath={null} onOpenFile={()=>{}} onClose={()=>{}} /></I18nProvider>);`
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
  const content = (await Promise.all(['src/components/AgentPanel.tsx', 'src/components/agent-header-select.tsx', 'src/components/MentionTextarea.tsx', 'src/components/DockWorkspace.tsx'].map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 844 } })
      page.setDefaultTimeout(4000)
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.route('http://mew-models.test/**', route => {
        const pathname = new URL(route.request().url()).pathname
        if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (pathname === '/api/user-ui/agent-tabs') return route.fulfill({ json: { state: { tabs: [{ id: 'first', label: 'Codex', runtime: 'codex', cwd: '/workspace' }], activeId: 'first' }, claims: [] } })
        if (pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
        if (pathname === '/api/projects') return route.fulfill({ json: [] })
        if (pathname === '/api/git/worktree-pool') return route.fulfill({ json: { supported: false, slots: [], primaryDirtyFiles: [] } })
        if (pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [] } })
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="${width === 1100 ? 'dark' : ''}" lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/app.js"></script></html>` })
      })
      await page.goto('http://mew-models.test/')
      const model = page.getByTitle('모델', { exact: true })
      const effort = page.getByTitle('사고', { exact: true })
      await model.filter({ hasText: 'Astra' }).waitFor()
      assert.equal((await model.innerText()).trim(), 'Astra')
      assert.equal((await effort.innerText()).trim(), 'H')
      await page.evaluate(`window.socket.emit({type:'modes',modes:{currentModeId:'default',availableModes:[{id:'default',name:'Default'},{id:'bypassPermissions',name:'Bypass'}]}})`)
      const permission = page.getByTitle('권한', { exact: true })
      await permission.filter({ hasText: '승인 필요' }).waitFor()
      const draft = page.locator('[contenteditable="true"][aria-placeholder="텍스트 입력"]')
      await draft.fill('설정에서 입력으로 돌아오기')
      for (const control of [permission, effort, model]) {
        await control.focus()
        await control.press('Enter')
        assert.equal(await draft.evaluate(el => el === el.ownerDocument.activeElement), true, 'Enter returns from each setting to the composer')
        assert.equal(await control.getAttribute('aria-expanded'), 'false')
        assert.deepEqual(await page.evaluate('window.messages.filter(message => message.type === "prompt")'), [], 'Enter must not send the draft')
      }
      await model.click()
      const search = page.getByRole('combobox', { name: '검색', exact: true })
      await search.fill('Astra')
      for (const ctrlKey of [false, true]) {
        await search.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: true, ctrlKey, bubbles: true })
        assert.equal(await model.getAttribute('aria-expanded'), 'true', 'IME Enter keeps the menu open')
        assert.deepEqual(await page.evaluate('window.messages.filter(message => message.type === "prompt")'), [], 'IME Enter must not send')
      }
      await search.press('Enter')
      assert.equal(await model.getAttribute('aria-expanded'), 'false')
      assert.equal(await draft.evaluate(el => el === el.ownerDocument.activeElement), true, 'confirming a searched option returns to the composer')
      // No control responses are emitted until the assertions explicitly release them.
      await model.focus()
      await model.press('ArrowDown')
      assert.equal((await model.innerText()).trim(), 'Other', 'model updates before an ACP response')
      assert.equal((await effort.innerText()).trim(), 'M', 'new model uses a supported effort immediately')
      await model.press('ArrowUp')
      assert.equal((await model.innerText()).trim(), 'Astra', 'second arrow uses the local selection')
      assert.equal((await effort.innerText()).trim(), 'L')
      assert.deepEqual(await page.evaluate('window.messages.filter(message => message.type === \"set_model\").map(message => message.modelId)'), ['other[medium]', 'astra[low]'], 'requests carry exact variants even before the previous model is confirmed')
      await page.evaluate(`window.socket.emit({type:'models',models:{...window.fixtureModels,currentModelId:'other[medium]'}});window.socket.emit({type:'thinking',thinking:{configId:'reasoning_effort',currentValue:'medium',options:[{id:'low',name:'Low'},{id:'medium',name:'Medium'}]}})`)
      assert.equal((await model.innerText()).trim(), 'Astra', 'older model response does not replace the latest choice')
      assert.equal((await effort.innerText()).trim(), 'L')
      await page.evaluate(`window.socket.emit({type:'models',models:{...window.fixtureModels,currentModelId:'astra[low]'}});window.socket.emit({type:'thinking',thinking:{configId:'reasoning_effort',currentValue:'low',options:[{id:'low',name:'Low'},{id:'high',name:'High'}]}})`)
      await effort.focus(); await effort.press('ArrowDown')
      assert.equal((await effort.innerText()).trim(), 'H', 'effort updates before an ACP response')
      await permission.focus(); await permission.press('ArrowDown')
      assert.equal((await permission.innerText()).trim(), '권한 무시', 'permission updates before an ACP response')
      await draft.fill('선택 직후 전송')
      await draft.press('Control+Enter')
      const sent = await page.evaluate<any>('window.messages.find(message => message.type === "prompt")')
      assert.equal(sent.settings.modelId, 'astra[high]', 'prompt carries the selected exact model without waiting')
      assert.equal(sent.settings.thinkingId, 'high')
      assert.equal(sent.settings.modeId, 'bypassPermissions')
      await page.evaluate(`window.socket.emit({type:'error',message:'fixture settings rejected'})`)
      await effort.filter({ hasText: 'L' }).waitFor()
      assert.equal((await effort.innerText()).trim(), 'L', 'failure returns to the confirmed effort')
      assert.equal((await permission.innerText()).trim(), '승인 필요', 'failure returns to the confirmed mode')
      // A server change after acknowledgement is authoritative again.
      await page.evaluate(`window.socket.emit({type:'modes',modes:{currentModeId:'bypassPermissions',availableModes:[{id:'default',name:'Default'},{id:'bypassPermissions',name:'Bypass'}]}})`)
      assert.equal((await permission.innerText()).trim(), '권한 무시')
      await page.evaluate(`window.socket.emit({type:'thinking',thinking:{configId:'reasoning_effort',currentValue:'low',fastMode:'off',fastConfig:{configId:'fast-mode',values:['off','on']},options:[{id:'low',name:'Low'},{id:'high',name:'High'}]}})`)
      const fast = page.getByRole('button', { name: '패스트 모드' })
      await fast.waitFor()
      for (const [index, control] of [model, effort, permission].entries()) {
        const text = `설정에서 전송 ${index}`
        await draft.fill(text)
        await draft.press('Tab')
        // Add and runtime precede model. Quota follows model and Fast mode follows effort.
        for (let step = 0; step < 2 + index * 2; step++) {
          if (step === 5) assert.equal(await fast.evaluate(el => el === el.ownerDocument.activeElement), true)
          await page.keyboard.press('Tab')
        }
        assert.equal(await control.evaluate(el => el === el.ownerDocument.activeElement), true, 'Tab reaches each setting')
        await control.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', ctrlKey: true, repeat: true, bubbles: true })
        assert.equal(await control.evaluate(el => el === el.ownerDocument.activeElement), true, 'key repeat does not submit or move focus')
        await control.press('Control+Enter')
        assert.equal(await draft.evaluate(el => el === el.ownerDocument.activeElement), true, 'sending returns focus to the composer')
        const prompts = await page.evaluate<any[]>('window.messages.filter(message => message.type === "prompt")')
        assert.equal(prompts.length, index + 2, 'each shortcut sends exactly once')
        assert.equal(prompts.at(-1).text, text)
        assert.equal(prompts.at(-1).settings.modeId, 'bypassPermissions')
        await control.focus()
        await control.press('Control+Enter')
        assert.equal(await page.evaluate('window.messages.filter(message => message.type === "prompt").length'), index + 2, 'empty input is not sent')
      }
      await draft.fill('검색 목록에서 전송')
      await model.click()
      await search.fill('Other')
      await search.press('Meta+Enter')
      assert.equal(await model.getAttribute('aria-expanded'), 'false')
      assert.equal(await draft.evaluate(el => el === el.ownerDocument.activeElement), true)
      const menuPrompt = await page.evaluate<any>('window.messages.filter(message => message.type === "prompt").at(-1)')
      assert.equal(menuPrompt.text, '검색 목록에서 전송')
      assert.equal(menuPrompt.settings.modelId, 'astra[low]', 'submit uses the selected model rather than an unconfirmed search result')
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await browser.close() }
})
