import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import type { Locator, Page } from 'playwright-core'
import { connectTestBrowser } from './test-browser.ts'
import type { AgentAttachmentInput } from '../shared/agent-attachment.ts'
import type { AgentCommandRecord } from '../shared/agent-command.ts'

const root = path.resolve(import.meta.dirname, '..')

async function composerValue(input: Locator): Promise<string> {
  if (await input.locator('.cm-placeholder').count()) return ''
  return input.locator('.cm-line').evaluateAll(lines => lines.map(line => {
    const copy = line.cloneNode(true) as typeof line
    for (const tag of copy.querySelectorAll('[data-document-token]')) tag.replaceWith(tag.getAttribute('data-document-token')!)
    return copy.textContent
  }).join('\n'))
}

test('CLI composer, code block execution, live-to-saved popup, keyboard focus and reload on desktop/mobile', { timeout: 45_000 }, () => runComposerFixture())

test('@ finds workspace files from Documents without loading the workspace tree', async () =>
  runComposerFixture(async (page, composer) => {
    const draft = composer.locator('.cm-content')
    const queries: string[] = []
    const trees: string[] = []
    let canReadWidget = true
    page.on('request', request => {
      const url = new URL(request.url())
      if (url.pathname === '/api/tree') trees.push(url.searchParams.get('project')!)
    })
    let release: () => void
    const delayed = new Promise<void>(resolve => { release = resolve })
    await page.route('**/api/search/files?*', async route => {
      const params = new URL(route.request().url()).searchParams
      assert.equal(params.get('scopes'), 'root')
      assert.equal(params.get('case'), '0')
      const query = params.get('q')!
      queries.push(query)
      if (query === 'read') await delayed
      if (query === 'setup') return route.fulfill({ status: 503, json: {} })
      const paths = query === 'read' ? ['read-late.ts'] : canReadWidget ? ['src/deep/Widget.tsx', 'src/myWidget.tsx', 'Widget.json'] : []
      return route.fulfill({ json: { results: paths.map(path => ({ project: '.workspace', path })) } })
    })
    await page.evaluate("window.setEditorProject('docs')")
    await draft.fill('@')
    const rootFile = page.getByRole('button', { name: 'Widget.json Widget.json', exact: true })
    await rootFile.waitFor()
    await page.getByRole('button', { name: 'setup.md Documents/guides/setup.md', exact: true }).waitFor()
    assert.deepEqual(queries, [])
    const pending = page.waitForRequest(request => request.url().includes('/search/files?q=read&'))
    await draft.fill('@read')
    await pending
    await page.getByRole('button', { name: 'README.md Documents/README.md', exact: true }).waitFor()
    await draft.fill('@wid')
    const widget = page.getByRole('button', { name: 'Widget.tsx src/deep/Widget.tsx', exact: true })
    await widget.waitFor()
    release!()
    assert.equal(await rootFile.count(), 1)
    assert.equal(await page.getByRole('button', { name: /myWidget/ }).count(), 0)
    assert.deepEqual(trees, ['docs'])
    await widget.click()
    assert.equal(await composerValue(draft), '[[.workspace:src/deep/Widget.tsx]] ')
    await draft.press('Control+Enter')
    assert.equal(await page.evaluate("window.agentMessages.find(message => message.type === 'prompt')?.text"), '[[.workspace:src/deep/Widget.tsx]]')
    await draft.fill('@src/deep/Wid')
    await widget.waitFor()
    await draft.press('Enter')
    assert.equal(await composerValue(draft), '[[.workspace:src/deep/Widget.tsx]] ')
    const failed = page.waitForResponse(response => response.url().includes('/search/files?q=setup&'))
    await draft.fill('@setup')
    await failed
    await page.getByRole('button', { name: 'setup.md Documents/guides/setup.md', exact: true }).click()
    assert.equal(await composerValue(draft), '[[docs:guides/setup.md]] ')
    await draft.fill('@wid')
    await widget.waitFor()
    canReadWidget = false
    const refreshed = page.waitForResponse(response => response.url().includes('/search/files?q=wid&'))
    await page.evaluate("window.dispatchEvent(new Event('mew:permissions-changed'))")
    await refreshed
    await widget.waitFor({ state: 'detached' })
    await draft.press('Escape')
    await draft.fill('@cancel')
    await draft.press('Escape')
    await draft.fill('/skills')
    await page.waitForTimeout(120)
    assert.deepEqual(queries, ['read', 'wid', 'src/deep/Wid', 'setup', 'wid', 'wid'])
    assert.ok(trees.every(project => project === 'docs'))
  }, [1100, 390]))

test('queue rows keep photos in place and append only unreferenced attachments', async () =>
  runComposerFixture(async page => {
    await page.evaluate(() => {
      const photo = { project: 'test', path: '.mew/files/photo.png', mimeType: 'image/png' }
      const pdf = { project: 'test', path: '.mew/files/notes.pdf', mimeType: 'application/pdf' }
      ;(globalThis as any).agentSocket.emit({ type: 'meta', meta: {
        sessionId: 'conversation', busy: true, queued: ['앞[[test:.mew/files/photo.png]]뒤'],
        queuedKinds: ['prompt'], queuedAttachments: [[pdf, photo]],
      } })
    })
    const row = page.locator('[data-queue-row] button[aria-expanded]')
    for (const expanded of [false, true]) {
      if (expanded) await row.click()
      const body = row.locator(':scope > span').first()
      const parts = await body.evaluate(el => Array.from(el.childNodes as ArrayLike<typeof el>, node =>
        node.nodeType === 3 ? node.textContent : node.getAttribute('title')))
      assert.deepEqual(parts, ['앞', 'photo.png', '뒤', 'notes.pdf'])
    }
  }, [1100, 390]))

test('closing Schedule preserves the mobile keyboard state and desktop focus', async () =>
  runComposerFixture(async (page, composer) => {
    const draft = composer.locator('.cm-content')
    const clock = composer.getByRole('button', { name: '예약 메시지', exact: true })
    const close = composer.getByRole('button', { name: '예약 전송 닫기', exact: true })
    const hours = composer.getByRole('spinbutton', { name: '시간', exact: true })
    const focused = () => draft.evaluate(el => el.ownerDocument.activeElement === el)
    await draft.fill('keep this draft')
    if (page.viewportSize()!.width === 390) {
      await clock.tap()
      await hours.focus()
      // Android Back can leave a number field focused after hiding the keyboard.
      await close.tap()
      await close.waitFor({ state: 'detached' })
      assert.equal(await focused(), false, 'X must not summon a dismissed keyboard')

      await clock.tap()
      await hours.evaluate(el => el.blur())
      await close.tap()
      assert.equal(await focused(), false, 'X leaves an unfocused editor alone')

      await clock.tap()
      await hours.waitFor()
      await draft.focus()
      await close.tap()
      assert.equal(await focused(), false, 'X clears stale draft focus while the keyboard is hidden')

      await clock.tap()
      await hours.focus()
      await page.setViewportSize({ width: 390, height: 550 })
      await page.locator('[data-mobile-keyboard]').waitFor()
      await close.tap()
      assert.equal(await focused(), true, 'an open keyboard keeps an editable target')
    } else {
      await clock.click()
      await close.click()
      assert.equal(await focused(), true, 'desktop focus returns to the draft')
    }
    await close.waitFor({ state: 'detached' })
    assert.equal(await composerValue(draft), 'keep this draft')
  }, [390, 1100], true))

test('agent composer grows upward when dragged at 50% workspace zoom', { timeout: 15_000 }, () =>
  runComposerFixture(async (page, composer) => {
    const resizeHandle = composer.getByRole('separator', { name: '입력창 높이 조절' })
    await resizeHandle.waitFor()
    await page.evaluate(`(() => {
      document.documentElement.style.zoom = '50%'
      window.dispatchEvent(new Event('mew:workspace-zoom'))
    })()`)
    const before = (await composer.boundingBox())!
    const handle = (await resizeHandle.boundingBox())!
    const x = handle.x + handle.width / 2
    const y = handle.y + handle.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x, y - 20)
    await page.mouse.up()
    const after = (await composer.boundingBox())!
    assert.ok(Math.abs(after.height - before.height - 20) < 1, `drag at 50% zoom should grow by 20 screen pixels: ${before.height} → ${after.height}`)
  }))

test('manual resizing overrides long drafts until automatic sizing is restored', async () =>
  runComposerFixture(async (page, composer) => {
    const draft = composer.locator('.cm-content')
    const separator = composer.getByRole('separator')
    const height = async () => (await composer.boundingBox())!.height
    const minimum = await height()
    assert.equal(minimum, Number(await separator.getAttribute('aria-valuemin')))
    await draft.fill('long draft\n'.repeat(80))
    const expanded = await height()
    assert.ok(expanded > minimum)
    await separator.press('ArrowDown')
    assert.equal(await height(), expanded - 12)
    const handle = (await separator.boundingBox())!
    await page.mouse.move(handle.x + 20, handle.y + 6)
    await page.mouse.down()
    await page.mouse.move(handle.x + 20, handle.y + 66)
    await page.mouse.up()
    await draft.fill('more text\n'.repeat(90))
    assert.equal(await height(), expanded - 72)
    assert.ok(await composer.locator('.cm-scroller').evaluate(el => el.scrollHeight > el.clientHeight))
    await separator.dblclick()
    assert.equal(await height(), expanded)
    await draft.fill('')
    assert.equal(await height(), minimum)
  }, [1100, 390]))

test('the minimum composer shows two complete lines above the actions with the keyboard open', async () =>
  runComposerFixture(async (page, composer) => {
    const draft = composer.locator('.cm-content')
    const input = composer.locator('[data-agent-input]')
    const separator = composer.getByRole('separator')
    const minimum = Number(await separator.getAttribute('aria-valuemin'))
    assert.equal((await input.boundingBox())!.height, 98, 'empty input includes the top padding, two lines, the bottom fade, and the action row')
    await draft.focus()
    await page.setViewportSize({ width: 390, height: 470 })
    await page.locator('[data-mobile-keyboard]').waitFor()
    await draft.fill('첫 번째 줄\n두 번째 줄')
    await draft.press('Control+End')
    await page.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    assert.equal((await composer.boundingBox())!.height, minimum)
    assert.equal(await composer.locator('.cm-scroller').evaluate(el => el.scrollTop), 0)
    const secondLine = await draft.locator('.cm-line').nth(1).boundingBox()
    const actions = await composer.locator('[data-agent-composer-actions]').boundingBox()
    assert.ok(secondLine && actions && secondLine.y + secondLine.height <= actions.y)
    if (process.env.MEW_CLI_SCREENSHOTS) {
      await fs.mkdir(process.env.MEW_CLI_SCREENSHOTS, { recursive: true })
      await composer.screenshot({ path: path.join(process.env.MEW_CLI_SCREENSHOTS, 'composer-two-lines.png') })
    }
    await separator.press('ArrowUp')
    await separator.press('ArrowDown')
    await separator.press('ArrowDown')
    assert.equal((await composer.boundingBox())!.height, minimum, 'manual resizing respects the same lower bound')
  }, [390], true))

test('a caret on the first line keeps that line fully visible at the minimum input height', async () =>
  runComposerFixture(async (page, composer) => {
    const draft = composer.locator('.cm-content')
    const separator = composer.getByRole('separator')
    const minimum = Number(await separator.getAttribute('aria-valuemin'))
    await draft.fill('first line\n'.repeat(40))
    while ((await composer.boundingBox())!.height > minimum) await separator.press('ArrowDown')
    await draft.press('Control+Home')
    await draft.press('End')
    await page.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    assert.equal(await composer.locator('.cm-scroller').evaluate(el => el.scrollTop), 0, 'the first line is not scrolled under the top edge')
  }))

async function runComposerFixture(checkResize?: (page: Page, composer: Locator) => Promise<void>, widths = checkResize ? [1100] : [1100, 390], touchOnMobile = false) {
  const source = `
import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {EditorView} from '${root}/node_modules/@codemirror/view/dist/index.js';
window.composerSelection=()=>{
  const selection=EditorView.findFromDOM(document.querySelector('.cm-editor')).state.selection.main;
  return {from:selection.from,to:selection.to};
};
window.composerSelect=(from,to=from)=>EditorView.findFromDOM(document.querySelector('.cm-editor')).dispatch({selection:{anchor:from,head:to}});
window.composerCaret=()=>{const view=EditorView.findFromDOM(document.querySelector('.cm-editor'));return view.coordsAtPos(view.state.selection.main.head)};
window.repeatPrefixUpdate=()=>{
  const view=EditorView.findFromDOM(document.querySelector('.cm-editor'));
  view.dispatch({changes:{from:0,to:view.state.doc.length,insert:'! '},selection:{anchor:2}});
  view.dispatch({selection:{anchor:0}});
};
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
import {useMobileKeyboard} from '${root}/src/hooks/use-mobile-keyboard.ts';
localStorage.setItem('mew:locale','ko'); window.agentMessages=[];
class Socket {
  static OPEN=1; readyState=1;
  constructor(){window.agentSocket=this;setTimeout(()=>{this.onopen?.();this.emit({type:'replay',events:[]});this.emit({type:'models',models:{currentModelId:'test',availableModels:[{modelId:'test',name:'Test model'}]}});this.emit({type:'meta',meta:{sessionId:'conversation',startedAt:new Date().toISOString(),turns:0,busy:false,queued:[],usage:null,canLoad:true,canList:true}})},30)}
  emit(value){this.onmessage?.({data:JSON.stringify(value)})}
  send(raw){window.agentMessages.push(JSON.parse(raw))}
  close(){this.readyState=3;this.onclose?.()}
}
window.WebSocket=Socket;
const preparedTabs=location.search.includes('prepared')?fetch('/api/user-ui/agent-tabs?workspace=/workspace').then(r=>r.json()):undefined;
function Fixture(){
  const keyboard=useMobileKeyboard();
  const [project,setProject]=React.useState('test'); window.setEditorProject=setProject;
  const [allowTerminal,setAllowTerminal]=React.useState(true); window.setTerminalAllowed=setAllowTerminal;
  return <div className="mew-workspace flex h-full flex-col" data-mobile-keyboard={keyboard?'':undefined}>
    <div className="mew-workspace-content min-h-0 flex-1"><AgentPanel allowTerminal={allowTerminal} preparedTabs={preparedTabs} project={project} workspacePath='/workspace' workspaceTree={[{name:'Widget.json',path:'Widget.json',type:'file'}]} tree={[{name:'README.md',path:'README.md',type:'file'}]} focusedFilePath={null} onOpenFile={()=>{}} onClose={()=>{}} /></div>
  </div>;
}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const bundle = await build({ input: 'virtual:cli.tsx', write: false, platform: 'browser', output: { format: 'iife', codeSplitting: false }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'cli-fixture',
    async resolveId(id, importer) {
      if (id === 'virtual:cli.tsx') return id
      if (id === '@mew/tmux-term') return 'virtual:terminal.tsx'
      if (id.endsWith('.css')) return 'virtual:style'
      if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
    },
    async load(id) {
      if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
      if (id === 'virtual:cli.tsx') return source
      if (id === 'virtual:style') return ''
      if (id === 'virtual:terminal.tsx') return 'export const isHiddenTmuxSession=()=>false; export function TmuxTerminal(){return <div className="xterm h-full p-3"><textarea aria-label="테스트 터미널" defaultValue="live command output"/></div>}'
    },
  }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const files = ['src/components/AgentPanel.tsx', 'src/components/AgentQuotaBattery.tsx', 'src/components/agent-schedule-input.tsx', 'src/components/agent-composer-add-menu.tsx', 'src/components/agent-command-bubble.tsx', 'src/components/SessionTerminalPopup.tsx', 'src/components/MentionTextarea.tsx', 'packages/ui/src/HoverTipLayer.tsx']
  const content = (await Promise.all(files.map(file => fs.readFile(path.join(root, file), 'utf8')))).join('\n')
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
    + await fs.readFile(`${root}/packages/ui/src/loading-indicator.css`, 'utf8')
  const browser = await connectTestBrowser()
  try {
    for (const width of widths) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, locale: 'ko-KR', hasTouch: touchOnMobile && width === 390 })
      page.setDefaultTimeout(6000)
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      const records: AgentCommandRecord[] = []
      let uploads = 0
      const uploadBodies: string[] = []
      let holdUpload = false
      let releaseUpload: (() => void) | undefined
      let launches = 0
      let holdCommand = false
      let releaseCommand: (() => void) | undefined
      let tabReads = 0
      let documentReads = 0
      let documentMode: 'ready' | 'failed' | 'delayed' = 'ready'
      let releaseDocuments: (() => void) | undefined
      let markDocumentRequest: () => void = () => {}
      const documentRequest = new Promise<void>(resolve => { markDocumentRequest = resolve })
      await page.route('http://mew-cli.test/**', async route => {
        const url = new URL(route.request().url()), pathname = url.pathname
        if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (pathname === '/api/agent/attachments') {
          uploads++
          uploadBodies.push(route.request().postData() ?? '')
          if (holdUpload) await new Promise<void>(resolve => { releaseUpload = resolve })
          return route.fulfill({ json: { ok: true, project: 'mew-attachment', relPath: `123e4567-e89b-42d3-a456-42661417400${uploads}/clipboard-${uploads}.png` } })
        }
        if (pathname === '/api/agent/commands') {
          if (route.request().method() === 'POST') {
            launches++
            const record = { ...route.request().postDataJSON(), session: 'mewcmd-fixture', state: 'queued', startedAt: Date.now(), finishedAt: null, exitCode: null }
            records.push(record)
            if (holdCommand) await new Promise<void>(resolve => { releaseCommand = resolve })
            return route.fulfill({ json: { command: record } })
          }
          return route.fulfill({ json: { commands: records } })
        }
        if (pathname.endsWith('/output')) return route.fulfill({ json: { command: records[0], text: 'first line\nlast line\n' } })
        if (pathname === '/api/user-ui/agent-tabs' && route.request().method() === 'GET') tabReads++
        if (pathname === '/api/user-ui/agent-tabs') return route.fulfill({ json: { state: { tabs: [{ id: 'test', label: 'Codex', runtime: 'codex', cwd: '/workspace', renamed: true, sessionIds: { '["codex","/workspace"]': 'conversation' } }], activeId: 'test' }, claims: [] } })
        if (pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
        if (pathname === '/api/tree' && url.searchParams.get('project') === 'docs') {
          documentReads++
          assert.equal(url.searchParams.has('path'), false, 'Documents uses the full tree, not the expanded sidebar')
          if (documentMode === 'failed') return route.fulfill({ status: 503, json: { error: 'unavailable' } })
          if (documentMode === 'delayed') {
            const gate = new Promise<void>(resolve => { releaseDocuments = resolve })
            markDocumentRequest()
            await gate
          }
          return route.fulfill({ json: [
            { name: 'README.md', path: 'README.md', type: 'file' },
            { name: 'guides', path: 'guides', type: 'dir', children: [{ name: 'setup.md', path: 'guides/setup.md', type: 'file' }] },
          ] })
        }
        if (pathname === '/api/projects') return route.fulfill({ json: [] })
        if (pathname === '/api/git/worktree-pool') return route.fulfill({ json: { supported: false, slots: [], primaryDirtyFiles: [] } })
        if (pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], runtimes: [] } })
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="dark" lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/app.js"></script></html>` })
      })
      await page.goto('http://mew-cli.test/' + (width === 390 ? '?prepared=1' : ''))
      const cliInput = page.locator('[data-agent-input]')
      await page.locator('[data-agent-composer] [contenteditable="true"]').waitFor()
      assert.equal(tabReads, 1, 'prepared tab metadata is consumed without a second initial GET')
      assert.equal(await cliInput.getAttribute('data-cli-mode'), 'false')
      const model = page.getByTitle('모델', { exact: true })
      const sendBox = await page.getByRole('button', { name: '전송', exact: true }).boundingBox(), modelBox = await model.boundingBox()
      assert.ok(sendBox && modelBox && modelBox.x < sendBox.x && modelBox.y < sendBox.y + sendBox.height && sendBox.y < modelBox.y + modelBox.height, 'model selector shares the send row')
      const draft = page.locator('[contenteditable="true"][aria-placeholder="텍스트 입력"]')
      assert.equal(documentReads, 0, 'Documents is loaded on demand')
      assert.equal(await draft.getAttribute('contenteditable'), 'true', 'mobile keyboards receive a rich editing host')
      const composer = page.locator('[data-keep-keyboard]')
      if (checkResize) {
        await checkResize(page, composer)
        assert.deepEqual(errors, [])
        await page.close()
        continue
      }
      await draft.pressSequentially('! ')
      await page.getByRole('button', { name: '명령 실행', exact: true }).waitFor()
      assert.equal(await cliInput.getAttribute('data-cli-mode'), 'true')
      assert.equal(await composerValue(draft), '')
      await draft.pressSequentially('! ')
      await page.getByRole('button', { name: '전송', exact: true }).waitFor()
      assert.equal(await cliInput.getAttribute('data-cli-mode'), 'false')
      assert.equal(await composerValue(draft), '')
      await page.evaluate('window.repeatPrefixUpdate()')
      await page.getByRole('button', { name: '명령 실행', exact: true }).waitFor()
      assert.equal(await cliInput.getAttribute('data-cli-mode'), 'true', 'duplicate editor notifications switch mode once')
      assert.equal(await composerValue(draft), '')
      await draft.pressSequentially('! ')
      await page.getByRole('button', { name: '전송', exact: true }).waitFor()
      await draft.fill('echo hello')
      await draft.press('Home')
      await draft.pressSequentially('! ')
      await page.getByRole('button', { name: '명령 실행', exact: true }).waitFor()
      assert.equal(await composerValue(draft), 'echo hello', 'prefix toggle preserves the remaining draft')
      await page.waitForFunction('() => window.composerSelection().from === 0')
      await draft.pressSequentially('! ')
      await page.getByRole('button', { name: '전송', exact: true }).waitFor()
      assert.equal(await composerValue(draft), 'echo hello', 'cursor remains at the start after toggling')
      await draft.fill('hello ! ')
      assert.equal(await cliInput.getAttribute('data-cli-mode'), 'false', 'embedded prefix does not toggle')
      await draft.fill('')
      const assertComposerActionsContained = async (submitLabel = '전송', hasSchedule = true) => {
        const input = composer.locator('[data-agent-input]')
        const actions = input.locator('[data-agent-composer-actions]')
        const expectedOrder = ['추가', ...(hasSchedule ? ['예약 메시지'] : []), submitLabel]
        assert.deepEqual(await actions.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label'))),
          ['구독 잔여량을 확인할 수 없음', ...expectedOrder])
        const inputBox = await input.boundingBox()
        const actionBox = await actions.boundingBox()
        const editorBox = await input.locator('.cm-scroller').boundingBox()
        const composerBox = await composer.boundingBox()
        assert.ok(inputBox && actionBox && editorBox && composerBox)
        assert.equal(inputBox.width, composerBox.width - 16, 'the input uses the full width without a right action column')
        const actionStyle = await actions.evaluate(el => {
          const style = el.ownerDocument.defaultView!.getComputedStyle(el)
          return { position: style.position, background: style.backgroundColor }
        })
        assert.notEqual(actionStyle.position, 'absolute', 'actions sit below the editor instead of covering it')
        assert.equal(actionStyle.background, 'rgba(0, 0, 0, 0)', 'the controls row has no bar background')
        assert.ok(Math.abs(editorBox.y - inputBox.y - 4) < 0.5, 'the editor has a 4px top inset')
        assert.ok(editorBox.y + editorBox.height <= actionBox.y + 0.5,
          'the scrollable editor and its scrollbar end above the controls row')
        assert.equal(await input.locator('[data-agent-composer-editor]').evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el, '::after').backgroundImage),
          'none', 'the editor does not repaint the shared background above the controls')
        assert.match(await input.locator('.cm-scroller').evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).maskImage),
          /linear-gradient.*12px/, 'only scrolling content fades above the controls')
        assert.ok(Math.abs(actionBox.x + actionBox.width - (inputBox.x + inputBox.width - 4)) < 0.5
          && Math.abs(actionBox.y + actionBox.height - (inputBox.y + inputBox.height - 4)) < 0.5, 'the controls keep the bottom-right inset')
        const add = await actions.getByRole('button', { name: '추가', exact: true }).boundingBox()
        const send = await actions.getByRole('button', { name: submitLabel, exact: true }).boundingBox()
        const settings = await actions.locator(':scope > div').first().boundingBox()
        assert.ok(add && send && settings && add.x >= settings.x + settings.width && add.x + add.width <= send.x)
        assert.ok(add.y >= send.y && add.y + add.height <= send.y + send.height)
        if (hasSchedule) {
          const clock = await actions.getByRole('button', { name: '예약 메시지', exact: true }).boundingBox()
          assert.ok(clock && clock.x + clock.width <= send.x && clock.x >= add.x + add.width, 'schedule sits between Add and Send')
          assert.ok(clock.y >= send.y && clock.y + clock.height <= send.y + send.height, 'schedule shares the Send row')
        }

      }
      const assertComposerTooltips = async (submitLabel = '전송', hasSchedule = true) => {
        const labels = [
          ['추가', '추가'],
          ...(hasSchedule ? [['예약 메시지', '예약 메시지']] : []),
          [submitLabel, submitLabel === '저장' ? '저장' : `${submitLabel} (Ctrl+Enter)`],
        ]
        await page.mouse.move(1, 300)
        let top: number | undefined
        for (const [buttonLabel, tooltipLabel] of labels) {
          const button = composer.getByRole('button', { name: buttonLabel, exact: true })
          assert.equal(await button.getAttribute('title'), null, 'composer actions use only the shared tooltip')
          await button.hover()
          const tip = page.getByRole('tooltip', { name: tooltipLabel, exact: true })
          await tip.waitFor()
          assert.equal(await page.getByRole('tooltip').count(), 1, 'each hovered action shows exactly one tooltip')
          const box = await tip.boundingBox()
          assert.ok(box && box.x >= 0 && box.x + box.width <= width, 'tooltip remains within the viewport')
          const anchor = (await button.boundingBox())!
          const offset = anchor.y + anchor.height / 2 - box.y
          if (buttonLabel !== '지우기' && top !== undefined) assert.ok(Math.abs(offset - top) < 0.5, 'all composer tooltips sit at the same height above their row')
          if (buttonLabel !== '지우기') top = offset
        }
        await page.mouse.move(1, 300)
        await page.getByRole('tooltip').waitFor({ state: 'detached' })
      }
      assert.equal(await composer.getByRole('button', { name: '지우기', exact: true }).count(), 0)
      await assertComposerActionsContained()
      await assertComposerTooltips()
      // Expanding Schedule stays inside the editor, including in narrow panels.
      for (const panelWidth of [null, '280px']) {
        if (panelWidth) await composer.evaluate((el, width) => { el.style.width = width! }, panelWidth)
        const clock = composer.getByRole('button', { name: '예약 메시지', exact: true })
        const clockBounds = await clock.boundingBox()
        assert.ok(clockBounds)
        await clock.click()
        const schedule = composer.getByRole('form', { name: '예약 전송', exact: true })
        await schedule.getByRole('spinbutton', { name: '시간', exact: true }).waitFor()
        await page.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
        const inputBounds = await composer.locator('[data-agent-input]').boundingBox()
        assert.ok(inputBounds)
        for (const control of await schedule.locator('input, button').all()) {
          const bounds = await control.boundingBox()
          assert.ok(bounds && bounds.x >= inputBounds.x && bounds.x + bounds.width <= inputBounds.x + inputBounds.width
            && bounds.y >= inputBounds.y && bounds.y + bounds.height <= inputBounds.y + inputBounds.height, 'expanded fields and actions remain inside the input')
        }
        const formBounds = await schedule.boundingBox()
        assert.ok(formBounds && formBounds.y + formBounds.height < clockBounds.y, 'the time fields open above the clock')
        assert.deepEqual(await clock.boundingBox(), clockBounds, 'the clock stays visible in its original position')
        if (panelWidth) await clock.click()
        else await schedule.getByRole('spinbutton', { name: '분', exact: true }).press('Escape')
        await schedule.waitFor({ state: 'detached' })
      }
      await composer.evaluate(el => { el.style.removeProperty('width') })
      assert.ok(await composer.getByRole('button', { name: '전송', exact: true }).evaluate(el => parseFloat(el.ownerDocument.defaultView!.getComputedStyle(el).borderRadius)) >= 12, 'send has rounder corners')
      await draft.fill('버튼 순서 확인')
      await assertComposerTooltips()
      await composer.getByRole('button', { name: '추가', exact: true }).focus()
      for (const label of ['예약 메시지', '전송']) {
        await page.keyboard.press('Tab')
        assert.equal(await composer.getByRole('button', { name: label, exact: true }).evaluate(el => el === el.ownerDocument.activeElement), true, 'keyboard focus follows the visual order')
      }
      if (width === 390) {
        await page.setViewportSize({ width: 280, height: 844 })
        // The composer minimum follows the measured action row a frame after the resize.
        await page.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
        await assertComposerActionsContained()
        if (process.env.MEW_CLI_SCREENSHOTS) {
          await fs.mkdir(process.env.MEW_CLI_SCREENSHOTS, { recursive: true })
          await composer.screenshot({ path: path.join(process.env.MEW_CLI_SCREENSHOTS, 'composer-narrow-280.png') })
        }
        await page.setViewportSize({ width, height: 844 })
      }
      await draft.fill('')
      const resizeHandle = composer.getByRole('separator', { name: '입력창 높이 조절' })
      for (let i = 0; i < 20; i++) await resizeHandle.press('ArrowDown')
      await assertComposerActionsContained()
      const minimum = Number(await resizeHandle.getAttribute('aria-valuemin'))
      assert.equal((await composer.boundingBox())!.height, minimum, 'minimum includes two editing lines and the inset action rows')
      if (process.env.MEW_CLI_SCREENSHOTS) {
        await fs.mkdir(process.env.MEW_CLI_SCREENSHOTS, { recursive: true })
        await composer.screenshot({ path: path.join(process.env.MEW_CLI_SCREENSHOTS, `composer-minimum-${width}.png`) })
      }
      // Intrinsic button size changes must update the minimum without a JS pixel sum.
      await composer.getByRole('button', { name: '전송', exact: true }).evaluate(el => { el.style.height = '48px' })
      await resizeHandle.evaluate(async (el, minimum) => {
        const view = el.ownerDocument.defaultView!
        while (Number(el.getAttribute('aria-valuemin')) !== minimum + 16) await new Promise<void>(resolve => view.requestAnimationFrame(() => resolve()))
      }, minimum)
      assert.equal((await composer.boundingBox())!.height, minimum + 16)
      await assertComposerActionsContained()
      await composer.getByRole('button', { name: '전송', exact: true }).evaluate(el => { el.style.height = '' })
      await resizeHandle.evaluate(async (el, minimum) => {
        const view = el.ownerDocument.defaultView!
        while (Number(el.getAttribute('aria-valuemin')) !== minimum) await new Promise<void>(resolve => view.requestAnimationFrame(() => resolve()))
      }, minimum)
      await resizeHandle.press('Enter')
      await draft.fill('one\ntwo\nthree')
      assert.ok((await composer.boundingBox())!.height >= minimum + 19, 'the third line grows the composer by one line')
      await draft.fill('')
      await assertComposerActionsContained()
      const initialComposer = await composer.boundingBox()
      if (width === 390) assert.equal(initialComposer!.y + initialComposer!.height, 844 - 48, 'composer clears the mobile dock reservation')
      const longDraft = Array.from({ length: 80 }, (_, i) => `${i + 1}. 긴 입력 내용이 줄바꿈되어도 입력칸 안에서 모두 확인할 수 있어야 합니다.`).join('\n')
      await draft.fill(longDraft)
      await draft.press('Control+End')
      await page.waitForFunction(`() => {
        const scroller = document.querySelector('[data-keep-keyboard] .cm-scroller')
        return scroller.scrollHeight > scroller.clientHeight && scroller.scrollTop > 0
      }`)
      const assertInputContained = async () => {
        const bounds = await composer.boundingBox()
        const scroller = await page.locator('[data-keep-keyboard] .cm-scroller').boundingBox()
        assert.ok(bounds && scroller && scroller.y + scroller.height <= bounds.y + bounds.height, 'long input scrolls inside the composer')
        await page.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
        const caret = await page.evaluate<{ bottom: number }>('window.composerCaret()')
        const controls = await composer.locator('[data-agent-composer-actions]').boundingBox()
        assert.ok(controls && caret.bottom <= controls.y, `caret bottom ${caret.bottom} must clear actions at ${controls?.y}`)
        await assertComposerActionsContained()
      }
      await assertInputContained()
      const grown = (await composer.boundingBox())!
      assert.ok(grown.height > initialComposer!.height, 'long input grows the composer')
      assert.ok(grown.height <= Number(await resizeHandle.getAttribute('aria-valuemax')) + 0.5, 'growth stops at the resize maximum')
      if (width === 390) {
        await page.evaluate(`(() => {
          Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: 440 })
          window.visualViewport.dispatchEvent(new Event('resize'))
        })()`)
        await page.waitForFunction(`() => document.querySelector('[data-keep-keyboard]').getBoundingClientRect().bottom <= 440`)
        await draft.press('Control+Home')
        await draft.press('Control+End')
        await assertInputContained()
        if (process.env.MEW_CLI_SCREENSHOTS) {
          await fs.mkdir(process.env.MEW_CLI_SCREENSHOTS, { recursive: true })
          await page.screenshot({ path: path.join(process.env.MEW_CLI_SCREENSHOTS, 'composer-keyboard-overflow.png') })
        }
        await page.evaluate(`(() => {
          Reflect.deleteProperty(window.visualViewport, 'height')
          window.visualViewport.dispatchEvent(new Event('resize'))
        })()`)
        await page.waitForFunction(`bottom => Math.abs(document.querySelector('[data-keep-keyboard]').getBoundingClientRect().bottom - bottom) < 1`, initialComposer!.y + initialComposer!.height)
      }
      await draft.fill(longDraft.replaceAll('\n', ' '))
      await draft.press('Control+End')
      await assertInputContained()
      assert.ok((await composer.boundingBox())!.height > initialComposer!.height, 'wrapped text grows the composer too')
      await draft.fill('파일 드롭 초안')
      await page.evaluate('window.composerSelect(3)')
      await draft.evaluate(element => {
        const browserWindow = element.ownerDocument.defaultView!
        const data = new browserWindow.DataTransfer()
        data.items.add(new File(['external file contents'], 'notes.txt', { type: 'text/plain' }))
        data.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'photo.png', { type: 'image/png' }))
        element.dispatchEvent(new browserWindow.DragEvent('dragenter', { dataTransfer: data, bubbles: true, cancelable: true }))
        const over = new browserWindow.DragEvent('dragover', { dataTransfer: data, bubbles: true, cancelable: true })
        element.dispatchEvent(over)
        if (!over.defaultPrevented) throw new Error('file dragover must allow dropping')
        element.dispatchEvent(new browserWindow.DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }))
      })
      await page.getByRole('button', { name: '첨부 (2)', exact: true }).click()
      await page.getByRole('button', { name: 'png 첨부 제거', exact: true }).nth(1).waitFor()
      assert.equal(await composerValue(draft), '파일 드롭 초안', 'external file contents stay out of the text editor')
      const inlineOrder = await draft.locator('.cm-line').first().evaluate(element => {
        const parts: string[] = []
        for (let node = element.firstChild; node; node = node.nextSibling) {
          if (node.nodeType === 3 && node.textContent) parts.push(node.textContent)
          else if (node instanceof element.ownerDocument.defaultView!.HTMLElement && node.hasAttribute('data-attachment-token')) parts.push(node.title)
        }
        return parts
      })
      assert.deepEqual(inlineOrder, ['파일 ', 'clipboard-1.png', 'clipboard-2.png', '드롭 초안'], 'files are inserted in order at the focused caret')
      assert.equal(uploads, 2, 'each dropped file uploads once')
      await page.getByRole('button', { name: 'png 첨부 제거', exact: true }).first().click()
      await page.getByRole('button', { name: 'png 첨부 제거', exact: true }).first().click()
      await draft.fill('')
      await draft.press('Control+Alt+M')
      assert.equal(await cliInput.getAttribute('data-cli-mode'), 'true', 'cleared attachments no longer prevent CLI mode')
      await draft.press('Control+Alt+M')
      uploads = 0
      uploadBodies.length = 0
      await draft.fill('사진 두 장')
      await page.evaluate('window.composerSelect(3)')
      for (const eventType of ['paste', 'beforeinput']) {
        await page.evaluate(`window.setEditorProject(${JSON.stringify(eventType === 'paste' ? 'docs' : '.workspace')})`)
        await page.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
        const uploaded = page.waitForResponse(response => response.url().endsWith('/api/agent/attachments'))
        const prevented = await page.evaluate<boolean>(`(() => {
          const element = document.querySelector('[contenteditable="true"][aria-placeholder="텍스트 입력"]')
          const eventType = ${JSON.stringify(eventType)}
          const data = new DataTransfer()
          data.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'photo.png', { type: 'image/png' }))
          const event = eventType === 'paste'
            ? new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
            : new InputEvent('beforeinput', { inputType: 'insertFromPaste', dataTransfer: data, bubbles: true, cancelable: true })
          element.dispatchEvent(event)
          return event.defaultPrevented
        })()`)
        assert.equal(prevented, true)
        await page.getByRole('button', { name: '첨부', exact: true }).click()
        await uploaded
        await page.getByRole('button', { name: '전송', exact: true }).waitFor()
        // Wait for React's upload completion before committing the next image.
        await page.waitForFunction(`() => !document.querySelector('button[aria-label="전송"]')?.disabled`)
      }
      assert.equal(uploads, 2)
      for (const body of uploadBodies) {
        assert.ok(!body.includes('name="destDir"'), 'agent attachments store under the device-local Mew path')
        assert.ok(!body.includes('name="projectRoot"'), 'agent attachments do not require a matching project root')
      }
      assert.equal(await page.getByRole('button', { name: 'png 첨부 제거', exact: true }).count(), 2)
      assert.equal(await draft.locator('img:not(.cm-widgetBuffer)').count(), 0, 'photos stay in attachment tags, never the text document')
      await draft.press('Control+Enter')
      const photoPrompt = await page.evaluate<{ text: string; images: unknown[] }>("window.agentMessages.find(message => message.type === 'prompt')")
      assert.match(photoPrompt.text, /\[\[mew-attachment:123e4567-e89b-42d3-a456-426614174001\/clipboard-1\.png\]\]/)
      assert.equal(photoPrompt.text, '사진 [[mew-attachment:123e4567-e89b-42d3-a456-426614174001/clipboard-1.png]][[mew-attachment:123e4567-e89b-42d3-a456-426614174002/clipboard-2.png]]두 장', 'paste and beforeinput preserve inline positions in the sent prompt')
      assert.equal(photoPrompt.images.length, 2)
      await page.evaluate('window.agentMessages=[]')
      await page.evaluate("window.setEditorProject('docs')")

      const files: AgentAttachmentInput[] = [
        { project: 'test', path: '.mew/files/clipboard-1.png', mimeType: 'image/png' },
        { project: 'test', path: '.mew/files/notes.pdf', mimeType: 'application/pdf' },
      ]
      const showQueue = async (text: string, attachments = files) => {
        await page.evaluate(({ text, attachments }) => {
          (globalThis as any).agentSocket.emit({ type: 'meta', meta: { sessionId: 'conversation', busy: true, queued: [text], queuedKinds: ['prompt'], queuedAttachments: [attachments], queuedSettings: [{ model: 'Queued model', thinking: 'High', permission: '승인 요청' }] } })
        }, { text, attachments })
        await page.locator('[data-agent-queue]').evaluate(async (root, text) => {
          for (let frame = 0; frame < 60; frame++) {
            const rows = root.querySelectorAll('[data-queue-row]')
            if (rows.length === 1 && rows[0].querySelector('button[aria-expanded] > span')?.textContent === text) return
            await new Promise(resolve => root.ownerDocument.defaultView!.requestAnimationFrame(resolve))
          }
          throw new Error('queue metadata did not render')
        }, text)
      }
      await page.evaluate("window.agentMessages=[];window.agentSocket.emit({type:'meta',meta:{sessionId:'conversation',busy:true,queued:['첫 대기','둘째 대기'],queuedKinds:['prompt','prompt'],queuedAttachments:[[],[]]}})")
      const handles = page.getByRole('button', { name: '드래그해서 순서 변경', exact: true })
      await handles.nth(1).waitFor({ state: 'visible' })
      assert.equal(await handles.count(), 2)
      const firstHandle = await handles.first().boundingBox()
      const secondHandle = await handles.nth(1).boundingBox()
      assert.ok(firstHandle && secondHandle)
      const from = { x: firstHandle.x + firstHandle.width / 2, y: firstHandle.y + firstHandle.height / 2 }
      const to = { x: secondHandle.x + secondHandle.width / 2, y: secondHandle.y + secondHandle.height / 2 }
      const checkQueuePreview = async () => {
        await page.locator('[data-queue-drop-placeholder]').waitFor()
        // Wait for the authored shift rather than asserting an intermediate animation frame.
        await page.locator('[data-agent-queue]').evaluate(async root => {
          const el = root.querySelector('[data-queue-row="1"]')!
          const slot = root.querySelector('[data-queue-slot="0"]')!
          for (let frame = 0; frame < 60; frame++) {
            if (Math.abs(el.getBoundingClientRect().top - slot.getBoundingClientRect().top) < 1) return
            await new Promise(resolve => root.ownerDocument.defaultView!.requestAnimationFrame(resolve))
          }
          throw new Error('neighbor did not move into the vacated slot')
        })
        const placeholder = await page.locator('[data-queue-drop-placeholder]').boundingBox()
        const destination = await page.locator('[data-queue-slot="1"]').boundingBox()
        assert.ok(placeholder && destination && Math.abs(placeholder.y - destination.y) < 1, 'insertion gap follows the destination')
        assert.equal(await page.evaluate("window.agentMessages.filter(message => message.type === 'move_queued').length"), 0, 'preview does not commit the order')
        if (process.env.MEW_CLI_SCREENSHOTS) {
          await fs.mkdir(process.env.MEW_CLI_SCREENSHOTS, { recursive: true })
          await page.screenshot({ path: path.join(process.env.MEW_CLI_SCREENSHOTS, `queue-drag-${width}.png`) })
        }
      }
      if (width === 390) {
        const touch = await page.context().newCDPSession(page)
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] })
        await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [to] })
        await checkQueuePreview()
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await touch.detach()
      } else {
        await page.mouse.move(from.x, from.y)
        await page.mouse.down()
        await page.mouse.move(to.x, to.y, { steps: 3 })
        await checkQueuePreview()
        await page.mouse.up()
      }
      assert.deepEqual(await page.evaluate("window.agentMessages.filter(message => message.type === 'move_queued')"), [{ type: 'move_queued', from: 0, to: 1 }], 'handle drags immediately without holding')
      assert.equal(await page.locator('[data-editing-queue]').count(), 0, 'drag does not start editing')
      await handles.nth(1).press('ArrowUp')
      assert.deepEqual(await page.evaluate("window.agentMessages.filter(message => message.type === 'move_queued').at(-1)"), { type: 'move_queued', from: 1, to: 0 })
      await page.evaluate("window.agentMessages=[];window.agentSocket.emit({type:'meta',meta:{sessionId:'conversation',busy:true,queued:['위 항목','여러 줄\\n둘째 줄\\n셋째 줄\\n넷째 줄','아래 항목'],queuedKinds:['prompt','prompt','prompt'],queuedAttachments:[[],[],[]]}})")
      await page.getByRole('button', { name: '여러 줄 둘째 줄 셋째 줄 넷째 줄', exact: true }).click()
      const tallSlot = await page.locator('[data-queue-slot="1"]').boundingBox()
      const lastSlot = await page.locator('[data-queue-slot="2"]').boundingBox()
      assert.ok(tallSlot && lastSlot && tallSlot.height > lastSlot.height)
      const tallHandle = handles.nth(1)
      const tallBox = await tallHandle.boundingBox()
      assert.ok(tallBox)
      const tallFrom = { clientX: tallBox.x + tallBox.width / 2, clientY: tallBox.y + tallBox.height / 2 }
      const tallTo = { clientX: tallFrom.clientX, clientY: lastSlot.y + lastSlot.height / 2 }
      await tallHandle.dispatchEvent('pointerdown', { ...tallFrom, pointerId: 73, pointerType: 'mouse', button: 0 })
      await tallHandle.dispatchEvent('pointermove', { ...tallTo, pointerId: 73, pointerType: 'mouse' })
      await page.locator('[data-queue-drop-placeholder]').waitFor()
      await page.locator('[data-agent-queue]').evaluate(async root => {
        for (let frame = 0; frame < 15; frame++) await new Promise(resolve => root.ownerDocument.defaultView!.requestAnimationFrame(resolve))
      })
      const tallGap = await page.locator('[data-queue-drop-placeholder]').boundingBox()
      const movedLast = await page.locator('[data-queue-row="2"]').boundingBox()
      assert.ok(tallGap && movedLast && Math.abs(tallGap.y + tallGap.height - (lastSlot.y + lastSlot.height)) < 1, 'tall row insertion aligns with the end of its destination')
      assert.ok(movedLast.y + movedLast.height <= tallGap.y, 'short neighbor moves clear of the tall insertion gap')
      await tallHandle.dispatchEvent('pointercancel', { pointerId: 73, pointerType: 'mouse' })
      assert.equal(await page.locator('[data-queue-drop-placeholder]').count(), 0)
      assert.equal(await page.evaluate("window.agentMessages.filter(message => message.type === 'move_queued').length"), 0, 'cancel restores the original order without committing')
      await tallHandle.dispatchEvent('pointerdown', { ...tallFrom, pointerId: 74, pointerType: 'mouse', button: 0 })
      await tallHandle.dispatchEvent('pointermove', { ...tallTo, pointerId: 74, pointerType: 'mouse' })
      await page.locator('[data-queue-drop-placeholder]').waitFor()
      await page.keyboard.press('Escape')
      await page.locator('[data-queue-drop-placeholder]').waitFor({ state: 'detached' })
      assert.equal(await handles.count(), 3, 'Esc cancels only the drag and preserves the panel')
      assert.equal(await page.evaluate("window.agentMessages.filter(message => message.type === 'move_queued').length"), 0)
      const restoredLast = await page.locator('[data-queue-row="2"]').boundingBox()
      assert.ok(restoredLast && Math.abs(restoredLast.y - lastSlot.y) < 1)
      await page.evaluate('window.agentMessages=[]')
      await draft.fill('보존할 새 메시지')
      const fullQueueText = '첫째 줄\n둘째 줄\n셋째 줄\n넷째 줄\n다섯째 줄\n마지막 줄'
      await showQueue(fullQueueText, [])
      const fullQueueItem = page.locator('[data-agent-queue] button[aria-expanded]')
      await fullQueueItem.click()
      assert.equal(await fullQueueItem.getAttribute('aria-expanded'), 'true')
      assert.equal(await fullQueueItem.locator('span').first().textContent(), fullQueueText)
      assert.equal(await page.locator('[data-editing-queue]').count(), 0, 'body click only expands the queue')
      assert.equal(await composerValue(draft), '보존할 새 메시지')
      assert.equal(await page.evaluate("window.agentMessages.some(message => message.type === 'begin_edit_queued')"), false)
      const expandedBody = fullQueueItem.locator('span').first()
      const scrollSize = await expandedBody.evaluate(el => {
        el.scrollTop = el.scrollHeight
        return { height: el.clientHeight, total: el.scrollHeight, top: el.scrollTop, line: parseFloat(el.ownerDocument.defaultView!.getComputedStyle(el).lineHeight), paddingRight: el.ownerDocument.defaultView!.getComputedStyle(el).paddingRight }
      })
      assert.equal(scrollSize.total, scrollSize.height, 'expanded content is fully laid out without an internal scroll area')
      assert.equal(scrollSize.top, 0)
      assert.ok(scrollSize.height >= scrollSize.line * 6, 'all six lines are shown at their full height')
      const queueScroll = await page.locator('[data-agent-queue]').evaluate(el => {
        el.scrollTop = el.scrollHeight
        return { height: el.clientHeight, total: el.scrollHeight, top: el.scrollTop }
      })
      assert.ok(queueScroll.total > queueScroll.height && queueScroll.top > 0, 'long expanded content scrolls through the queue list')
      const editButton = page.locator('[data-agent-queue]').getByRole('button', { name: '편집', exact: true })
      const editBox = await editButton.boundingBox()
      const deleteBox = await page.getByRole('button', { name: '대기 메시지 취소', exact: true }).boundingBox()
      assert.ok(editBox && deleteBox && editBox.x + editBox.width <= deleteBox.x, 'pencil is immediately before X')
      await fullQueueItem.click()
      assert.equal(await fullQueueItem.getAttribute('aria-expanded'), 'false')
      await showQueue('첨부 확인')
      const attachmentQueueItem = page.locator('[data-agent-queue] button[aria-expanded]')
      assert.equal(await attachmentQueueItem.locator('[data-queue-settings]').count(), 0)
      await attachmentQueueItem.click()
      const settingsLine = attachmentQueueItem.locator('[data-queue-settings]')
      assert.equal(await settingsLine.textContent(), 'CodexQueued model · High · 승인 요청')
      const attachmentTags = attachmentQueueItem.locator('[data-agent-message-tag]')
      assert.deepEqual(await attachmentTags.allTextContents(), ['', ''])
      const bodyBox = await attachmentQueueItem.locator('span').first().boundingBox()
      const settingsBox = await settingsLine.boundingBox()
      const firstTag = await attachmentTags.nth(0).boundingBox()
      const secondTag = await attachmentTags.nth(1).boundingBox()
      assert.ok(bodyBox && settingsBox && firstTag && secondTag)
      assert.ok(settingsBox.y >= bodyBox.y + bodyBox.height, 'settings follow the body')
      assert.ok(firstTag.y < bodyBox.y + bodyBox.height, 'attachments stay inside the prompt')
      assert.ok(secondTag.x > firstTag.x && secondTag.y === firstTag.y, 'tags flow from left to right')
      await page.locator('[data-agent-queue]').getByRole('button', { name: '편집', exact: true }).click()
      const queuedInput = page.getByRole('textbox', { name: '대기 메시지 수정칸', exact: true })
      await queuedInput.waitFor()
      await assertComposerActionsContained('저장', false)
      await assertComposerTooltips('저장', false)
      assert.equal(await composerValue(queuedInput), '첨부 확인', 'attachment paths stay out of editable text')
      assert.equal(await page.getByRole('button', { name: '추가', exact: true }).count(), 1, 'queue edit reuses the composer attachment picker')
      assert.equal(await page.locator('[data-agent-queue]').getByRole('textbox').count(), 0, 'queue rows do not contain inline editors')
      assert.equal(await page.locator('[data-agent-composer]').getByRole('textbox').count(), 1)
      await page.locator('[data-agent-composer] [contenteditable="true"]').press('Control+Alt+M')
      assert.equal(await page.locator('[data-agent-input]').getAttribute('data-cli-mode'), 'false', 'queue edits cannot enter CLI mode')
      const cancelBounds = await page.getByRole('button', { name: '취소', exact: true }).boundingBox()
      const saveBounds = await page.getByRole('button', { name: '저장', exact: true }).boundingBox()
      assert.ok(cancelBounds && saveBounds && cancelBounds.y + cancelBounds.height <= saveBounds.y, 'queue cancel is above the composer save')
      assert.equal(await page.locator('[data-agent-queue]').getByRole('button', { name: '취소', exact: true }).innerText(), '취소')
      assert.equal(await page.locator('[data-agent-composer]').getByRole('button', { name: '취소', exact: true }).count(), 0)
      assert.equal(await page.getByRole('button', { name: '예약 메시지', exact: true }).count(), 0)
      await queuedInput.getByRole('button', { name: 'clipboard-1.png 사진 미리보기', exact: true }).click()
      await page.getByRole('dialog').waitFor()
      assert.match(await page.getByRole('dialog').locator('img').getAttribute('src') ?? '', /clipboard-1.png/)
      await page.keyboard.press('Escape')
      assert.equal(await queuedInput.count(), 1, 'closing preview does not cancel the edit')
      await queuedInput.fill('취소할 수정')
      await page.getByRole('button', { name: '취소', exact: true }).click()
      assert.equal(await composerValue(draft), '보존할 새 메시지', 'cancel restores the unsent composer draft')
      await page.locator('[data-agent-queue]').getByRole('button', { name: '편집', exact: true }).click()
      assert.equal(await page.getByRole('button', { name: 'pdf 첨부 제거', exact: true }).count(), 1, 'cancel restores original attachments')
      await page.getByRole('button', { name: 'pdf 첨부 제거', exact: true }).click()
      holdUpload = true
      const picker = page.waitForEvent('filechooser')
      await page.getByRole('button', { name: '추가', exact: true }).first().click()
      await page.getByRole('menuitem', { name: '파일 첨부', exact: true }).click()
      await (await picker).setFiles({ name: 'added.png', mimeType: 'image/png', buffer: Buffer.from([137, 80, 78, 71]) })
      await page.getByRole('button', { name: '첨부', exact: true }).click()
      await page.getByRole('progressbar', { name: '첨부 중…' }).first().waitFor()
      assert.equal(await page.getByRole('button', { name: '저장', exact: true }).isDisabled(), true)
      await queuedInput.press('Control+Enter')
      assert.equal(await page.evaluate("window.agentMessages.some(message => message.type === 'edit_queued')"), false)
      for (let attempt = 0; !releaseUpload && attempt < 100; attempt++) await new Promise(resolve => setTimeout(resolve, 10))
      holdUpload = false
      releaseUpload!()
      await page.waitForFunction(`() => document.querySelectorAll('button[aria-label="png 첨부 제거"]').length === 2`)
      await page.evaluate("window.composerSelect(0,'첨부 확인'.length)")
      await queuedInput.press('Backspace')
      await page.waitForFunction(`() => !Array.from(document.querySelectorAll('[role="status"]')).some(element => element.textContent.includes('첨부 중'))`)
      await page.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
      const queueBounds = await queuedInput.boundingBox()
      assert.ok(queueBounds && queueBounds.x >= 0 && queueBounds.x + queueBounds.width <= width, 'queue editor fits the viewport')
      if (process.env.MEW_CLI_SCREENSHOTS) {
        await fs.mkdir(process.env.MEW_CLI_SCREENSHOTS, { recursive: true })
        await page.screenshot({ path: path.join(process.env.MEW_CLI_SCREENSHOTS, `queue-attachments-${width}.png`) })
      }
      await page.getByRole('button', { name: '저장', exact: true }).click()
      const edited = await page.evaluate<{ text: string; attachments: AgentAttachmentInput[] }>("window.agentMessages.find(message => message.type === 'edit_queued')")
      assert.equal(edited.text.replace(/\[\[[^\]]+\]\]/g, '').trim(), '', 'attachment-only queue items can be saved')
      assert.equal(await composerValue(draft), '보존할 새 메시지', 'save restores the unsent composer draft')
      assert.deepEqual(edited.attachments.map(file => file.path), ['.mew/files/clipboard-1.png', '.mew/assets/clipboard-3.png'])
      assert.equal(edited.attachments[1].project, '.workspace')
      assert.match(uploadBodies[2], /name="project"\r\n\r\n\.workspace\r\n/)
      assert.match(uploadBodies[2], /name="destDir"\r\n\r\n\.mew\/temp\/assets\r\n/)
      assert.equal(edited.attachments[0].image, undefined, 'existing bytes are retained by the supervisor')
      assert.ok(edited.attachments[1].image?.data)
      await showQueue('', edited.attachments)
      await page.locator('[data-agent-queue]').getByRole('button', { name: '편집', exact: true }).click()
      await queuedInput.waitFor()
      await page.getByRole('button', { name: 'png 첨부 제거', exact: true }).first().click()
      await page.getByRole('button', { name: 'png 첨부 제거', exact: true }).first().click()
      assert.equal(await page.getByRole('button', { name: '저장', exact: true }).isDisabled(), true, 'empty text and attachments cannot be saved')
      await page.getByRole('button', { name: '취소', exact: true }).click()
      await page.locator('[data-agent-queue]').getByRole('button', { name: '편집', exact: true }).click()
      holdUpload = true
      releaseUpload = undefined
      const latePicker = page.waitForEvent('filechooser')
      await page.getByRole('button', { name: '추가', exact: true }).first().click()
      await page.getByRole('menuitem', { name: '파일 첨부', exact: true }).click()
      await (await latePicker).setFiles({ name: 'late.png', mimeType: 'image/png', buffer: Buffer.from([137, 80, 78, 71]) })
      await page.getByRole('button', { name: '첨부', exact: true }).click()
      for (let attempt = 0; !releaseUpload && attempt < 100; attempt++) await new Promise(resolve => setTimeout(resolve, 10))
      await page.getByRole('button', { name: '취소', exact: true }).click()
      await page.locator('[data-agent-queue]').getByRole('button', { name: '편집', exact: true }).click()
      const lateResponse = page.waitForResponse(response => response.url().includes('/api/agent/attachments'))
      holdUpload = false
      releaseUpload!()
      await lateResponse
      await page.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
      assert.equal(await page.getByRole('button', { name: 'png 첨부 제거', exact: true }).count(), 2, 'late upload from cancelled edit cannot attach to the next edit or composer')
      await page.getByRole('button', { name: '취소', exact: true }).click()
      // The shared editor preserves normal drafts, attachments and CLI mode across queue edits.
      const draftPicker = page.waitForEvent('filechooser')
      await page.getByRole('button', { name: '추가', exact: true }).click()
      await page.getByRole('menuitem', { name: '파일 첨부', exact: true }).click()
      await (await draftPicker).setFiles({ name: 'draft.png', mimeType: 'image/png', buffer: Buffer.from([137, 80, 78, 71]) })
      await page.getByRole('button', { name: '첨부', exact: true }).click()
      await page.getByRole('button', { name: 'png 첨부 제거', exact: true }).waitFor()
      await showQueue('키보드로 수정', [])
      await page.locator('[data-agent-queue]').getByRole('button', { name: '편집', exact: true }).click()
      await queuedInput.waitFor()
      await page.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
      assert.equal(await page.getByRole('button', { name: 'png 첨부 제거', exact: true }).count(), 0, 'new-message attachments stay out of queue edits')
      await queuedInput.fill('저장할 수정')
      await queuedInput.press('Control+Enter')
      assert.equal(await composerValue(draft), '보존할 새 메시지')
      await page.getByRole('button', { name: 'png 첨부 제거', exact: true }).waitFor()
      assert.equal(await page.evaluate("window.agentMessages.filter(message => message.type === 'edit_queued').at(-1).text"), '저장할 수정')
      await page.getByRole('button', { name: 'png 첨부 제거', exact: true }).click()
      await page.locator('[data-agent-composer] [contenteditable="true"]').press('Control+Alt+M')
      await page.locator('[data-agent-queue]').getByRole('button', { name: '편집', exact: true }).click()
      await queuedInput.waitFor()
      await page.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
      assert.equal(await page.locator('[data-agent-input]').getAttribute('data-cli-mode'), 'false')
      await queuedInput.fill('취소할 수정')
      await queuedInput.press('Escape')
      assert.equal(await composerValue(draft), '보존할 새 메시지')
      assert.equal(await page.locator('[data-agent-input]').getAttribute('data-cli-mode'), 'true', 'cancel restores CLI mode')
      await assertComposerActionsContained('명령 실행')
      await assertComposerTooltips('명령 실행')
      await page.locator('[data-agent-queue]').getByRole('button', { name: '편집', exact: true }).click()
      await queuedInput.waitFor()
      await queuedInput.fill('뒤로가기로 취소할 수정')
      await page.evaluate('window.history.back()')
      await queuedInput.waitFor({ state: 'detached' })
      assert.equal(await composerValue(draft), '보존할 새 메시지')
      assert.equal(await page.locator('[data-agent-input]').getAttribute('data-cli-mode'), 'true')
      assert.equal(await page.getByRole('button', { name: '키보드로 수정', exact: true }).count(), 1, 'Back preserves the queued item and the panel')
      assert.equal(await page.evaluate('window.agentMessages.at(-1).type'), 'cancel_edit_queued')
      await page.locator('[data-agent-composer] [contenteditable="true"]').press('Control+Alt+M')
      await page.evaluate("window.agentMessages=[];window.agentSocket.emit({type:'meta',meta:{sessionId:'conversation',busy:false,queued:[],queuedKinds:[],queuedAttachments:[]}})")
      await page.evaluate("window.setEditorProject('test')")

      await page.evaluate(() => {
        const histories = JSON.parse(localStorage.getItem('mew:agent-input-histories') ?? '{}')
        for (const key of Object.keys(histories)) histories[key].unshift('이전 입력\n마지막 줄')
        localStorage.setItem('mew:agent-input-histories', JSON.stringify(histories))
      })
      await draft.fill('')
      assert.equal(await composerValue(draft), '')
      await draft.fill('첫 줄\n둘째 줄')
      await draft.press('Home')
      await draft.press('ArrowUp')
      assert.equal(await draft.locator('.cm-line').allTextContents().then(lines => lines.join('\n')), '첫 줄\n둘째 줄', 'up inside a multiline draft moves the caret')
      await draft.press('Control+Home')
      await draft.press('ArrowUp')
      assert.equal(await draft.locator('.cm-line').allTextContents().then(lines => lines.join('\n')), '사진 두 장', 'first visual line recalls the last prompt')
      await page.evaluate('new Promise(requestAnimationFrame)')
      assert.deepEqual(await page.evaluate('window.composerSelection()'), { from: '사진 두 장'.length, to: '사진 두 장'.length }, 'up places the caret at the end of the recalled prompt')
      await draft.press('Control+Home')
      await draft.press('ArrowUp')
      await draft.press('Control+End')
      await draft.press('ArrowDown')
      assert.equal(await composerValue(draft), '사진 두 장', 'down recalls the next sent prompt')
      await page.evaluate('new Promise(requestAnimationFrame)')
      assert.deepEqual(await page.evaluate('window.composerSelection()'), { from: 0, to: 0 }, 'down places the caret at the start of the next sent prompt')
      await draft.press('Control+End')
      await draft.press('ArrowDown')
      assert.equal(await draft.locator('.cm-line').allTextContents().then(lines => lines.join('\n')), '첫 줄\n둘째 줄', 'down restores the unsent multiline draft')
      await page.evaluate('new Promise(requestAnimationFrame)')
      assert.deepEqual(await page.evaluate('window.composerSelection()'), { from: 0, to: 0 }, 'down places the caret at the start of the restored multiline draft')
      await draft.press('Control+a')
      await page.evaluate(`(() => {
        const element = document.querySelector('[contenteditable="true"][aria-placeholder="텍스트 입력"]')
        const data = new DataTransfer()
        data.setData('text/plain', '한글 붙여넣기\\n두 번째 줄')
        data.setData('text/html', '<b>한글 붙여넣기</b><br>두 번째 줄')
        element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
      })()`)
      assert.equal(await draft.locator('.cm-line').allTextContents().then(lines => lines.join('\n')), '한글 붙여넣기\n두 번째 줄')
      assert.equal(await draft.locator('b, br').count(), 0, 'formatted clipboard text remains plain text')
      await page.evaluate(`(() => {
        const element = document.querySelector('[contenteditable="true"][aria-placeholder="텍스트 입력"]')
        element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
        element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing: true, bubbles: true, cancelable: true }))
        element.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '글' }))
      })()`)
      assert.equal(await page.evaluate("window.agentMessages.some(message => message.type === 'prompt')"), false, 'IME composition cannot submit the prompt')
      if (process.env.MEW_CLI_SCREENSHOTS) {
        await fs.mkdir(process.env.MEW_CLI_SCREENSHOTS, { recursive: true })
        await page.screenshot({ path: path.join(process.env.MEW_CLI_SCREENSHOTS, `composer-${width}.png`) })
      }
      await draft.fill('@README')
      const documentOption = page.getByRole('button', { name: 'README.md Documents/README.md', exact: true })
      await documentOption.waitFor()
      assert.equal(await page.getByRole('button', { name: 'README.md README.md', exact: true }).count(), 1)
      await documentOption.click()
      assert.equal(await composerValue(draft), '[[docs:README.md]] ')
      await draft.press('Control+Enter')
      assert.equal(await page.evaluate("window.agentMessages.find(message => message.type === 'prompt')?.text"), '[[docs:README.md]]')
      await page.evaluate('window.agentMessages=[]')
      await draft.fill('@setup')
      await page.getByRole('button', { name: 'setup.md Documents/guides/setup.md', exact: true }).waitFor()
      await draft.press('Enter')
      assert.equal(await composerValue(draft), '[[docs:guides/setup.md]] ')
      documentMode = 'failed'
      const failed = page.waitForResponse(response => response.url().includes('/api/tree?project=docs'))
      await draft.fill('@README'); await failed
      await page.getByRole('button', { name: 'README.md README.md', exact: true }).click()
      assert.equal(await composerValue(draft), '[[test:README.md]] ', 'a failed Documents request keeps current-project candidates')
      documentMode = 'delayed'
      await draft.fill('@setup'); await documentRequest
      await draft.press('Escape')
      releaseDocuments!()
      await draft.fill('unchanged draft')
      assert.equal(await page.getByRole('button', { name: 'setup.md Documents/guides/setup.md', exact: true }).count(), 0)
      documentMode = 'ready'
      const ready = page.waitForResponse(response => response.url().includes('/api/tree?project=docs'))
      await draft.fill('@setup'); await ready
      await page.getByRole('button', { name: 'setup.md Documents/guides/setup.md', exact: true }).waitFor()
      await draft.press('Escape')
      const command = '  printf "%s\\n" "hello"\nprintf "done"\n'
      await draft.fill(command)
      await draft.press('Control+Alt+m')
      assert.equal(await cliInput.getAttribute('data-cli-mode'), 'true')
      assert.equal(await composerValue(draft), command)
      assert.ok(await page.evaluate('document.activeElement?.getAttribute("contenteditable") === "true"'))
      await draft.press('Control+Alt+m')
      assert.equal(await cliInput.getAttribute('data-cli-mode'), 'false')
      await page.getByRole('button', { name: '추가', exact: true }).focus()
      await page.keyboard.press('Control+Alt+m')
      assert.equal(await cliInput.getAttribute('data-cli-mode'), 'false')
      await draft.press('Control+Alt+M')
      await page.evaluate(`window.agentSocket.emit({type:'meta',meta:{sessionId:'conversation',busy:true,queued:[],queuedKinds:[],activeTask:null}})`)
      const accepted = page.waitForResponse(response => response.url().endsWith('/api/agent/commands') && response.request().method() === 'POST')
      await page.getByRole('button', { name: '명령 실행', exact: true }).click()
      await accepted
      await page.evaluate(`window.agentSocket.emit({type:'meta',meta:{sessionId:'conversation',busy:true,queued:[${JSON.stringify(command)}],queuedKinds:['cli'],activeTask:null}})`)
      await page.getByTitle('대기 중인 CLI 명령', { exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: /터미널 열기/ }).count(), 0)
      assert.equal(records[0].state, 'queued')
      records[0] = { ...records[0], state: 'running' }
      await page.evaluate(`window.agentSocket.emit({type:'meta',meta:{sessionId:'conversation',busy:true,queued:[],queuedKinds:[],activeTask:'cli'}})`)
      await page.getByRole('button', { name: /터미널 열기.*실행 중/ }).waitFor().catch(async error => {
        throw new Error(`${error.message}\n${JSON.stringify({ errors, records, body: await page.locator('body').innerText() })}`)
      })
      assert.equal(launches, 1)
      assert.equal(records[0].command, command)
      assert.equal(await page.evaluate("window.agentMessages.some(message => message.type === 'prompt')"), false)
      await page.getByRole('button', { name: /터미널 열기.*실행 중/ }).click()
      await page.getByRole('textbox', { name: '테스트 터미널' }).focus()
      records[0] = { ...records[0], state: 'completed', finishedAt: Date.now(), exitCode: 0, archived: true }
      await page.evaluate(`window.agentSocket.emit({type:'meta',meta:{sessionId:'conversation',busy:false,queued:[],queuedKinds:[],activeTask:null}})`)
      const output = page.getByLabel('저장된 터미널 출력')
      await output.waitFor()
      assert.match(await output.innerText(), /last line/)
      assert.ok(await page.evaluate("document.querySelector('[role=dialog]')?.contains(document.activeElement)"))
      await page.getByRole('button', { name: '닫기', exact: true }).focus()
      await page.keyboard.press('Tab')
      assert.ok(await page.evaluate("document.querySelector('[role=dialog]')?.contains(document.activeElement)"))
      assert.equal(await page.getByRole('button', { name: '종료', exact: true }).count(), 0)
      if (process.env.MEW_CLI_SCREENSHOTS) {
        await fs.mkdir(process.env.MEW_CLI_SCREENSHOTS, { recursive: true })
        await page.screenshot({ path: path.join(process.env.MEW_CLI_SCREENSHOTS, `cli-output-${width}.png`) })
      }
      await page.keyboard.press('Escape')
      assert.equal(await page.getByRole('dialog').count(), 0)
      const saved = page.getByRole('button', { name: /실행 기록 보기.*완료/ })
      if (process.env.MEW_CLI_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.MEW_CLI_SCREENSHOTS, `cli-chat-${width}.png`) })
      await saved.focus()
      await saved.click()
      await output.waitFor()
      assert.equal(launches, 1)
      await page.keyboard.press('Escape')
      assert.equal(await page.evaluate("document.activeElement?.textContent?.includes('실행 기록 보기')"), true)
      await page.reload()
      await saved.waitFor()
      assert.equal(await cliInput.getAttribute('data-cli-mode'), 'false')
      assert.equal(launches, 1)
      assert.ok(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
      await draft.fill('작성 중인 질문')
      const code = '```bash\nnpm run dev\n```\n\n```python\nprint(1)\n```\n\n```\nnpm install\n```'
      await page.evaluate(`window.agentSocket.emit({type:'update',update:{sessionUpdate:'user_message_chunk',content:{type:'text',text:'서버를 어떻게 실행해?'}}});
        window.agentSocket.emit({type:'turn_start'});
        window.agentSocket.emit({type:'update',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:${JSON.stringify(code)}}}});`)
      await page.locator('[data-agent-turn-header] button[aria-expanded]').last().click()
      const run = page.locator('.mew-agent-code-copy [data-mew-run]').first()
      await run.waitFor().catch(async error => {
        throw new Error(`${error.message}\n${JSON.stringify({ errors, body: await page.locator('body').innerText() })}`)
      })
      assert.equal(await run.isDisabled(), true, 'streaming code cannot execute incomplete instructions')
      await page.evaluate("window.agentSocket.emit({type:'turn_end',stopReason:'end_turn'})")
      await page.waitForFunction("!document.querySelector('[data-mew-run]').disabled")
      assert.equal(await page.locator('[data-mew-run]').count(), 2, 'Python source has no shell action')
      await page.evaluate("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.copiedCode=text}}})")
      await page.locator('.mew-agent-code-copy [data-mew-copy]').first().locator('svg').click()
      await page.waitForFunction("window.copiedCode==='npm run dev\\n'")
      assert.equal(launches, 1, 'copying code does not execute it')
      for (const dark of [true, false]) {
        await page.locator('html').evaluate((el, dark) => el.classList.toggle('dark', dark), dark)
        const runBounds = await run.boundingBox()
        const copyBounds = await page.locator('.mew-agent-code-copy [data-mew-copy]').first().boundingBox()
        const labelBounds = await page.locator('.mew-agent-code-language').first().boundingBox()
        assert.ok(runBounds && copyBounds && labelBounds && runBounds.x + runBounds.width < copyBounds.x && labelBounds.y + labelBounds.height >= runBounds.y + runBounds.height)
        assert.ok(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'))
        if (process.env.MEW_CLI_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.MEW_CLI_SCREENSHOTS, `code-run-${width}-${dark ? 'dark' : 'light'}.png`) })
      }
      await page.evaluate('window.setTerminalAllowed(false)')
      await page.waitForFunction("!document.querySelector('[data-mew-run]')")
      await page.evaluate('window.setTerminalAllowed(true)')
      await run.waitFor()
      holdCommand = true
      const codeAccepted = page.waitForResponse(response => response.url().endsWith('/api/agent/commands') && response.request().method() === 'POST')
      await run.locator('svg').click()
      await page.waitForFunction("document.querySelector('[data-mew-run]').disabled")
      await run.evaluate(el => el.dispatchEvent(new el.ownerDocument.defaultView!.MouseEvent('click', { bubbles: true })))
      assert.equal(launches, 2, 'pending submission rejects repeated clicks')
      releaseCommand!()
      holdCommand = false
      await codeAccepted
      await page.waitForFunction("document.querySelector('[data-agent-input]').getAttribute('data-cli-mode')==='true'")
      assert.equal(launches, 2, 'one click launches one command through the existing CLI API')
      assert.equal(records[1].command, 'npm run dev')
      assert.equal(records[1].cwd, '/workspace')
      assert.equal(records[1].sessionId, 'conversation')
      assert.equal(records[1].tab, 'test')
      assert.equal(records[1].afterUserCount, 1)
      assert.equal(await composerValue(draft), '작성 중인 질문', 'code execution preserves the composer draft')
      assert.equal(await page.evaluate("window.agentMessages.some(message => message.type === 'prompt')"), false, 'code commands do not become AI prompts')
      await page.evaluate("window.agentSocket.emit({type:'meta',meta:{sessionId:'conversation',busy:true,queued:['npm run dev'],queuedKinds:['cli'],activeTask:null}})")
      await page.getByTitle('대기 중인 CLI 명령', { exact: true }).waitFor()
      records[1] = { ...records[1], state: 'completed', finishedAt: Date.now(), exitCode: 0, archived: true }
      await page.evaluate("window.agentSocket.emit({type:'meta',meta:{sessionId:'conversation',busy:false,queued:[],queuedKinds:[],activeTask:null}})")
      await page.getByRole('button', { name: /실행 기록 보기.*완료/ }).nth(1).waitFor()
      assert.equal(await page.getByLabel('CLI 명령', { exact: true }).last().innerText(), 'npm run dev')
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await browser.close() }
}
