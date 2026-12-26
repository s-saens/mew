import test from 'node:test'
import path from 'node:path'
import fs from 'node:fs/promises'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { chromium } from 'playwright-core'
import { domBrowserExecutable } from './browser-dom-executable.ts'

const root = path.resolve(import.meta.dirname, '..')
const require = createRequire(`${root}/package.json`)

test('agent session grid cells and desktop dock panels animate live drag previews', { skip: !domBrowserExecutable(), timeout: 45_000 }, async () => {
  const source = `
import React, { useRef, useState } from '${require.resolve('react')}';
import { createRoot } from '${require.resolve('react-dom/client')}';
import { I18nProvider } from '${root}/src/i18n.tsx';
import { AgentSessionGrid } from '${root}/src/components/agent-session-grid.tsx';
import { createSessionStore } from '${root}/src/utils/agent-session-items.ts';
import { DockWorkspace, DockPanel, DockBody, DockGrip } from '${root}/src/components/DockWorkspace.tsx';

const itemsStore = createSessionStore();
const queuesStore = createSessionStore();
const initialTabs = [
  { id: 'one', label: 'First', runtime: 'codex', cwd: '/fixture' },
  { id: 'two', label: 'Second', runtime: 'codex', cwd: '/fixture' },
  { id: 'three', label: 'Third', runtime: 'codex', cwd: '/fixture' },
  { id: 'four', label: 'Fourth', runtime: 'codex', cwd: '/fixture' },
];
window.reorders = 0;

function Fixture() {
  const [tabs, setTabs] = useState(initialTabs);
  const [dock, setDock] = useState(null);
  const dockRef = useRef(null);
  window.fixture = { getTabs: () => tabs.map(t => t.id), getDock: () => dock };
  const reorder = (from, to) => {
    window.reorders += 1;
    setTabs(prev => {
      const next = [...prev];
      next.splice(to, 0, next.splice(from, 1)[0]);
      return next;
    });
  };
  return (
    <div className="flex h-dvh flex-col bg-surface-deep text-ink">
      <DockWorkspace apiRef={dockRef} value={dock} onChange={setDock} foreground="agent" onEditorDrop={() => 'main'}>
        <DockPanel id="editor:main" kind="editor" tabs={['a']}>
          <div data-dock-tab-bar className="flex h-9 shrink-0 items-center border-b border-edge bg-surface-deep">
            <DockGrip group="editor:main" />
            <span className="px-2 text-xs">Editor</span>
          </div>
          <div className="p-3 text-xs">Editor Body</div>
        </DockPanel>
        <DockPanel id="terminal" kind="terminal" tabs={['t1']}>
          <div data-dock-tab-bar className="flex h-9 shrink-0 items-center border-b border-edge bg-surface-deep">
            <DockGrip group="terminal" />
            <span className="px-2 text-xs">Terminal</span>
          </div>
        </DockPanel>
        <DockBody group="terminal" active>
          <div className="p-3 text-xs">Terminal Body</div>
        </DockBody>
        <DockPanel id="agent" kind="agent" tabs={tabs.map(t => t.id)}>
          <div data-dock-tab-bar className="flex h-9 shrink-0 items-center border-b border-edge bg-surface-deep">
            <DockGrip group="agent" />
            <span className="px-2 text-xs">Agent</span>
          </div>
          <AgentSessionGrid
            tabs={tabs}
            workspacePath="/fixture"
            queues={queuesStore}
            infos={{}}
            store={itemsStore}
            savedItems={() => null}
            openId={null}
            composingId={null}
            onOpen={() => {}}
            onCompose={() => {}}
            onClose={() => {}}
            onRename={() => {}}
            onReorder={reorder}
            onAdd={() => {}}
          />
        </DockPanel>
      </DockWorkspace>
    </div>
  );
}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture /></I18nProvider>);
`
  const bundle = await build({
    input: 'virtual:drag-preview.tsx',
    write: false,
    platform: 'browser',
    output: { format: 'iife' },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    plugins: [{
      name: 'fixture',
      resolveId(id) {
        if (id === 'virtual:drag-preview.tsx') return id
        if (id.endsWith('.css')) return 'virtual:style'
      },
      async load(id) {
        if (id.endsWith('?raw')) return 'export default ' + JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))
        if (id === 'virtual:drag-preview.tsx') return source
        if (id === 'virtual:style') return ''
      },
    }],
  })
  const chunk = bundle.output.find(item => item.type === 'chunk')
  assert.ok(chunk && chunk.type === 'chunk')
  const indexCss = await fs.readFile(`${root}/src/index.css`, 'utf8')
  const scanned = (await Promise.all([
    fs.readFile(`${root}/src/components/agent-session-grid.tsx`, 'utf8'),
    fs.readFile(`${root}/src/components/DockWorkspace.tsx`, 'utf8'),
  ])).join('\n') + source
  const compiler = await compile(indexCss, { base: `${root}/src`, onDependency() {} })
  const css = compiler.build([...new Set(scanned.match(/[A-Za-z0-9_@:/.[\]()%,-]+/g) ?? [])])

  const browser = await chromium.launch({ executablePath: domBrowserExecutable(), chromiumSandbox: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
    page.setDefaultTimeout(8000)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('http://mew-drag-preview.test/**', async route => {
      const pathname = new URL(route.request().url()).pathname
      if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html class="dark" lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style><body><div id="root"></div><script src="/app.js"></script></body></html>`,
      })
    })
    await page.addInitScript("localStorage.setItem('mew:locale','ko')")
    await page.goto('http://mew-drag-preview.test/')

    // 1. Agent session grid: live animated drag preview + floating clone + dashed placeholder + Esc cancel + drop commit.
    const rootEl = page.locator('#root')
    const card = (id: string) => page.locator(`[data-agent-session-card="${id}"]`)
    const cardOrder = () => rootEl.evaluate(el => [...el.ownerDocument.querySelectorAll('[data-agent-session-card]')].map(node => `${node.getAttribute('data-agent-session-card')}:${node.querySelector('[data-agent-session-number]')?.textContent}`))
    assert.deepEqual(await cardOrder(), ['one:1', 'two:2', 'three:3', 'four:4'])

    const from = (await card('one').boundingBox())!
    const to = (await card('two').boundingBox())!
    const center = (b: typeof from) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })

    await page.mouse.move(center(from).x, center(from).y)
    await page.mouse.down()
    await page.mouse.move(center(to).x, center(to).y, { steps: 6 })

    // Floating clone exists, original card is a dashed placeholder, and order already previewed BEFORE mouseup.
    await page.locator('[data-agent-session-drag-preview]').waitFor()
    assert.equal(await card('one').getAttribute('data-drag-placeholder'), 'true')
    assert.deepEqual(await cardOrder(), ['two:1', 'one:2', 'three:3', 'four:4'], 'grid order updates live during drag')
    assert.equal(await page.evaluate(() => (globalThis as unknown as { reorders: number }).reorders), 0, 'onReorder is not called before drop')
    const hasCardAnimation = await card('two').evaluate(el => el.getAnimations().length > 0)
    assert.equal(hasCardAnimation, true, 'neighboring card animates into its previewed slot')

    // Escape cancels and reverts the preview without committing.
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('[data-agent-session-drag-preview]').count(), 0)
    assert.deepEqual(await cardOrder(), ['one:1', 'two:2', 'three:3', 'four:4'])
    assert.equal(await page.evaluate(() => (globalThis as unknown as { reorders: number }).reorders), 0)
    await page.mouse.up()
    await page.waitForTimeout(220)

    // Real drop commits once with exact destination order.
    await page.mouse.move(center(from).x, center(from).y)
    await page.mouse.down()
    await page.mouse.move(center(to).x, center(to).y, { steps: 6 })
    await page.locator('[data-agent-session-drag-preview]').waitFor()
    await page.mouse.up()
    assert.equal(await page.locator('[data-agent-session-drag-preview]').count(), 0)
    assert.deepEqual(await cardOrder(), ['two:1', 'one:2', 'three:3', 'four:4'])
    assert.equal(await page.evaluate(() => (globalThis as unknown as { reorders: number }).reorders), 1)

    // Reduced motion disables card reorder animations.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const rFrom = (await card('two').boundingBox())!
    const rTo = (await card('one').boundingBox())!
    await page.mouse.move(center(rFrom).x, center(rFrom).y)
    await page.mouse.down()
    await page.mouse.move(center(rTo).x, center(rTo).y, { steps: 6 })
    await page.locator('[data-agent-session-drag-preview]').waitFor()
    assert.equal(await card('one').evaluate(el => el.getAnimations().length), 0, 'reduced motion skips card animation')
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await page.emulateMedia({ reducedMotion: null })

    // 2. Desktop dock panel drag: live layout preview + animation + Escape revert + drop commit.
    const panelBox = async (id: string) => (await page.locator(`[data-dock-panel="${id}"]`).boundingBox())!
    const editorBefore = await panelBox('editor:main')
    const agentBefore = await panelBox('agent')
    const agentGrip = page.locator('[data-dock-panel="agent"] [data-dock-grip]')
    const editorPanel = page.locator('[data-dock-panel="editor:main"]')
    const transfer = await page.evaluateHandle('new DataTransfer()')

    await agentGrip.dispatchEvent('dragstart', { dataTransfer: transfer })
    assert.equal(await page.locator('[data-dock-workspace]').getAttribute('data-dock-animating'), 'true')
    const leftEdge = { dataTransfer: transfer, clientX: editorBefore.x + 20, clientY: editorBefore.y + editorBefore.height / 2 }
    await editorPanel.dispatchEvent('dragover', leftEdge)
    await page.locator('[data-dock-preview]').waitFor()

    // While dragging (before drop!), agent moves to the left edge and editor shifts right.
    await page.waitForFunction(({ editorLeft }) => {
      const doc = (globalThis as unknown as { document: { querySelector: (s: string) => { getBoundingClientRect: () => { left: number } } } }).document
      const a = doc.querySelector('[data-dock-panel="agent"]')
      const e = doc.querySelector('[data-dock-panel="editor:main"]')
      return a.getBoundingClientRect().left < editorLeft + 40 && e.getBoundingClientRect().left > editorLeft + 40
    }, { editorLeft: editorBefore.x })
    const previewStyle = await page.locator('[data-dock-preview]').evaluate(el => {
      const styleOf = (node: { getAttribute: (name: string) => string | null } | null) => node?.getAttribute('style') ?? ''
      const pick = (style: string, prop: string) => style.match(new RegExp(`(?:^|;\\s*)${prop}:\\s*([^;]+)`))?.[1] ?? ''
      const preview = styleOf(el)
      const agent = styleOf(el.ownerDocument.querySelector('[data-dock-panel="agent"]'))
      return {
        previewLeft: pick(preview, 'left'),
        agentLeft: pick(agent, 'left'),
        previewWidth: pick(preview, 'width'),
        agentWidth: pick(agent, 'width'),
      }
    })
    assert.equal(previewStyle.previewLeft, previewStyle.agentLeft, 'preview outline tracks the moved panel destination')
    assert.equal(previewStyle.previewWidth, previewStyle.agentWidth)

    // Verify transition is active on panel and dock body.
    const transitions = await rootEl.evaluate(el => {
      const doc = el.ownerDocument
      const view = doc.defaultView!
      return {
        panel: view.getComputedStyle(doc.querySelector('[data-dock-panel="agent"]')!).transitionProperty,
        body: view.getComputedStyle(doc.querySelector('[data-dock-body="terminal"]')!).transitionProperty,
      }
    })
    assert.match(transitions.panel, /left/)
    assert.match(transitions.body, /left/)

    // Escape reverts the live layout preview without saving.
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('[data-dock-preview]').count(), 0)
    await page.waitForFunction(({ origLeft }) => {
      const doc = (globalThis as unknown as { document: { querySelector: (s: string) => { getBoundingClientRect: () => { left: number } } } }).document
      const a = doc.querySelector('[data-dock-panel="agent"]')
      return Math.abs(a.getBoundingClientRect().left - origLeft) < 2
    }, { origLeft: agentBefore.x })
    assert.equal(await page.evaluate(() => (globalThis as unknown as { fixture: { getDock: () => unknown } }).fixture.getDock()), null)

    // Drop commits the rearranged layout.
    await agentGrip.dispatchEvent('dragstart', { dataTransfer: transfer })
    await editorPanel.dispatchEvent('dragover', leftEdge)
    await page.locator('[data-dock-preview]').waitFor()
    await editorPanel.dispatchEvent('drop', leftEdge)
    await transfer.dispose()
    await page.waitForFunction(() => {
      const doc = (globalThis as unknown as { document: { querySelector: (s: string) => { getBoundingClientRect: () => { left: number; width: number } } } }).document
      const a = doc.querySelector('[data-dock-panel="agent"]').getBoundingClientRect()
      const e = doc.querySelector('[data-dock-panel="editor:main"]').getBoundingClientRect()
      return a.left < e.left && Math.abs(a.width - e.width) < 8
    })
    assert.ok(await page.evaluate(() => !!(globalThis as unknown as { fixture: { getDock: () => unknown } }).fixture.getDock()))

    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})
