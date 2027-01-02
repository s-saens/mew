import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'
import { landingRepairPrompt } from '../shared/landing-repair.ts'

const root = path.resolve(import.meta.dirname, '..')

test('separate work stays invisible unless landing is blocked, and the dialog still lands it by hand in desktop and mobile viewports', { timeout: 90_000 }, async () => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {DockWorkspace} from '${root}/src/components/DockWorkspace.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');window.messages=[];window.sockets={};
class Socket {
 static OPEN=1;readyState=0;
 constructor(url){this.url=url;const query=new URL(url).searchParams;this.tab=query.get('tab');this.session=this.tab+(query.get('cwd')==='/workspace'?'':'-slot')+'-session';window.sockets[this.tab]=this;setTimeout(()=>this.open(),0)}
 emit(value){this.onmessage?.({data:JSON.stringify(value)})}
 open(){this.readyState=1;this.onopen?.();this.work(this.tab.startsWith('main-tab'))}
 work(busy){this.emit({type:'meta',meta:{sessionId:this.session,startedAt:new Date().toISOString(),turns:1,busy,queued:[],usage:null,canLoad:true,canList:true}})}
 send(raw){window.messages.push({tab:this.tab,cwd:new URL(this.url).searchParams.get('cwd'),...JSON.parse(raw)})}
 close(){this.readyState=3;this.onclose?.()}
}
window.WebSocket=Socket;
function Fixture(){
 const [layout,setLayout]=React.useState({version:1,groups:[{id:'agent',kind:'agent'}],tabs:{},active:{},tree:{id:'agent'}});
 return <div style={{height:'100%',position:'relative',display:'flex'}}><DockWorkspace value={layout} onChange={setLayout} foreground="agent" apiRef={null} onEditorDrop={()=>'main'}><AgentPanel agentOpen project="test" workspacePath="/workspace" tree={[]} focusedFilePath={null} onOpenFile={()=>{}} onOpenGuidanceFile={()=>{}} onClose={()=>{}} /></DockWorkspace></div>;
}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`

  const bundle = await build({
    input: 'virtual:wt-ui.tsx',
    write: false,
    platform: 'browser',
    onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning) },
    output: { format: 'iife', codeSplitting: false },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    plugins: [{
      name: 'fixture',
      async resolveId(id, importer) {
        if (id === 'virtual:wt-ui.tsx') return id
        if (id === '@mew/tmux-term') return 'virtual:terminal'
        if (id.endsWith('.css')) return 'virtual:style'
        if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
      },
      async load(id) {
        if (id === 'virtual:wt-ui.tsx') return source
        if (id === 'virtual:terminal') return 'export const isHiddenTmuxSession=()=>false;export function TmuxTerminal(){return null}'
        if (id === 'virtual:style') return ''
        if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
      },
    }],
  })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const files = [
    'src/components/AgentPanel.tsx',
    'src/components/agent-session-grid.tsx',
    'src/components/WorktreeSlotDialog.tsx',
    'src/components/DockWorkspace.tsx',
    'packages/ui/src/select-field.tsx',
    'packages/ui/src/dialog-frame.tsx',
    'packages/ui/src/ConfirmDialog.tsx',
    'packages/ui/src/HoverTipLayer.tsx',
  ]
  const content = (await Promise.all(files.map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,+-]+/g))])

  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) {
      const phone = width < 768
      const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: phone, isMobile: phone })
      page.setDefaultTimeout(5_000)
      const errors: string[] = []
      const acquireBodies: unknown[] = []
      const integrateBodies: unknown[] = []
      let integrateAttempt = 0
      let slotState: 'idle' | 'in_use' = 'idle'
      let landedOnce = false
      let liveChangedFiles = ['src/app.ts', 'src/shared.ts']
      let blocked: { reason: string; files: string[] } | undefined
      let liveOverlaps: Array<{ slotId: string; files: string[] }> = []
      const branchBodies: unknown[] = []
      let ledger: { tabs: Array<Record<string, unknown>>; activeId: string | null } = {
        activeId: 'main-tab',
        tabs: [{ id: 'main-tab', label: 'Main Agent', renamed: true, runtime: 'codex', cwd: '/workspace' }],
      }

      page.on('pageerror', error => errors.push(error.message))
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text().slice(0, 400)) })

      await page.route('http://mew-wt-ui.test/**', async route => {
        const url = new URL(route.request().url())
        if (url.pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (url.pathname === '/api/user-ui/agent-tabs') {
          if (route.request().method() === 'PUT') {
            const { tabs, activeId } = route.request().postDataJSON()
            ledger = { tabs, activeId }
          }
          return route.fulfill({ json: { state: ledger, claims: [] } })
        }
        if (url.pathname === '/api/git/worktree-pool') {
          return route.fulfill({
            json: {
              supported: true,
              primaryRoot: '/workspace',
              defaultBranch: 'main',
              headCommit: 'abcdef1234567890',
              gitignoreProtected: true,
              primaryDirtyFiles: [],
              maxSlots: 4,
              slots: [{
                slotId: 'slot-1',
                slotIndex: 1,
                path: '/workspace/.worktrees/_pool/slot-1',
                state: slotState,
                baseRef: 'main',
                baseCommit: 'abcdef1234567890',
                headCommit: 'abcdef1234567890',
                dirty: slotState === 'in_use',
                changedFiles: slotState === 'in_use' ? liveChangedFiles : [],
                aheadCommits: 0,
                portOffset: 1,
                bootstrapStrategy: 'warm-reuse',
                bootstrapMs: 9,
                bootstrapLinked: ['.env', 'node_modules'],
                installGuardActive: true,
                overlappingSlots: slotState === 'in_use' ? liveOverlaps : [],
                autoLand: true,
                blocked,
              }],
              overlaps: slotState === 'in_use' && liveOverlaps.length ? [{ file: 'src/shared.ts', slots: ['main', 'slot-1'] }] : [],
            },
          })
        }
        if (url.pathname === '/api/git/worktree-pool/acquire') {
          acquireBodies.push(route.request().postDataJSON())
          slotState = 'in_use'
          return route.fulfill({
            json: {
              isolated: true,
              reason: 'requested',
              cwd: '/workspace/.worktrees/_pool/slot-1',
              durationMs: 11,
              slot: {
                slotId: 'slot-1',
                slotIndex: 1,
                path: '/workspace/.worktrees/_pool/slot-1',
                state: 'in_use',
                baseRef: 'main',
                baseCommit: 'abcdef1234567890',
                headCommit: 'abcdef1234567890',
                dirty: true,
                changedFiles: ['src/app.ts', 'src/shared.ts'],
                aheadCommits: 0,
                portOffset: 1,
                bootstrapStrategy: 'warm-reuse',
                bootstrapMs: 9,
                bootstrapLinked: ['.env', 'node_modules'],
                overlappingSlots: [{ slotId: 'main', files: ['src/shared.ts'] }],
              },
            },
          })
        }
        if (url.pathname === '/api/git/worktree-pool/diff') {
          return route.fulfill({
            json: {
              slotId: 'slot-1',
              baseCommit: 'abcdef1234567890',
              headCommit: 'abcdef1234567890',
              files: landedOnce ? [{ path: 'debug.log', status: '??', additions: 12, deletions: 0, risky: true, riskReason: 'temporary/log artifact' }] : [
                { path: 'src/app.ts', status: 'M', additions: 4, deletions: 1 },
                { path: 'src/committed.ts', status: 'M', additions: 2, deletions: 0, committed: true },
                { path: 'src/shared.ts', status: 'M', additions: 1, deletions: 1 },
                { path: 'debug.log', status: '??', additions: 12, deletions: 0, risky: true, riskReason: 'temporary/log artifact' },
              ],
              diff: 'diff --git a/src/app.ts b/src/app.ts\n@@ -1 +1 @@\n-old\n+new\n',
              truncated: false,
            },
          })
        }
        if (url.pathname === '/api/git/worktree-pool/branch') {
          branchBodies.push(route.request().postDataJSON())
          return route.fulfill({ json: { slotId: 'slot-1', branch: 'work/slot-1-20261226-abcd', commit: 'abcdef1234567890' } })
        }
        if (url.pathname === '/api/git/worktree-pool/integrate') {
          integrateBodies.push(route.request().postDataJSON())
          integrateAttempt++
          if (integrateAttempt === 1) {
            return route.fulfill({
              json: {
                ok: false,
                strategy: 'fast-forward',
                released: false,
                durationMs: 25,
                verified: { command: 'npm test', ok: false, durationMs: 20, outputTail: 'FAIL expected 2 got 1' },
                conflict: { files: [], summary: 'Verification command failed: npm test', repairPrompt: 'Fix FAIL expected 2 got 1 in slot-1' },
              },
            })
          }
          if (integrateAttempt === 2) {
            landedOnce = true
            return route.fulfill({ json: { ok: true, strategy: 'fast-forward', mergedCommit: '11223344', released: false, remainingFiles: ['debug.log'], durationMs: 18 } })
          }
          slotState = 'idle'
          return route.fulfill({
            json: { ok: true, strategy: 'fast-forward', mergedCommit: '55667788', released: true, durationMs: 18 },
          })
        }
        if (url.pathname === '/api/cmd-buttons') return route.fulfill({ json: { commands: [{ name: 'Tests', command: 'npm test' }] } })
        if (url.pathname === '/api/agent-runtimes') return route.fulfill({ json: { runtimes: [{ id: 'codex', installed: true }, { id: 'claude', installed: true }] } })
        if (url.pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
        if (url.pathname === '/api/updates/status') return route.fulfill({ json: { items: [], job: { running: false, items: [] } } })
        if (url.pathname === '/api/projects') return route.fulfill({ json: [] })
        if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [], count: 0 } })
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style></head><body><div id="root"></div><script src="/app.js"></script></body></html>` })
      })

      await page.goto('http://mew-wt-ui.test/')
      await page.locator('[data-agent-session-card="main-tab"] [data-agent-session-state="running"]').waitFor()

      // Isolation lives on the session composer. A failed attempt keeps the session and can be retried.
      await page.locator('[data-agent-session-add]').click()
      const toggle = page.locator('[data-worktree-isolation-toggle]:visible').first()
      await toggle.waitFor()
      assert.equal(await toggle.getAttribute('aria-pressed'), 'true')
      await toggle.click()
      assert.equal(await toggle.getAttribute('aria-pressed'), 'false')
      await page.route('**/api/git/worktree-pool/acquire', route => route.fulfill({ status: 409, json: { error: 'Slot unavailable' } }), { times: 1 })
      const failed = page.waitForResponse('**/api/git/worktree-pool/acquire')
      await toggle.click()
      assert.equal((await failed).status(), 409)
      await page.waitForFunction('document.querySelector("[data-worktree-isolation-toggle]:enabled") !== null')
      assert.equal(await toggle.getAttribute('aria-pressed'), 'false')
      assert.match(errors.shift() ?? '', /status of 409/)
      assert.match(errors.shift() ?? '', /Slot unavailable/)

      // The grid footer identifies the working folder. Automatic landing needs no warning in the session bar.
      const barBadge = page.locator('[data-agent-tab-bar="agent"] [data-worktree-slot-badge="slot-1"]')
      const refreshPool = 'window.dispatchEvent(new CustomEvent("mew:worktree-pool-changed", { detail: { workspacePath: "/workspace" } }))'
      const acquired = page.waitForResponse('**/api/git/worktree-pool/acquire')
      await toggle.click()
      await acquired
      await page.locator('[data-agent-composer] [contenteditable="true"]:visible').waitFor()
      assert.equal(acquireBodies.length, 1)
      const refreshed = page.waitForResponse('**/api/git/worktree-pool')
      await page.evaluate(refreshPool)
      await refreshed
      await page.waitForTimeout(100)
      assert.equal(await page.locator('[data-worktree-slot-badge]').count(), 0)
      assert.equal(await page.locator('[data-agent-tab-bar=agent]').getByText('slot-1', { exact: true }).count(), 0)

      // A landing that needs attention appears live.
      liveChangedFiles = ['src/app.ts', 'src/shared.ts', 'src/extra.ts']
      liveOverlaps = [{ slotId: 'main', files: ['src/shared.ts'] }]
      blocked = { reason: 'main_changes', files: ['src/shared.ts'] }
      await page.evaluate(refreshPool)
      await barBadge.waitFor()
      assert.equal(await barBadge.textContent(), '합치기 대기3')
      assert.equal(await barBadge.getAttribute('aria-label'), 'main에서 같은 부분을 수정 중입니다. 커밋하면 자동으로 합칩니다')

      // Click the slot badge in the panel bar while the conversation popup is open -> opens WorktreeSlotDialog.
      await page.locator('[data-agent-tab-bar="agent"] [data-worktree-slot-badge="slot-1"]').click()
      const dialog = page.locator('[data-worktree-slot-dialog="slot-1"]')
      await dialog.waitFor()
      assert.equal(await dialog.locator('select').count(), 0, 'WorktreeSlotDialog must use SelectField, never native <select>')
      await dialog.locator('[data-worktree-overlap-warning]').waitFor()
      // Risky temp file is auto-unchecked and tagged while normal files stay checked.
      await dialog.locator('[data-worktree-file-row="debug.log"][data-worktree-risky="true"] [data-worktree-risky-badge]').waitFor()
      assert.equal(await dialog.locator('[data-worktree-file-row="debug.log"] input[type="checkbox"]').isChecked(), false)
      assert.equal(await dialog.locator('[data-worktree-file-row="src/app.ts"] input[type="checkbox"]').isChecked(), true)
      const committed = dialog.locator('[data-worktree-file-row="src/committed.ts"] input[type="checkbox"]')
      assert.deepEqual([await committed.isChecked(), await committed.isDisabled()], [true, true], 'slot commits land as a whole')
      await dialog.locator('[data-worktree-diff-toggle]').click()
      await dialog.locator('[data-worktree-diff-body]').waitFor()

      // Landing takes unselected files off the disk for a moment, so it waits for the slot's own agent.
      const land = dialog.locator('[data-worktree-integrate-btn]')
      const slotTab = (acquireBodies[0] as { tabId: string }).tabId
      await page.evaluate(`window.sockets[${JSON.stringify(slotTab)}].work(true)`)
      await dialog.locator('[data-worktree-agent-busy]').waitFor()
      assert.equal(await land.isDisabled(), true)
      await page.evaluate(`window.sockets[${JSON.stringify(slotTab)}].work(false)`)
      await dialog.locator('[data-worktree-agent-busy]').waitFor({ state: 'detached' })

      // 1-click auto-named PR branch creation works without typing a branch name.
      await dialog.locator('[data-worktree-branch-btn]').click()
      await dialog.locator('[data-worktree-branch-confirm-btn]').click()
      await dialog.getByText('브랜치 work/slot-1-20261226-abcd를 생성했습니다').waitFor()
      assert.equal(branchBodies.length, 1)

      // First integration fails verification -> offers 1-click repair handoff to the slot agent.
      await dialog.locator('[data-worktree-integrate-btn]').click()
      await dialog.locator('[data-worktree-integrate-failure]').waitFor()
      assert.deepEqual((integrateBodies[0] as { files?: string[] }).files, ['src/app.ts', 'src/committed.ts', 'src/shared.ts'], 'risky debug.log is excluded from integrate payload')
      await dialog.locator('[data-worktree-repair-btn]').click()
      await page.waitForFunction('window.messages.some(m => m.type === "prompt" && String(m.text).includes("Fix FAIL expected 2 got 1"))')

      // Reopen slot dialog and land. The unselected file stays, so the slot and its session stay open and say so.
      await page.locator('[data-agent-tab-bar="agent"] [data-worktree-slot-badge="slot-1"]').click()
      await dialog.waitFor()
      await land.click()
      await dialog.getByText('선택하지 않은 파일 1개는 슬롯에 남아 있습니다').waitFor()
      await dialog.locator('[data-worktree-file-row="debug.log"]').waitFor()
      assert.deepEqual(await dialog.locator('[data-worktree-file-row]').evaluateAll(rows => rows.map(row => row.getAttribute('data-worktree-file-row'))), ['debug.log'])
      assert.equal(await page.locator('[data-agent-session-card]').count(), 2)

      // Landing the rest finishes the slot and closes its session.
      await dialog.locator('[data-worktree-file-row="debug.log"] input[type="checkbox"]').check()
      await land.click()
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(integrateBodies.length, 3)
      assert.equal(await page.locator('[data-agent-session-card]').count(), 1, 'integrated slot session closes cleanly')
      assert.deepEqual(errors, [])
      await page.close()
    }

    // Main Write Lease: where a message goes when another session is already working in main.
    const SLOT = '/workspace/.worktrees/_pool/slot-1'
    const slot = (slotId: string, state: string) => ({
      slotId, slotIndex: 1, path: SLOT, state, baseRef: 'main', baseCommit: 'abcdef1234567890', headCommit: 'abcdef1234567890',
      dirty: false, changedFiles: ['src/left.ts'], aheadCommits: 0, portOffset: 1, bootstrapStrategy: 'warm-reuse', bootstrapMs: 6, bootstrapLinked: [], overlappingSlots: [],
    })
    const tab = (id: string, cwd = '/workspace') => ({ id, label: id, renamed: true, runtime: 'codex', cwd })
    const open = async (options: { tabs: object[]; pool?: object; discovery?: Promise<void>; acquire?: { status?: number; json: object } }) => {
      const page = await browser.newPage({ viewport: { width: 1100, height: 844 } })
      page.setDefaultTimeout(8_000)
      const errors: string[] = []
      const acquireBodies: Array<{ mode?: string }> = []
      let ledger = { activeId: 'main-tab', tabs: options.tabs }
      page.on('pageerror', error => errors.push(error.message))
      const saved = () => ledger.tabs as Array<{ id: string; worktreeSlot?: string; sessionIds?: Record<string, string> }>
      await page.route('http://mew-wt-lease.test/**', async route => {
        const url = new URL(route.request().url())
        if (url.pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (url.pathname === '/api/user-ui/agent-tabs') {
          if (route.request().method() === 'PUT') {
            const { tabs, activeId } = route.request().postDataJSON()
            ledger = { tabs, activeId }
          }
          return route.fulfill({ json: { state: ledger, claims: [] } })
        }
        if (url.pathname === '/api/git/worktree-pool') {
          await options.discovery
          return route.fulfill({
            json: {
              supported: true, primaryRoot: '/workspace', defaultBranch: 'main', headCommit: 'abcdef1234567890',
              gitignoreProtected: true, primaryDirtyFiles: [], maxSlots: 4, slots: [], overlaps: [], ...options.pool,
            },
          })
        }
        if (url.pathname === '/api/git/worktree-pool/acquire') {
          acquireBodies.push(route.request().postDataJSON())
          // Long enough for a second message to arrive while the tab is still moving.
          await new Promise(resolve => setTimeout(resolve, 300))
          return route.fulfill(options.acquire!)
        }
        if (url.pathname === '/api/git/worktree-pool/diff') return route.fulfill({ json: { slotId: 'slot-2', baseCommit: 'a', headCommit: 'a', files: [], diff: '', truncated: false } })
        if (url.pathname === '/api/agent-runtimes') return route.fulfill({ json: { runtimes: [{ id: 'codex', installed: true }] } })
        if (url.pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
        if (url.pathname === '/api/updates/status') return route.fulfill({ json: { items: [], job: { running: false, items: [] } } })
        if (url.pathname === '/api/projects') return route.fulfill({ json: [] })
        if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [], count: 0 } })
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style></head><body><div id="root"></div><script src="/app.js"></script></body></html>` })
      })
      await page.goto('http://mew-wt-lease.test/')
      await page.locator('[data-agent-session-card="main-tab"] [data-agent-session-state="running"]').waitFor()
      return { page, errors, acquireBodies, saved }
    }

    const moved = { isolated: true, reason: 'main_busy', cwd: SLOT, durationMs: 8, slot: slot('slot-1', 'in_use') }
    // A new tab can submit before pool discovery or any busy notifications arrive.
    {
      let finishDiscovery!: () => void
      const discovery = new Promise<void>(resolve => { finishDiscovery = resolve })
      const { page, errors, acquireBodies } = await open({
        tabs: [tab('main-tab')], discovery,
        pool: { primaryDirtyFiles: ['draft.ts'] }, acquire: { json: moved },
      })
      await page.locator('[data-agent-session-add]').click()
      const editor = page.locator('[data-agent-composer] [contenteditable="true"]:visible')
      await editor.fill('New session with dirty main')
      await editor.press('Control+Enter')
      await page.getByText('격리 슬롯을 기다리는 중입니다.', { exact: false }).waitFor()
      assert.equal(await page.evaluate('window.messages.some(m=>m.type==="prompt")'), false)
      assert.equal(acquireBodies.length, 0)
      finishDiscovery()
      await page.waitForFunction('window.messages.some(m=>m.type==="prompt")')
      assert.deepEqual(await page.evaluate('window.messages.filter(m=>m.type==="prompt").map(m=>m.cwd)'), [SLOT])
      assert.equal(acquireBodies.length, 1)
      assert.deepEqual(errors, [])
      await page.close()
    }
    const scenarios = [
      { name: 'an idle session moves', from: 'idle-main', acquire: { json: moved }, acquired: 1, cwd: SLOT },
      { name: 'a running session finishes before moving', from: 'main-tab-2', acquire: { json: moved }, acquired: 1, cwd: SLOT },
      { name: 'a session in another folder is left alone', from: 'idle-main', tabCwd: '/elsewhere', acquired: 0, cwd: '/elsewhere' },
    ]
    await Promise.all(scenarios.map(async ({ name, from, acquire, acquired, cwd, tabCwd }) => {
      const { page, errors, acquireBodies, saved } = await open({ tabs: [tab('main-tab'), tab(from, tabCwd)], acquire })
      await page.locator(`[data-agent-session-card="${from}"] [data-agent-session-open]`).press('Enter')
      const editor = page.locator('[data-agent-session-host]:is([data-agent-session-host="chat"],[data-agent-session-host="composer"]) [data-agent-composer] [contenteditable="true"]')
      await editor.waitFor()
      await page.waitForFunction(`window.sockets[${JSON.stringify(from)}]?.readyState === 1`)
      for (const text of ['Refactor sidebar safely', 'Then update its test']) {
        await editor.focus()
        await page.keyboard.type(text)
        await page.keyboard.press('Control+Enter')
      }
      if (from === 'main-tab-2') {
        assert.equal(acquireBodies.length, 0)
        assert.equal(await page.evaluate('window.messages.some(m=>m.type==="prompt" || m.type==="close_session")'), false)
        await page.evaluate('window.sockets["main-tab-2"].work(false)')
      }
      await page.waitForFunction('window.messages.filter(message => message.type === "prompt").length >= 2')
      await page.waitForTimeout(200)
      const mine = (await page.evaluate('window.messages') as Array<{ tab: string; type: string; text?: string; cwd: string }>).filter(message => message.tab === from)
      assert.ok(mine.filter(message => message.type === 'prompt').every(message => message.cwd === cwd), name)
      const prompts = mine.filter(message => message.type === 'prompt').map(message => message.text)
      const closed = mine.filter(message => message.type === 'close_session').length
      const query = Object.fromEntries(new URL(await page.evaluate(`window.sockets[${JSON.stringify(from)}].url`) as string).searchParams)
      assert.deepEqual(prompts, ['Refactor sidebar safely', 'Then update its test'], `${name}: each message arrives once, in order`)
      assert.equal(query.cwd, cwd, name)
      assert.equal(acquireBodies.length, acquired, name)
      assert.equal(closed, cwd === SLOT ? 1 : 0, `${name}: only a moved session is restarted`)
      if (cwd === SLOT) {
        assert.equal(acquireBodies[0].mode, 'isolated', 'a prompt must wait for its own checkout')
        // The old session belongs to another folder: continue its conversation instead of resuming its ID.
        assert.deepEqual([query.continue, query.resume], ['codex:' + from + '-session', undefined])
        while (!saved().find(item => item.id === from)?.worktreeSlot) await page.waitForTimeout(50)
        assert.deepEqual(saved().find(item => item.id === from)?.sessionIds, {
          '["codex","/workspace"]': from + '-session', [JSON.stringify(['codex', SLOT])]: from + '-slot-session',
        }, 'each folder keeps its own session')
      }
      assert.deepEqual(errors, [], name)
      await page.close()
    }))

    // A first submission must wait even without another busy tab or enrollment.
    for (const verifiedLanding of [false, true]) {
      const options = {
        tabs: [tab('main-tab'), tab('isolated')],
        pool: { verifiedLanding, primaryDirtyFiles: ['unfinished.ts'], slots: [{
          ...slot('slot-1', 'in_use'), autoLand: true, landing: { phase: 'repairing', checks: 0, repairs: 1, id: 'job' },
        }] },
        acquire: { status: 409, json: { error: 'busy' } as object },
      }
      const view = await open(options)
      const { page, acquireBodies } = view
      await page.evaluate('window.sockets["main-tab"].work(false)')
      await page.locator('[data-agent-session-card="isolated"] [data-agent-session-open]').press('Enter')
      const editor = page.locator('[data-agent-session-host]:is([data-agent-session-host="chat"],[data-agent-session-host="composer"]) [data-agent-composer] [contenteditable="true"]')
      await editor.focus()
      await page.keyboard.type('Only in isolation')
      await page.keyboard.press('Control+Enter')
      await page.getByText('격리 슬롯을 기다리는 중입니다.', { exact: false }).waitFor()
      assert.equal(await page.evaluate('window.messages.filter(m=>m.type==="prompt").length'), 0)
      options.acquire = { status: 200, json: moved }
      await page.waitForFunction('window.messages.some(m=>m.type==="prompt")')
      assert.equal(await page.evaluate('new URL(window.sockets.isolated.url).searchParams.get("cwd")'), SLOT)
      assert.equal(await page.evaluate('window.messages.filter(m=>m.type==="prompt").length'), 1)
      assert.ok(acquireBodies.every(body => body.mode === 'isolated'))
      if (verifiedLanding) await page.locator('[data-worktree-landing="repairing"]:visible').first().waitFor()
      assert.deepEqual(view.errors, [])
      await page.close()
    }

    // Waiting cannot fix a full disk: say so, stop asking, and keep the message until the user decides.
    for (const choice of ['다시 시도', '기본 폴더에서 보내기']) {
      const options = { tabs: [tab('main-tab'), tab('blocked')], acquire: { status: 507, json: { error: 'full', code: 'no_space' } as object } }
      const { page, errors, acquireBodies } = await open(options)
      await page.locator('[data-agent-session-card="blocked"] [data-agent-session-open]').press('Enter')
      const editor = page.locator('[data-agent-session-host]:is([data-agent-session-host="chat"],[data-agent-session-host="composer"]) [data-agent-composer] [contenteditable="true"]')
      await editor.focus()
      await page.keyboard.type('Kept message')
      await page.keyboard.press('Control+Enter')
      const notice = page.locator('[data-slot-wait="stopped"]')
      await notice.getByText('디스크 공간이 부족해', { exact: false }).waitFor()
      await page.waitForTimeout(1500)
      assert.equal(acquireBodies.length, 1, 'no automatic retry')
      assert.equal(await page.evaluate('window.messages.some(m=>m.type==="prompt")'), false)
      options.acquire = { status: 200, json: moved }
      await notice.getByRole('button', { name: choice }).click()
      await page.waitForFunction('window.messages.some(m=>m.type==="prompt")')
      assert.deepEqual(await page.evaluate('window.messages.filter(m=>m.type==="prompt").map(m=>[m.text,m.cwd])'), [['Kept message', choice === '다시 시도' ? SLOT : '/workspace']])
      assert.deepEqual(errors, [])
      await page.close()
    }

    // Shared files alone stay quiet. Edits that would not merge are shown while both sessions still run.
    {
      const overlapping = (conflicts?: string[]) => ({ slots: [{ ...slot('slot-1', 'in_use'), autoLand: true, overlappingSlots: [{ slotId: 'slot-2', files: ['src/left.ts'], conflicts }] }] })
      for (const conflicts of [undefined, ['src/left.ts']]) {
        const { page, errors } = await open({ tabs: [tab('main-tab'), { ...tab('editing', SLOT), worktreeSlot: 'slot-1' }], pool: overlapping(conflicts) })
        const badge = page.locator('[data-agent-session-card="editing"] [data-worktree-slot-badge]')
        if (conflicts) {
          await badge.waitFor()
          assert.match((await badge.textContent())!, /충돌 가능/)
          assert.match((await badge.getAttribute('aria-label'))!, /src\/left\.ts/)
        } else {
          await page.waitForTimeout(300)
          assert.equal(await badge.count(), 0)
        }
        assert.deepEqual(errors, [])
        await page.close()
      }
    }

    // The server's repair request is not shown as something the user said, and its turn is a status line until opened.
    {
      const { page, errors } = await open({ tabs: [tab('main-tab'), { ...tab('repairing', SLOT), worktreeSlot: 'slot-1' }], pool: { slots: [{ ...slot('slot-1', 'in_use'), autoLand: true }] } })
      const emit = (event: object) => page.evaluate(`window.sockets.repairing.emit(${JSON.stringify(event)})`)
      const say = (role: string, text: string) => emit({ type: 'update', update: { sessionUpdate: role + '_message_chunk', content: { type: 'text', text } } })
      const card = page.locator('[data-agent-session-card="repairing"]')
      await card.locator('[data-agent-session-open]').press('Enter')
      await page.waitForFunction('window.sockets.repairing?.readyState === 1')
      await page.waitForTimeout(100)
      await say('user', 'My question'); await emit({ type: 'turn_start', startedAt: Date.now() }); await say('agent', 'My answer')
      await emit({ type: 'turn_end', stopReason: 'end_turn', durationMs: 1000 })
      await page.evaluate('window.sockets.repairing.work(true)')
      await say('user', landingRepairPrompt('main', ['src/left.ts'])); await emit({ type: 'turn_start', startedAt: Date.now() })
      await card.getByText('main에 병합 중…').waitFor()
      assert.equal(await card.getByText('Your finished work', { exact: false }).count(), 0)
      const line = page.locator('[data-agent-landing-repair]')
      await line.getByText('main에 병합 중…').waitFor()
      assert.equal(await page.locator('[data-agent-question]').count(), 1, 'only the user\'s own question has a bubble')
      assert.equal(await page.locator('[data-agent-turn]').count(), 1)
      await say('agent', 'Rebased and resolved')
      await emit({ type: 'turn_end', stopReason: 'end_turn', durationMs: 1000 })
      await page.evaluate('window.sockets.repairing.work(false)')
      await line.getByText('main과의 충돌 해결 완료').waitFor()
      await line.click()
      await page.locator('.mew-agent-markdown').getByText('Rebased and resolved').waitFor()
      assert.deepEqual(errors, [])
      await page.close()
    }

    // A slot whose session was closed sits on the grid, not in the picker. The picker does not recommend a slot that would miss uncommitted changes.
    const empty = { ...slot('slot-3', 'in_use'), changedFiles: [] }
    const { page, errors } = await open({ tabs: [tab('main-tab')], pool: { primaryDirtyFiles: ['src/wip.ts'], slots: [slot('slot-2', 'in_use'), empty] } })
    const orphans = page.locator('[data-agent-project-orphans] [data-worktree-slot-badge]')
    await orphans.waitFor()
    assert.deepEqual(await orphans.evaluateAll(items => items.map(item => item.getAttribute('data-worktree-slot-badge'))), ['slot-2'], 'a slot without work is not shown')
    await page.locator('[data-agent-session-add]').click()
    assert.equal(await page.locator('[data-agent-new-session] [data-worktree-isolation-toggle]').count(), 0)
    await page.locator('[data-agent-composer-toggles] [data-tip*="1"]:visible').first().waitFor()
    assert.equal(await page.locator('[data-agent-new-session] [data-worktree-slot-badge]').count(), 0)
    await page.keyboard.press('Escape')
    await page.locator('[data-agent-composer]:visible').first().waitFor({ state: 'hidden' })
    await orphans.click()
    await page.locator('[data-worktree-slot-dialog="slot-2"]').waitFor()
    assert.deepEqual(errors, [])
    await page.close()

    // Closing a session lands its finished work first and asks only about what is left.
    const inSlot = { ...tab('slot-tab', SLOT), worktreeSlot: 'slot-1' }
    const pool = (state: string, extra: object = {}) => ({ supported: true, primaryRoot: '/workspace', defaultBranch: 'main', headCommit: 'abcdef1234567890', gitignoreProtected: true, primaryDirtyFiles: [], maxSlots: 4, overlaps: [], slots: [{ ...slot('slot-1', state), autoLand: true, ...extra }] })
    const closing = async (left: object, legacy = false) => {
      const view = await open({ tabs: [tab('main-tab'), inSlot], pool: legacy ? left : pool('in_use') })
      let asked = 0
      await view.page.route('**/api/git/worktree-pool/land', route => { asked++; return legacy ? route.fulfill({ status: 404, json: { error: 'missing' } }) : route.fulfill({ json: left }) })
      const card = view.page.locator('[data-agent-session-card="slot-tab"]')
      await card.getByRole('button', { name: '세션 닫기' }).click()
      return { ...view, card, asked: () => asked }
    }
    const landed = await closing(pool('in_use', { changedFiles: [] }))
    await landed.card.waitFor({ state: 'detached' })
    assert.equal(landed.asked(), 1)
    assert.equal(await landed.page.getByRole('dialog').count(), 0)
    await landed.page.close()

    for (const legacy of [false, true]) {
      const stuck = await closing(pool('in_use', { blocked: { reason: 'conflict', files: ['src/left.ts'] } }), legacy)
      const dialog = stuck.page.getByRole('dialog')
      await dialog.getByText('main에 합치지 못한 변경이 있습니다').waitFor()
      assert.match((await dialog.textContent())!, /에이전트가 해결할 수 없습니다.*파일 1개는 지워지지 않고/)
      await dialog.getByRole('button', { name: '취소' }).click()
      await dialog.waitFor({ state: 'detached' })
      assert.equal(await stuck.card.count(), 1)
      if (!legacy) {
        await stuck.card.getByRole('button', { name: '세션 닫기' }).click()
        await dialog.getByRole('button', { name: '닫기', exact: true }).click()
        await stuck.card.waitFor({ state: 'detached' })
        await stuck.page.locator('[data-agent-project-orphans] [data-worktree-slot-badge="slot-1"]').waitFor()
      }
      assert.deepEqual(stuck.errors, [])
      await stuck.page.close()
    }
  } finally {
    await browser.close()
  }
})
