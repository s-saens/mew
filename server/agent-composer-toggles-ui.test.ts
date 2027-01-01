import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')
const SLOT_CWD = '/workspace/.worktrees/_pool/slot-1'

test('new agent session skips runtime picker and places worktree, build, and deploy icon toggles above the input box', { timeout: 60_000 }, async () => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {DockWorkspace} from '${root}/src/components/DockWorkspace.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');
window.messages=[];window.sockets={};window.urls=[];
class Socket {
  static OPEN=1;readyState=0;
  constructor(url){
    this.url=url;window.urls.push(url);
    const params=new URL(url,location.href).searchParams;
    this.tab=params.get('tab');
    window.sockets[this.tab]=this;
    setTimeout(()=>{
      if(this.readyState===3)return;
      this.readyState=1;this.onopen?.();
      this.emit({type:'replay',restored:false,events:[]});
      this.emit({type:'meta',meta:{sessionId:this.tab+'-sid',startedAt:new Date().toISOString(),turns:0,busy:false,queued:[],usage:null,canLoad:true,canList:true}});
    },10);
  }
  emit(value){this.onmessage?.({data:JSON.stringify(value)})}
  send(raw){window.messages.push({tab:this.tab,...JSON.parse(raw)})}
  close(){this.readyState=3;this.onclose?.()}
}
window.WebSocket=Socket;
function Fixture(){
  const [layout,setLayout]=React.useState({version:1,groups:[{id:'agent',kind:'agent'}],tabs:{},active:{},tree:{id:'agent'}});
  const panel=<AgentPanel cacheAccount="alice" project="test" workspacePath="/workspace" tree={[]} focusedFilePath={null} onOpenFile={()=>{}} onClose={()=>{}} />;
  return <div style={{height:'100vh',display:'flex'}}><DockWorkspace value={layout} onChange={setLayout} foreground="agent" apiRef={null} onEditorDrop={()=>'main'}>{panel}</DockWorkspace></div>;
}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`

  const bundle = await build({
    input: 'virtual:toggles.tsx',
    write: false,
    platform: 'browser',
    output: { format: 'iife', codeSplitting: false },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    plugins: [{
      name: 'composer-toggles-fixture',
      async resolveId(id, importer) {
        if (id === 'virtual:toggles.tsx') return id
        if (id === '@mew/tmux-term') return 'virtual:terminal'
        if (id.endsWith('.css')) return 'virtual:style'
        if (id.endsWith('?raw')) {
          const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true })
          if (resolved) return `${resolved.id}?raw`
        }
      },
      async load(id) {
        if (id === 'virtual:toggles.tsx') return source
        if (id === 'virtual:terminal') return 'export const isHiddenTmuxSession=()=>false;export function TmuxTerminal(){return null}'
        if (id === 'virtual:style') return ''
        if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
      },
    }],
  })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const content = (await Promise.all([
    'src/components/AgentPanel.tsx',
    'src/components/agent-composer-toggles.tsx',
    'src/components/agent-session-grid.tsx',
    'src/components/MentionTextarea.tsx',
    'src/components/DockWorkspace.tsx',
  ].map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])

  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) for (const dark of [true, false]) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width < 768, isMobile: width < 768 })
      page.setDefaultTimeout(5000)
      const errors: string[] = []
      const acquires: Array<{ mode?: string; tabId?: string }> = []
      const releases: string[] = []
      let resolveAcquire!: () => void
      const acquireGate = new Promise<void>(resolve => { resolveAcquire = resolve })
      let markAcquireStarted!: () => void
      const acquireStarted = new Promise<void>(resolve => { markAcquireStarted = resolve })
      let resolveRelease!: () => void
      const releaseGate = new Promise<void>(resolve => { resolveRelease = resolve })
      let markReleaseStarted!: () => void
      const releaseStarted = new Promise<void>(resolve => { markReleaseStarted = resolve })
      let slotOwnedBy: string | null = null
      let ledger: { tabs: unknown[]; activeId: string | null } = { tabs: [], activeId: null }

      page.on('pageerror', error => errors.push(error.message))
      await page.route('http://mew-toggles.test/**', async route => {
        const request = route.request()
        const pathname = new URL(request.url()).pathname
        if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (pathname === '/api/user-ui/agent-tabs') {
          if (request.method() === 'PUT') {
            const body = request.postDataJSON()
            ledger = { tabs: body.tabs, activeId: body.activeId }
          }
          return route.fulfill({ json: { state: ledger, claims: [] } })
        }
        if (pathname === '/api/agent-runtimes' || pathname === '/api/agent/runtimes') {
          return route.fulfill({ json: { runtimes: [{ id: 'codex', installed: true }, { id: 'claude', installed: true }] } })
        }
        if (pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
        if (pathname === '/api/agent/history/search') return route.fulfill({ json: { sessions: [] } })
        if (pathname === '/api/git/worktree-pool') {
          return route.fulfill({
            json: {
              supported: true,
              primaryRoot: '/workspace',
              defaultBranch: 'main',
              headCommit: 'abcdef1234567890',
              gitignoreProtected: true,
              primaryDirtyFiles: [],
              maxSlots: 4,
              overlaps: [],
              slots: [{
                slotId: 'slot-1',
                path: SLOT_CWD,
                state: slotOwnedBy ? 'in_use' : 'idle',
                ownerTabId: slotOwnedBy ?? undefined,
                ownerAccount: slotOwnedBy ? 'alice' : undefined,
                changedFiles: [],
                aheadCommits: 0,
                dirty: false,
                baseRef: 'main',
                baseCommit: 'abcdef1234567890',
              }],
            },
          })
        }
        if (pathname === '/api/git/worktree-pool/acquire') {
          const body = request.postDataJSON() as { mode?: string; tabId?: string }
          acquires.push(body)
          markAcquireStarted()
          await acquireGate
          slotOwnedBy = body.tabId ?? 'tab'
          return route.fulfill({
            json: {
              cwd: SLOT_CWD,
              slot: {
                slotId: 'slot-1',
                path: SLOT_CWD,
                state: 'in_use',
                ownerTabId: slotOwnedBy,
                ownerAccount: 'alice',
                changedFiles: [],
                aheadCommits: 0,
                dirty: false,
                baseRef: 'main',
                baseCommit: 'abcdef1234567890',
              },
            },
          })
        }
        if (pathname === '/api/git/worktree-pool/release') {
          const body = request.postDataJSON() as { slotId?: string }
          markReleaseStarted()
          await releaseGate
          if (body.slotId) releases.push(body.slotId)
          slotOwnedBy = null
          return route.fulfill({ json: { released: true, removed: false, durationMs: 5 } })
        }
        if (pathname === '/api/projects') return route.fulfill({ json: [] })
        if (pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [] } })
        return route.fulfill({
          contentType: 'text/html',
          body: `<!doctype html><html class="${dark ? 'dark' : ''}" lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/app.js"></script></html>`,
        })
      })

      await page.goto('http://mew-toggles.test/')
      // Clicking "새 세션" in an empty grid opens a new session immediately without showing the runtime picker.
      const newSessionBtn = page.getByRole('button', { name: '새 세션', exact: true })
      await newSessionBtn.waitFor()
      await newSessionBtn.click()
      const chat = page.locator('[data-agent-session-host="chat"]')
      await chat.waitFor()
      assert.equal(await page.locator('[data-agent-new-session]').count(), 0, 'runtime picker must not appear when creating a new agent session')

      // Dismiss popup and also verify the grid's "+" cell skips the runtime picker.
      await page.keyboard.press('Escape')
      await chat.waitFor({ state: 'hidden' })
      const addButton = page.locator('[data-agent-session-add]')
      await addButton.waitFor()
      await addButton.click()
      await chat.waitFor()
      assert.equal(await page.locator('[data-agent-new-session]').count(), 0, 'grid + button must not open the runtime picker')
      assert.equal(await page.locator('[data-agent-session-card]').count(), 2)

      // Exactly 3 icon buttons sit in order above the input box, below the chat area, aligned left.
      const toggleRow = chat.locator('[data-agent-composer-toggles]')
      await toggleRow.waitFor()
      const buttons = toggleRow.locator('button')
      assert.equal(await buttons.count(), 3)
      const worktreeBtn = toggleRow.locator('[data-worktree-isolation-toggle]')
      const buildBtn = toggleRow.locator('[data-agent-execution-toggle="build"]')
      const deployBtn = toggleRow.locator('[data-agent-execution-toggle="deploy"]')
      await worktreeBtn.waitFor()
      assert.equal(await worktreeBtn.getAttribute('aria-pressed'), 'true')
      await worktreeBtn.click()
      assert.equal(acquires.length, 0, 'opting out before sending allocates nothing')
      assert.equal(await worktreeBtn.getAttribute('aria-pressed'), 'false')
      assert.equal(await buildBtn.getAttribute('aria-pressed'), 'false')
      assert.equal(await deployBtn.getAttribute('aria-pressed'), 'false')

      const [chatScrollBox, inputBox, worktreeBox, buildBox, deployBox] = await Promise.all([
        chat.locator('[data-agent-empty-state]').boundingBox(),
        chat.locator('[data-agent-input]').boundingBox(),
        worktreeBtn.boundingBox(),
        buildBtn.boundingBox(),
        deployBtn.boundingBox(),
      ])
      assert.ok(chatScrollBox && inputBox && worktreeBox && buildBox && deployBox)
      assert.ok(worktreeBox.y + worktreeBox.height <= inputBox.y + 1, 'toggle row sits above the input box')
      assert.ok(worktreeBox.y >= chatScrollBox.y + chatScrollBox.height - 2, 'toggle row sits below the chat area')
      assert.ok(worktreeBox.x < buildBox.x && buildBox.x < deployBox.x, 'buttons sit left-to-right: worktree, build, deploy')
      assert.ok(worktreeBox.x - inputBox.x <= 16, 'worktree button sits at the far left above the input box')

      // A height set by the user also caps the composer, so a minimum that is too small shows as overflow.
      const resizer = chat.getByRole('separator', { name: '입력창 높이 조절' })
      await resizer.press('ArrowUp')
      await resizer.press('ArrowDown')
      // The popup scales in. A measurement taken mid-scale must not leave the composer too short for its controls.
      const controlOverflow = await chat.evaluate(async host => {
        const view = host.ownerDocument.defaultView!
        const frames = async () => { for (let i = 0; i < 4; i++) await new Promise(resolve => view.requestAnimationFrame(resolve)) }
        const actions = host.querySelector('[data-agent-composer-actions]') as typeof host
        host.style.transition = 'none'
        host.style.scale = '0.9'
        actions.style.height = '72px'
        await frames()
        host.style.scale = ''
        await frames()
        const overflow = host.querySelector('[data-composer-send]')!.getBoundingClientRect().bottom + 4
          - host.querySelector('[data-agent-input]')!.getBoundingClientRect().bottom
        actions.style.height = ''
        host.style.transition = ''
        await frames()
        return overflow
      })
      assert.ok(controlOverflow <= 1, `send button stays inside the input box after the popup scales in (overflow ${controlOverflow}px)`)

      // Toggling worktree on shows a creating overlay and spinner until acquire finishes.
      await worktreeBtn.click()
      await acquireStarted
      const overlay = chat.locator('[data-worktree-loading-overlay]')
      await overlay.waitFor()
      assert.equal(await overlay.textContent(), '워크트리 생성 중…')
      assert.equal(await worktreeBtn.getAttribute('aria-busy'), 'true')
      assert.equal(await worktreeBtn.isDisabled(), true)
      resolveAcquire()
      await overlay.waitFor({ state: 'hidden' })
      await page.waitForFunction(`document.querySelector('[data-agent-session-host="chat"] [data-worktree-isolation-toggle]')?.getAttribute('aria-pressed') === 'true'`)
      assert.equal(acquires.length, 1)
      assert.equal(acquires[0].mode, 'isolated')
      await page.waitForFunction(`window.urls.some(u => new URL(u, location.href).searchParams.get('cwd') === ${JSON.stringify(SLOT_CWD)})`)

      // Toggling worktree back off on a clean slot shows a removing overlay and returns to main.
      await worktreeBtn.click()
      await releaseStarted
      await overlay.waitFor()
      assert.equal(await overlay.textContent(), '워크트리 해제 중…')
      assert.equal(await worktreeBtn.getAttribute('aria-busy'), 'true')
      resolveRelease()
      await overlay.waitFor({ state: 'hidden' })
      await page.waitForFunction(`document.querySelector('[data-agent-session-host="chat"] [data-worktree-isolation-toggle]')?.getAttribute('aria-pressed') === 'false'`)
      assert.deepEqual(releases, ['slot-1'])

      // Toggling Build and Deploy passes execution options with submitted prompts.
      await buildBtn.click()
      assert.equal(await buildBtn.getAttribute('aria-pressed'), 'true')
      assert.equal(await deployBtn.getAttribute('aria-pressed'), 'false')
      const editor = chat.locator('[data-agent-composer] [contenteditable="true"]:visible')
      await editor.fill('빌드 켜고 전송')
      await chat.locator('[data-composer-send]').click()
      await page.waitForFunction(`window.messages.some(m => m.type === 'prompt' && m.text === '빌드 켜고 전송')`)
      const firstPrompt = await page.evaluate(`window.messages.find(m => m.type === 'prompt' && m.text === '빌드 켜고 전송')`) as { settings?: { execution?: { build: boolean; deploy: boolean } } } | undefined
      assert.deepEqual(firstPrompt?.settings?.execution, { build: true, deploy: false })

      await buildBtn.click()
      await deployBtn.click()
      assert.equal(await buildBtn.getAttribute('aria-pressed'), 'false')
      assert.equal(await deployBtn.getAttribute('aria-pressed'), 'true')
      await editor.fill('배포 켜고 전송')
      await chat.locator('[data-composer-send]').click()
      await page.waitForFunction(`window.messages.some(m => m.type === 'prompt' && m.text === '배포 켜고 전송')`)
      const secondPrompt = await page.evaluate(`window.messages.find(m => m.type === 'prompt' && m.text === '배포 켜고 전송')`) as { settings?: { execution?: { build: boolean; deploy: boolean } } } | undefined
      assert.deepEqual(secondPrompt?.settings?.execution, { build: false, deploy: true })

      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally {
    await browser.close()
  }
})
