import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

for (const runtime of ['codex', 'antigravity', 'claude']) test(`${runtime} panel restores controls before a prompt, including failed history restoration, on desktop and mobile`, { timeout: 40_000 }, async () => {
  const effortConfig = runtime === 'codex' ? 'reasoning_effort' : runtime === 'claude' ? 'effort' : 'mew:model-effort'
  const fastConfig = runtime === 'codex' ? { configId: 'fast-mode', values: ['off', 'fast', 'ultrafast'] }
    : runtime === 'claude' ? { configId: 'fast', values: ['off', 'on'] } : undefined
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');window.messages=[];
const models={currentModelId:'astra[high]',availableModels:[
 {modelId:'astra[low]',name:'Astra (low)'},{modelId:'astra[high]',name:'Astra (high)'},
 {modelId:'other[low]',name:'Other (low)'},{modelId:'other[medium]',name:'Other (medium)'}
]};
const thinking={fastConfig:${JSON.stringify(fastConfig)},fastMode:${fastConfig ? "'off'" : 'undefined'},configId:'${effortConfig}',currentValue:'high',options:[{id:'low',name:'Low'},{id:'high',name:'High'}]};
const modes={currentModeId:'default',availableModes:[{id:'default',name:'Default'},{id:'bypassPermissions',name:'Bypass'}]};
const controls=[{type:'models',models},{type:'thinking',thinking},{type:'modes',modes}];
const initial=new URLSearchParams(location.search).get('initial');
class Socket {
 static OPEN=1;readyState=1;
 constructor(){window.socket=this;setTimeout(()=>{
  this.onopen?.();
  if(initial==='paged'||initial==='failed-restore')this.emit({type:'history',page:{generation:'current',sessionId:'first',start:0,end:0,total:0,usersBefore:0,mode:'replace',events:[],controls},...(initial==='failed-restore'?{restoreFailure:{sessionId:'missing',message:'Saved conversation unavailable'}}:{})});
  else if(initial==='replay')this.emit({type:'replay',events:controls});
  else{this.emit({type:'replay',events:[]});for(const control of controls)this.emit(control)}
  this.emit({type:'meta',meta:{sessionId:'first',startedAt:new Date().toISOString(),turns:0,busy:false,queued:[],usage:null,canLoad:false,canList:false}})
 },20)}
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
  const content = (await Promise.all(['src/components/AgentPanel.tsx', 'src/components/AgentQuotaBattery.tsx', 'src/components/agent-header-select.tsx', 'src/components/agent-composer-add-menu.tsx', 'src/components/MentionTextarea.tsx', 'src/components/DockWorkspace.tsx'].map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  try {
    const scenarios = ['live', 'paged', 'replay', 'failed-restore', 'defaults']
    if (runtime === 'codex') scenarios.unshift('speed')
    for (const width of [1100, 390]) for (const initial of scenarios) {
      const page = await browser.newPage({ viewport: { width, height: 844 } })
      page.setDefaultTimeout(4000)
      const errors: string[] = []
      const defaultWrites: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      page.on('request', request => { if (request.method() === 'PUT' && request.url().includes('/agent-defaults/')) defaultWrites.push(request.url()) })
      await page.route('http://mew-models.test/**', route => {
        const pathname = new URL(route.request().url()).pathname
        if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (pathname === '/api/user-ui/agent-tabs') return route.fulfill({ json: { state: { tabs: [{ id: 'first', label: runtime, runtime, cwd: '/workspace', ...(initial === 'failed-restore' ? { sessionIds: { [JSON.stringify([runtime, '/workspace'])]: 'missing' } } : {}) }], activeId: 'first' }, claims: [] } })
        if (pathname === `/api/agent-defaults/${runtime}` && initial === 'defaults') return route.fulfill({ json: { settings: { modelId: 'astra[high]', modeId: 'default', execution: { build: false, deploy: true } } } })
        if (pathname === '/api/agent-runtimes/codex/account') return route.fulfill({ json: { account: { runtime, quota: [{ remainingPercent: 68, windowMinutes: 300, resetsAt: null }] } } })
        if (pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
        if (pathname === '/api/projects') return route.fulfill({ json: [] })
        if (pathname === '/api/git/worktree-pool') return route.fulfill({ json: { supported: false, slots: [], primaryDirtyFiles: [] } })
        if (pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [] } })
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="${width === 1100 ? 'dark' : ''}" lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/app.js"></script></html>` })
      })
      await page.goto(`http://mew-models.test/?initial=${initial}`)
      const fast = page.getByRole('button', { name: '패스트 모드' })
      if (runtime === 'claude') {
        await fast.waitFor()
        for (const value of ['on', 'off']) {
          await fast.click()
          assert.equal(await fast.getAttribute('aria-pressed'), String(value === 'on'))
          assert.deepEqual(await page.evaluate('window.messages.at(-1)'), { type: 'set_thinking', configId: 'fast', value })
        }
        assert.deepEqual(errors, [])
        await page.close()
        continue
      }
      const model = page.getByTitle('모델', { exact: true })
      const effort = page.getByTitle('사고', { exact: true })
      await model.filter({ hasText: 'Astra' }).waitFor().catch(error => {
        throw new Error(`${runtime} ${width}px ${initial}: model list did not load before a prompt`, { cause: error })
      })
      assert.equal((await model.innerText()).trim(), 'Astra')
      assert.equal((await effort.innerText()).trim(), 'H')
      assert.equal(await fast.count(), runtime === 'codex' ? 1 : 0)
      if (runtime === 'codex' && initial === 'live') {
        assert.equal(await fast.locator('svg').getAttribute('fill'), 'none')
        for (const value of ['fast', 'ultrafast', 'off', 'fast', 'ultrafast']) {
          await fast.click()
          assert.equal(await fast.getAttribute('aria-pressed'), String(value !== 'off'))
          assert.equal(await fast.locator('svg').getAttribute('fill'), value === 'off' ? 'none' : 'currentColor')
          const filter = await fast.locator('svg').evaluate(svg => svg.ownerDocument.defaultView!.getComputedStyle(svg).filter)
          assert.equal(filter.includes('drop-shadow'), value === 'ultrafast')
          assert.deepEqual(await page.evaluate('window.messages.at(-1)'), { type: 'set_thinking', configId: 'fast-mode', value })
        }
      }
      if (initial === 'speed') {
        await page.evaluate(`
          ['off','fast','ultrafast','ultrafast'].flatMap((fastMode,i)=>[
            {type:'update',settings:{runtime:'codex',model:'Astra',thinking:'High',permission:'Auto',fastMode},
             update:{sessionUpdate:'user_message_chunk',messageId:'speed-'+i,content:{type:'text',text:'Speed '+i}}},
            {type:'turn_end',stopReason:'end_turn',durationMs:10}
          ]).forEach(event=>window.socket.emit(event))`)
        const icons = page.locator('[data-agent-settings-runtime] [data-agent-fast-mode] svg')
        await icons.nth(2).waitFor()
        assert.deepEqual(await icons.evaluateAll(nodes => nodes.map(svg => [
          svg.getAttribute('fill'), svg.classList.contains('text-accent'),
          svg.ownerDocument.defaultView!.getComputedStyle(svg).filter.includes('drop-shadow'),
        ])), [['none', false, false], ['currentColor', true, false], ['currentColor', true, true]])
        assert.deepEqual(errors, [])
        await page.close()
        continue
      }
      const permission = page.getByTitle('권한', { exact: true })
      await permission.filter({ hasText: '승인 필요' }).waitFor()
      assert.equal(await page.evaluate('window.messages.some(message => message.type === "prompt")'), false, `${initial}: controls load without sending a prompt`)
      if (initial === 'live' && runtime === 'codex') {
        const battery = page.getByRole('button', { name: '구독 한도 5시간 · 68% 남음' })
        await battery.waitFor()
        assert.equal(await page.locator('[data-composer-quota-pill]').count(), 1)
        await page.locator('.composer-runtime-select [data-quota-glyph][aria-valuenow="68"]').waitFor()
        const composer = page.locator('[data-agent-composer]')
        const actions = composer.locator('[data-agent-composer-actions]')
        for (const control of [actions.getByTitle(/^에이전트:/), model, effort, permission,
          actions.getByRole('button', { name: '추가', exact: true }),
          actions.getByRole('button', { name: '예약 메시지', exact: true }),
          composer.locator('.cm-editor')]) {
          const fills = await control.evaluate(element => {
            const colors = []
            for (let node: typeof element | null = element; node && !node.hasAttribute('data-agent-input'); node = node.parentElement) {
              colors.push(node.ownerDocument.defaultView!.getComputedStyle(node).backgroundColor)
            }
            return colors
          })
          assert.ok(fills.every(color => color === 'rgba(0, 0, 0, 0)'), `Unexpected composer background: ${fills}`)
        }
        await page.evaluate("window.socket.emit({type:'update',update:{sessionUpdate:'usage_update',used:15600,size:1000000}})")
        const context = page.locator('[data-tip="컨텍스트 15,600 / 1,000,000"]')
        await context.waitFor()
        const toolbar = page.locator('[data-agent-toolbar]')
        const clear = toolbar.getByRole('button', { name: '대화 비우기', exact: true })
        const info = toolbar.getByRole('button', { name: 'Skills 관리', exact: true })
        const send = actions.getByRole('button', { name: '전송', exact: true })
        const add = actions.getByRole('button', { name: '추가', exact: true })
        for (const [panelWidth, expected] of [
          ['', { gap: 4, font: 12, send: 32, sendIcon: 17, addIcon: 18, quota: 40, modelMin: 32, toolbarBtn: 24, toolbarIcon: 14, toolbarFont: 11, toolbarGap: 4 }],
          ['330px', { gap: 2, font: 11, send: 26, sendIcon: 14, addIcon: 15, quota: 30, modelMin: 28, toolbarBtn: 22, toolbarIcon: 12, toolbarFont: 10, toolbarGap: 2 }],
          ['280px', { gap: 2, font: 11, send: 26, sendIcon: 14, addIcon: 15, quota: 30, modelMin: 28, toolbarBtn: 22, toolbarIcon: 12, toolbarFont: 10, toolbarGap: 2 }],
          ['230px', { gap: 1, font: 10, send: 22, sendIcon: 12, addIcon: 13, quota: 24, modelMin: 24, toolbarBtn: 18, toolbarIcon: 11, toolbarFont: 9, toolbarGap: 1 }],
        ] as const) {
          await composer.evaluate((el, size) => { el.style.width = size }, panelWidth)
          await toolbar.evaluate((el, size) => { el.style.width = size }, panelWidth)
          const runtimeBox = (await actions.getByTitle(/^에이전트:/).boundingBox())!
          const modelBox = (await model.boundingBox())!
          assert.equal(modelBox.x - runtimeBox.x - runtimeBox.width, Math.min(2, expected.gap))
          const modelMetrics = await model.evaluate(el => {
            const view = el.ownerDocument.defaultView!
            const style = view.getComputedStyle(el)
            const span = el.querySelector('span')!
            const range = el.ownerDocument.createRange()
            range.selectNodeContents(span)
            const textWidth = range.getBoundingClientRect().width
            const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
            return { width: el.getBoundingClientRect().width, contentWidth: textWidth + padding }
          })
          assert.ok(modelMetrics.width <= modelMetrics.contentWidth + 2, `model selector should not exceed its label (${modelMetrics.width} vs ${modelMetrics.contentWidth}) at ${panelWidth || width}`)
          assert.ok(modelMetrics.width >= expected.modelMin - 0.5, `model selector should keep its minimum width (${modelMetrics.width} < ${expected.modelMin}) at ${panelWidth || width}`)
          if (panelWidth === '' || panelWidth === '330px') {
            assert.ok(Math.abs(modelMetrics.width - modelMetrics.contentWidth) < 2, `model selector should hug its label (${modelMetrics.width} vs ${modelMetrics.contentWidth}) at ${panelWidth || width}`)
          }
          const quotaBox = (await battery.boundingBox())!
          const effortBox = (await effort.boundingBox())!
          const sendBox = (await send.boundingBox())!
          const toolbarBox = (await toolbar.boundingBox())!
          const contextBox = (await context.boundingBox())!
          assert.equal(await context.innerText(), '15.6K / 1M')
          const clearBox = (await clear.boundingBox())!
          const infoBox = (await info.boundingBox())!
          assert.ok(Math.abs(clearBox.width - expected.toolbarBtn) < 1)
          assert.equal(await clear.locator('svg').evaluate(el => Math.round(el.getBoundingClientRect().width)), expected.toolbarIcon)
          assert.equal(await context.evaluate(el => parseFloat(el.ownerDocument.defaultView!.getComputedStyle(el).fontSize)), expected.toolbarFont)
          assert.ok(Math.abs(infoBox.x - clearBox.x - clearBox.width - expected.toolbarGap) < 1)
          assert.ok(infoBox.x + infoBox.width <= toolbarBox.x + toolbarBox.width)
          assert.ok(contextBox.x + contextBox.width <= clearBox.x)
          assert.equal(contextBox.y + contextBox.height / 2, clearBox.y + clearBox.height / 2)
          assert.equal((await permission.boundingBox())!.y, modelBox.y)
          assert.ok(Math.abs(quotaBox.x - modelBox.x - modelBox.width - expected.gap) < 1)
          assert.equal(await model.evaluate(el => parseFloat(el.ownerDocument.defaultView!.getComputedStyle(el).fontSize)), expected.font)
          assert.ok(Math.abs(sendBox.width - expected.send) < 1)
          assert.ok(Math.abs(quotaBox.width - expected.quota) < 1)
          assert.equal(await send.locator('svg').evaluate(el => Math.round(el.getBoundingClientRect().width)), expected.sendIcon)
          assert.equal(await add.locator('svg').evaluate(el => Math.round(el.getBoundingClientRect().width)), expected.addIcon)
          assert.ok(effortBox.y >= quotaBox.y + quotaBox.height || effortBox.x >= quotaBox.x + quotaBox.width)
          assert.ok(effortBox.width > 20 && (await permission.boundingBox())!.width > 20)
          assert.equal(quotaBox.y + quotaBox.height / 2, modelBox.y + modelBox.height / 2)
          await battery.click()
          const popup = page.getByRole('dialog', { name: '전체 구독 한도' })
          await popup.getByText('68%', { exact: true }).waitFor()
          const box = (await popup.boundingBox())!
          assert.ok(box.y >= 0 && box.y + box.height <= quotaBox.y)
          assert.ok(box.x >= 0 && box.x + box.width <= width)
          await page.keyboard.press('Escape')
          await popup.waitFor({ state: 'hidden' })
        }
        await page.evaluate(`window.socket.emit({type:'models',models:{currentModelId:'long[high]',availableModels:[{modelId:'long[high]',name:'Claude Sonnet 4.5 Extended Thinking (high)'},{modelId:'astra[low]',name:'Astra (low)'},{modelId:'astra[high]',name:'Astra (high)'},{modelId:'other[low]',name:'Other (low)'},{modelId:'other[medium]',name:'Other (medium)'}]}})`)
        await model.filter({ hasText: 'Claude Sonnet 4.5 Extended Thinking' }).waitFor()
        await composer.evaluate(el => { el.style.width = '330px' })
        const longNarrow = await Promise.all([model, effort, permission].map(locator => locator.evaluate(el => {
          const span = el.querySelector('span')!
          return { width: el.getBoundingClientRect().width, truncated: span.scrollWidth > span.clientWidth + 1 }
        })))
        assert.equal(longNarrow[0].truncated, true, 'long model name truncates in a narrow composer')
        assert.equal(longNarrow[1].truncated, false, 'effort stays untruncated while model shrinks')
        assert.equal(longNarrow[2].truncated, false, 'permission stays untruncated while model shrinks')
        await composer.evaluate(el => { el.style.width = '230px' })
        assert.ok((await model.boundingBox())!.width >= 24, 'model selector keeps its minimum width at 230px')
        await page.evaluate(`window.socket.emit({type:'models',models:{currentModelId:'astra[high]',availableModels:[{modelId:'astra[low]',name:'Astra (low)'},{modelId:'astra[high]',name:'Astra (high)'},{modelId:'other[low]',name:'Other (low)'},{modelId:'other[medium]',name:'Other (medium)'}]}})`)
        await model.filter({ hasText: 'Astra' }).waitFor()
        await composer.evaluate(el => el.style.removeProperty('width'))
        await toolbar.evaluate(el => el.style.removeProperty('width'))
        await page.evaluate("window.socket.emit({type:'update',update:{sessionUpdate:'usage_update',used:0,size:128000}})")
        const zero = page.locator('[data-tip="컨텍스트 0 / 128,000"]')
        assert.equal(await zero.innerText(), '0 / 128K')
      }
      if (initial === 'defaults') {
        assert.equal(await page.getByRole('button', { name: '빌드' }).count(), 0)
        assert.equal(await page.getByRole('button', { name: '배포' }).count(), 0)
      }
      if (initial !== 'live') {
        for (const [control, title, options] of [
          [model, '모델', ['Astra', 'Other']],
          [effort, '사고', ['Low', 'High']],
          [permission, '권한', ['승인 필요', '권한 무시']],
        ] as const) {
          await control.click()
          await page.getByRole('listbox', { name: title, exact: true }).waitFor()
          assert.deepEqual(await page.getByRole('option').allTextContents(), options)
          await page.keyboard.press('Escape')
        }
        if (initial === 'failed-restore') {
          const state = await page.evaluate("JSON.parse(localStorage.getItem('mew:agent-tabs:'+JSON.stringify('/workspace')))") as { sessionIds?: Record<string, string> }[]
          assert.equal(state[0]?.sessionIds?.[JSON.stringify([runtime, '/workspace'])], 'missing', 'fallback controls do not replace the saved conversation pointer')
        }
        assert.deepEqual(errors, [])
        await page.close()
        continue
      }
      const draft = page.locator('[contenteditable="true"][aria-placeholder="텍스트 입력"]')
      await draft.fill('보관할 프롬프트')
      assert.equal(await page.getByRole('button', { name: '에이전트 기본값 저장', exact: true }).count(), 0, 'there is no save button')
      const [savedRequest] = await Promise.all([page.waitForRequest(request => request.method() === 'PUT' && request.url().includes('/agent-defaults/') && request.postDataJSON().modeId === 'default'), (async () => { for (const name of ['권한 무시', '승인 필요']) { await permission.click(); await page.getByRole('option', { name, exact: true }).click() } })()])
      assert.equal(defaultWrites.length, 2, 'changing a control saves the current runtime defaults')
      assert.deepEqual(savedRequest.postDataJSON(), { modelId: 'astra[high]', thinkingId: 'high', modeId: 'default' })
      await draft.fill('새 작업')
      await draft.press('Control+Enter')
      const sent = await page.evaluate<any>('window.messages.find(message => message.type === "prompt")')
      assert.equal(sent.settings.modelId, 'astra[high]')
      assert.equal(sent.settings.thinkingId, 'high')
      if (runtime === 'codex') assert.equal(sent.settings.fastMode, 'ultrafast')
      assert.equal(sent.settings.modeId, 'default')
      const queuedSettings = { model:'Other', thinking:'Medium', permission:'권한 무시',modelId:'other[medium]',thinkingId:'medium',thinkingConfigId:effortConfig,modeId:'bypassPermissions' }
      await page.evaluate(settings => {
        (globalThis as any).socket.emit({type:'meta',meta:{sessionId:'first',busy:true,queued:['대기 작업'],queuedKinds:['prompt'],queuedSettings:[settings]}})
      }, queuedSettings)
      for (const action of ['cancel', 'save']) {
        await page.locator('[data-queue-row="0"]').getByRole('button', { name:'편집', exact:true }).click()
        await model.filter({ hasText:'Other' }).waitFor()
        assert.equal((await effort.innerText()).trim(), 'M')
        assert.equal((await permission.innerText()).trim(), '권한 무시')
        await page.evaluate('window.messages=[]')
        if (runtime === 'codex') {
          await fast.click()
          assert.equal(await fast.getAttribute('aria-pressed'), 'false')
        }
        await model.click()
        await page.getByRole('option', { name:'Astra', exact:true }).click()
        await effort.click()
        await page.getByRole('option', { name:'Low', exact:true }).click()
        await permission.click()
        await page.getByRole('option', { name:'승인 필요', exact:true }).click()
        assert.equal(await page.evaluate('window.messages.some(message => message.type.startsWith("set_"))'), false, 'queue edits keep live composer controls independent')
        await page.getByRole('button', { name:action === 'cancel' ? '취소' : '저장', exact:true }).click()
        await model.filter({ hasText:'Astra' }).waitFor()
        assert.equal((await effort.innerText()).trim(), 'H', 'original effort is restored')
        if (runtime === 'codex') assert.equal(await fast.getAttribute('aria-pressed'), 'true')
        assert.equal((await permission.innerText()).trim(), '승인 필요')
        const edit = await page.evaluate<any>('window.messages.find(message => message.type === "edit_queued")')
        if (action === 'cancel') assert.equal(edit, undefined)
        else {
          assert.equal(edit.settings.modelId, 'astra[low]')
          assert.equal(edit.settings.thinkingId, 'low')
          if (runtime === 'codex') assert.equal(edit.settings.fastMode, 'off')
          assert.equal(edit.settings.modeId, 'default')
        }
      }
      await page.evaluate(`window.socket.emit({type:'meta',meta:{sessionId:'first',busy:false,queued:[]}})`)
      await model.click()
      await page.getByRole('listbox', { name: '모델', exact: true }).waitFor()
      assert.deepEqual(await page.getByRole('option').allTextContents(), ['Astra', 'Other'])
      assert.equal(await page.getByRole('option', { name: 'Astra', exact: true }).getAttribute('aria-selected'), 'true')
      const box = await page.getByRole('listbox').boundingBox()
      assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.y >= 0)
      await page.screenshot({ path: `/tmp/mew-${runtime}-models-${width}.png` })
      await page.getByPlaceholder('검색', { exact: true }).fill('Other')
      await page.getByPlaceholder('검색', { exact: true }).press('Enter')
      assert.deepEqual(await page.evaluate('window.messages.at(-1)'), { type: 'set_model', modelId: 'other[medium]' })
      await page.evaluate(`window.socket.emit({type:'models',models:{currentModelId:'other[medium]',availableModels:[{modelId:'astra[low]',name:'Astra (low)'},{modelId:'astra[high]',name:'Astra (high)'},{modelId:'other[low]',name:'Other (low)'},{modelId:'other[medium]',name:'Other (medium)'}]}});window.socket.emit({type:'thinking',thinking:{configId:'${effortConfig}',currentValue:'medium',options:[{id:'low',name:'Low'},{id:'medium',name:'Medium'}]}})`)
      await effort.filter({ hasText: 'M' }).waitFor()
      await effort.click()
      await page.getByRole('listbox', { name: '사고', exact: true }).waitFor()
      assert.deepEqual(await page.getByRole('option').allTextContents(), ['Low', 'Medium'])
      await page.getByRole('option', { name: 'Low', exact: true }).click()
      assert.deepEqual(await page.evaluate('window.messages.at(-1)'), { type: 'set_thinking', configId: effortConfig, value: 'low' })
      await page.evaluate(`window.socket.emit({type:'models',models:{currentModelId:'astra[high]',availableModels:[{modelId:'astra[low]',name:'Astra (low)'},{modelId:'astra[high]',name:'Astra (high)'}]}});window.socket.emit({type:'thinking',thinking:{configId:'${effortConfig}',currentValue:'high',options:[{id:'low',name:'Low'},{id:'high',name:'High'}]}})`)
      await model.filter({ hasText: 'Astra' }).waitFor()
      assert.equal((await effort.innerText()).trim(), 'H', 'removing an unconfirmed model also clears its pending effort')
      assert.equal(await model.isDisabled(), true, 'one base model disables only the model control')
      assert.equal(await effort.isDisabled(), false)
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await browser.close() }
})

test('antigravity native thought_level keeps thinking enabled without effort-suffixed model names', { timeout: 40_000 }, async () => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');window.messages=[];
const models={currentModelId:'gemini-helium',availableModels:[
 {modelId:'gemini-helium',name:'Gemini Helium'},
 {modelId:'gemini-4-neon',name:'Gemini Neon'}
]};
const thinking={configId:'thought_level',currentValue:'high',options:[
 {id:'low',name:'Low'},{id:'medium',name:'Medium'},{id:'high',name:'High'},{id:'xhigh',name:'Extra'}
]};
const modes={currentModeId:'default',availableModes:[{id:'default',name:'Default'},{id:'mew-full-access',name:'Full access'}]};
class Socket {
 static OPEN=1;readyState=1;
 constructor(){window.socket=this;setTimeout(()=>{
  this.onopen?.();
  this.emit({type:'replay',events:[]});
  this.emit({type:'models',models});
  this.emit({type:'thinking',thinking});
  this.emit({type:'modes',modes});
  this.emit({type:'meta',meta:{sessionId:'agy-native',startedAt:new Date().toISOString(),turns:0,busy:false,queued:[],usage:null,canLoad:false,canList:false}});
 },20)}
 emit(value){this.onmessage?.({data:JSON.stringify(value)})}
 send(raw){window.messages.push(JSON.parse(raw))}
 close(){}
}
window.WebSocket=Socket;
createRoot(document.getElementById('root')).render(<I18nProvider><AgentPanel project="test" workspacePath="/workspace" tree={[]} focusedFilePath={null} onOpenFile={()=>{}} onClose={()=>{}} /></I18nProvider>);`
  const bundle = await build({ input: 'virtual:agy-native.tsx', write: false, platform: 'browser', output: { format: 'iife' }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'fixture',
    async resolveId(id, importer) {
      if (id === 'virtual:agy-native.tsx') return id
      if (id === '@mew/tmux-term') return 'virtual:terminal'
      if (id.endsWith('.css')) return 'virtual:style'
      if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
    },
    async load(id) {
      if (id === 'virtual:agy-native.tsx') return source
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
    const page = await browser.newPage({ viewport: { width: 1100, height: 844 } })
    page.setDefaultTimeout(4000)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('http://mew-models.test/**', route => {
      const pathname = new URL(route.request().url()).pathname
      if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
      if (pathname === '/api/user-ui/agent-tabs') return route.fulfill({ json: { state: { tabs: [{ id: 'agy', label: 'antigravity', runtime: 'antigravity', cwd: '/workspace' }], activeId: 'agy' }, claims: [] } })
      if (pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
      if (pathname === '/api/projects') return route.fulfill({ json: [] })
      if (pathname === '/api/git/worktree-pool') return route.fulfill({ json: { supported: false, slots: [], primaryDirtyFiles: [] } })
      if (pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [] } })
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="dark" lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/app.js"></script></html>` })
    })
    await page.goto('http://mew-models.test/')
    const model = page.getByTitle('모델', { exact: true })
    const effort = page.getByTitle('사고', { exact: true })
    await model.filter({ hasText: 'Gemini Helium' }).waitFor()
    assert.equal(await effort.isDisabled(), false)
    assert.equal((await effort.innerText()).trim(), 'H')

    await effort.click()
    await page.getByRole('listbox', { name: '사고', exact: true }).waitFor()
    assert.deepEqual(await page.getByRole('option').allTextContents(), ['Low', 'Medium', 'High', 'Extra'])
    const [savedThinking] = await Promise.all([
      page.waitForRequest(request => request.method() === 'PUT' && request.url().includes('/agent-defaults/antigravity')),
      page.getByRole('option', { name: 'Low', exact: true }).click(),
    ])
    assert.deepEqual(await page.evaluate('window.messages.at(-1)'), { type: 'set_thinking', configId: 'thought_level', value: 'low' })
    assert.deepEqual(savedThinking.postDataJSON(), { modelId: 'gemini-helium', thinkingId: 'low', modeId: 'default' })

    const queuedSettings = {
      model: 'Gemini Neon', thinking: 'Medium', permission: '전체 허용',
      modelId: 'gemini-4-neon', thinkingId: 'medium', thinkingConfigId: 'thought_level', modeId: 'mew-full-access',
    }
    await page.evaluate(settings => {
      (globalThis as any).socket.emit({ type: 'meta', meta: { sessionId: 'agy-native', busy: true, queued: ['대기 작업'], queuedKinds: ['prompt'], queuedSettings: [settings] } })
    }, queuedSettings)
    await page.locator('[data-queue-row="0"]').getByRole('button', { name: '편집', exact: true }).click()
    await model.filter({ hasText: 'Gemini Neon' }).waitFor()
    assert.equal(await effort.isDisabled(), false)
    assert.equal((await effort.innerText()).trim(), 'M')
    await page.evaluate('window.messages=[]')
    await effort.click()
    await page.getByRole('option', { name: 'Extra', exact: true }).click()
    await page.getByRole('button', { name: '저장', exact: true }).click()
    const edit = await page.evaluate<any>('window.messages.find(message => message.type === "edit_queued")')
    assert.equal(edit.settings.modelId, 'gemini-4-neon')
    assert.equal(edit.settings.thinkingId, 'xhigh')
    assert.equal(edit.settings.thinkingConfigId, 'thought_level')
    assert.equal(edit.settings.thinking, 'Extra')
    assert.equal((await model.innerText()).trim(), 'Gemini Helium')
    assert.equal((await effort.innerText()).trim(), 'L')
    assert.deepEqual(errors, [])
    await page.close()
  } finally { await browser.close() }
})
