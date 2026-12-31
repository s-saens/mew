import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'
import { documentReference } from '../src/utils/agent-attachments.ts'

const root = path.resolve(import.meta.dirname, '..')
test('distant reply jumps request one bounded page and return to retained latest messages on desktop/mobile', { timeout: 60_000 }, () => runHistoryUiTest('distantReply'))
test('paged conversations keep scroll position and restore account-scoped IndexedDB on desktop/mobile', { timeout: 120_000 }, () => runHistoryUiTest('pagedHistory'))
test('restored image questions show one preview and copy the authored text on desktop/mobile', { timeout: 60_000 }, () => runHistoryUiTest('restoredImage'))

test('question bubbles animate both ways and answers expand on desktop and mobile', { timeout: 60_000 }, () => runHistoryUiTest('motion'))

async function runHistoryUiTest(scenario: 'distantReply' | 'pagedHistory' | 'restoredImage' | 'motion') {
  const verifyDistantReply = scenario === 'distantReply'
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
import {HistoryIndex} from '${root}/shared/agent-history.ts';
import * as cache from '${root}/src/utils/agent-history-cache.ts';
localStorage.setItem('mew:locale','ko');window.cache=cache;window.requests=[];window.openedFiles=[];
Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text}}});
const events=JSON.parse(sessionStorage.getItem('fixture-events')||'[]');if(!events.length)for(let i=0;i<45;i++)events.push({type:'update',...(${verifyDistantReply}&&i===44?{reply:{targetId:'older-answer',kind:'turn',excerpt:'Answer 1',sessionId:'conversation'}}:{}),update:{sessionUpdate:'user_message_chunk',content:{type:'text',text:'Question '+i}}},{type:'turn_start',...(${verifyDistantReply}&&i===1?{bubbleId:'older-answer'}:{}),...(i===42?{startedAt:new Date(2026,3,18,14,30,5).getTime()-125000}:{})},{type:'update',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Answer '+i+' '+(i===42||i===43?'long readable answer\\n\\n'.repeat(65):i===40?'long readable answer '.repeat(100):i===44?'short':'long readable answer '.repeat(15))}}},...(i===44?[
{type:'update',update:{sessionUpdate:'tool_call',toolCallId:'saved-tool-1',title:'Read project requirements',status:'completed'}},
{type:'update',update:{sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'Considering project requirements'}}},
{type:'update',update:{sessionUpdate:'tool_call',toolCallId:'saved-tool-2',title:'Inspect renderer',status:'failed'}},
{type:'update',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Saved final answer'}}},
]:[]),{type:'turn_end',stopReason:'end_turn',durationMs:i===40||i===44?90000:i===41?45296000:i===42?125000:undefined,...(i===42?{endedAt:new Date(2026,3,18,14,30,5).getTime()}:{})});
const index=new HistoryIndex('browser-generation');events.forEach(event=>index.push(event));
const meta={type:'meta',meta:{sessionId:'conversation',startedAt:new Date().toISOString(),turns:45,busy:false,queued:location.search.includes('slow')?[]:['Saved queue task'],queuedKinds:['prompt'],queuedAttachments:[[{project:'test',path:'notes.md',mimeType:'text/markdown'}]],queuedSettings:[{model:'Cached model',thinking:'High',permission:'Default'}],usage:null,canLoad:true,canList:true}};
class Socket {
 static OPEN=1;readyState=0;
 constructor(url){window.socket=this;this.url=url;window.requests.push(url);setTimeout(()=>{this.readyState=1;this.onopen?.();const query=new URL(url).searchParams;this.emit({type:'history',page:index.page(events,'conversation',{generation:query.get('generation'),after:query.has('after')?Number(query.get('after')):undefined})});this.emit(meta)},location.search.includes('slow')?1500:20)}
 emit(event){if(['update','user_images','user_attachments','turn_start','turn_end','permission','permission_done','error','fatal'].includes(event.type)){const position={generation:index.generation,seq:events.length};events.push(event);index.push(event);event={type:'history_event',event,position}}this.onmessage?.({data:JSON.stringify(event)})}
 send(raw){const message=JSON.parse(raw);window.requests.push(message);if(message.type==='history')setTimeout(()=>this.emit({type:'history',page:index.page(events,'conversation',message.range)}),20);
  if(message.type==='history_target')setTimeout(()=>this.emit({type:'history_target',requestId:message.requestId,page:index.page(events,'conversation',{generation:message.generation,targetId:message.targetId,turns:3})}),20)}
 close(){this.readyState=3;this.onclose?.()}
}
window.WebSocket=Socket;window.historyIndex=index;window.fixtureEvents=events;
createRoot(document.getElementById('root')).render(<I18nProvider><div style={{height:'100vh',display:'flex'}}><AgentPanel cacheAccount="alice" project="test" workspacePath="/workspace" tree={[]} focusedFilePath={null} onOpenFile={(...args)=>window.openedFiles.push(args)} onClose={()=>{}} /></div></I18nProvider>);`
  const bundle = await build({
    onLog(level, log, handler) { if (log.code !== 'MODULE_LEVEL_DIRECTIVE') handler(level, log) }, input: 'virtual:history.tsx', write: false, platform: 'browser', output: { format: 'iife' }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'history-fixture',
    async resolveId(id, importer) {
      if (id === 'virtual:history.tsx') return id
      if (id === '@mew/tmux-term') return 'virtual:terminal'
      if (id.endsWith('.css')) return 'virtual:style'
      if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
    },
    async load(id) {
      if (id === 'virtual:history.tsx') return source
      if (id === 'virtual:terminal') return 'export const isHiddenTmuxSession=()=>false;export function TmuxTerminal(){return null}'
      if (id === 'virtual:style') return ''
      if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
    },
  }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const content = (await Promise.all(['packages/ui/src/dialog-frame.tsx', 'src/components/AgentPanel.tsx', 'src/components/agent-work-details.tsx', 'src/components/agent-reply-preview.tsx', 'src/components/copy-button.tsx', 'src/components/agent-attachment-icon.tsx', 'src/components/agent-document-tag.tsx', 'src/components/MentionTextarea.tsx', 'packages/ui/src/action-menu.tsx'].map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
    + await fs.readFile(`${root}/src/components/agent-work-details.css`, 'utf8')
    + await fs.readFile(`${root}/packages/ui/src/loading-indicator.css`, 'utf8')
  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) for (const dark of [false, true]) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width === 390 })
      page.setDefaultTimeout(6000)
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.route('http://mew-history.test/**', async route => {
        const pathname = new URL(route.request().url()).pathname
        if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (pathname === '/api/user-ui/agent-tabs') return route.fulfill({ json: { state: { tabs: [{ id: 'history', label: 'History', renamed: true, runtime: 'codex', cwd: '/workspace', sessionIds: { [JSON.stringify(['codex', '/workspace'])]: 'conversation' } }], activeId: 'history' }, claims: [] } })
        if (pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
        if (pathname === '/api/projects') return route.fulfill({ json: [] })
        if (pathname === '/api/raw' && new URL(route.request().url()).searchParams.get('path')?.endsWith('.webm')) return route.fulfill({ contentType: 'video/webm', body: await fs.readFile(`${root}/server/fixtures/agent-preview.webm`) })
        if (pathname === '/api/raw' && new URL(route.request().url()).searchParams.get('path')?.endsWith('.png')) return route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aB1kAAAAASUVORK5CYII=', 'base64') })
        if (pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [] } })
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="${dark ? 'dark' : ''}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/app.js"></script></html>` })
      })
      if (scenario === 'motion') {
        const events = ['Plain', 'Attached'].flatMap(label => [
          { type: 'update', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text',
            text: label + ' question text '.repeat(60) + (label === 'Attached' ? ' [[.workspace:notes.md]]' : '') } } },
          { type: 'turn_start' },
          { type: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: label + ' answer '.repeat(80) } } },
          { type: 'turn_end', stopReason: 'end_turn' },
        ])
        await page.addInitScript(saved => sessionStorage.setItem('fixture-events', JSON.stringify(saved)), events)
        await page.goto('http://mew-history.test/')
        const questions = page.locator('[data-agent-question]')
        await questions.nth(1).waitFor()
        assert.equal(await questions.locator('[data-agent-attachments]').count(), 1)
        for (const bubble of [...await questions.all(), page.locator('[data-agent-turn]').first()]) {
          const button = bubble.locator('button[aria-expanded]').first()
          const collapsed = (await bubble.boundingBox())!.height
          const isQuestion = await bubble.getAttribute('data-agent-question') !== null
          for (const opening of isQuestion ? [true, false] : [true]) {
            await button.press('Enter')
            const [middle, end] = await bubble.evaluate(async el => {
              const [motion] = el.getAnimations({ subtree: true })
              motion.currentTime = 60
              const middle = el.getBoundingClientRect().height
              motion.finish()
              await new Promise(resolve => el.ownerDocument.defaultView!.requestAnimationFrame(resolve))
              return [middle, el.getBoundingClientRect().height]
            })
            assert.ok(middle > collapsed && (opening ? middle < end : end === collapsed), JSON.stringify({ opening, collapsed, middle, end }))
          }
        }
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await questions.first().locator('button[aria-expanded]').press('Enter')
        assert.equal(await questions.first().evaluate(el => el.getAnimations({ subtree: true }).length), 0)
        assert.deepEqual(errors, [])
        await page.close()
        continue
      }
      if (scenario === 'restoredImage') {
        const file = { project: '.workspace', path: '.mew/temp/assets/screenshot.png', mimeType: 'image/png' }
        const questionText = 'Inspect the screenshot.'
        const userText = (text: string) => ({ type: 'update', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text } } })
        const events = [
          userText(`${questionText} [[${file.project}:${file.path}]]`),
          userText(`[@image](data:image/png;base64,${'AAAA'.repeat(4096)})`),
          { type: 'user_attachments', attachments: [file] },
        ]
        await page.addInitScript(saved => sessionStorage.setItem('fixture-events', JSON.stringify(saved)), events)
        await page.goto('http://mew-history.test/')
        const bubble = page.locator('[data-agent-question-bubble]')
        const disclosure = bubble.locator('button[aria-expanded]')
        await disclosure.waitFor()
        assert.equal(await disclosure.getAttribute('aria-expanded'), 'false')
        assert.equal(await disclosure.getAttribute('aria-label'), questionText)
        await disclosure.press('Enter')
        assert.equal(await disclosure.getAttribute('aria-expanded'), 'true')
        assert.equal((await bubble.innerText()).trim(), questionText)
        assert.equal(await bubble.locator('[data-agent-attachment]').count(), 1)
        const previewButton = bubble.getByRole('button', { name: 'screenshot.png 사진 미리보기', exact: true })
        await previewButton.click()
        const preview = page.getByRole('dialog', { name: 'screenshot.png 사진 미리보기', exact: true })
        const imageUrl = new URL((await preview.locator('img').getAttribute('src'))!, page.url())
        assert.equal(imageUrl.searchParams.get('path'), file.path)
        await preview.press('Escape')
        await page.getByRole('button', { name: '이 질문 복사', exact: true }).click()
        assert.equal(await page.evaluate('window.copied'), `${questionText} [[${file.project}:${file.path}]]`)
        assert.deepEqual(errors, [])
        await page.close()
        continue
      }
      await page.goto('http://mew-history.test/')
      await page.getByText('Question 44', { exact: true }).waitFor()
      assert.equal(await page.getByText('Question 24', { exact: true }).count(), 0)
      if (verifyDistantReply) {
        const reference = page.locator('button[data-agent-reply-reference]')
        const repliedQuestion = page.getByRole('button', { name: 'Question 44', exact: true })
        const referenceBounds = (await reference.boundingBox())!
        const questionBounds = (await repliedQuestion.boundingBox())!
        assert.ok(referenceBounds.x >= questionBounds.x && referenceBounds.y >= questionBounds.y
          && referenceBounds.x + referenceBounds.width <= questionBounds.x + questionBounds.width, 'the reply tag sits inside the bubble')
        assert.ok(referenceBounds.height <= 28, 'the reply tag stays compact')
        await reference.click()
        const oldAnswer = page.locator('[data-agent-message-id="older-answer"]')
        await oldAnswer.locator('[data-agent-turn-footer]').waitFor()
        assert.equal(await oldAnswer.evaluate(el => el.ownerDocument.activeElement === el), true, 'a distant answer receives focus')
        assert.equal(await oldAnswer.getAttribute('data-agent-message-highlighted'), '', 'jump marks the destination')
        assert.equal(await page.getByText('Question 24', { exact: true }).count(), 0, 'target jump skips intervening history')
        assert.equal(await page.evaluate('window.requests.filter(request => request.type === "history_target").length'), 1)
        assert.equal(await page.evaluate('window.requests.filter(request => request.type === "history").length'), 0, 'target jump does not fetch preceding pages')
        await page.getByRole('button', { name: '최신 메시지로 돌아가기' }).click()
        await page.getByText('Question 44', { exact: true }).waitFor()
        assert.equal(await oldAnswer.count(), 0, 'returning to latest restores the original window')
        assert.equal(await page.evaluate('window.requests.filter(request => request.type === "history").length'), 0, 'latest window is retained locally')
        assert.deepEqual(errors, [])
        await page.close()
        continue
      }
      const savedHeader = page.locator('[data-agent-turn-header]').filter({ has: page.getByText('Saved final answer', { exact: true }) })
      const savedTurn = page.locator('[data-agent-turn]').filter({ hasText: 'Saved final answer' })
      const compactTargetSize = width === 390 ? 32 : 24
      const assertActionButtons = async (buttons: typeof savedTurn, count: number, size: number) => {
        const bounds = await buttons.evaluateAll(elements => elements.map(button => {
          const rect = button.getBoundingClientRect()
          const icon = button.firstElementChild!.getBoundingClientRect()
          return {
            label: button.getAttribute('aria-label'),
            left: rect.left, top: rect.top, right: rect.right, width: rect.width, height: rect.height,
            offsetX: (icon.left + icon.right - rect.left - rect.right) / 2,
            offsetY: (icon.top + icon.bottom - rect.top - rect.bottom) / 2,
          }
        }))
        assert.equal(bounds.length, count)
        for (const [index, button] of bounds.entries()) {
          assert.deepEqual([button.width, button.height], [size, size], `${button.label} has a square hit area`)
          assert.ok(Math.abs(button.offsetX) < 1 && Math.abs(button.offsetY) < 1, `${button.label} icon is centered in its hit area`)
          assert.equal(button.top, bounds[0].top, 'actions share one row')
          if (index > 0) assert.equal(button.left, bounds[index - 1].right, 'adjacent hit areas meet edge to edge')
        }
        return bounds
      }
      const collapsedActions = async (turn: typeof savedTurn, buttonCount: number) => {
        const actions = turn.locator('..').locator(':scope > [data-agent-turn-actions]')
        await actions.waitFor()
        assert.equal(await turn.locator('[data-agent-turn-actions]').count(), 0)
        // Measure after the collapse animation: the bubble and the row below it move until then.
        await turn.evaluate(async el => {
          for (const animation of el.getAnimations({ subtree: true })) {
            if (animation.effect?.getComputedTiming().endTime !== Infinity) await animation.finished.catch(() => {})
          }
        })
        const bubble = (await turn.boundingBox())!
        const buttons = await assertActionButtons(actions.locator('button'), buttonCount, compactTargetSize)
        assert.ok(buttons[0].top >= bubble.y + bubble.height - 1, 'collapsed actions sit below the bubble')
        return actions
      }
      const savedActions = await collapsedActions(savedTurn, 2)
      await savedActions.getByRole('button', { name: '이 답변 복사', exact: true }).click()
      assert.equal(await page.evaluate('window.copied'), 'Answer 44 short\n\nSaved final answer', 'collapsed copy includes user-facing messages and excludes thoughts and tool details')
      assert.equal(await savedHeader.locator('button[aria-expanded]').getAttribute('aria-expanded'), 'false')
      await savedHeader.locator('button[aria-expanded]').click()
      const savedDetails = savedTurn.locator('[data-agent-work-details]')
      const savedToggle = savedDetails.getByRole('button', { name: '작업 상세', exact: true })
      assert.equal(await savedDetails.count(), 1, 'thoughts between tool groups share one disclosure')
      assert.equal(await savedToggle.getAttribute('aria-expanded'), 'false', 'restored details start collapsed')
      assert.equal(await savedTurn.getByText('Considering project requirements', { exact: true }).count(), 0)
      assert.equal(await savedTurn.locator('.mew-agent-markdown').count(), 2, 'interim progress messages and final answer render outside task details')
      await savedToggle.press('Enter')
      assert.equal(await savedToggle.getAttribute('aria-expanded'), 'true')
      const detailText = await savedDetails.innerText()
      assert.ok(detailText.indexOf('Read project requirements') < detailText.indexOf('Considering project requirements'))
      assert.ok(detailText.indexOf('Considering project requirements') < detailText.indexOf('Inspect renderer'))
      assert.equal(await savedDetails.getByText('실패', { exact: true }).count(), 1)
      assert.equal(await savedDetails.getByText(/개 작업/).count(), 0, 'old per-group task summaries are removed')
      const detailBounds = await savedDetails.evaluate(el => ({ client: el.clientWidth, scroll: el.scrollWidth }))
      assert.ok(detailBounds.scroll <= detailBounds.client, 'details fit desktop and mobile widths')
      await savedTurn.screenshot({ path: `/tmp/mew-work-details-${width}-${dark ? 'dark' : 'light'}.png` })
      await savedTurn.getByRole('button', { name: '이 답변 복사', exact: true }).click()
      assert.equal(await page.evaluate('window.copied'), 'Answer 44 short\n\nSaved final answer', 'copy excludes thoughts and tools while keeping user-facing messages')
      assert.equal(detailText.includes('Answer 44 short'), false, 'user-facing messages stay out of task details')
      const composer = page.locator('[data-keep-keyboard] [contenteditable="true"]')
      await composer.fill('Existing draft')
      await savedTurn.getByRole('button', { name: '답글 달기', exact: true }).click()
      const replyPreview = page.locator('[data-agent-reply-preview]')
      await replyPreview.getByText('Answer 44 short Saved final…', { exact: true }).waitFor()
      assert.equal(await composer.innerText(), 'Existing draft', 'reply keeps the editable draft')
      assert.equal(await savedTurn.locator('[data-agent-turn-footer]').count(), 1, 'reply leaves the answer expanded')
      await replyPreview.getByRole('button', { name: '답장 취소' }).click()
      await composer.fill('')
      await savedToggle.press('Space')
      assert.equal(await savedToggle.getAttribute('aria-expanded'), 'false')
      await savedTurn.locator('[data-agent-turn-footer]').click({ position: { x: 8, y: 10 } })

      const scroll = page.locator('[data-agent-conversation] > div').first()
      await scroll.evaluate(el => { el.scrollTop = 0; el.dispatchEvent(new Event('scroll')) })
      await page.getByText('Question 5', { exact: true }).waitFor({ state: 'attached' })
      assert.ok(await scroll.evaluate(el => el.scrollTop > 100), 'prepend preserves the previous viewport')
      const timedHeader = page.locator('[data-agent-turn-header]').filter({ has: page.getByText(/^Answer 40 /) })
      const timedTurn = page.locator('[data-agent-turn]').filter({ hasText: 'Answer 40' })
      await timedHeader.scrollIntoViewIfNeeded()
      await timedHeader.screenshot({ path: `/tmp/mew-answer-header-${width}-${dark ? 'dark' : 'light'}.png` })
      const lineAlignment = await timedHeader.evaluate(el => {
        const dot = el.querySelector('[aria-label]:not(button)')!.getBoundingClientRect()
        const text = el.querySelector('[data-agent-summary]')!.firstChild!
        const range = el.ownerDocument.createRange()
        const lines: { left: number; top: number }[] = []
        for (let i = 0; i < (text.textContent?.length ?? 0); i++) {
          range.setStart(text, i); range.setEnd(text, i + 1)
          const rect = range.getBoundingClientRect()
          if (!lines.some(line => Math.abs(line.top - rect.top) < 1)) lines.push({ left: rect.left, top: rect.top })
          if (lines.length === 2) break
        }
        return { dot: dot.left, lines }
      })
      assert.equal(lineAlignment.lines.length, 2, 'long summary wraps onto a second line')
      assert.ok(lineAlignment.lines[0].left > lineAlignment.dot + 6, 'first line follows the status dot')
      assert.ok(Math.abs(lineAlignment.lines[1].left - lineAlignment.dot) < 1, 'second line starts beneath the status dot')
      assert.equal(await timedHeader.locator('..').locator('[data-agent-duration]').count(), 0, 'collapsed answers hide duration')
      assert.equal(await timedHeader.locator('button[aria-expanded] svg').count(), 0, 'answer has no disclosure icon')
      const questionButton = page.getByText('Question 40', { exact: true }).locator('..')
      assert.equal(await questionButton.locator('svg').count(), 0, 'question has no disclosure icon')
      const question = page.locator('[data-agent-question]').filter({ has: questionButton })
      for (const open of [false, true]) {
        if (open) await questionButton.click()
        await assertActionButtons(question.locator('button[title="이 질문 복사"], button[data-agent-reply-button]'), 2, compactTargetSize)
        const bounds = await question.evaluate(el => {
          const bubble = el.querySelector('button[aria-expanded]')!.getBoundingClientRect()
          const copyButton = el.querySelector('button[title="이 질문 복사"]')!
          const replyButton = el.querySelector('button[data-agent-reply-button]')!
          const reply = replyButton.getBoundingClientRect()
          const question = el.getBoundingClientRect()
          const row = copyButton.parentElement!.parentElement!.getBoundingClientRect()
          return {
            indent: row.left - question.left,
            replyToBubble: bubble.left - reply.right,
            spaceOutsideBubble: question.width - bubble.width,
            background: el.ownerDocument.defaultView!.getComputedStyle(copyButton.parentElement!).backgroundColor,
          }
        })
        assert.equal(bounds.replyToBubble, 2, 'reply sits 2px to the left of the question')
        assert.equal(bounds.indent, 12, 'the question row is indented by 12px')
        assert.equal(bounds.spaceOutsideBubble, 12 + 2 * compactTargetSize + 2, 'the question bubble fills the space after the actions')
        assert.equal(bounds.background, 'rgba(0, 0, 0, 0)', 'question copy container has no bubble background')
        await question.getByRole('button', { name: '이 질문 복사', exact: true }).click()
        assert.equal(await page.evaluate('window.copied'), 'Question 40')
        assert.equal(await questionButton.getAttribute('aria-expanded'), String(open), 'question copy preserves disclosure state')
      }
      await questionButton.click()
      await timedHeader.locator('button[aria-expanded]').press('Enter')
      await composer.focus()
      if (width < 768) {
        const cdp = await page.context().newCDPSession(page)
        try {
          const composerPanel = page.locator('[data-agent-composer]')
          const original = (await composerPanel.boundingBox())!
          for (const scale of [1.25, 1.5, 2, 1]) {
            await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: scale })
            await page.waitForFunction(`window.visualViewport.scale === ${scale}`)
            await page.waitForTimeout(80)
            assert.equal(await composerPanel.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).marginBottom), '0px', 'pinch zoom does not insert a keyboard gap below the composer')
            const bounds = (await composerPanel.boundingBox())!
            assert.ok(Math.abs(bounds.y + bounds.height - original.y - original.height) < 1, 'zoom preserves the composer bottom in layout coordinates')
          }
        } finally { await cdp.detach() }
      }
      const answerBody = timedTurn.locator('.mew-agent-markdown')
      await answerBody.click({ position: { x: 12, y: 12 } })
      assert.equal(await scroll.evaluate(el => el === el.ownerDocument.activeElement), true, 'answer clicks focus the conversation for question navigation')
      assert.equal(await scroll.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).outlineStyle), 'none', 'clicking answer text after composing does not outline the chat')
      await scroll.press('ArrowUp')
      assert.equal(await scroll.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).outlineWidth), '2px', 'keyboard navigation retains its focus indicator')
      await answerBody.click({ position: { x: 12, y: 12 } })
      assert.equal(await scroll.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).outlineStyle), 'none', 'pointer input clears the ring on an already focused conversation')
      await composer.focus()
      await scroll.focus()
      assert.equal(await scroll.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).outlineWidth), '2px', 'returning focus from the composer restores the keyboard indicator')
      await timedTurn.getByRole('button', { name: '이 답변 복사', exact: true }).click()
      assert.equal(await page.evaluate('window.copied'), 'Answer 40 ' + 'long readable answer '.repeat(100), 'copy retains the full answer')
      assert.equal(await timedTurn.locator('[data-agent-turn-footer]').count(), 1, 'copy leaves the answer expanded')
      await timedTurn.locator('[data-agent-turn-footer] button[aria-expanded]').press('Space')
      assert.equal(await timedHeader.locator('button[aria-expanded]').getAttribute('aria-expanded'), 'false')
      const foldedActions = await collapsedActions(timedTurn, 2)
      assert.equal(await foldedActions.getByRole('button', { name: '이 답변 복사', exact: true }).isVisible(), true)
      const assertHeaderAlignment = async (header: typeof timedHeader, footer: typeof timedTurn) => {
        const positions = await header.evaluate(el => {
          const rect = el.getBoundingClientRect()
          const dot = el.querySelector('[aria-label]:not(button)')!.getBoundingClientRect()
          const time = el.querySelector('[data-agent-duration]')!.getBoundingClientRect()
          const timestamp = el.querySelector('[data-agent-timestamp]')?.getBoundingClientRect()
          return {
            left: rect.left,
            right: rect.right,
            dot: dot.left,
            dotRight: dot.right,
            time: time.left,
            timeRight: time.right,
            timestampLeft: timestamp?.left ?? null,
            timestampRight: timestamp?.right ?? null,
          }
        })
        assert.ok(positions.dot >= positions.left && positions.dotRight <= positions.time, 'status dot precedes elapsed time on the left')
        if (positions.timestampLeft != null && positions.timestampRight != null) {
          assert.ok(positions.timeRight <= positions.timestampLeft, 'timestamp stays to the right of elapsed duration')
          assert.ok(positions.timestampRight <= positions.right, 'timestamp fits inside the header')
        }
        const footerPositions = await footer.evaluate(el => {
          const rect = el.getBoundingClientRect()
          const collapse = el.querySelector('button[aria-expanded]')!.getBoundingClientRect()
          const actions = el.querySelector('[data-agent-turn-actions]')!.getBoundingClientRect()
          return { right: rect.right, collapseRight: collapse.right, actionsLeft: actions.left, actionsRight: actions.right }
        })
        assert.ok(footerPositions.collapseRight <= footerPositions.actionsLeft, 'footer actions sit to the right of the collapse button')
        assert.ok(footerPositions.actionsRight <= footerPositions.right, 'footer actions fit inside the footer')
      }
      const shortHeader = page.locator('[data-agent-turn-header]').filter({ has: page.locator('[data-agent-summary]').filter({ hasText: 'Saved final answer' }) })
      assert.equal(await shortHeader.locator('..').locator('[data-agent-duration]').count(), 0, 'short collapsed answers hide duration')
      const oldHeader = page.locator('[data-agent-turn-header]').filter({ has: page.getByText(/^Answer 43 /) })
      assert.equal(await oldHeader.locator('[data-agent-duration]').count(), 0, 'older transcripts without duration have no time placeholder')
      assert.equal(await oldHeader.locator('[data-agent-timestamp]').count(), 0, 'older transcripts without timestamp have no timestamp placeholder')
      const questionTop = (number: number) => page.getByText(`Question ${number}`, { exact: true }).evaluate(el => {
        const question = el.closest('[data-agent-question]')!
        const scroller = question.closest('[data-agent-conversation]')!.firstElementChild!
        return question.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientTop
          - parseFloat(el.ownerDocument.defaultView!.getComputedStyle(scroller).paddingTop) + scroller.scrollTop
      })
      const assertAtQuestion = async (number: number) => {
        const desired = await questionTop(number)
        const actual = await scroll.evaluate(el => el.scrollTop)
        const max = await scroll.evaluate(el => el.scrollHeight - el.clientHeight)
        assert.ok(Math.abs(actual - Math.min(desired, max)) <= 1, `viewport aligns to Question ${number}`)
      }
      const answer42Header = page.locator('[data-agent-turn-header]').filter({ has: page.getByText(/^Answer 42 /) })
      const answer42 = page.locator('[data-agent-turn]').filter({ hasText: 'Answer 42' })
      const waitForExpansion = () => answer42.evaluate(async el => {
        for (const animation of el.getAnimations({ subtree: true })) await animation.finished
      })
      assert.equal(await answer42.locator('[data-agent-timestamp]').count(), 0, 'collapsed answers hide timestamp')
      const completion = answer42.locator('..').locator(':scope > [data-agent-turn-actions] [data-agent-turn-completion]')
      assert.match(await completion.textContent() ?? '', /^(2026\.)?04\.18 14:30 · 2분 5초$/, 'the row below shows the end time and duration')
      assert.equal(await completion.getAttribute('title'), '2026.04.18 14:30:05')
      assert.equal(await completion.evaluate(el => el.getBoundingClientRect().right <= el.parentElement!.querySelector('button')!.getBoundingClientRect().left), true)
      if (process.env.MEW_TEST_SCREENSHOTS) await page.screenshot({ path: `${process.env.MEW_TEST_SCREENSHOTS}/completion-${page.viewportSize()!.width}.png` })
      await answer42Header.locator('button[aria-expanded]').click()
      await waitForExpansion()
      const middle = await questionTop(42) + 500
      await scroll.evaluate((el, top) => { el.scrollTop = top; el.dispatchEvent(new Event('scroll')) }, middle)
      const footer = answer42.locator('[data-agent-turn-footer]')
      const expandedHeader = answer42.locator('[data-agent-turn-header]')
      for (const bar of [expandedHeader, footer]) {
        const collapse = bar.locator('button[aria-expanded]')
        assert.equal(await collapse.getAttribute('data-tip'), null, 'collapse bars do not show a hover tooltip')
        assert.equal(await collapse.getAttribute('title'), null, 'collapse bars do not show a native tooltip')
        await page.mouse.move(0, 0)
        const background = await collapse.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).backgroundColor)
        await collapse.hover({ position: { x: 8, y: 10 } })
        const hoveredBackground = await collapse.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).backgroundColor)
        assert.equal(hoveredBackground, background, 'hovering the collapse bar does not change its background')
      }
      const fullWidth = await answer42.evaluate(el => ({ bubble: el.getBoundingClientRect().width, available: el.parentElement!.getBoundingClientRect().width }))
      assert.ok(Math.abs(fullWidth.bubble - fullWidth.available) <= 1, 'expanded answer uses the full available width')
      assert.equal(await expandedHeader.locator('[data-agent-duration]').textContent(), '2분 5초')
      assert.equal(await expandedHeader.locator('[data-agent-timestamp]').textContent(), '2026.04.18 14:30:05')
      await assertHeaderAlignment(expandedHeader, footer)
      await assertActionButtons(footer.locator('[data-agent-turn-actions] button'), 2, 32)
      const headerBounds = await expandedHeader.evaluate(el => {
        const scroller = el.closest('[data-agent-conversation]')!.firstElementChild!
        return { top: el.getBoundingClientRect().top, viewport: scroller.getBoundingClientRect().top + scroller.clientTop }
      })
      assert.ok(Math.abs(headerBounds.top - headerBounds.viewport) <= 1, 'expanded header sticks to the conversation top')
      const footerBounds = await footer.evaluate(el => {
        const scroller = el.closest('[data-agent-conversation]')!.firstElementChild!
        return { bottom: el.getBoundingClientRect().bottom, viewportBottom: scroller.getBoundingClientRect().bottom - scroller.clientTop, top: el.getBoundingClientRect().top, bubbleTop: el.parentElement!.getBoundingClientRect().top }
      })
      assert.ok(Math.abs(footerBounds.bottom - footerBounds.viewportBottom) <= 1, `collapse footer sticks to the conversation bottom: ${JSON.stringify(footerBounds)}`)
      assert.ok(footerBounds.top >= footerBounds.bubbleTop, 'footer stays inside its answer bubble')
      await answer42.getByRole('button', { name: '이 답변 복사', exact: true }).click()
      assert.equal(await footer.count(), 1, 'copy leaves the answer expanded')
      assert.equal(await page.evaluate('window.copied'), 'Answer 42 ' + 'long readable answer\n\n'.repeat(65))
      await footer.click({ position: { x: 8, y: 10 } })
      assert.equal(await footer.count(), 0, 'collapsed answers remove the footer')
      assert.equal(await answer42.locator('[data-agent-turn-header] button[aria-expanded]').getAttribute('aria-expanded'), 'false')
      await answer42.locator('[data-agent-turn-header] button[aria-expanded]').press('Enter')
      await footer.locator('button[aria-expanded]').press('Space')
      assert.equal(await footer.count(), 0, 'keyboard activation collapses the answer')
      await answer42.locator('[data-agent-turn-header] button[aria-expanded]').press('Enter')
      await answer42.locator('[data-agent-turn-header] button[aria-expanded]').click({ position: { x: 80, y: 10 } })
      assert.equal(await footer.count(), 0, 'clicking the top bar collapses the answer')
      await answer42.locator('[data-agent-turn-header] button[aria-expanded]').press('Enter')
      await waitForExpansion()
      await scroll.evaluate((el, top) => { el.scrollTop = top; el.dispatchEvent(new Event('scroll')) }, middle)
      await scroll.focus()
      await scroll.press('ArrowUp')
      await assertAtQuestion(42)
      assert.equal(await footer.count(), 1, 'keyboard question navigation leaves the answer expanded')
      await scroll.press('ArrowUp')
      await assertAtQuestion(41)
      await scroll.evaluate((el, top) => { el.scrollTop = top; el.dispatchEvent(new Event('scroll')) }, middle)
      await scroll.focus()
      await scroll.press('ArrowUp')
      await assertAtQuestion(42)
      await scroll.press('ArrowUp')
      await assertAtQuestion(41)
      await scroll.press('ArrowDown')
      await assertAtQuestion(42)
      await scroll.press('ArrowDown')
      await assertAtQuestion(43)
      await scroll.press('ArrowDown')
      await assertAtQuestion(44)
      await scroll.press('ArrowDown')
      await assertAtQuestion(44)
      await scroll.press('ArrowUp')
      await assertAtQuestion(43)
      await scroll.press('ArrowUp')
      await assertAtQuestion(42)
      await scroll.evaluate((el, top) => { el.scrollTop = top; el.dispatchEvent(new Event('scroll')) }, middle)
      await scroll.press('ArrowDown')
      await assertAtQuestion(43)
      await scroll.evaluate((el, top) => { el.scrollTop = top; el.dispatchEvent(new Event('scroll')) }, middle)
      await scroll.evaluate(el => el.dispatchEvent(new el.ownerDocument.defaultView!.KeyboardEvent('keydown', { key: 'ArrowUp', shiftKey: true, bubbles: true, cancelable: true })))
      assert.ok(Math.abs(await scroll.evaluate(el => el.scrollTop) - middle) <= 1, 'selection keys do not jump between questions')
      const draft = page.locator('[data-keep-keyboard] [contenteditable="true"]')
      await draft.fill('first line\nsecond line')
      await draft.press('ArrowUp')
      assert.ok(Math.abs(await scroll.evaluate(el => el.scrollTop) - middle) <= 1, 'composer arrow keys leave conversation scroll alone')
      await draft.fill('')
      await page.getByText(/^Answer 42 /).first().locator('..').click()
      assert.equal(await scroll.evaluate(el => el.ownerDocument.activeElement === el), true, 'clicking a conversation bubble focuses question navigation')
      const button = page.getByText('Question 40', { exact: true }).locator('..')
      await button.focus()
      await button.press('ArrowDown')
      assert.equal(await scroll.evaluate(el => el.ownerDocument.activeElement === el), false, 'keyboard navigation preserves button focus')
      await scroll.evaluate(el => { el.scrollTop = 0; el.dispatchEvent(new Event('scroll')) })
      await page.getByText('Question 0', { exact: true }).waitFor({ state: 'attached' })
      await scroll.evaluate(el => { el.scrollTop = 0; el.dispatchEvent(new Event('scroll')) })
      await scroll.focus()
      await scroll.press('ArrowUp')
      await assertAtQuestion(0)
      const deadline = Date.now() + 5000
      let cached: unknown = null
      while (!cached && Date.now() < deadline) {
        cached = await page.evaluate(`window.cache.readHistoryCache(window.cache.historyCacheKey('alice','codex','history','/workspace'))`)
        if (!cached) await new Promise(resolve => setTimeout(resolve, 50))
      }
      assert.ok(cached, 'cache exists before navigation')
      const queueKey = `window.cache.historyCacheKey('alice','codex','history','/workspace')`
      await page.waitForFunction(`window.cache.readQueueCache(${queueKey}).then(value=>value?.queued[0]==='Saved queue task')`)
      assert.equal(await page.evaluate(`window.cache.readQueueCache(window.cache.historyCacheKey('bob','codex','history','/workspace'))`), null)
      assert.equal(await page.evaluate(`window.cache.readHistoryCache(window.cache.historyCacheKey('bob','codex','history','/workspace'))`), null)
      await page.evaluate('window.socket.close()')
      assert.equal(await page.getByText('Saved queue task', { exact: true }).count(), 1, 'disconnect preserves the queue')
      await page.goto('http://mew-history.test/?slow')
      await page.getByText('Question 44', { exact: true }).waitFor()
      await page.getByText('Saved queue task', { exact: true }).waitFor()
      await page.getByText('Saved queue task', { exact: true }).click()
      await page.locator('[data-queue-settings]').filter({ hasText: 'Cached model' }).waitFor()
      assert.equal(await page.locator('[data-queue-row] button').first().isDisabled(), true)
      assert.equal(await page.evaluate('window.socket.readyState'), 0, 'local history is visible before the connection opens')
      await page.waitForFunction('window.socket.readyState===1')
      await page.getByText('Saved queue task', { exact: true }).waitFor({ state: 'detached' })
      assert.ok(await page.evaluate(`(() => { const query = new URL(window.requests[0]).searchParams;
        return query.has('generation') ? query.get('after')===String(window.fixtureEvents.length) : !query.has('after'); })()`),
      'cache arriving within the startup gate supplies its cursor; late display does not adopt a cursor')
      assert.equal(await page.getByText('Question 44', { exact: true }).count(), 1)
      await page.screenshot({ path: `/tmp/mew-history-${width}-${dark ? 'dark' : 'light'}.png` })
      if (width === 1100 && !dark) {
        const result = await page.evaluate(async () => {
          const cache = (globalThis as any).cache
          const key = cache.historyCacheKey('alice', 'codex', 'history', '/workspace')
          const value = await cache.readHistoryCache(key)
          const store = (globalThis as any).IDBObjectStore
          const original = store.prototype.put
          store.prototype.put = function () { throw new DOMException('injected quota', 'QuotaExceededError') }
          try { await cache.writeHistoryCache(key, 'history', { ...value, generation: 'failed-write' }) }
          finally { store.prototype.put = original }
          return (await cache.readHistoryCache(key))?.generation
        })
        assert.equal(result, 'browser-generation', 'quota failure preserves the previous committed cache')
        assert.equal(await page.getByText('Question 44', { exact: true }).count(), 1)
        const rolling = await page.evaluate(async () => {
          const cache = (globalThis as any).cache
          const key = cache.historyCacheKey('alice', 'codex', 'rolling', '/workspace')
          const events = Array.from({ length: 22 }, (_, i) => [
            { type: 'update', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: `q${i}` } } },
            { type: 'turn_start' },
            { type: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `a${i}` } } },
            { type: 'turn_end', stopReason: 'end_turn' },
          ]).flat()
          const value = { generation: 'rolling', sessionId: 'rolling', start: 0, end: events.length, total: events.length, usersBefore: 0, events }
          const store = (globalThis as any).IDBObjectStore
          const original = store.prototype.put
          let puts = 0
          // Existing version-1 cache rows do not have the optional byte count.
          store.prototype.put = function (row: any, ...args: any[]) {
            return original.call(this, this.name === 'events' && row.key === key ? { ...row, bytes: undefined } : row, ...args)
          }
          try { await cache.writeHistoryCache(key, 'rolling', value) }
          finally { store.prototype.put = original }
          events.push(...events.slice(-4))
          store.prototype.put = function (row: any, ...args: any[]) {
            if (this.name === 'events' && row.key === key) puts++
            return original.call(this, row, ...args)
          }
          try { await cache.writeHistoryCache(key, 'rolling', { ...value, end: events.length, total: events.length }) }
          finally { store.prototype.put = original }
          const saved = await cache.readHistoryCache(key)
          const writes = puts
          store.prototype.put = function (row: any, ...args: any[]) {
            if (this.name === 'events' && row.key === key) throw new DOMException('injected rolling quota', 'QuotaExceededError')
            return original.call(this, row, ...args)
          }
          events.push(...events.slice(-4))
          try { await cache.writeHistoryCache(key, 'rolling', { ...value, end: events.length, total: events.length }) }
          finally { store.prototype.put = original }
          const rollback = await cache.readHistoryCache(key)
          await cache.clearHistoryTab('rolling')
          return { writes, start: saved.start, count: saved.events.length, usersBefore: saved.usersBefore,
            rollback: rollback.start === saved.start && rollback.end === saved.end && JSON.stringify(rollback.events) === JSON.stringify(saved.events) }
        })
        assert.deepEqual(rolling, { writes: 4, start: 12, count: 80, usersBefore: 3, rollback: true },
          'the rolling cache writes only the new turn, reads legacy rows and rolls pruning back on quota failure')
      }
      await page.evaluate(`window.cache.clearHistoryTab('history')`)
      assert.equal(await page.evaluate(`window.cache.readHistoryCache(window.cache.historyCacheKey('alice','codex','history','/workspace'))`), null)
      assert.equal(await page.evaluate(`window.cache.readQueueCache(window.cache.historyCacheKey('alice','codex','history','/workspace'))`), null)
      await page.evaluate(`
        window.socket.emit({type:'update',update:{sessionUpdate:'user_message_chunk',content:{type:'text',text:'Question 45'}}});
        window.socket.emit({type:'turn_start',startedAt:Date.now()-90000});
        window.socket.emit({type:'update',update:{sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'Live reasoning'}}});
        window.socket.emit({type:'update',update:{sessionUpdate:'tool_call',toolCallId:'live-tool',title:'Live tool',status:'in_progress'}});
        window.socket.emit({type:'update',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Running answer '+('streamed paragraph\\n\\n'.repeat(65))}}});
        window.socket.emit({type:'meta',meta:{sessionId:'conversation',busy:true,turns:45,queued:[]}});
      `)
      const runningHeader = page.locator('[data-agent-turn-header]').last()
      const runningTurn = page.locator('[data-agent-turn]').filter({ hasText: 'Running answer' })
      const runningActions = await collapsedActions(runningTurn, 3)
      await runningActions.getByRole('button', { name: '이 답변 복사', exact: true }).click()
      assert.equal(await page.evaluate('window.copied'), 'Running answer ' + 'streamed paragraph\n\n'.repeat(65))
      assert.equal(await runningActions.getByRole('button', { name: '답글 달기', exact: true }).isVisible(), true)
      await runningActions.getByRole('button', { name: '중단', exact: true }).click()
      assert.equal(await page.evaluate('window.requests.at(-1).type'), 'cancel')
      assert.equal(await runningHeader.locator('button[aria-expanded]').getAttribute('aria-expanded'), 'false')
      await runningHeader.locator('button[aria-expanded]').click()
      const liveDetails = runningTurn.locator('[data-agent-work-details]')
      const liveToggle = liveDetails.getByRole('button', { name: '작업 상세', exact: true })
      assert.equal(await liveToggle.getAttribute('aria-expanded'), 'false')
      await liveToggle.click()
      await page.evaluate(() => {
        const socket = (globalThis as any).socket
        socket.emit({ type: 'update', update: { sessionUpdate: 'tool_call_update', toolCallId: 'live-tool', status: 'completed' } })
        socket.emit({ type: 'update', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'More live reasoning' } } })
        socket.emit({ type: 'update', update: { sessionUpdate: 'tool_call', toolCallId: 'live-tool-2', title: 'Second live tool', status: 'failed' } })
        socket.emit({ type: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Running answer continues ' + 'streamed paragraph\n\n'.repeat(65) } } })
      })
      await liveDetails.getByText('Second live tool', { exact: true }).waitFor()
      assert.equal(await liveDetails.count(), 1)
      assert.equal(await liveToggle.getAttribute('aria-expanded'), 'true', 'streaming preserves the disclosure state')
      assert.equal(await liveDetails.getByText('완료', { exact: true }).count(), 1)
      assert.equal(await liveDetails.getByText('실패', { exact: true }).count(), 1)
      await liveToggle.click()

      await scroll.evaluate((el, top) => { el.scrollTop = top; el.dispatchEvent(new Event('scroll')) }, await questionTop(45) + 500)
      const runningFooter = runningTurn.locator('[data-agent-turn-footer]')
      assert.equal(await runningHeader.locator('[data-agent-duration]').isVisible(), true, 'running duration appears in the sticky header')
      assert.match(await runningHeader.locator('[data-agent-timestamp]').textContent() ?? '', /^\d{4}\.\d{2}\.\d{2} \d{2}:\d{2}:\d{2}$/, 'running timestamp appears in the sticky header')
      await assertHeaderAlignment(runningHeader, runningFooter)
      await scroll.screenshot({ path: `/tmp/mew-running-answer-${width}-${dark ? 'dark' : 'light'}.png` })
      await runningFooter.getByRole('button', { name: '중단', exact: true }).click()
      assert.equal(await page.evaluate('window.requests.at(-1).type'), 'cancel', 'header stop cancels the active turn')
      assert.equal(await runningFooter.count(), 1, 'stop does not fold the answer')
      await scroll.focus()
      await scroll.press('ArrowUp')
      await assertAtQuestion(45)
      await page.evaluate(() => {
        const socket = (globalThis as any).socket
        for (let i = 0; i < 200; i++) socket.emit({ type: 'update', update: {
          sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: ` chunk-${i}` },
        } })
        const index = (globalThis as any).historyIndex
        socket.emit({ type: 'history_event', position: { generation: index.generation, seq: index.length - 1 },
          event: { type: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'DUPLICATED' } } } })
      })
      await runningTurn.locator('.mew-agent-markdown').filter({ hasText: 'chunk-199' }).waitFor()
      assert.equal(await page.getByText('DUPLICATED', { exact: false }).count(), 0)
      assert.equal(await page.getByText('Question 45', { exact: true }).count(), 1)
      await page.waitForFunction(`window.cache.readHistoryCache(${queueKey}).then(value=>value?.events.at(-1)?.update?.content?.text===' chunk-199')`)
      const attachments = [
        { project: '.workspace', path: '.mew/assets/photo.png', mimeType: 'image/png' },
        { project: '.workspace', path: '.mew/assets/voice.mp3', mimeType: 'audio/mpeg' },
        { project: 'docs', path: 'clip.webm', mimeType: 'video/webm' },
        { project: '.workspace', path: '.mew/assets/notes.pdf', mimeType: 'application/pdf' },
      ]
      await page.evaluate(files => {
        const socket = (globalThis as any).socket
        socket.emit({ type: 'turn_end', stopReason: 'end_turn' })
        socket.emit({ type: 'update', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: '첨부 확인' } } })
        socket.emit({ type: 'user_attachments', attachments: files })
        socket.emit({ type: 'turn_start' })
      }, attachments)
      const media = page.locator('[data-agent-attachments]').last()
      await media.getByRole('link', { name: 'notes.pdf', exact: true }).waitFor()
      const verifyMedia = async () => {
        for (const file of attachments.filter(file => !/^(image|video|audio)\//.test(file.mimeType))) {
          const link = media.getByRole('link', { name: file.path.split('/').at(-1)!, exact: true }).last()
          const url = new URL((await link.getAttribute('href'))!, page.url())
          assert.equal(url.searchParams.get('path'), file.path)
          assert.equal(url.searchParams.get('project'), file.project)
        }
        assert.equal(await media.locator('svg').count(), 4)
        await media.getByRole('button', { name: 'voice.mp3 음성 미리보기', exact: true }).click()
        const audioDialog = page.getByRole('dialog', { name: 'voice.mp3 음성 미리보기', exact: true })
        const audioUrl = new URL((await audioDialog.locator('audio').getAttribute('src'))!, page.url())
        assert.equal(audioUrl.searchParams.get('path'), '.mew/assets/voice.mp3')
        await audioDialog.press('Escape')
        await audioDialog.waitFor({ state: 'detached' })
        const bubble = media.locator('..')
        assert.notEqual(await bubble.getAttribute('data-agent-question-bubble'), null, 'attachments share the user message bubble')
        assert.equal(await media.innerText(), '첨부 확인', 'tags show icons without extension labels or raw paths')
        assert.equal(await bubble.locator('button button, button a').count(), 0, 'preview and file controls are separate from the disclosure button')
        assert.equal(await media.getByRole('button', { name: /첨부 제거/ }).count(), 0)
        assert.equal(await media.locator('img,audio,video').count(), 0, 'media stays outside the conversation until opened')
        const disclosure = bubble.locator('button[aria-expanded]')
        const expanded = await disclosure.getAttribute('aria-expanded')
        const photo = media.getByRole('button', { name: 'photo.png 사진 미리보기', exact: true })
        await photo.click()
        const preview = page.getByRole('dialog', { name: 'photo.png 사진 미리보기', exact: true })
        await preview.locator('img').evaluate(async el => { await el.decode() })
        const imageUrl = new URL((await preview.locator('img').getAttribute('src'))!, page.url())
        assert.equal(imageUrl.searchParams.get('project'), '.workspace')
        assert.equal(imageUrl.searchParams.get('path'), '.mew/assets/photo.png')
        await preview.getByRole('button', { name: '사진 미리보기 닫기', exact: true }).click()
        assert.equal(await disclosure.getAttribute('aria-expanded'), expanded, 'preview clicks preserve disclosure state')
        for (const key of ['Enter', 'Space']) {
          await photo.press(key)
          await preview.waitFor()
          await preview.press('Escape')
          await preview.waitFor({ state: 'detached' })
          assert.equal(await disclosure.getAttribute('aria-expanded'), expanded, 'preview keyboard activation preserves disclosure state')
        }
        const clip = media.getByRole('button', { name: 'clip.webm 동영상 미리보기', exact: true })
        const videoDialog = page.getByRole('dialog', { name: 'clip.webm 동영상 미리보기', exact: true })
        for (const activation of ['click', 'Enter', 'Space']) {
          if (activation === 'click') await clip.click()
          else await clip.press(activation)
          const video = videoDialog.locator('video')
          const videoUrl = new URL((await video.getAttribute('src'))!, page.url())
          assert.equal(videoUrl.searchParams.get('project'), 'docs')
          assert.equal(videoUrl.searchParams.get('path'), 'clip.webm')
          assert.equal(await video.getAttribute('controls'), '')
          assert.equal(await video.getAttribute('playsinline'), '')
          await video.evaluate(async el => { await el.play() })
          await page.waitForFunction(() => (globalThis as any).document.querySelector('video')?.currentTime > 0)
          const box = await video.boundingBox()
          assert.ok(box && box.width <= width && box.height <= 820)
          await videoDialog.screenshot({ path: `/tmp/mew-agent-video-${width}-${dark ? 'dark' : 'light'}.png` })
          if (activation === 'click') await videoDialog.getByRole('button', { name: '동영상 미리보기 닫기', exact: true }).click()
          else if (activation === 'Enter') await videoDialog.press('Escape')
          else await page.mouse.click(2, 2)
          await videoDialog.waitFor({ state: 'detached' })
          assert.equal(await page.locator('video').count(), 0, 'closing removes playback')
          assert.equal(await disclosure.getAttribute('aria-expanded'), expanded)
          assert.equal(page.context().pages().length, 1, 'video opens without a new browser tab')
        }
        await draft.fill('[[docs:.mew/assets/clip.webm]]')
        await draft.getByRole('button', { name: 'clip.webm 동영상 미리보기', exact: true }).click()
        await videoDialog.locator('video').evaluate(async el => { await el.play() })
        assert.match(await videoDialog.locator('video').getAttribute('src') ?? '', /clip.webm/)
        await videoDialog.press('Escape')
        await videoDialog.waitFor({ state: 'detached' })
        await draft.fill('')
        const link = media.getByRole('link', { name: 'notes.pdf', exact: true })
        await link.evaluate(el => el.addEventListener('click', (event: { preventDefault(): void }) => event.preventDefault(), { once: true }))
        await link.click()
        assert.equal(await disclosure.getAttribute('aria-expanded'), expanded, 'file clicks preserve disclosure state')
        assert.ok(await media.evaluate(el => el.getBoundingClientRect().right <= el.ownerDocument.defaultView!.innerWidth))
      }
      await verifyMedia()
      await media.scrollIntoViewIfNeeded()
      await media.screenshot({ path: `/tmp/mew-agent-attachments-${width}-${dark ? 'dark' : 'light'}.png` })
      await page.evaluate(() => { sessionStorage.setItem('fixture-events', JSON.stringify((globalThis as any).fixtureEvents)) })
      await page.reload()
      await page.locator('[data-agent-attachments]').last().getByRole('link', { name: 'notes.pdf', exact: true }).waitFor()
      await verifyMedia()
      await page.evaluate(() => {
        const socket = (globalThis as any).socket
        socket.emit({ type: 'turn_end', stopReason: 'end_turn' })
        socket.emit({ type: 'update', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: '이전 사진 [[.workspace:.mew/assets/old photo.jpg]]' } } })
      })
      await page.locator('[data-agent-attachments]').last().getByRole('button', { name: 'old photo.jpg 사진 미리보기', exact: true }).waitFor()
      const inlinePhoto = { project: '.workspace', path: '.mew/assets/사진 #1%.png', mimeType: 'image/png' }
      const inlineNote = { project: 'docs', path: '.mew/files/notes.pdf', mimeType: 'application/pdf' }
      const photoRef = `[[${inlinePhoto.project}:${inlinePhoto.path}]]`
      const noteRef = `[[${inlineNote.project}:${inlineNote.path}]]`
      const inlineText = `앞${photoRef}중간${noteRef}뒤${photoRef} [[docs:guide.md]]`
      await page.evaluate(({ text, files }) => {
        const socket = (globalThis as any).socket
        socket.emit({ type: 'turn_start' })
        socket.emit({ type: 'turn_end', stopReason: 'end_turn' })
        socket.emit({ type: 'update', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text } } })
        socket.emit({ type: 'user_attachments', attachments: files })
      }, { text: inlineText, files: [inlinePhoto, inlineNote] })
      const inline = page.locator('[data-agent-question-bubble]').filter({ has: page.getByRole('button', { name: '앞중간뒤 [[docs:guide.md]]', exact: true }) })
      await inline.getByRole('link', { name: 'notes.pdf', exact: true }).waitFor()
      const content = inline.locator('[data-agent-attachments]')
      assert.equal(await content.textContent(), '앞중간뒤 ')
      assert.deepEqual(await content.evaluate(el => Array.from(el.childNodes, (node: { nodeType: number; textContent: string | null; getAttribute(name: string): string | null }) => node.nodeType === 3
        ? node.textContent : node.getAttribute('title'))), ['앞', '사진 #1%.png', '중간', 'notes.pdf', '뒤', '사진 #1%.png', ' ', 'guide.md'], 'inline order and repeated references survive metadata deduplication')
      assert.ok(await content.evaluate(el => {
        const text = el.ownerDocument.createRange()
        text.selectNode(el.firstChild!)
        const before = text.getBoundingClientRect()
        const tag = el.querySelector('[data-agent-attachment]')!
        const bounds = tag.getBoundingClientRect()
        return el.ownerDocument.defaultView!.getComputedStyle(tag).display === 'inline-flex'
          && bounds.left >= before.right && bounds.top < before.bottom
      }), 'the first tag follows its preceding text on the same line')
      const inlineDisclosure = inline.locator(':scope > button[aria-expanded]')
      await inlineDisclosure.press('Enter')
      assert.equal(await inlineDisclosure.getAttribute('aria-expanded'), 'true')
      await inlineDisclosure.press('Space')
      assert.equal(await inlineDisclosure.getAttribute('aria-expanded'), 'false')
      await content.click({ position: { x: 2, y: 5 } })
      assert.equal(await inlineDisclosure.getAttribute('aria-expanded'), 'true', 'clicking text still toggles the question')
      await inline.locator('..').getByRole('button', { name: '이 질문 복사', exact: true }).click()
      assert.equal(await page.evaluate('window.copied'), inlineText, 'question copy keeps inline attachment and document tokens')
      const selectedCopy = await content.evaluate(el => {
        const doc = el.ownerDocument
        const win = doc.defaultView!
        const selection = win.getSelection()!
        const all = doc.createRange()
        all.selectNodeContents(el)
        selection.removeAllRanges()
        selection.addRange(all)
        const fullData = new win.DataTransfer()
        const fullEvent = new win.ClipboardEvent('copy', { clipboardData: fullData, bubbles: true, cancelable: true })
        el.dispatchEvent(fullEvent)
        const plain = doc.createRange()
        plain.selectNodeContents(el.firstChild!)
        selection.removeAllRanges()
        selection.addRange(plain)
        const plainData = new win.DataTransfer()
        const plainEvent = new win.ClipboardEvent('copy', { clipboardData: plainData, bubbles: true, cancelable: true })
        el.dispatchEvent(plainEvent)
        selection.removeAllRanges()
        return { full: fullData.getData('text/plain'), fullPrevented: fullEvent.defaultPrevented, plainPrevented: plainEvent.defaultPrevented }
      })
      assert.equal(selectedCopy.fullPrevented, true)
      assert.equal(selectedCopy.full, inlineText, 'selecting across inline media and document tags copies their tokens')
      assert.equal(selectedCopy.plainPrevented, false, 'selecting plain text leaves native copy untouched')
      const guide = inline.locator('[data-agent-document]').getByRole('button', { name: 'guide.md', exact: true })
      const guideMenu = page.getByRole('menu', { name: 'guide.md', exact: true })
      if (width === 390) await guide.tap()
      else await guide.click()
      await guideMenu.waitFor()
      assert.deepEqual(await page.evaluate('window.openedFiles'), [], 'the document icon reveals its name without navigating')
      assert.equal(await inlineDisclosure.getAttribute('aria-expanded'), 'true', 'opening the document name preserves question disclosure')
      await guideMenu.getByRole('menuitem', { name: 'guide.md', exact: true }).click()
      await guideMenu.waitFor({ state: 'detached' })
      assert.deepEqual(await page.evaluate('window.openedFiles'), [['docs', 'guide.md', null]], 'the filename opens the exact editor scope and path once')
      await inline.getByRole('button', { name: '사진 #1%.png 사진 미리보기', exact: true }).first().click()
      const inlinePreview = page.getByRole('dialog', { name: '사진 #1%.png 사진 미리보기', exact: true })
      const inlineUrl = new URL((await inlinePreview.locator('img').getAttribute('src'))!, page.url())
      assert.equal(inlineUrl.searchParams.get('path'), inlinePhoto.path)
      await inlinePreview.press('Escape')
      assert.equal(await inlineDisclosure.getAttribute('aria-expanded'), 'true')
      await inline.scrollIntoViewIfNeeded()
      await inline.screenshot({ path: `/tmp/mew-agent-inline-bubble-${width}-${dark ? 'dark' : 'light'}.png` })
      await page.evaluate(text => {
        const socket = (globalThis as any).socket
        socket.emit({ type: 'turn_start' })
        socket.emit({ type: 'turn_end', stopReason: 'end_turn' })
        socket.emit({ type: 'update', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text } } })
      }, photoRef)
      const photoOnly = page.locator('[data-agent-question-bubble]').filter({ has: page.getByRole('button', { name: '첨부 파일 1개', exact: true }) })
      await photoOnly.getByRole('button', { name: '사진 #1%.png 사진 미리보기', exact: true }).waitFor()
      assert.equal(await photoOnly.innerText(), '')
      assert.equal(await photoOnly.locator('[data-agent-attachment]').count(), 1, 'photo-only messages render their own bubble')
      await photoOnly.locator('..').getByRole('button', { name: '이 질문 복사', exact: true }).click()
      assert.equal(await page.evaluate('window.copied'), photoRef, 'attachment-only questions can be copied with their tag')
      assert.equal(await photoOnly.locator('..').locator('[data-agent-reply-button]').count(), 0, 'attachment-only questions stay unreplyable')
      const videoRef = '[[.workspace:.mew/temp/assets/clip.webm]]'
      await page.evaluate(({ text, video }) => {
        const socket = (globalThis as any).socket
        socket.emit({ type: 'turn_start' })
        socket.emit({ type: 'turn_end', stopReason: 'end_turn' })
        socket.emit({ type: 'update', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text } } })
        socket.emit({ type: 'user_attachments', attachments: [video] })
      }, { text: `영상 확인 ${videoRef}`, video: { project: '.workspace', path: '.mew/temp/assets/clip.webm', mimeType: 'video/webm' } })
      const videoBubble = page.locator('[data-agent-question-bubble]').filter({ has: page.getByRole('button', { name: '영상 확인', exact: true }) })
      await videoBubble.getByRole('button', { name: 'clip.webm 동영상 미리보기', exact: true }).waitFor()
      await videoBubble.locator('..').getByRole('button', { name: '이 질문 복사', exact: true }).click()
      assert.equal(await page.evaluate('window.copied'), `영상 확인 ${videoRef}`, 'video attachment tags are preserved on question copy')
      await page.evaluate(text => {
        const socket = (globalThis as any).socket
        socket.emit({ type: 'turn_start' })
        socket.emit({ type: 'turn_end', stopReason: 'end_turn' })
        socket.emit({ type: 'update', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text } } })
      }, `첫 줄\n둘째 줄\n셋째 줄\n${photoRef}`)
      const longQuestion = page.locator('[data-agent-question-bubble]').filter({ has: page.getByRole('button', { name: /^첫 줄/ }) })
      const longDisclosure = longQuestion.locator('button[aria-expanded]')
      await longDisclosure.waitFor()
      await longDisclosure.focus()
      await longDisclosure.press('Tab')
      const focusedPhoto = longQuestion.getByRole('button', { name: '사진 #1%.png 사진 미리보기', exact: true })
      assert.equal(await focusedPhoto.evaluate(el => el.ownerDocument.activeElement === el), true)
      assert.equal(await longDisclosure.getAttribute('aria-expanded'), 'true', 'keyboard focus reveals attachments clipped by the collapsed question')
      assert.ok(await focusedPhoto.evaluate(el => el.getBoundingClientRect().bottom <= el.closest('[data-agent-question-bubble]')!.getBoundingClientRect().bottom))
      const documentPath = '.mew/tasks/태스크 에이전트 통합 #1%.md'
      const documentName = documentPath.split('/').at(-1)!
      const documentRef = `[[.workspace:${documentPath}]]`
      await page.evaluate(text => {
        const socket = (globalThis as any).socket
        socket.emit({ type: 'turn_start' })
        socket.emit({ type: 'turn_end', stopReason: 'end_turn' })
        socket.emit({ type: 'update', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text } } })
        ;(globalThis as any).openedFiles = []
      }, documentRef)
      const documentOnly = page.locator('[data-agent-question-bubble]').filter({ has: page.locator('[data-agent-document]').getByRole('button', { name: documentName, exact: true }) })
      const documentButton = documentOnly.locator('[data-agent-document]').getByRole('button', { name: documentName, exact: true })
      const documentDisclosure = documentOnly.locator(':scope > button[aria-expanded]')
      const documentMenu = page.getByRole('menu', { name: documentName, exact: true })
      await documentButton.waitFor()
      assert.equal(await documentOnly.innerText(), '', 'a document-only message renders an icon without raw reference text')
      assert.equal(await documentOnly.locator('[data-agent-attachment]').count(), 0, 'ordinary documents do not become upload attachments')
      assert.equal(await documentOnly.locator('button button, button a').count(), 0, 'document controls are outside the question disclosure button')
      assert.equal(await documentButton.getAttribute('aria-haspopup'), 'menu')
      assert.equal(await documentButton.getAttribute('aria-expanded'), 'false')
      await documentOnly.locator('..').getByRole('button', { name: '이 질문 복사', exact: true }).click()
      assert.equal(await page.evaluate('window.copied'), documentRef, 'copy preserves a document-only reference exactly')
      const documentExpanded = await documentDisclosure.getAttribute('aria-expanded')
      for (const activation of ['Enter', 'Space']) {
        await documentButton.press(activation)
        await documentMenu.waitFor()
        assert.equal(await documentButton.getAttribute('aria-expanded'), 'true')
        assert.deepEqual(await page.evaluate('window.openedFiles'), [], 'keyboard activation first reveals the document name')
        const bounds = await documentMenu.boundingBox()
        assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.y >= 0 && bounds.y + bounds.height <= 844, 'the filename popup stays within the viewport')
        if (activation === 'Enter') {
          await page.screenshot({ path: `/tmp/mew-agent-document-popup-${width}-${dark ? 'dark' : 'light'}.png` })
          await documentMenu.press('Escape')
          await documentMenu.waitFor({ state: 'detached' })
          assert.equal(await documentButton.evaluate(el => el.ownerDocument.activeElement === el), true, 'Escape restores focus to the document icon')
        } else {
          await documentMenu.getByRole('menuitem', { name: documentName, exact: true }).press('Enter')
          await documentMenu.waitFor({ state: 'detached' })
        }
        assert.equal(await documentDisclosure.getAttribute('aria-expanded'), documentExpanded, 'document keyboard actions preserve question disclosure')
      }
      assert.deepEqual(await page.evaluate('window.openedFiles'), [['.workspace', documentPath, null]], 'keyboard filename selection preserves spaces, Unicode, #, and %')
      for (const dismissal of ['outside', 'Back']) {
        if (width === 390) await documentButton.tap()
        else await documentButton.click()
        await documentMenu.waitFor()
        if (dismissal === 'outside') await page.mouse.click(2, 2)
        else await documentButton.evaluate(el => el.ownerDocument.defaultView!.history.back())
        await documentMenu.waitFor({ state: 'detached' })
        assert.equal(await documentButton.getAttribute('aria-expanded'), 'false')
        assert.equal(await documentDisclosure.getAttribute('aria-expanded'), documentExpanded)
      }
      assert.deepEqual(await page.evaluate('window.openedFiles'), [['.workspace', documentPath, null]], 'dismissal never opens a document')
      const scopedPath = 'guides/공유 문서 #2%.md'
      const scopedRef = `[[docs:${scopedPath}]]`
      const repeatedText = `문서 ${documentRef} 다음 ${scopedRef} 다시 ${documentRef}`
      await page.evaluate(text => {
        const socket = (globalThis as any).socket
        socket.emit({ type: 'turn_start' })
        socket.emit({ type: 'turn_end', stopReason: 'end_turn' })
        socket.emit({ type: 'update', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text } } })
      }, repeatedText)
      const repeated = page.locator('[data-agent-question-bubble]').filter({ has: page.getByRole('button', { name: repeatedText, exact: true }) })
      await repeated.locator('[data-agent-document]').last().waitFor()
      assert.equal(await repeated.locator('[data-agent-document]').count(), 3, 'every repeated document reference retains its own icon')
      assert.equal(await repeated.locator('[data-agent-attachments]').textContent(), '문서  다음  다시 ')
      await repeated.locator('..').getByRole('button', { name: '이 질문 복사', exact: true }).click()
      assert.equal(await page.evaluate('window.copied'), repeatedText, 'mixed repeated document references retain their exact copy text')
      await page.evaluate(() => { sessionStorage.setItem('fixture-events', JSON.stringify((globalThis as any).fixtureEvents)) })
      await page.reload()
      const scopedButton = repeated.locator('[data-agent-document]').getByRole('button', { name: scopedPath.split('/').at(-1)!, exact: true })
      await scopedButton.waitFor()
      assert.equal(await repeated.locator('[data-agent-document]').count(), 3, 'refresh restores ordinary document tags without attachment metadata')
      if (width === 390) await scopedButton.tap()
      else await scopedButton.click()
      const scopedMenu = page.getByRole('menu', { name: scopedPath.split('/').at(-1)!, exact: true })
      await scopedMenu.waitFor()
      assert.deepEqual(await page.evaluate('window.openedFiles'), [])
      await scopedMenu.getByRole('menuitem', { name: scopedPath.split('/').at(-1)!, exact: true }).click()
      await scopedMenu.waitFor({ state: 'detached' })
      assert.deepEqual(await page.evaluate('window.openedFiles'), [['docs', scopedPath, null]], 'restored document tags retain the Documents editor scope')
      assert.equal(page.context().pages().length, 1, 'documents open in Mew without a new browser tab')

      const titledText = documentReference(inlinePhoto.project, inlinePhoto.path, 'Screenshot title')
      await page.evaluate(({ text, file }) => {
        const socket = (globalThis as any).socket
        socket.emit({ type: 'turn_start' })
        socket.emit({ type: 'turn_end', stopReason: 'end_turn' })
        socket.emit({ type: 'update', update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text } } })
        socket.emit({ type: 'user_attachments', attachments: [file] })
      }, { text: titledText, file: inlinePhoto })
      const titledBubble = page.locator('[data-agent-question-bubble]').last()
      const titledButton = titledBubble.locator('[data-agent-document]').getByRole('button', { name: 'Screenshot title', exact: true })
      await titledButton.waitFor()
      assert.equal(await titledBubble.locator('[data-agent-attachment]').count(), 0, 'legacy upload metadata cannot hide an explicit document title or append a duplicate tag')
      if (width === 390) await titledButton.tap()
      else await titledButton.click()
      await page.getByRole('menuitem', { name: inlinePhoto.path.split('/').at(-1)!, exact: true }).click()
      assert.deepEqual(await page.evaluate('window.openedFiles.at(-1)'), [inlinePhoto.project, inlinePhoto.path, null])
      await titledBubble.locator('..').getByRole('button', { name: '이 질문 복사', exact: true }).click()
      assert.equal(await page.evaluate('window.copied'), titledText, 'copy retains the titled reference even when the path is in an upload directory')

      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await browser.close() }
}
