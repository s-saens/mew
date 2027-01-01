import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { compile } from '@tailwindcss/node'
import { build } from 'rolldown'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('a popup answer bar rests clear of the centered bottom button while the context count is centered above the input with an X at its right edge', { timeout: 60_000 }, async () => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {DockWorkspace} from '${root}/src/components/DockWorkspace.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');
const text=(role,text)=>({type:'update',update:{sessionUpdate:role+'_message_chunk',content:{type:'text',text}}});
window.WebSocket=class{static OPEN=1;readyState=1;
 constructor(url){const id=new URL(url,location.href).searchParams.get('resume')||'one-session';setTimeout(()=>{this.onopen?.();
  window.addEventListener('context-update',()=>this.emit({type:'update',update:{sessionUpdate:'usage_update',used:15600,size:1000000}}));
  this.emit({type:'replay',restored:true,events:[text('user','Question'),{type:'turn_start'},text('agent','Long answer\\n\\n'+'Another paragraph.\\n\\n'.repeat(80)),{type:'turn_end',stopReason:'end_turn'}]});
  this.emit({type:'meta',meta:{sessionId:id,startedAt:new Date().toISOString(),turns:1,busy:false,queued:[],usage:{used:258500,size:1000000},canLoad:true,canList:true}})},0)}
 emit(value){this.onmessage?.({data:JSON.stringify(value)})}
 send(raw){if(JSON.parse(raw).type==='clear_session')this.emit({type:'reset'})}
 close(){}};
function Fixture(){const [layout,setLayout]=React.useState({version:1,groups:[{id:'agent',kind:'agent'}],tabs:{},active:{},tree:{id:'agent'}});
 return <div style={{height:'100%',position:'relative',display:'flex'}}><DockWorkspace value={layout} onChange={setLayout} foreground="agent" apiRef={null} onEditorDrop={()=>'main'}><AgentPanel agentOpen project="test" workspacePath="/workspace" tree={[]} focusedFilePath={null} onOpenFile={()=>{}} onOpenGuidanceFile={()=>{}} onClose={()=>{}} /></DockWorkspace></div>}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const bundle = await build({ input: 'virtual:spacing.tsx', write: false, platform: 'browser', onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning) }, output: { format: 'iife', codeSplitting: false }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'fixture',
    async resolveId(id, importer) {
      if (id === 'virtual:spacing.tsx') return id
      if (id === '@mew/tmux-term') return 'virtual:terminal'
      if (id.endsWith('.css')) return 'virtual:style'
      if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
    },
    async load(id) {
      if (id === 'virtual:spacing.tsx') return source
      if (id === 'virtual:terminal') return 'export const isHiddenTmuxSession=()=>false;export function TmuxTerminal(){return null}'
      if (id === 'virtual:style') return ''
      if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
    },
  }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const content = (await Promise.all(['AgentPanel', 'agent-composer-toggles', 'agent-session-grid', 'MentionTextarea', 'DockWorkspace'].map(name => fs.readFile(`${root}/src/components/${name}.tsx`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,+-]+/g))])
  const browser = await connectTestBrowser()
  try {
    const openPage = async (width: number, tabIds: string[]) => {
      const page = await browser.newPage({ viewport: { width, height: 700 } })
      page.setDefaultTimeout(5000)
      let state = { activeId: 'one', tabs: tabIds.map(id => ({ id, label: 'Codex', title: `Title of session ${id}`, runtime: 'codex', cwd: '/workspace', sessionIds: { [JSON.stringify(['codex', '/workspace'])]: `${id}-session` } })) }
      await page.route('http://mew-spacing.test/**', route => {
        const { pathname } = new URL(route.request().url())
        if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (pathname === '/api/user-ui/agent-tabs') {
          if (route.request().method() === 'PUT') {
            const body = route.request().postDataJSON()
            state = { activeId: body.activeId, tabs: body.tabs }
          }
          return route.fulfill({ json: { state, claims: [] } })
        }
        if (pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
        if (pathname === '/api/agent-runtimes') return route.fulfill({ json: { runtimes: [{ id: 'codex', installed: true }] } })
        if (pathname === '/api/projects') return route.fulfill({ json: [] })
        if (pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [], items: [], job: { running: false, items: [] }, count: 0 } })
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="dark"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/app.js"></script></html>` })
      })
      return page
    }
    // Workspace zoom must not shrink the title box below its text, which would clip the ellipsis.
    for (const zoom of [0.8, 1, 1.25]) {
      const page = await openPage(390, ['one'])
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto('http://mew-spacing.test/')
      await page.addStyleTag({ content: `#root{zoom:${zoom}}` })
      await page.locator('[data-agent-session-card="one"] [data-agent-session-open]').dblclick()
      const title = page.locator('[data-agent-popup-tab="one"] [data-agent-popup-tab-title]')
      await title.waitFor()
      const gap = await title.evaluate(el => el.getBoundingClientRect().width - el.firstElementChild!.getBoundingClientRect().width)
      assert.ok(gap > -0.1 && gap < 2, `the title box fits its text at zoom ${zoom} (gap ${gap})`)
      const back = page.locator('[data-agent-popup-back]')
      const stripBox = (await page.locator('[data-agent-popup-tabs]').boundingBox())!
      const backBox = (await back.boundingBox())!
      assert.ok(backBox.y >= stripBox.y + stripBox.height && backBox.x - stripBox.x < 10 * zoom)
      await back.click()
      await page.locator('[data-agent-session-host="chat"]').waitFor({ state: 'detached' })
      await page.locator('[data-agent-session-card="one"] [data-agent-session-title]').click()
      await title.waitFor()
      await page.close()
    }

    for (const width of [1100, 390]) {
      const page = await openPage(width, ['one'])
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto('http://mew-spacing.test/')
      await page.locator('[data-agent-session-open]').dblclick()
      const chat = page.locator('[data-agent-session-host="chat"]')
      const topBar = page.locator('[data-agent-tab-bar="agent"]')
      const controls = chat.locator('[data-agent-context-controls]')
      await controls.waitFor()
      const tabBar = page.locator('[data-agent-popup-tabs-bar]')
      assert.equal(await tabBar.getByRole('tab', { selected: true }).count(), 1)
      assert.equal(await tabBar.locator('[data-agent-popup-tab-close]').count(), 1)
      assert.equal(await tabBar.locator('[data-agent-popup-tab-close="one"]').count(), 1)
      assert.equal(await topBar.locator('[data-agent-context-controls]').count(), 0)
      assert.equal(await controls.locator('[data-agent-context-count]').count(), 0)
      const clear = controls.locator(':scope > button')
      const contextClear = controls.locator('[data-agent-context-clear]')
      const inputCenter = await chat.locator('[data-agent-input]').evaluate(el => { const box = el.getBoundingClientRect(); return box.left + box.width / 2 })
      const loneBox = (await contextClear.boundingBox())!
      assert.ok(Math.abs(loneBox.x + loneBox.width / 2 - inputCenter) <= 1, 'Clear is centered until the count arrives')
      const clearBefore = (await clear.boundingBox())!
      await page.evaluate("window.dispatchEvent(new Event('context-update'))")
      await controls.getByText('15.6K / 1M').waitFor()
      const gauge = () => controls.locator('[data-agent-context-count]').evaluate(el => {
        const style = el.ownerDocument.defaultView!.getComputedStyle(el)
        return [style.getPropertyValue('--context-fill'), style.fontSize, style.backgroundClip, style.backgroundImage.match(/rgb\([^)]*\)/)?.[0]]
      })
      assert.deepEqual(await gauge(), ['0.0156', '10px', 'text', 'rgb(255, 255, 255)'], 'the count fills white in dark mode')
      await page.evaluate("document.documentElement.classList.remove('dark')")
      assert.deepEqual(await gauge(), ['0.0156', '10px', 'text', 'rgb(0, 0, 0)'], 'the count fills black in light mode')
      await page.evaluate("document.documentElement.classList.add('dark')")
      const countBox = (await controls.locator('[data-agent-context-count]').boundingBox())!
      const clearBox = (await clear.boundingBox())!
      const inputBox = (await chat.locator('[data-agent-input]').boundingBox())!
      const toggle = (await chat.locator('[data-worktree-isolation-toggle]').boundingBox())!
      assert.deepEqual(clearBox, clearBefore, 'the X stays in place when the count arrives')
      assert.equal(clearBox.y, toggle.y)
      assert.equal(inputBox.y - clearBox.y - clearBox.height, 4)
      assert.ok(Math.abs(inputBox.x + inputBox.width - clearBox.x - clearBox.width) <= 2, 'the X sits at the right edge')
      const contextClearBox = (await contextClear.boundingBox())!
      assert.ok(contextClearBox.x >= countBox.x + countBox.width, 'Clear follows the context count')
      assert.ok(Math.abs((countBox.x + contextClearBox.x + contextClearBox.width) / 2 - inputCenter) <= 1, 'the count and Clear are centered together over the input')
      assert.equal(await clear.innerText(), '')
      assert.equal(await clear.locator('svg').count(), 1)
      const backdrop = page.locator('[data-agent-popup-backdrop]')
      const tint = () => backdrop.evaluate(el => {
        const view = el.ownerDocument.defaultView!, style = view.getComputedStyle(el, '::before'), probe = el.ownerDocument.createElement('i')
        probe.style.color = 'var(--color-surface-deep)'; el.append(probe)
        const base = view.getComputedStyle(probe).color; probe.remove()
        return { theme: style.backgroundColor === base, opacity: style.opacity, blur: view.getComputedStyle(el).backdropFilter }
      })
      assert.deepEqual(await tint(), { theme: true, opacity: '0.55', blur: 'blur(16px)' }, 'the backdrop tints the theme background')
      await page.evaluate("document.documentElement.classList.remove('dark')")
      assert.deepEqual(await tint(), { theme: true, opacity: '0.55', blur: 'blur(16px)' }, 'light mode uses the same rule')
      assert.equal(await chat.locator('[data-agent-scroll-to-bottom] svg').evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).stroke), 'rgb(23, 23, 23)', 'the bottom arrow is readable on a light surface')
      if (process.env.MEW_TEST_SCREENSHOTS) await page.screenshot({ path: `${process.env.MEW_TEST_SCREENSHOTS}/spacing-light-${width}.png` })
      await page.evaluate("document.documentElement.classList.add('dark')")
      const footer = chat.locator('[data-agent-turn-footer]')
      if (!await footer.count()) await chat.locator('[data-agent-turn-header] button[aria-expanded="false"]').click()
      await footer.waitFor()
      const fill = (selector: string) => chat.locator(selector).evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).backgroundImage)
      assert.match(await fill('[data-agent-turn-header]'), /^linear-gradient\((?!to top).* 75%, rgba\(0, 0, 0, 0\)\)$/, 'the top bar fades out downward')
      assert.match(await fill('[data-agent-turn-footer]'), /^linear-gradient\(to top.* 75%, rgba\(0, 0, 0, 0\)\)$/, 'the bottom bar fades out upward')
      assert.match(await chat.locator('[data-agent-turn]').evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).backgroundColor), / \/ 0\.75\)$/, 'the answer bubble is translucent')
      const bar = await footer.evaluate(element => {
        const conversation = element.closest('[data-agent-conversation]')!, viewport = conversation.firstElementChild!
        const convBox = conversation.getBoundingClientRect()
        viewport.scrollTop = viewport.scrollHeight / 2
        const header = conversation.querySelector('[data-agent-turn-header]')!.getBoundingClientRect()
        const bottomBtn = conversation.querySelector('[data-agent-scroll-to-bottom]')!.getBoundingClientRect()
        const box = element.getBoundingClientRect()
        const [caret, ...actions] = [...element.querySelectorAll('svg')].map(icon => icon.getBoundingClientRect())
        return {
          gap: Math.round(viewport.getBoundingClientRect().bottom - box.bottom),
          headerTop: Math.round(header.top - convBox.top),
          bottomCentered: Math.abs((bottomBtn.left + bottomBtn.right) / 2 - (convBox.left + convBox.right) / 2) <= 1,
          caretClear: caret.right <= bottomBtn.left,
          actionsClear: actions.length > 0 && actions.every(action => action.left >= bottomBtn.right),
        }
      })
      if (process.env.MEW_TEST_SCREENSHOTS) await page.screenshot({ path: `${process.env.MEW_TEST_SCREENSHOTS}/spacing-${width}.png` })
      assert.deepEqual(bar, {
        gap: 0,
        headerTop: 0,
        bottomCentered: true,
        caretClear: true,
        actionsClear: true,
      }, `${width}px`)
      const inset = await chat.locator('[data-agent-input]').evaluate(element => {
        const card = element.getBoundingClientRect(), line = element.querySelector('.cm-line')!.getBoundingClientRect()
        return { left: line.left - card.left, top: line.top - card.top }
      })
      assert.deepEqual(inset, { left: 14, top: 10 }, `${width}px`)
      const handle = chat.getByRole('separator', { name: '입력창 높이 조절' })
      await handle.hover()
      const line = await handle.evaluate(el => {
        const mark = el.firstElementChild!.getBoundingClientRect(), box = el.closest('[data-agent-input]')!.getBoundingClientRect()
        return { edge: mark.top + mark.height / 2 - box.top, left: mark.left - box.left, right: box.right - mark.right }
      })
      assert.deepEqual(line, { edge: 0, left: 16, right: 16 }, 'the resize line covers the top edge of the input between its corners')
      if (process.env.MEW_TEST_SCREENSHOTS) await page.screenshot({ path: `${process.env.MEW_TEST_SCREENSHOTS}/resize-${width}.png` })
      const composerHeight = async () => (await chat.locator('[data-agent-composer]').boundingBox())!.height
      const before = await composerHeight(), grip = (await handle.boundingBox())!
      await page.mouse.down()
      await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 - 40)
      await page.mouse.up()
      assert.ok(Math.abs(await composerHeight() - before - 40) <= 1, 'dragging the top edge resizes the composer')
      await handle.dblclick()
      assert.equal(await composerHeight(), before, 'double-clicking the edge restores the automatic height')
      const draft = chat.locator('.cm-content')
      await draft.fill('긴 입력 내용\n'.repeat(80))
      await draft.press('Control+Home')
      const scroll = await chat.locator('.cm-scroller').evaluate(el => {
        const input = el.closest('[data-agent-input]')!.getBoundingClientRect()
        const box = el.getBoundingClientRect()
        const content = el.querySelector('.cm-content')!
        const style = el.ownerDocument.defaultView!.getComputedStyle(content)
        return {
          scrollable: el.scrollHeight > el.clientHeight,
          top: box.top - input.top, right: input.right - box.right,
          textTop: box.top - input.top + parseFloat(style.paddingTop),
          textRight: input.right - box.right + parseFloat(style.paddingRight),
        }
      })
      assert.deepEqual(scroll, { scrollable: true, top: 4, right: 2, textTop: 10, textRight: 12 }, `${width}px`)
      await tabBar.getByRole('tab', { selected: true }).press('Escape')
      await chat.waitFor({ state: 'detached' })
      await page.locator('[data-agent-session-open]:focus').waitFor()
      assert.equal(await controls.count(), 0)
      await page.locator('[data-agent-session-open]').dblclick()
      await controls.locator('[data-agent-context-clear]').click()
      await footer.waitFor({ state: 'detached' })
      assert.equal(await controls.count(), 0)
      // Clicking the close button on the only popup tab ends the session, removes its card, and closes the popup.
      await tabBar.locator('[data-agent-popup-tab-close="one"]').click()
      await page.locator('[data-agent-session-card="one"]').waitFor({ state: 'detached' })
      await chat.waitFor({ state: 'detached' })
      await page.close()
    }

    // Closing a popup tab keeps the popup open on its right neighbor (or left when it was last).
    for (const width of [1100, 390]) {
      const page = await openPage(width, ['one', 'two', 'three', 'four'])
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto('http://mew-spacing.test/')
      await page.locator('[data-agent-session-card="one"] [data-agent-session-open]').dblclick()
      const strip = page.locator('[data-agent-popup-tabs]')
      const chat = page.locator('[data-agent-session-host="chat"]')
      await chat.waitFor()
      // Double-clicking the active popup tab title renames it inline; single-click does not.
      const tabTitle = strip.locator('[data-agent-popup-tab="one"] [data-agent-popup-tab-title]')
      const tabRename = strip.locator('[data-agent-popup-tab-title-input]')
      await tabTitle.click()
      assert.equal(await tabRename.count(), 0, 'single-clicking a popup tab title does not start renaming')
      await tabTitle.dblclick()
      await tabRename.fill('Renamed popup tab')
      await tabRename.press('Enter')
      await strip.locator('[data-agent-popup-tab="one"]').getByText('Renamed popup tab').waitFor()
      await strip.locator('[data-agent-popup-tab="one"] [data-agent-popup-tab-title]').dblclick()
      await tabRename.fill('Cancelled name')
      await tabRename.press('Escape')
      await strip.locator('[data-agent-popup-tab="one"]').getByText('Renamed popup tab').waitFor()
      await strip.locator('[data-agent-popup-tab-close="one"]').click()
      await page.locator('[data-agent-session-card="one"]').waitFor({ state: 'detached' })
      assert.equal(await chat.count(), 1, 'closing the first tab keeps the popup open')
      assert.equal(await strip.locator('[data-agent-popup-tab="two"]').getAttribute('aria-selected'), 'true')
      assert.equal(await chat.getAttribute('data-slide'), 'next')
      await strip.locator('[data-agent-popup-tab="three"]').click()
      await strip.locator('[data-agent-popup-tab-close="three"]').click()
      await page.locator('[data-agent-session-card="three"]').waitFor({ state: 'detached' })
      assert.equal(await chat.count(), 1, 'closing a middle tab keeps the popup open')
      assert.equal(await strip.locator('[data-agent-popup-tab="four"]').getAttribute('aria-selected'), 'true')
      assert.equal(await chat.getAttribute('data-slide'), 'next')
      await strip.locator('[data-agent-popup-tab-close="four"]').click()
      await page.locator('[data-agent-session-card="four"]').waitFor({ state: 'detached' })
      assert.equal(await chat.count(), 1, 'closing the last tab keeps the popup open on the left neighbor')
      assert.equal(await strip.locator('[data-agent-popup-tab="two"]').getAttribute('aria-selected'), 'true')
      assert.equal(await chat.getAttribute('data-slide'), 'prev')
      await strip.locator('[data-agent-popup-tab-close="two"]').click()
      await page.locator('[data-agent-session-card="two"]').waitFor({ state: 'detached' })
      await chat.waitFor({ state: 'detached' })
      await page.close()
    }

    // Only the open tab shows its title, and switching tabs slides the titles.
    for (const width of [1100, 390]) {
      const ids = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight']
      const page = await openPage(width, ids)
      await page.goto('http://mew-spacing.test/')
      await page.locator('[data-agent-session-card="one"] [data-agent-session-open]').dblclick()
      const initialHost = page.locator('[data-agent-session-host="chat"]')
      await initialHost.waitFor()
      assert.equal(await initialHost.getAttribute('data-slide'), null, 'opening from the grid scales from the card instead of sliding')
      assert.ok(await initialHost.evaluate(el => el.style.transformOrigin.length > 0))
      const strip = page.locator('[data-agent-popup-tabs]')
      const title = (id: string) => strip.locator(`[data-agent-popup-tab="${id}"] [data-agent-popup-tab-title]`)
      const titleWidth = (id: string) => title(id).evaluate(async el => {
        await Promise.all(el.getAnimations().map((animation: { finished: Promise<unknown> }) => animation.finished))
        return el.getBoundingClientRect().width
      })
      await title('one').waitFor()
      assert.ok(await titleWidth('one') > 40)
      for (const id of ids.slice(1)) assert.equal(await titleWidth(id), 0)
      assert.equal(await strip.locator('[data-agent-popup-tab="one"]').evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).backdropFilter), 'none')
      const forward = await strip.evaluate(async el => {
        const win = el.ownerDocument.defaultView!
        const opening = el.querySelector('[data-agent-popup-tab="eight"] [data-agent-popup-tab-title]')!
        ;(opening.closest('[role="tab"]') as unknown as { click(): void }).click()
        await new Promise(resolve => win.requestAnimationFrame(resolve))
        const incoming = el.ownerDocument.querySelector('[data-agent-session-host="chat"]')
        const outgoing = el.ownerDocument.querySelector('[data-agent-session-host="closing"][data-closing="chat"]')
        const incomingSlide = incoming?.getAttribute('data-slide') ?? null
        const incomingOrigin = incoming?.getAttribute('style') ?? ''
        const outgoingSlide = outgoing?.getAttribute('data-slide') ?? null
        const outgoingTranslate = outgoing ? win.getComputedStyle(outgoing).translate : null
        const incomingTranslate = incoming ? win.getComputedStyle(incoming).translate : null
        const seen: number[] = [], toolbarButtons = new Set<number>()
        const bar = el.ownerDocument.querySelector('[data-agent-tab-bar="agent"]')!
        const until = win.performance.now() + 500
        while (win.performance.now() < until) {
          await new Promise(resolve => win.requestAnimationFrame(resolve))
          seen.push(opening.getBoundingClientRect().width)
          toolbarButtons.add(bar.querySelectorAll('[aria-label="Skills 관리"], [aria-label="MCP 관리"]').length)
        }
        return {
          seen,
          toolbarButtons: [...toolbarButtons],
          incomingSlide,
          incomingOrigin,
          outgoingSlide,
          outgoingTranslate,
          incomingTranslate,
        }
      })
      assert.equal(forward.incomingSlide, 'next', 'switching to a later tab slides in from the right')
      assert.equal(forward.outgoingSlide, 'next', 'the previous tab slides out to the left')
      assert.equal(forward.incomingOrigin.includes('transform-origin'), false, 'tab switching does not reuse the card scale origin')
      assert.deepEqual(forward.toolbarButtons, [2], 'the outgoing session does not repeat the Skills and MCP buttons')
      const widths = forward.seen
      const full = widths.at(-1)!
      assert.ok(full > 40)
      assert.ok(widths.some(value => value > 1 && value < full - 1), 'the title slides open')
      assert.equal(await titleWidth('one'), 0)
      const eight = strip.getByRole('tab', { name: 'Title of session eight 8', exact: true })
      assert.equal(await eight.getAttribute('aria-selected'), 'true')
      assert.equal(await strip.locator('[data-agent-popup-tab-close]').count(), 1)
      assert.equal(await strip.locator('[data-agent-popup-tab-close="eight"]').count(), 1)
      // The strip eases its scroll after the title has opened.
      await page.waitForFunction(`(() => {
        const strip = document.querySelector('[data-agent-popup-tabs]').getBoundingClientRect()
        const tab = document.querySelector('[data-agent-popup-tab="eight"]').getBoundingClientRect()
        return tab.left >= strip.left - 1 && tab.right <= strip.right + 1
      })()`)
      // Switching back to an earlier tab reverses the slide direction.
      const backward = await strip.evaluate(async el => {
        const win = el.ownerDocument.defaultView!
        const opening = el.querySelector('[data-agent-popup-tab="one"] [data-agent-popup-tab-title]')!
        ;(opening.closest('[role="tab"]') as unknown as { click(): void }).click()
        await new Promise(resolve => win.requestAnimationFrame(resolve))
        const incoming = el.ownerDocument.querySelector('[data-agent-session-host="chat"]')
        const outgoing = el.ownerDocument.querySelector('[data-agent-session-host="closing"][data-closing="chat"]')
        return {
          incomingSlide: incoming?.getAttribute('data-slide') ?? null,
          outgoingSlide: outgoing?.getAttribute('data-slide') ?? null,
        }
      })
      assert.equal(backward.incomingSlide, 'prev', 'switching to an earlier tab slides in from the left')
      assert.equal(backward.outgoingSlide, 'prev', 'the later tab slides out to the right')
      if (process.env.MEW_TEST_SCREENSHOTS) await page.screenshot({ path: `${process.env.MEW_TEST_SCREENSHOTS}/tabs-${width}.png` })
      // The strip ends with a + button that opens a new session as the last tab.
      const add = strip.getByRole('button', { name: '새 세션', exact: true })
      assert.equal(await add.evaluate(el => el === el.parentElement!.lastElementChild), true)
      const added = await add.evaluate(async el => {
        const doc = el.ownerDocument
        ;(el as unknown as { click(): void }).click()
        await new Promise(resolve => doc.defaultView!.setTimeout(resolve, 60))
        return doc.querySelector('[data-agent-session-host="chat"]')?.getAttribute('data-slide') ?? null
      })
      assert.equal(added, 'next', 'the new session slides in from the right')
      assert.equal(await strip.getByRole('tab').count(), ids.length + 1)
      assert.equal(await strip.getByRole('tab').last().getAttribute('aria-selected'), 'true')
      await page.waitForFunction(`(() => {
        const strip = document.querySelector('[data-agent-popup-tabs]').getBoundingClientRect()
        const add = document.querySelector('[data-agent-popup-tab-add]').getBoundingClientRect()
        return add.left >= strip.left && add.right <= strip.right + 1
      })()`)
      if (process.env.MEW_TEST_SCREENSHOTS) await page.screenshot({ path: `${process.env.MEW_TEST_SCREENSHOTS}/tab-add-${width}.png` })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      assert.equal(await title('one').evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).transitionProperty), 'none')
      await page.close()
    }
  } finally { await browser.close() }
})
