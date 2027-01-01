import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('the layout toggle switches between grid cards and single-line borderless list rows and is remembered', { timeout: 60_000 }, async () => {
  const source = `import React, { useState } from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentGridLayoutToggle,AgentSessionGrid} from '${root}/src/components/agent-session-grid.tsx';
import {createSessionStore} from '${root}/src/utils/agent-session-items.ts';
import {writeAgentInputDraft} from '${root}/src/utils/agentInputDrafts.ts';
import {I18nProvider} from '${root}/src/i18n.tsx';
import {WorkspaceApiProvider} from '${root}/src/api/workspace-api-context.tsx';
localStorage.setItem('mew:locale','ko');
const longQ='Question text that should only appear in grid view and disappear in list view. '.repeat(6);
const longA='Answer summary that stays visible on one line with ellipsis when space runs out. '.repeat(6);
const initialTabs=[
  {id:'a',label:'Codex',runtime:'codex',cwd:'/workspace/mew-ide',title:'mew에서 가령 내가 localhost 포트를 열었을 때 확인',worktreeSlot:'slot-1'},
  {id:'b',label:'Claude',runtime:'claude',cwd:'/workspace/mew-ide',title:'탭 제목이 자꾸 바뀌는 문제'},
  {id:'c',label:'Antigravity',runtime:'antigravity',cwd:'/workspace/mew-ide',title:'Antigravity'},
  {id:'d',label:'Codex',runtime:'codex',cwd:'/workspace/mew-ide',title:'Session d'},
];
const itemsById={
  a:[{kind:'user',text:longQ,attachments:[],images:[]},{kind:'turn',children:[{kind:'tool_group',tools:[{id:'t1',title:'Edit',status:'completed',display:{diff:{added:12,removed:3}}}]},{kind:'agent',text:longA}],stopReason:'end_turn'}],
  b:[{kind:'user',text:'짧은 질문',attachments:[],images:[]},{kind:'turn',children:[{kind:'agent',text:'원인 찾아 고침. main 에 커밋 완료'}],stopReason:'end_turn'}],
  c:[],
  d:[{kind:'user',text:longQ,attachments:[],images:[]},{kind:'turn',children:[{kind:'agent',text:longA}],stopReason:'end_turn'}],
};
const infos={
  a:{busy:false,awaitingApproval:false,sessionId:'s-a',backgroundTasks:1},
  b:{busy:true,awaitingApproval:false,sessionId:'s-b',backgroundTasks:0},
  c:{busy:false,awaitingApproval:false,sessionId:'s-c',backgroundTasks:0},
  d:{busy:false,awaitingApproval:false,sessionId:'s-d',backgroundTasks:0},
};
const worktreeSlots={
  'slot-1':{slotId:'slot-1',path:'/workspace/.worktrees/_pool/slot-1',branch:'HEAD',autoLand:true,blocked:{reason:'conflict'},changedFiles:['a.ts','b.ts'],aheadCommits:1},
};
const teamRuns=[{
  runId:'run-1',teamId:'team-1',teamName:'리뷰 팀',mode:'pipeline',task:'변경 사항 검증 및 리뷰',state:'running',currentStepIndex:0,
  steps:[{stepId:'st-1',memberId:'m-1',memberName:'Reviewer',state:'running',summary:'검토 중'}],
}];
writeAgentInputDraft('b','작성 중인 초안');
const store=createSessionStore(),queues=createSessionStore();
window.__events=[];
const api={fetchAgentScheduledPrompts:async()=>({jobs:[]}),fetchAgentTabQueue:async()=>({queue:[]})};
function App(){
  const [tabs,setTabs]=useState(initialTabs);
  const [composingId,setComposingId]=useState(null);
  return <I18nProvider><WorkspaceApiProvider client={api}><div className="flex h-full flex-col bg-surface-deep text-ink">
    <div className="flex h-9 shrink-0 items-center justify-center border-b border-edge bg-surface-deep"><AgentGridLayoutToggle/></div>
    <AgentSessionGrid tabs={tabs} workspacePath="/workspace/mew-ide" queues={queues} infos={infos} worktreeSlots={worktreeSlots} store={store} savedItems={tab=>itemsById[tab.id]??[]}
      teamRuns={teamRuns} openId={null} composingId={composingId}
      onOpen={id=>window.__events.push(['open',id])}
      onCompose={id=>{window.__events.push(['compose',id]);setComposingId(prev=>prev===id?null:id)}}
      onClose={id=>window.__events.push(['close',id])}
      onRename={(id,title)=>{window.__events.push(['rename',id,title]);setTabs(prev=>prev.map(tab=>tab.id===id?{...tab,label:title,renamed:true}:tab))}}
      onReorder={()=>{}} onAdd={()=>window.__events.push(['add'])} onAddTeam={()=>window.__events.push(['addTeam'])}
      onOpenTeamRun={id=>window.__events.push(['team',id])}
      onOpenWorktreeSlot={tab=>window.__events.push(['slot',tab.worktreeSlot])} />
  </div></WorkspaceApiProvider></I18nProvider>;
}
createRoot(document.getElementById('root')).render(<App/>);`
  const bundle = await build({ input: 'virtual:layout.tsx', write: false, platform: 'browser', onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning) }, output: { format: 'iife', codeSplitting: false }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'fixture',
    async resolveId(id, importer) {
      if (id === 'virtual:layout.tsx') return id
      if (id.endsWith('.css')) return 'virtual:style'
      if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
    },
    async load(id) {
      if (id === 'virtual:layout.tsx') return source
      if (id === 'virtual:style') return ''
      if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
    },
  }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const content = source
    + await fs.readFile(`${root}/src/components/agent-session-grid.tsx`, 'utf8')
    + await fs.readFile(`${root}/src/components/agent-session-waiting.tsx`, 'utf8')
  const css = compiler.build([...new Set(content.match(/[A-Za-z0-9_@!&*:/.[\]()%,+-]+/g))])
  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) {
      const phone = width < 768
      const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: phone, isMobile: phone })
      page.setDefaultTimeout(5000)
      await page.route('http://mew-layout.test/**', route => route.request().url().endsWith('/app.js')
        ? route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        : route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style></head><body><div id="root"></div><script src="/app.js"></script></body></html>` }))
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.goto('http://mew-layout.test/')

      const gridToggle = page.locator('[data-agent-grid-layout="grid"]')
      const listToggle = page.locator('[data-agent-grid-layout="list"]')
      await gridToggle.waitFor().catch(error => { throw new Error(`${error.message} ${JSON.stringify(errors)}`) })

      assert.equal(await page.locator('[data-agent-grid-size]').count(), 0, 'the old card size slider is gone')
      assert.equal(await gridToggle.getAttribute('aria-pressed'), 'true')
      assert.equal(await listToggle.getAttribute('aria-pressed'), 'false')

      const gridMetrics = await page.locator('[data-agent-session-card]').evaluateAll(cards => {
        const boxes = cards.map(card => card.getBoundingClientRect())
        return {
          columns: boxes.filter(box => Math.abs(box.top - boxes[0]!.top) < 1).length,
          height: Math.round(boxes[0]!.height),
          userBubbles: cards[0]!.querySelectorAll('[data-agent-session-bubble="user"]').length,
          agentBubbles: cards[0]!.querySelectorAll('[data-agent-session-bubble="agent"]').length,
        }
      })
      assert.deepEqual(gridMetrics, { columns: phone ? 2 : 4, height: 148, userBubbles: 1, agentBubbles: 1 }, `default grid cards at ${width}px`)
      if (process.env.MEW_TEST_SHOT) await page.screenshot({ path: `${process.env.MEW_TEST_SHOT}-grid-${width}.png` })

      // Switch to List view.
      await listToggle.click()
      assert.equal(await listToggle.getAttribute('aria-pressed'), 'true')
      assert.equal(await gridToggle.getAttribute('aria-pressed'), 'false')
      assert.equal(await page.evaluate("localStorage.getItem('mew:agent-grid-layout')"), 'list')

      const listMetrics = await page.locator('[data-agent-session-card]').evaluateAll(rows => {
        const boxes = rows.map(row => row.getBoundingClientRect())
        const first = rows[0]!
        const view = first.ownerDocument.defaultView!
        const style = view.getComputedStyle(first)
        const rect = (sel: string) => first.querySelector(sel)?.getBoundingClientRect() ?? null
        const runtime = rect('[data-agent-session-runtime]')!
        const number = rect('[data-agent-session-number]')!
        const title = rect('[data-agent-session-title]')!
        const answer = rect('[data-agent-session-bubble="agent"]')!
        const slot = rect('[data-worktree-slot-badge]')!
        const folder = rect('[data-agent-session-folder]')!
        const waiting = rect('[data-agent-session-waiting]')!
        const compose = rect('[data-agent-session-compose]')!
        const close = rect('button[aria-label="세션 닫기"]')!
        const answerStyle = view.getComputedStyle(first.querySelector('[data-agent-session-bubble="agent"]')!)
        return {
          strictlyStacked: boxes.every((box, i) => i === 0 || box.top >= boxes[i - 1]!.bottom - 0.5),
          heights: boxes.map(box => Math.round(box.height)),
          bg: style.backgroundColor,
          borders: [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth],
          userBubbles: rows.reduce((sum, row) => sum + row.querySelectorAll('[data-agent-session-bubble="user"]').length, 0),
          answerBg: answerStyle.backgroundColor,
          orderOk: runtime.left < number.left && number.left < title.left && title.left < answer.left
            && answer.right <= slot.left + 1 && slot.right <= folder.left + 1
            && folder.right <= waiting.left + 1 && waiting.right <= compose.left + 1 && compose.right <= close.left + 1,
          singleLine: [runtime, number, title, answer, slot, folder, waiting, compose, close]
            .every(box => box.top >= boxes[0]!.top - 1 && box.bottom <= boxes[0]!.bottom + 1),
          withinRow: close.right <= boxes[0]!.right + 1 && first.scrollWidth <= first.clientWidth + 1,
          folderText: first.querySelector('[data-agent-session-folder]')?.textContent ?? '',
          draftMarked: rows[1]!.querySelector('[data-agent-session-compose]')?.hasAttribute('data-draft') ?? false,
          emptyRowText: rows[2]!.textContent ?? '',
        }
      })

      assert.equal(listMetrics.strictlyStacked, true, `list rows stack one per row at ${width}px`)
      for (const h of listMetrics.heights) {
        assert.ok(h <= (phone ? 40 : 36), `compact single-line row height ${h}px at ${width}px`)
      }
      assert.equal(listMetrics.bg, 'rgba(0, 0, 0, 0)', 'list rows have no container background fill')
      assert.deepEqual(listMetrics.borders, ['0px', '0px', '0px', '0px'], 'list rows have no border or divider')
      assert.equal(listMetrics.userBubbles, 0, 'question bubbles are omitted in list view')
      assert.equal(listMetrics.answerBg, 'rgba(0, 0, 0, 0)', 'answer content renders inline without a bubble fill')
      assert.equal(listMetrics.orderOk, true, `left-to-right order holds at ${width}px`)
      assert.equal(listMetrics.singleLine, true, `all items fit on one line at ${width}px`)
      assert.equal(listMetrics.withinRow, true, `no horizontal overflow at ${width}px`)
      assert.equal(listMetrics.folderText, 'mew-ide+12-3', 'folder badge preserves name and line counts')
      assert.equal(listMetrics.draftMarked, true, 'compose button preserves draft indicator')
      assert.match(listMetrics.emptyRowText, /채팅을 시작하세요/, 'empty session keeps placeholder text')

      // Team run and add row stay compact in list view as well.
      const extraHeights = {
        team: Math.round((await page.locator('[data-agent-team-card]').boundingBox())!.height),
        add: Math.round((await page.locator('[data-agent-session-add]').locator('xpath=ancestor::li[1]').boundingBox())!.height),
      }
      assert.ok(extraHeights.team <= (phone ? 40 : 36), `team row stays compact (${extraHeights.team}px)`)
      assert.ok(extraHeights.add <= 40, `add row stays compact (${extraHeights.add}px)`)

      if (process.env.MEW_TEST_SHOT) await page.screenshot({ path: `${process.env.MEW_TEST_SHOT}-list-dark-${width}.png` })

      // Interactive actions all work in list view.
      await page.locator('[data-agent-session-card="a"] [data-worktree-slot-badge]').click()
      await page.locator('[data-agent-session-card="a"] [data-agent-session-waiting]').click()
      await page.locator('[data-agent-session-waiting-list]').waitFor()
      await page.keyboard.press('Escape')
      await page.locator('[data-agent-session-waiting-list]').waitFor({ state: 'hidden' })
      await page.locator('[data-agent-session-card="a"] [data-agent-session-compose]').click()
      await page.locator('[data-agent-session-card="a"][data-highlighted]').waitFor()
      await page.locator('[data-agent-session-card="a"] [data-agent-session-title]').click({ delay: 650 })
      const renameInput = page.locator('[data-agent-session-card="a"] [data-agent-session-title-input]')
      await renameInput.fill('이름 바꿈')
      await renameInput.press('Enter')
      assert.equal(await page.locator('[data-agent-session-card="a"] [data-agent-session-title]').textContent(), '이름 바꿈')
      await page.locator('[data-agent-session-card="a"] [data-agent-session-title]').click()
      await page.locator('[data-agent-session-card="a"] button[aria-label="세션 닫기"]').click()

      const events = await page.evaluate('window.__events')
      assert.deepEqual(events, [
        ['slot', 'slot-1'],
        ['compose', 'a'],
        ['rename', 'a', '이름 바꿈'],
        ['open', 'a'],
        ['close', 'a'],
      ])

      // Light mode screenshot check if requested.
      if (process.env.MEW_TEST_SHOT) {
        await page.locator('[data-agent-session-grid]').evaluate(el => el.ownerDocument.documentElement.classList.remove('dark'))
        await page.screenshot({ path: `${process.env.MEW_TEST_SHOT}-list-light-${width}.png` })
      }

      // Reload remembers list view, and toggling back restores grid view.
      await page.reload()
      await listToggle.waitFor()
      assert.equal(await listToggle.getAttribute('aria-pressed'), 'true', 'list view survives a reload')
      assert.equal(await page.locator('[data-agent-session-bubble="user"]').count(), 0)
      await gridToggle.click()
      assert.equal(await gridToggle.getAttribute('aria-pressed'), 'true')
      assert.equal(await page.evaluate("localStorage.getItem('mew:agent-grid-layout')"), 'grid')
      assert.equal(await page.locator('[data-agent-session-card="a"] [data-agent-session-bubble="user"]').count(), 1)
      const gridTitle = page.locator('[data-agent-session-card="a"] [data-agent-session-title]')
      await gridTitle.click({ delay: 650 })
      await page.locator('[data-agent-session-title-input]').press('Escape')
      await gridTitle.click()
      assert.deepEqual(await page.evaluate("window.__events"), [['open', 'a']])
      await page.close()
    }
  } finally {
    await browser.close()
  }
})
