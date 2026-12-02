import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'
import { documentationGuidanceKeys } from '../shared/agent-guidance.ts'
import { defaultAgentBuildVerificationSettings } from '../shared/agent-build-verification.ts'

const root = path.resolve(import.meta.dirname, '..')

test('composer execution toggles capture choices, restore per-tab drafts, announce state, and replace instruction controls', { timeout: 90_000 }, async t => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko'); window.messages=[];
window.inputFocusRequests=[];
const nativeFocus=HTMLElement.prototype.focus;
HTMLElement.prototype.focus=function(...args){if(this.matches('[contenteditable="true"]'))window.inputFocusRequests.push(new Error().stack);return nativeFocus.apply(this,args)};

const meta={sessionId:'conversation',startedAt:new Date().toISOString(),turns:0,busy:false,queued:[],usage:null,canLoad:false,canList:false};
class Socket {
 static OPEN=1;readyState=1;
 constructor(){window.socket=this;setTimeout(()=>{this.onopen?.();this.emit({type:'replay',events:[]});this.emit({type:'models',models:{currentModelId:'test',availableModels:[{modelId:'test',name:'Test'}]}});this.emit({type:'meta',meta})},20)}
 emit(value){this.onmessage?.({data:JSON.stringify(value)})}
 send(raw){window.messages.push(JSON.parse(raw))}
 close(){}
}
window.WebSocket=Socket;
window.queue=()=>window.socket.emit({type:'meta',meta:{...meta,queued:['queued question'],queuedSettings:[{model:'Test',thinking:'—',permission:'—',execution:{build:true,deploy:false}}]}});
createRoot(document.getElementById('root')).render(<I18nProvider><AgentPanel project="test" workspacePath="/workspace" tree={[]} focusedFilePath={null} onOpenFile={()=>{}} onOpenGuidanceFile={()=>{}} onClose={()=>{}} /></I18nProvider>);`
  const bundle = await build({ input: 'virtual:connection.tsx', write: false, platform: 'browser', onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning) }, output: { format: 'iife' }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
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
  const content = (await Promise.all(['src/components/AgentPanel.tsx', 'src/components/agent-execution-toggles.tsx', 'packages/ui/src/Toast.tsx', 'packages/ui/src/dialog-frame.tsx', 'src/components/agent-guidance-settings.tsx', 'src/components/agent-header-select.tsx', 'src/components/MentionTextarea.tsx', 'src/components/DockWorkspace.tsx'].map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  for (const width of [1100, 390, 320]) for (const dark of [true, false]) {
    await t.test(`${width}px ${dark ? 'dark' : 'light'}`, async matrix => {
      const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width < 768 })
      matrix.after(() => context.close())
      const page = await context.newPage()
      page.setDefaultTimeout(5000)
      const errors: string[] = [], writes: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.route('http://mew-execution.test/**', async route => {
        const pathname = new URL(route.request().url()).pathname
        if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (pathname === '/api/user-ui/agent-tabs') return route.fulfill({ json: { state: { tabs: [{ id: 'first', label: 'Codex', runtime: 'codex', cwd: '/workspace' }], activeId: 'first' }, claims: [] } })
        if (pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
        if (pathname === '/api/projects') return route.fulfill({ json: [] })
        if (pathname === '/api/fs/agent-guidance') {
          if (route.request().method() !== 'GET') writes.push(route.request().method())
          return route.fulfill({ json: {
            path: '/data/agent-guidance.md', content: '# Guidance', instructions: '', revision: 'initial',
            settings: { commit: 'inherit', commitLanguage: 'en', language: 'inherit', detail: 'inherit', subagents: 'inherit', debugger: 'enabled', testing: 'required', codeQuality: 'required', ...Object.fromEntries(documentationGuidanceKeys.map(key => [key, 'required'])) },
            capacityRetry: { delaySeconds: 30, maxRetries: 20 },
            buildVerification: { value: defaultAgentBuildVerificationSettings, custom: false },
          } })
        }
        if (pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [] } })
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="${dark ? 'dark' : ''}" lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}#root{position:relative;z-index:10;transform:translateZ(0);overflow:hidden}[data-test-dock]{position:fixed;inset:auto 0 0;height:96px;z-index:40;background:#111;pointer-events:none}</style><div id="root"></div><div data-test-dock></div><script src="/app.js"></script></html>` })
      })
      await page.goto('http://mew-execution.test/')
      const buildButton = page.getByRole('button', { name: '빌드', exact: true })
      const deployButton = page.getByRole('button', { name: '배포', exact: true })
      const input = page.locator('[contenteditable="true"][aria-placeholder="텍스트 입력"]')
      await buildButton.waitFor().catch(error => { throw new Error(errors.length ? errors.join("\n") : error.message) })
      assert.equal(await buildButton.getAttribute('aria-pressed'), 'true')
      assert.equal(await deployButton.getAttribute('aria-pressed'), 'false')
      assert.equal(await buildButton.innerText(), '', 'controls contain icons only')
      const cliButton = page.getByRole('button', { name: 'CLI 명령 모드', exact: true })
      const modelControl = page.getByTitle('모델', { exact: true })
      const toolbar = [cliButton, buildButton, deployButton, modelControl]
      const bounds = await Promise.all(toolbar.map(control => control.boundingBox()))
      for (const control of [...toolbar, page.getByTitle('사고', { exact: true }), page.getByTitle('권한', { exact: true }), page.getByRole('button', { name: '에이전트 기본값 저장' })]) {
        assert.equal((await control.boundingBox())?.height, 24, 'settings controls share the same height')
      }
      for (let index = 1; index < bounds.length; index++) {
        const previous = bounds[index - 1]!, current = bounds[index]!
        assert.ok(previous.x + previous.width <= current.x + 1, 'toolbar order is CLI, Build, Deploy, Model without overlap')
        assert.ok(Math.abs(previous.y + previous.height / 2 - current.y - current.height / 2) < 2, 'execution toggles share the CLI row at every tested width')
      }
      const actions = page.locator('[data-agent-composer-actions]')
      assert.equal(await actions.getByRole('button', { name: '빌드', exact: true }).count(), 0)
      assert.equal(await actions.getByRole('button', { name: '배포', exact: true }).count(), 0)

      for (const button of [buildButton, deployButton]) {
        for (let repeat = 0; repeat < 2; repeat++) {
          await input.evaluate(element => { element.blur(); (element.ownerDocument.defaultView as any).inputFocusRequests = [] })
          if (width < 768) await button.tap()
          else await button.click()
          assert.equal(await input.evaluate(element => element === element.ownerDocument.activeElement), false, 'toggling without editing must not focus the composer')
          assert.deepEqual(await page.evaluate('window.inputFocusRequests'), [], 'toggling must not request native editing focus')
        }
      }
      if (width < 768) {
        for (const button of [buildButton, deployButton]) {
          await input.focus()
          await page.evaluate('window.inputFocusRequests=[]')
          await button.tap()
          assert.equal(await input.evaluate(element => element === element.ownerDocument.activeElement), false, 'a closed keyboard must not reopen from retained editing focus')
          assert.deepEqual(await page.evaluate('window.inputFocusRequests'), [], 'releasing stale focus must not request input focus again')
          await button.tap()
        }
      }
      await input.fill('capture execution choices')
      if (width < 768) await input.evaluate(element => {
        const win = element.ownerDocument.defaultView!
        Object.defineProperty(win.visualViewport!, 'height', { configurable: true, value: 440 })
        win.visualViewport!.dispatchEvent(new win.Event('resize'))
        return new Promise<void>(resolve => win.requestAnimationFrame(() => win.requestAnimationFrame(() => resolve())))
      })
      for (const button of [buildButton, deployButton]) {
        for (let repeat = 0; repeat < 2; repeat++) {
          await page.evaluate('window.inputFocusRequests=[]')
          if (width < 768) await button.tap()
          else await button.click()
          assert.equal(await input.evaluate(element => element === element.ownerDocument.activeElement), true, 'toggling must preserve existing composer focus')
          assert.deepEqual(await page.evaluate('window.inputFocusRequests'), [], 'retained focus after keyboard dismissal must not cause another focus request')
        }
      }
      if (width < 768) await input.evaluate(element => {
        const win = element.ownerDocument.defaultView!
        Reflect.deleteProperty(win.visualViewport!, 'height')
        win.visualViewport!.dispatchEvent(new win.Event('resize'))
      })
      await buildButton.click()
      const toast = page.getByRole('status').filter({ hasText: '빌드 off' })
      await toast.waitFor()
      const paint = await toast.evaluate(element => {
        const doc = element.ownerDocument
        const surface = element.firstElementChild as typeof element
        const dock = doc.querySelector('[data-test-dock]') as typeof element
        const bounds = surface.getBoundingClientRect(), dockBounds = dock.getBoundingClientRect()
        const previousSurface = surface.style.pointerEvents, previousDock = dock.style.pointerEvents
        surface.style.pointerEvents = 'auto'
        dock.style.pointerEvents = 'auto'
        try {
          const front = doc.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
          return { overlapsDock: bounds.bottom > dockBounds.top, aboveDock: surface.contains(front), viewportRoot: element.parentElement === doc.body }
        } finally {
          surface.style.pointerEvents = previousSurface
          dock.style.pointerEvents = previousDock
        }
      })
      assert.equal(paint.overlapsDock, true, 'fixture must exercise overlapping Dock and toast surfaces')
      assert.equal(paint.aboveDock, true, 'toast must paint above Dock outside the composer stacking context')
      assert.equal(paint.viewportRoot, true, 'toast escapes transformed and clipped panel ancestors')
      await deployButton.focus()
      await deployButton.press('Space')
      await page.getByRole('status').filter({ hasText: '배포 on' }).waitFor()
      assert.equal(await buildButton.getAttribute('aria-pressed'), 'false')
      assert.equal(await deployButton.getAttribute('aria-pressed'), 'true')
      await input.press('Control+Enter')
      const sent = await page.evaluate<any>('window.messages.find(message => message.type === "prompt")')
      assert.equal(sent.text, 'capture execution choices')
      assert.deepEqual(sent.settings.execution, { build: false, deploy: true })
      assert.equal(sent.displayText, sent.text, 'execution instructions never pollute the user transcript')
      for (const button of [buildButton, deployButton]) {
        const box = (await button.boundingBox())!
        assert.ok(box.x >= 0 && box.x + box.width <= width && box.y + box.height <= 844, 'toggle stays inside viewport')
      }
      await page.reload()
      await buildButton.waitFor()
      assert.equal(await buildButton.getAttribute('aria-pressed'), 'false', 'build choice survives refresh')
      assert.equal(await deployButton.getAttribute('aria-pressed'), 'true', 'deployment choice survives refresh')
      await page.evaluate('window.queue()')
      await page.locator('[data-queue-row="0"]').getByRole('button', { name: '편집', exact: true }).click()
      assert.equal(await buildButton.getAttribute('aria-pressed'), 'true', 'queue editing restores the captured build choice')
      assert.equal(await deployButton.getAttribute('aria-pressed'), 'false', 'queue editing restores the captured deployment choice')
      await buildButton.click()
      await page.getByRole('button', { name: '저장', exact: true }).click()
      const edited = await page.evaluate<any>('window.messages.find(message => message.type === "edit_queued")')
      assert.deepEqual(edited.settings.execution, { build: false, deploy: false })
      assert.equal(await deployButton.getAttribute('aria-pressed'), 'true', 'queue edits leave the normal composer preference intact')
      await page.getByRole('button', { name: '에이전트 기본 지침', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: '에이전트 기본 지침', exact: true })
      await dialog.getByRole('combobox', { name: '커밋 언어', exact: true }).waitFor()
      assert.equal(await dialog.getByRole('combobox', { name: '빌드 검증', exact: true }).count(), 0)
      assert.equal(await dialog.getByText('빌드 세부 설정', { exact: true }).count(), 0)
      await dialog.getByRole('button', { name: '닫기', exact: true }).click()
      assert.deepEqual(writes, [], 'toggling execution never rewrites shared instructions')
      assert.deepEqual(errors, [])
    })
  }
})
