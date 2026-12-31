import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'
import { agentDisplayEvent } from '../shared/agent-display.ts'

const root = path.resolve(import.meta.dirname, '..')

test('live work progress feed streams cleanly across runtimes and collapses to a structured summary on completion', { timeout: 60_000 }, async () => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
import {HistoryIndex} from '${root}/shared/agent-history.ts';
import {applyThemePalette,DEFAULT_THEME_PALETTE} from '${root}/src/utils/theme-color.ts';
if(document.documentElement.classList.contains('theme-gradient')) applyThemePalette(DEFAULT_THEME_PALETTE);
localStorage.setItem('mew:locale','ko');
window.openedFiles=[];
window.copied='';
Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text}}});
const index=new HistoryIndex('progress-gen');
const events=[];
class Socket {
  static OPEN=1; readyState=0;
  constructor(){
    window.socket=this;
    setTimeout(()=>{
      this.readyState=1;
      this.onopen?.();
      this.emit({type:'history',page:index.page(events,'progress-session')});
      this.emit({type:'meta',meta:{sessionId:'progress-session',startedAt:new Date().toISOString(),turns:0,busy:true,queued:[],usage:null,canLoad:true,canList:true}});
    },15);
  }
  emit(event){
    if(['update','turn_start','turn_end','permission','permission_done','error','fatal'].includes(event.type)){
      const position={generation:index.generation,seq:events.length};
      events.push(event);
      index.push(event);
      event={type:'history_event',event,position};
    }
    this.onmessage?.({data:JSON.stringify(event)});
  }
  send(){}
  close(){this.readyState=3;this.onclose?.();}
}
window.WebSocket=Socket;
createRoot(document.getElementById('root')).render(
  <I18nProvider>
    <div style={{height:'100vh',display:'flex'}}>
      <AgentPanel
        cacheAccount="progress"
        project="mew"
        workspacePath="/workspace/mew"
        tree={[]}
        focusedFilePath={null}
        onOpenFile={(...args)=>window.openedFiles.push(args)}
        onClose={()=>{}}
      />
    </div>
  </I18nProvider>
);`

  const bundle = await build({
    onLog(level, log, handler) { if (log.code !== 'MODULE_LEVEL_DIRECTIVE') handler(level, log) },
    input: 'virtual:work-progress.tsx',
    write: false,
    platform: 'browser',
    output: { format: 'iife' },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    plugins: [{
      name: 'work-progress-fixture',
      async resolveId(id, importer) {
        if (id === 'virtual:work-progress.tsx') return id
        if (id === '@mew/tmux-term') return 'virtual:terminal'
        if (id.endsWith('.css')) return 'virtual:style'
        if (id.endsWith('?raw')) {
          const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true })
          if (resolved) return `${resolved.id}?raw`
        }
      },
      async load(id) {
        if (id === 'virtual:work-progress.tsx') return source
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
    'src/components/agent-work-details.tsx',
    'src/components/copy-button.tsx',
  ].map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
    + await fs.readFile(`${root}/src/components/agent-work-details.css`, 'utf8')
    + await fs.readFile(`${root}/packages/ui/src/loading-indicator.css`, 'utf8')

  // Simulate realistic projected ACP events mixing Antigravity and Codex payloads
  const liveStream = [
    { type: 'update', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Redesign agent work progress UI' } } },
    { type: 'turn_start', startedAt: Date.now() - 4000 },
    {
      type: 'update',
      update: {
        sessionUpdate: 'plan',
        entries: [
          { content: 'Inspect ACP payloads', status: 'completed' },
          { content: 'Build live work progress feed', status: 'in_progress' },
          { content: 'Verify desktop and mobile layouts', status: 'pending' },
        ],
      },
    },
    { type: 'update', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Checking AgentPanel turn structure and work details container.' } } },
    {
      type: 'update',
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'ag-1',
        title: 'Running view_file',
        kind: 'read',
        status: 'completed',
        locations: [{ path: '/workspace/mew/src/components/AgentPanel.tsx', line: 5060 }],
        rawInput: { AbsolutePath: '/workspace/mew/src/components/AgentPanel.tsx', StartLine: 5060, EndLine: 5150, toolSummary: 'Read AgentPanel work details' },
      },
    },
    {
      type: 'update',
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'ag-2',
        title: 'Running grep_search',
        kind: 'search',
        status: 'completed',
        rawInput: { Query: 'data-agent-work-details', SearchPath: '/workspace/mew/src', toolSummary: 'Search work details hooks' },
      },
    },
    {
      type: 'update',
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'ag-3',
        title: 'Running replace_file_content',
        kind: 'edit',
        status: 'completed',
        rawInput: JSON.stringify({ TargetFile: '/workspace/mew/src/components/AgentPanel.tsx', Description: 'Wire AgentWorkDetails component' }),
      },
    },
    {
      type: 'update',
      update: {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'ag-3',
        status: 'completed',
        content: [{ type: 'diff', path: '/workspace/mew/src/components/AgentPanel.tsx', oldText: 'old1\nold2', newText: 'new1\nnew2\nnew3\nnew4' }],
      },
    },
    {
      type: 'update',
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'codex-4',
        title: '/usr/bin/zsh -lc "npm run test -- server/agent-display.test.ts"',
        kind: 'execute',
        status: 'in_progress',
        rawInput: { toolSummary: 'Run display tests', command: '/usr/bin/zsh -lc "npm run test -- server/agent-display.test.ts"' },
      },
    },
  ].map(agentDisplayEvent)

  const finishStream = [
    {
      type: 'update',
      update: {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'codex-4',
        status: 'failed',
        _meta: { terminal_exit: { exit_code: 2 } },
      },
    },
    { type: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Updated the live work progress UI across all runtimes.' } } },
    { type: 'turn_end', stopReason: 'end_turn', durationMs: 6200 },
  ].map(agentDisplayEvent)

  const browser = await connectTestBrowser()
  try {
    const themes = [
      { name: 'light', className: '' },
      { name: 'dark', className: 'dark' },
      { name: 'midnight', className: 'dark theme-gradient' },
    ]
    for (const width of [1100, 390]) for (const theme of themes) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width === 390 })
      page.setDefaultTimeout(6000)
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.route('http://mew-progress.test/**', async route => {
        const pathname = new URL(route.request().url()).pathname
        if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (pathname === '/api/user-ui/agent-tabs') return route.fulfill({
          json: {
            state: {
              tabs: [{ id: 'tab-1', label: 'Antigravity', renamed: true, runtime: 'antigravity', cwd: '/workspace/mew', sessionIds: { [JSON.stringify(['antigravity', '/workspace/mew'])]: 'progress-session' } }],
              activeId: 'tab-1',
            },
            claims: [],
          },
        })
        if (pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace/mew' } })
        if (pathname === '/api/projects') return route.fulfill({ json: [] })
        if (pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [] } })
        return route.fulfill({
          contentType: 'text/html',
          body: `<!doctype html><html class="${theme.className}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/app.js"></script></html>`,
        })
      })

      await page.goto('http://mew-progress.test/')
      await page.waitForFunction(() => Boolean((globalThis as any).socket))

      const emit = (batch: typeof liveStream) => page.evaluate(batch => {
        const socket = (globalThis as any).socket
        for (const event of batch) socket.emit(event)
      }, batch)

      await emit(liveStream.slice(0, 2))
      const turn = page.locator('[data-agent-turn]').last()
      const collapsedToggle = turn.locator('[data-agent-turn-header] button[aria-expanded="false"]')
      const progress = collapsedToggle.locator('[data-agent-collapsed-progress]')
      await collapsedToggle.waitFor()
      assert.equal(await progress.count(), 0, 'waiting for the first work item shows no numeric estimate')

      await emit(liveStream.slice(-1))
      await progress.filter({ hasText: /0\/1$/ }).waitFor()
      await emit(liveStream.slice(2, -1))
      await progress.filter({ hasText: /1\/3$/ }).waitFor()
      assert.equal(await progress.getByText('%').count(), 0, 'collapsed bubble shows done/total counts, not a percentage')
      assert.equal(await turn.locator('[data-agent-work-details], [data-agent-work-live-preview]').count(), 0)
      assert.equal(await turn.getByRole('progressbar').count(), 0, 'collapsed bubble only displays numeric progress')
      assert.equal(await turn.getByText(/Checking AgentPanel|Wire AgentWorkDetails|src\/components\/AgentPanel/).count(), 0)
      assert.equal(await collapsedToggle.locator('[data-agent-reply-pending]').count(), 1, 'collapsed bubble shows waiting dots when only thoughts and tools have arrived')

      // An interim user-facing progress message stays visible in the collapsed summary even when more work arrives after it
      await emit([
        { type: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Finished inspecting the code and now running display tests.' } } },
        { type: 'update', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Verifying display test exit status.' } } },
      ].map(agentDisplayEvent))
      await collapsedToggle.locator('[data-agent-summary]').filter({ hasText: 'Finished inspecting the code and now running display tests.' }).waitFor()
      assert.equal(await collapsedToggle.locator('[data-agent-reply-pending]').count(), 0, 'interim progress message replaces waiting dots in collapsed summary')
      await progress.filter({ hasText: /1\/3$/ }).waitFor()

      if (width === 1100 || theme.name !== 'light') {
        await turn.screenshot({ path: `/tmp/mew-work-progress-collapsed-${width}-${theme.name}.png` })
      }

      await collapsedToggle.press('Enter')
      const details = turn.locator('[data-agent-work-details]')
      await details.waitFor()
      assert.equal(await turn.locator('[data-agent-collapsed-progress]').count(), 0)
      const liveFeed = details.locator('[data-agent-work-live]')
      await liveFeed.waitFor()
      assert.equal(await liveFeed.getByRole('progressbar', { name: '작업 진행' }).getAttribute('aria-valuenow'), '33')
      assert.ok(await details.getByText('1/3', { exact: true }).isVisible())
      assert.ok(await liveFeed.getByText('Wire AgentWorkDetails component').isVisible())
      assert.ok(await liveFeed.getByText('+4', { exact: true }).isVisible())
      assert.ok(await liveFeed.getByText('-2', { exact: true }).isVisible())
      assert.ok(await liveFeed.getByText('Run display tests').isVisible())
      assert.equal(await liveFeed.getByText(/Running view_file|개 작업/).count(), 0)
      assert.equal(await details.locator('[data-agent-work-details-body]').count(), 0, 'full details body stays closed while compact live feed is visible')
      const toggleButton = details.getByRole('button', { name: '작업 상세', exact: true })
      assert.equal(await toggleButton.getAttribute('aria-expanded'), 'false')
      assert.ok(await details.locator('[data-agent-work-plan]').isVisible(), 'live feed displays plan checklist')
      assert.ok(await liveFeed.getByText('src/components/AgentPanel.tsx:5060-5150').isVisible(), 'live feed displays relative path with line range')
      assert.ok(await turn.locator('.mew-agent-markdown').filter({ hasText: 'Finished inspecting the code and now running display tests.' }).isVisible(), 'interim progress message renders outside task details while running')
      assert.equal(await details.getByText('Finished inspecting the code and now running display tests.').count(), 0, 'interim progress message stays out of task details')

      // Clicking line-numbered file chip opens file at line 5060
      await liveFeed.getByRole('button', { name: 'src/components/AgentPanel.tsx:5060-5150' }).click()
      assert.deepEqual(await page.evaluate(() => (globalThis as any).openedFiles), [['mew', 'src/components/AgentPanel.tsx', 5060]])
      assert.equal(await toggleButton.getAttribute('aria-expanded'), 'false')

      if (width === 1100 || theme.name !== 'light') {
        await turn.screenshot({ path: `/tmp/mew-work-progress-running-${width}-${theme.name}.png` })
      }

      // Expand full structured work details by clicking the live feed
      await liveFeed.getByText('Read AgentPanel work details').click()
      const detailsBody = details.locator('[data-agent-work-details-body]')
      await detailsBody.waitFor()
      assert.equal(await liveFeed.count(), 0, 'compact live feed unmounts while full details body is open')
      const command = detailsBody.getByText('npm run test -- server/agent-display.test.ts')
      assert.ok(await command.evaluate(el => {
        const original = el.textContent ?? ''
        el.textContent = original.repeat(20)
        const fits = el.scrollWidth > el.clientWidth &&
          el.getBoundingClientRect().right <= el.closest('.agent-work-disclosure')!.getBoundingClientRect().right
        el.textContent = original
        return fits
      }), 'long commands truncate inside expanded work details')
      assert.equal(await toggleButton.getAttribute('aria-expanded'), 'true')
      assert.ok(await detailsBody.getByText('Checking AgentPanel turn structure and work details container.').isVisible())
      assert.equal(await detailsBody.getByText('완료', { exact: true }).count(), 3)
      assert.equal(await detailsBody.getByText('실행 중', { exact: true }).count(), 1)

      if (width === 1100 || theme.name !== 'light') {
        await turn.screenshot({ path: `/tmp/mew-work-progress-expanded-${width}-${theme.name}.png` })
      }

      // Collapse full details back to compact live feed by clicking body
      await detailsBody.getByText('Read AgentPanel work details').click()
      await liveFeed.waitFor()
      assert.equal(await detailsBody.count(), 0)

      // Complete the turn: compact live feed disappears and header summarizes the completed work
      await page.evaluate(batch => {
        const socket = (globalThis as any).socket
        for (const event of batch) socket.emit(event)
        socket.emit({ type: 'meta', meta: { sessionId: 'progress-session', startedAt: new Date().toISOString(), turns: 1, busy: false, queued: [], usage: null, canLoad: true, canList: true } })
      }, finishStream)

      await turn.locator('.mew-agent-markdown').filter({ hasText: 'Updated the live work progress UI across all runtimes.' }).waitFor()
      assert.equal(await liveFeed.count(), 0, 'live feed auto-collapses when turn completes')
      assert.equal(await detailsBody.count(), 0, 'details body remains closed on completion')
      assert.equal(await toggleButton.getAttribute('aria-expanded'), 'false')
      const headerText = await toggleButton.innerText()
      assert.match(headerText, /읽기 1/)
      assert.match(headerText, /검색 1/)
      assert.match(headerText, /수정 1/)
      assert.match(headerText, /실행 1/)
      assert.match(headerText, /실패 1/)
      assert.doesNotMatch(headerText, /개 작업/)

      if (width === 1100 || theme.name !== 'light') {
        await turn.screenshot({ path: `/tmp/mew-work-progress-done-${width}-${theme.name}.png` })
      }

      // Expanding completed details shows exit 2 badge on failed command
      await toggleButton.click()
      await detailsBody.waitFor()
      assert.ok(await detailsBody.getByText('exit 2', { exact: true }).isVisible())
      assert.equal(await detailsBody.getByText('실패', { exact: true }).count(), 1)

      // Copying answer excludes all work details text while preserving user-facing messages
      await turn.getByRole('button', { name: '이 답변 복사', exact: true }).click()
      assert.equal(await page.evaluate(() => (globalThis as any).copied), 'Finished inspecting the code and now running display tests.\n\nUpdated the live work progress UI across all runtimes.')

      await turn.locator('[data-agent-turn-header] button[aria-expanded="true"]').click()
      await collapsedToggle.waitFor()
      assert.equal(await progress.count(), 0, 'completed bubbles omit numeric progress')

      // Verify zero horizontal overflow
      const overflow = await page.evaluate(() => {
        const el = (globalThis as any).document.documentElement
        return el.scrollWidth - el.clientWidth
      })
      assert.ok(overflow <= 0, `expected no horizontal overflow at ${width}px, got ${overflow}px`)
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally {
    await browser.close()
  }
})
