import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('the agent session grid scopes cards, new sessions and @ mentions to their projects', { timeout: 90_000 }, async () => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {DockWorkspace} from '${root}/src/components/DockWorkspace.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');window.messages=[];window.sockets={};window.openedProjects=[];
class Socket {
 static OPEN=1;readyState=0;
 constructor(url){this.url=url;const q=new URL(url).searchParams;this.tab=q.get('tab');this.cwd=q.get('cwd');window.sockets[this.cwd+'::'+this.tab]=this;setTimeout(()=>this.open(),0)}
 emit(value){this.onmessage?.({data:JSON.stringify(value)})}
 open(){this.readyState=1;this.onopen?.();const text=(role,text)=>({type:'update',update:{sessionUpdate:role+'_message_chunk',content:{type:'text',text}}});
  this.emit({type:'replay',restored:true,events:[text('user','Q '+this.cwd),{type:'turn_start'},text('agent','A '+this.cwd),{type:'turn_end',stopReason:'end_turn'}]});
  this.emit({type:'meta',meta:{sessionId:this.tab+'-session',startedAt:new Date().toISOString(),turns:1,busy:false,queued:[],usage:null,canLoad:true,canList:true}})}
 send(raw){window.messages.push({tab:this.tab,cwd:this.cwd,...JSON.parse(raw)})}
 close(){this.readyState=3;this.onclose?.()}
}
window.WebSocket=Socket;
function Fixture(){
 const [project,setProject]=React.useState('alpha');
 window.switchProject=setProject;
 const [layout,setLayout]=React.useState({version:1,groups:[{id:'agent',kind:'agent'}],tabs:{},active:{},tree:{id:'agent'}});
 return <div style={{height:'100%',position:'relative',display:'flex'}}><DockWorkspace value={layout} onChange={setLayout} foreground="agent" apiRef={null} onEditorDrop={()=>'main'}><AgentPanel key={project} agentOpen project={project} workspacePath={'/ws/'+project} otherProjectPaths={['/ws/beta',project==='alpha'?'/ws/empty':'/ws/alpha']} tree={[{type:'file',name:'alpha.ts',path:'alpha.ts'}]} focusedFilePath="focused-alpha.ts" onOpenFile={()=>{}} onOpenGuidanceFile={()=>{}} onOpenProject={p=>window.openedProjects.push(p)} onClose={()=>{}} /></DockWorkspace></div>;
}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const bundle = await build({
    input: 'virtual:multi-grid.tsx',
    write: false,
    platform: 'browser',
    onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning) },
    output: { format: 'iife', codeSplitting: false },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    plugins: [{
      name: 'fixture',
      async resolveId(id, importer) {
        if (id === 'virtual:multi-grid.tsx') return id
        if (id === '@mew/tmux-term') return 'virtual:terminal'
        if (id.endsWith('.css')) return 'virtual:style'
        if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
      },
      async load(id) {
        if (id === 'virtual:multi-grid.tsx') return source
        if (id === 'virtual:terminal') return 'export const isHiddenTmuxSession=()=>false;export function TmuxTerminal(){return null}'
        if (id === 'virtual:style') return ''
        if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
      },
    }],
  })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const files = ['src/components/AgentPanel.tsx', 'src/components/agent-session-grid.tsx', 'src/components/other-project-agent-sync.tsx', 'src/components/DockWorkspace.tsx', 'src/components/MentionTextarea.tsx']
  const content = (await Promise.all(files.map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,+-]+/g))])
  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) {
      const phone = width < 768
      const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: phone, isMobile: phone })
      page.setDefaultTimeout(5000)
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      type Tab = { id: string; label: string; runtime: string; cwd: string; title?: string; renamed?: boolean; sessionIds?: Record<string, string> }
      const sid = (runtime: string, cwd: string, id: string) => ({ [JSON.stringify([runtime, cwd])]: `${id}-session` })
      const ledgers: Record<string, { tabs: Tab[]; activeId: string | null }> = {
        '/ws/alpha': { activeId: 'a1', tabs: [
          { id: 'a1', label: 'Claude', runtime: 'claude', cwd: '/ws/alpha', title: 'Alpha session', sessionIds: sid('claude', '/ws/alpha', 'a1') },
        ] },
        '/ws/beta': { activeId: 'b1', tabs: [
          { id: 'b1', label: 'Codex', runtime: 'codex', cwd: '/ws/beta', title: 'Beta session', sessionIds: sid('codex', '/ws/beta', 'b1') },
        ] },
        '/ws/gamma': { activeId: 'g1', tabs: [
          { id: 'g1', label: 'Codex', runtime: 'codex', cwd: '/ws/gamma', title: 'Gamma session', sessionIds: sid('codex', '/ws/gamma', 'g1') },
        ] },
      }
      const putRequests: Array<{ workspacePath: string; tabs: Tab[] }> = []
      const betaTrees: string[] = []
      let betaRootFile: string | null = 'beta.ts'
      let releaseDocs: () => void
      const delayedDocs = new Promise<void>(resolve => { releaseDocs = resolve })
      let releaseFailure: () => void
      const delayedFailure = new Promise<void>(resolve => { releaseFailure = resolve })
      await page.route('http://mew-multi-grid.test/**', async route => {
        const url = new URL(route.request().url())
        if (url.pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (url.pathname === '/api/user-ui/agent-tabs/workspaces') {
          return route.fulfill({ json: { workspaces: ledgers } })
        }
        if (url.pathname === '/api/user-ui/agent-tabs') {
          if (route.request().method() === 'PUT') {
            const body = route.request().postDataJSON()
            putRequests.push({ workspacePath: body.workspacePath, tabs: body.tabs })
            ledgers[body.workspacePath] = { tabs: body.tabs, activeId: body.activeId }
          }
          const ws = route.request().method() === 'PUT' ? route.request().postDataJSON().workspacePath : url.searchParams.get('workspace')!
          return route.fulfill({ json: { state: ledgers[ws] ?? null, claims: [] } })
        }
        if (url.pathname === '/api/user-ui/agent-tabs/cards') {
          const ws = url.searchParams.get('workspace')!
          if (ws === '/ws/gamma') {
            return route.fulfill({ json: { cards: [{ id: 'g1', runtime: 'codex', cwd: '/ws/gamma', sessionId: 'g1-session', busy: true, awaitingApproval: false, backgroundTasks: 0, question: 'Running Q', answer: 'Working', outcome: null }] } })
          }
          return route.fulfill({ json: { cards: [] } })
        }
        if (url.pathname === '/api/user-ui/agent-tabs/history') {
          const tab = url.searchParams.get('tab')!
          const text = (role: string, value: string) => ({ type: 'update', update: { sessionUpdate: `${role}_message_chunk`, content: { type: 'text', text: value } } })
          return route.fulfill({ json: { preview: { sessionId: `${tab}-session`, start: 0, events: [text('user', `Saved Q ${tab}`), { type: 'turn_start' }, text('agent', `Saved A ${tab}`), { type: 'turn_end', stopReason: 'end_turn' }] } } })
        }
        if (url.pathname === '/api/git/worktree-pool/acquire') {
          assert.match(decodeURIComponent(url.search), /\/ws\/beta/)
          assert.equal(route.request().postDataJSON().tabId, 'b1')
          const cwd = '/ws/beta/.worktrees/_pool/slot-2'
          return route.fulfill({ json: { isolated: true, cwd, slot: { slotId: 'slot-2', path: cwd } } })
        }
        if (url.pathname === '/api/git/worktree-pool/diff') {
          assert.match(decodeURIComponent(url.search), /\/ws\/beta/, 'the dialog reads the project that owns the slot')
          return route.fulfill({ json: { slotId: 'slot-1', baseCommit: 'a', headCommit: 'a', files: [{ path: 'left.ts', status: 'M', additions: 1, deletions: 0 }], diff: '', truncated: false } })
        }
        if (url.pathname === '/api/git/worktree-pool') {
          // Only a request scoped to beta may return beta's slots.
          const beta = decodeURIComponent(url.search).includes('/ws/beta')
          return route.fulfill({ json: { supported: true, primaryRoot: beta ? '/ws/beta' : '/ws/alpha', defaultBranch: 'main', headCommit: 'a', gitignoreProtected: true, primaryDirtyFiles: [], maxSlots: 4, overlaps: [], slots: beta ? [{
            slotId: 'slot-1', slotIndex: 1, path: '/ws/beta/.worktrees/_pool/slot-1', state: 'in_use', baseRef: 'main', baseCommit: 'a', headCommit: 'a', dirty: true, changedFiles: ['left.ts'],
            aheadCommits: 0, portOffset: 1, bootstrapStrategy: 'none', bootstrapMs: 1, bootstrapLinked: [], overlappingSlots: [], autoLand: true,
          }] : [] } })
        }
        if (url.pathname === '/api/agent-runtimes') return route.fulfill({ json: { runtimes: ['codex', 'claude'].map(id => ({ id, installed: true })) } })
        if (url.pathname === '/api/agent-cwd') {
          const reqPath = url.searchParams.get('path') || '/ws/alpha'
          return route.fulfill({ json: { cwd: reqPath } })
        }
        if (url.pathname === '/api/cmd-buttons') {
          const isBeta = decodeURIComponent(url.search).includes('/ws/beta')
          return route.fulfill({ json: { buttons: isBeta ? [{ name: 'Beta Check', command: 'echo beta', oneShot: false, running: false }] : [] } })
        }
        if (url.pathname === '/api/updates/status') return route.fulfill({ json: { items: [], job: { running: false, items: [] } } })
        if (url.pathname === '/api/projects') return route.fulfill({ json: [] })
        const beta = url.searchParams.get('mewWorkspacePath') === '/ws/beta' && url.searchParams.get('mewProjectPath') === '/ws/beta'
        if (url.pathname === '/api/tree') {
          if (!beta) return route.fulfill({ json: [] })
          const project = url.searchParams.get('project')!
          betaTrees.push(project)
          if (project === 'docs') await delayedDocs
          else assert.equal(url.searchParams.get('path'), '', 'only read the root directory')
          const name = project === 'docs' ? 'guide.md' : betaRootFile
          if (!name) {
            betaRootFile = 'retry.ts'
            await delayedFailure
            return route.fulfill({ status: 503, json: { error: 'unavailable' } })
          }
          const entries = [{ type: 'file', name, path: name }]
          if (project === '.workspace') entries.push({ type: 'dir', name: 'src', path: 'src' })
          return route.fulfill({ json: entries })
        }
        if (url.pathname === '/api/search/files') {
          return route.fulfill({ json: { results: [{ project: '.workspace', path: beta ? 'src/nested.ts' : 'nested-alpha.ts' }] } })
        }
        if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [], count: 0, workspaces: {} } })
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="${phone ? 'dark' : ''}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style></head><body><div id="root"></div><script src="/app.js"></script></body></html>` })
      })
      await page.goto('http://mew-multi-grid.test/')

      // Main project comes first, followed by otherProjectPaths (/ws/beta, /ws/empty), then discovered (/ws/gamma).
      const sections = page.locator('[data-agent-project-section]')
      await sections.nth(3).waitFor().catch(error => { throw new Error(`${error.message} ${JSON.stringify(errors)}`) })
      const sectionOrder = await sections.evaluateAll(items => items.map(item => item.getAttribute('data-agent-project-section')))
      assert.deepEqual(sectionOrder, ['/ws/alpha', '/ws/beta', '/ws/empty', '/ws/gamma'])
      assert.equal(await sections.nth(0).getAttribute('data-main'), 'true')

      // Only the current project's divider carries the accent, in its title and rule.
      const currentMarks = () => sections.evaluateAll(items => items.map(item => {
        const color = (selector: string, property: string) => {
          const element = item.querySelector(selector)!
          return element.ownerDocument.defaultView!.getComputedStyle(element).getPropertyValue(property)
        }
        return {
          current: item.querySelector('[data-agent-project-toggle]')!.getAttribute('aria-current'),
          title: color('[data-agent-project-toggle]', 'color'),
          rule: color('[data-agent-project-rule]', 'background-color'),
        }
      }))
      const [current, ...others] = await currentMarks()
      assert.equal(current.current, 'true')
      for (const other of others) {
        assert.equal(other.current, null)
        assert.notEqual(other.title, current.title)
        assert.notEqual(other.rule, current.rule)
      }

      // Never wrote an empty ledger merely by viewing /ws/empty.
      await page.waitForTimeout(100)
      assert.equal(putRequests.some(req => req.workspacePath === '/ws/empty'), false, 'viewing an empty project does not persist an empty ledger')

      // Switching projects remounts AgentPanel, including when the target has no sessions.
      const emptyToggle = page.locator('[data-agent-project-toggle="/ws/empty"]')
      await emptyToggle.click()
      assert.equal(await emptyToggle.getAttribute('aria-expanded'), 'false')
      await page.waitForFunction("localStorage.getItem('mew:agent-grid-collapsed-projects')?.includes('/ws/empty')")
      await page.evaluate("window.switchProject('empty')")
      const emptyMain = page.locator('[data-agent-project-section="/ws/empty"][data-main]')
      await emptyMain.locator('[data-agent-session-add]').waitFor()
      assert.equal(await emptyToggle.getAttribute('aria-expanded'), 'true')
      assert.equal(await sections.first().getAttribute('data-agent-project-section'), '/ws/empty')
      assert.deepEqual((await currentMarks()).map(mark => mark.current), ['true', null, null, null], 'the mark follows the opened project')
      const openButtons = () => page.locator('[data-agent-project-open]').evaluateAll(items => items.map(item => item.getAttribute('data-agent-project-open')))
      assert.ok(!(await openButtons()).includes('/ws/empty'), 'the current project has no open button')
      await page.evaluate("window.switchProject('alpha')")
      await page.locator('[data-agent-project-section="/ws/alpha"][data-main]').waitFor()
      await sections.nth(3).waitFor()
      assert.deepEqual(await openButtons(), ['/ws/beta', '/ws/empty', '/ws/gamma'], 'only other projects have an open button')

      // Cards are numbered continuously across expanded projects (alpha:1, beta:2, gamma:3).
      const cards = page.locator('[data-agent-session-card]')
      await cards.nth(2).waitFor()
      const cardOrder = () => cards.evaluateAll(items => items.map(item => `${item.getAttribute('data-agent-session-card')}:${item.querySelector('[data-agent-session-number]')!.textContent}`))
      assert.deepEqual(await cardOrder(), ['a1:1', 'b1:2', 'g1:3'])

      // Work left without a session sits at the right end of its own project's divider, outside the toggle.
      const orphan = page.locator('[data-agent-project-orphans] [data-worktree-slot-badge]')
      await orphan.waitFor()
      assert.equal(await page.locator('[data-agent-project-section="/ws/beta"] [data-agent-project-orphans]').count(), 1)
      const [badgeBox, sectionBox] = [(await orphan.boundingBox())!, (await sections.nth(1).boundingBox())!]
      assert.ok(Math.abs(badgeBox.x + badgeBox.width - sectionBox.x - sectionBox.width) <= 1)
      if (process.env.MEW_TEST_SHOT) await page.screenshot({ path: `${process.env.MEW_TEST_SHOT}-${width}.png` })
      await orphan.click()
      await page.locator('[data-worktree-slot-dialog="slot-1"]').waitFor()
      await page.keyboard.press('Escape')
      await page.locator('[data-worktree-slot-dialog="slot-1"]').waitFor({ state: 'detached' })
      assert.equal(await page.locator('[data-agent-project-toggle="/ws/beta"]').getAttribute('aria-expanded'), 'true')

      // Open-project and command buttons sit immediately to the right of the project title without toggling collapse.
      const betaToggleBox = (await page.locator('[data-agent-project-toggle="/ws/beta"]').boundingBox())!
      const betaOpenBtn = page.locator('[data-agent-project-open="/ws/beta"]')
      const betaCmdBtn = page.locator('[data-agent-project-commands="/ws/beta"] button[data-header-menu-trigger]')
      const betaOpenBox = (await betaOpenBtn.boundingBox())!
      const betaCmdBox = (await betaCmdBtn.boundingBox())!
      const badgeBox0 = (await orphan.boundingBox())!
      assert.ok(betaOpenBox.x >= betaToggleBox.x + betaToggleBox.width - 1, 'open button sits right of the project title')
      assert.ok(betaCmdBox.x >= betaOpenBox.x + betaOpenBox.width - 1, 'command button sits right of the open button')
      assert.ok(betaCmdBox.x + betaCmdBox.width < badgeBox0.x, 'both buttons sit left of the trailing orphan badge')
      await betaOpenBtn.click()
      assert.deepEqual(await page.evaluate('window.openedProjects'), ['/ws/beta'])
      assert.equal(await page.locator('[data-agent-project-toggle="/ws/beta"]').getAttribute('aria-expanded'), 'true')
      await betaCmdBtn.click()
      const cmdMenu = page.locator('[data-command-menu]')
      await cmdMenu.getByText('Beta Check', { exact: true }).waitFor()
      await page.keyboard.press('Escape')
      await cmdMenu.waitFor({ state: 'detached' })
      assert.equal(await page.locator('[data-agent-project-toggle="/ws/beta"]').getAttribute('aria-expanded'), 'true')

      // Collapsing /ws/gamma hides its card, persists in localStorage, and displays its running dot.
      const gammaToggle = page.locator('[data-agent-project-toggle="/ws/gamma"]')
      await gammaToggle.click()
      assert.equal(await gammaToggle.getAttribute('aria-expanded'), 'false')
      await page.locator('[data-agent-session-card="g1"]').waitFor({ state: 'detached' })
      await gammaToggle.getByRole('img', { name: '작업 중' }).waitFor()
      assert.deepEqual(JSON.parse((await page.evaluate("localStorage.getItem('mew:agent-grid-collapsed-projects')")) as string), ['/ws/gamma'])

      // Expanding /ws/gamma brings its card back.
      await gammaToggle.click()
      assert.equal(await gammaToggle.getAttribute('aria-expanded'), 'true')
      await page.locator('[data-agent-session-card="g1"]').waitFor()

      // Dragging or pressing Up cannot move another project above the pinned current project (/ws/alpha).
      const order = () => sections.evaluateAll(items => items.map(item => item.getAttribute('data-agent-project-section')))
      const betaToggle = page.locator('[data-agent-project-toggle="/ws/beta"]')
      if (!phone) {
        const from = (await betaToggle.boundingBox())!
        const to = (await page.locator('[data-agent-project-toggle="/ws/alpha"]').boundingBox())!
        await page.mouse.move(from.x + 40, from.y + from.height / 2)
        await page.mouse.down()
        await page.mouse.move(to.x + 40, to.y + 2, { steps: 8 })
        await page.mouse.up()
      } else {
        await betaToggle.press('ArrowUp')
      }
      assert.deepEqual(await order(), ['/ws/alpha', '/ws/beta', '/ws/empty', '/ws/gamma'])
      assert.equal(await betaToggle.getAttribute('aria-expanded'), 'true')

      // Dragging another divider reorders non-active projects below the current one, persists the order, and renumbers cards.
      if (!phone) {
        const from = (await gammaToggle.boundingBox())!
        const to = (await betaToggle.boundingBox())!
        await page.mouse.move(from.x + 40, from.y + from.height / 2)
        await page.mouse.down()
        await page.mouse.move(to.x + 40, to.y + 2, { steps: 8 })
        await page.mouse.up()
      } else {
        await gammaToggle.press('ArrowUp')
        await gammaToggle.press('ArrowUp')
      }
      assert.deepEqual(await order(), ['/ws/alpha', '/ws/gamma', '/ws/beta', '/ws/empty'])
      assert.equal(await gammaToggle.getAttribute('aria-expanded'), 'true')
      assert.deepEqual(await cardOrder(), ['a1:1', 'g1:2', 'b1:3'])
      assert.deepEqual(JSON.parse((await page.evaluate("localStorage.getItem('mew:agent-grid-project-order')")) as string), ['/ws/gamma', '/ws/beta', '/ws/empty'])

      // A saved order that puts another project first still keeps the current open project at the top on reload.
      await page.evaluate("localStorage.setItem('mew:agent-grid-project-order', JSON.stringify(['/ws/beta', '/ws/empty', '/ws/alpha', '/ws/gamma']))")
      const currentToggle = page.locator('[data-agent-project-toggle="/ws/alpha"]')
      await currentToggle.click()
      assert.equal(await currentToggle.getAttribute('aria-expanded'), 'false')
      await page.reload()
      await sections.nth(3).waitFor()
      assert.equal(await currentToggle.getAttribute('aria-expanded'), 'true')
      await cards.nth(2).waitFor()
      assert.deepEqual(await order(), ['/ws/alpha', '/ws/beta', '/ws/empty', '/ws/gamma'])

      // The grid/list view toggle sits in the center of the top bar while the overview shows.
      const layoutToggle = page.locator('[data-agent-tab-bar="agent"] [data-agent-grid-layout-toggle]')
      const gridButton = layoutToggle.locator('[data-agent-grid-layout="grid"]')
      const listButton = layoutToggle.locator('[data-agent-grid-layout="list"]')
      const gridBar = (await page.locator('[data-agent-tab-bar="agent"]').boundingBox())!
      const toggleBox = (await layoutToggle.boundingBox())!
      const usageBox = (await page.locator('[data-agent-bar-leading]').boundingBox())!
      const gridToolsBox = (await page.locator('[data-agent-bar-tools]').boundingBox())!
      assert.equal(await page.locator('[data-agent-grid-size]').count(), 0, 'the card size slider is removed')
      assert.ok(Math.abs(toggleBox.x + toggleBox.width / 2 - gridBar.x - gridBar.width / 2) <= 1, 'the layout toggle is centered in the bar')
      assert.ok(usageBox.x + usageBox.width <= toggleBox.x && toggleBox.x + toggleBox.width <= gridToolsBox.x, 'the layout toggle overlaps nothing')
      if (process.env.MEW_TEST_SHOT) await page.screenshot({ path: `${process.env.MEW_TEST_SHOT}-layout-${width}.png` })
      // Switching to list view under the floating composer keeps the highlighted row in view.
      await page.locator('[data-agent-session-card="g1"] [data-agent-session-compose]').click()
      await page.locator('[data-agent-session-host="composer"] [data-agent-composer]:visible').waitFor()
      await listButton.click()
      await page.waitForFunction(`(()=>{const grid=document.querySelector('[data-agent-session-grid]').getBoundingClientRect(),card=document.querySelector('[data-agent-session-card="g1"]').getBoundingClientRect(),composer=document.querySelector('[data-agent-session-host="composer"] [data-agent-composer]').getBoundingClientRect();return card.height<=42&&card.top>=grid.top&&card.bottom<=composer.top})()`)
      await gridButton.click()
      await page.locator('[data-agent-session-card="g1"] [data-agent-session-compose]').click()
      await page.locator('[data-agent-session-host="composer"]').waitFor({ state: 'hidden' })

      // Clicking /ws/empty's + cell opens a new session directly in /ws/empty.
      await page.locator('[data-agent-project-add="/ws/empty"]').click()
      const chat = page.locator('[data-agent-session-host="chat"][data-agent-session-workspace="/ws/empty"]')
      await chat.waitFor()
      await page.waitForFunction("Object.keys(window.sockets).some(key => key.startsWith('/ws/empty::'))")
      assert.ok(putRequests.some(req => req.workspacePath === '/ws/empty' && req.tabs.length === 1 && req.tabs[0].cwd === '/ws/empty'))

      // The top bar names the open session's project in its center, between the usage summary and the tools.
      const barProject = page.locator('[data-agent-bar-project]')
      const bar = (await page.locator('[data-agent-tab-bar="agent"]').boundingBox())!
      const nameBox = (await barProject.boundingBox())!
      const leadingBox = (await page.locator('[data-agent-bar-leading]').boundingBox())!
      const toolsBox = (await page.locator('[data-agent-bar-tools]').boundingBox())!
      assert.equal(await barProject.textContent(), 'empty')
      assert.equal(await layoutToggle.count(), 0, 'the project name replaces the layout toggle')
      assert.ok(Math.abs(nameBox.x + nameBox.width / 2 - bar.x - bar.width / 2) <= 1, 'the project name is centered in the bar')
      assert.ok(leadingBox.x + leadingBox.width <= nameBox.x && nameBox.x + nameBox.width <= toolsBox.x, 'the project name overlaps nothing')
      if (process.env.MEW_TEST_SHOT) await page.screenshot({ path: `${process.env.MEW_TEST_SHOT}-bar-${width}.png` })
      await page.keyboard.press('Escape')
      await chat.waitFor({ state: 'hidden' })
      assert.equal(await barProject.count(), 0, 'the grid names projects in its dividers instead')
      await layoutToggle.waitFor()
      await page.locator('[data-agent-session-card="a1"]').click()
      await page.locator('[data-agent-bar-project="/ws/alpha"]').waitFor()
      const tabs = page.locator('[data-agent-popup-tabs]').getByRole('tab')
      assert.equal(await tabs.count(), 1)
      assert.match((await tabs.first().textContent())!, /Alpha session/)
      await page.keyboard.press('Escape')
      await barProject.waitFor({ state: 'detached' })

      // The lifted card previews the number of the slot it will take.
      if (!phone) {
        await page.locator('[data-agent-project-add="/ws/empty"]').click()
        await page.locator('[data-agent-session-host="chat"][data-agent-session-workspace="/ws/empty"]:visible').waitFor()
        await page.keyboard.press('Escape')
        await chat.first().waitFor({ state: 'hidden' })
        const pair = page.locator('[data-agent-session-card][data-agent-session-workspace="/ws/empty"]')
        await pair.nth(1).waitFor()
        const first = (await pair.nth(0).boundingBox())!, second = (await pair.nth(1).boundingBox())!
        await page.mouse.move(first.x + first.width / 2, first.y + first.height * .7)
        await page.mouse.down()
        await page.mouse.move(second.x + second.width / 2, second.y + second.height * .7, { steps: 6 })
        assert.equal(await page.locator('[data-agent-session-drag-preview] span.tabular-nums').textContent(), '4')
        await page.keyboard.press('Escape')
        await page.mouse.up()
      }

      // Unsent composer text marks the card's message button with dots.
      const compose = page.locator('[data-agent-session-card="a1"] [data-agent-session-compose]')
      assert.equal(await compose.getAttribute('data-draft'), null)
      await compose.click()
      const input = page.locator('[data-agent-session-host="composer"]:visible [data-agent-composer] [contenteditable="true"], [data-agent-session-host="composer"]:visible [data-agent-composer] textarea').first()
      await input.fill('half typed')
      await page.locator('[data-agent-session-card="a1"] [data-agent-session-compose][data-draft]').waitFor()
      await input.press('ControlOrMeta+a')
      await input.press('Backspace')
      await page.locator('[data-agent-session-card="a1"] [data-agent-session-compose]:not([data-draft])').waitFor()
      await compose.click()

      // Renaming a card in /ws/beta updates /ws/beta's ledger.
      const betaCard = page.locator('[data-agent-session-card="b1"][data-agent-session-workspace="/ws/beta"]')
      await betaCard.locator('[data-agent-session-title]').dblclick()
      const titleInput = betaCard.locator('[data-agent-session-title-input]')
      await titleInput.fill('Beta renamed')
      await titleInput.press('Enter')
      await page.waitForTimeout(100)
      assert.equal(ledgers['/ws/beta'].tabs[0].label, 'Beta renamed')
      assert.equal(ledgers['/ws/beta'].tabs[0].renamed, true)

      // The floating composer can close while its @ menu is still portaled to the page.
      await compose.click()
      await input.fill('@')
      const alphaFile = page.getByRole('button', { name: 'focused-alpha.ts focused-alpha.ts', exact: true })
      await alphaFile.waitFor()
      await compose.click()
      await input.waitFor({ state: 'hidden' })

      assert.deepEqual(betaTrees, [], 'the grid and other sessions do not fetch beta files')
      const betaRootResponse = () => page.waitForResponse(response => {
        const url = new URL(response.url())
        return url.pathname === '/api/tree' && url.searchParams.get('mewWorkspacePath') === '/ws/beta'
          && url.searchParams.get('project') === '.workspace'
      })
      const prefetch = betaRootResponse()
      await betaCard.click()
      const betaInput = page.locator('[data-agent-session-host="chat"][data-agent-session-workspace="/ws/beta"] .cm-content')
      await betaInput.waitFor()
      await prefetch
      assert.deepEqual(betaTrees, ['.workspace'], 'the root loads before typing @')
      assert.deepEqual(await tabs.evaluateAll(items => items.map(item => item.getAttribute('data-agent-popup-tab'))), ['b1'])
      assert.equal(await alphaFile.count(), 0, 'a hidden composer must not leave its @ menu open')
      const docsRequest = page.waitForRequest(request => request.url().includes('/api/tree?project=docs'))
      await betaInput.fill('@')
      await docsRequest
      const betaFile = page.getByRole('button', { name: 'beta.ts beta.ts', exact: true })
      await betaFile.waitFor()
      await page.getByRole('button', { name: 'src src/', exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: /alpha\.ts/ }).count(), 0)
      assert.deepEqual(betaTrees, ['.workspace', 'docs'])
      releaseDocs!()
      await page.getByRole('button', { name: 'guide.md Documents/guide.md', exact: true }).waitFor()
      await betaFile.click()
      const token = betaInput.locator('[data-document-token]')
      assert.equal(await token.getAttribute('data-document-token'), '[[.workspace:beta.ts]]')
      await betaFile.waitFor({ state: 'detached' })
      await betaInput.focus()
      await betaInput.press('Control+End')
      await page.keyboard.insertText('@nested')
      await page.getByRole('button', { name: 'nested.ts src/nested.ts', exact: true }).click()
      assert.equal(await token.nth(1).getAttribute('data-document-token'), '[[.workspace:src/nested.ts]]')
      await betaInput.press('Control+Enter')
      await page.waitForFunction("window.messages.some(m => m.type === 'prompt' && m.tab === 'b1' && m.cwd === '/ws/beta/.worktrees/_pool/slot-2' && m.text === '[[.workspace:beta.ts]] [[.workspace:src/nested.ts]]')")
      assert.equal(betaTrees.filter(project => project === '.workspace').length, 1, 'reuse the shallow listing across mentions')
      await betaInput.fill('@')
      await betaFile.waitFor()
      betaRootFile = 'public.ts'
      await page.evaluate("window.dispatchEvent(new Event('mew:permissions-changed'))")
      const publicFile = page.getByRole('button', { name: 'public.ts public.ts', exact: true })
      await publicFile.waitFor()
      assert.equal(await betaFile.count(), 0)
      // Open @ while a permission refresh is still in flight and fails.
      await betaInput.press('Escape')
      await publicFile.waitFor({ state: 'detached' })
      await betaInput.fill('next ')
      betaRootFile = null
      const failed = betaRootResponse()
      const pending = page.waitForRequest(request => request.url().includes('/api/tree?project=.workspace'))
      await page.evaluate("window.dispatchEvent(new Event('mew:permissions-changed'))")
      await pending
      await betaInput.fill('next @')
      await page.getByRole('button', { name: 'guide.md Documents/guide.md', exact: true }).waitFor()
      releaseFailure!()
      assert.equal((await failed).status(), 503)
      await page.getByRole('button', { name: 'retry.ts retry.ts', exact: true }).waitFor()
      assert.equal(await publicFile.count(), 0)
      assert.equal(await page.getByRole('button', { name: /alpha\.ts/ }).count(), 0)

      // A project refresh can restore the same tab after its conversation has unmounted.
      const refreshBeta = () => page.evaluate("window.dispatchEvent(new CustomEvent('mew:agent-tabs-changed',{detail:{workspacePath:'/ws/beta'}}))")
      const betaLedger = ledgers['/ws/beta']
      ledgers['/ws/beta'] = { activeId: null, tabs: [] }
      await refreshBeta()
      await betaCard.waitFor({ state: 'detached' })
      await betaOpenBtn.click()
      ledgers['/ws/beta'] = betaLedger
      await refreshBeta()
      await betaCard.waitFor()
      assert.equal(await page.locator('[data-agent-popup-backdrop]').count(), 0, 'restoring a tab must not revive an empty popup')
      await betaCard.click()
      await betaInput.waitFor()

      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally {
    await browser.close()
  }
})
