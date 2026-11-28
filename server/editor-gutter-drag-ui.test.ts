import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Locator, Page } from 'playwright-core'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const dragContent = '# Agenda\n\nMove **this**\n\nKeep here\n\nLast\n'
const reorderedContent = '# Agenda\n\nKeep here\n\nMove **this**\n\nLast\n'

async function gutterPoint(block: Locator) {
  return block.evaluate(el => {
    const box = el.getBoundingClientRect()
    const number = el.ownerDocument.defaultView!.getComputedStyle(el, '::before')
    return {
      x: box.left + parseFloat(number.left) + parseFloat(number.width) - 3,
      y: box.top + parseFloat(number.lineHeight) / 2,
    }
  })
}

async function checkBlockDrag(page: Page, touch: boolean) {
  const editor = page.locator('.tiptap')
  const source = editor.locator('p').filter({ hasText: 'Move this' })
  const target = editor.locator('p').filter({ hasText: 'Keep here' })
  await source.waitFor()
  const cdp = touch ? await page.context().newCDPSession(page) : null
  if (cdp) {
    await page.emulateMedia({ reducedMotion: 'reduce' })
  }
  const beginDrag = async (from = source, after = target) => {
    const start = await gutterPoint(from)
    const destination = await gutterPoint(after)
    const end = { x: destination.x, y: destination.y + 5 }
    if (cdp) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [end] })
    } else {
      await page.mouse.move(start.x, start.y)
      await page.mouse.down()
      await page.mouse.move(end.x, end.y, { steps: 6 })
    }
  }
  const endDrag = async () => {
    if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    else await page.mouse.up()
  }
  const marker = page.locator('.mew-block-drop-marker')
  await beginDrag()
  assert.equal(await marker.isVisible(), false, 'read-only mode has no drop target')
  await endDrag()
  assert.equal(await page.evaluate('window.value'), dragContent, 'read-only gutter cannot reorder content')
  await page.getByRole('button', { name: 'Edit' }).click()
  await page.locator('.tiptap[contenteditable=true]').waitFor()
  const number = await gutterPoint(source)
  if (cdp) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [number] })
    await endDrag()
  } else await page.mouse.click(number.x, number.y)
  assert.equal(await source.evaluate(el => el.classList.contains('ProseMirror-selectednode')), true, 'click or tap selects the entire block')
  await beginDrag()
  await marker.waitFor()
  assert.equal(await page.evaluate('window.value'), dragContent, 'drag preview keeps the saved order until release')
  if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
  else {
    await page.keyboard.press('Escape')
    await endDrag()
  }
  await marker.waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate('window.value'), dragContent, 'canceling preserves the original order')
  await beginDrag()
  await marker.waitFor()
  await endDrag()
  const animated = await source.evaluate(el => el.getAnimations().some((animation: ReturnType<typeof el.getAnimations>[number]) =>
    animation.effect?.getKeyframes().some((frame: Record<string, unknown>) => 'translate' in frame || 'transform' in frame)))
  assert.equal(animated, !touch, 'the moved block animates unless reduced motion is requested')
  await page.waitForFunction(`window.value === ${JSON.stringify(reorderedContent)}`, undefined, { timeout: 3000 })
  assert.equal(await source.getAttribute('data-mew-line-numbers'), '5')
  assert.equal(await source.evaluate(el => el.classList.contains('ProseMirror-selectednode')), true, 'the moved block stays selected')
  await page.keyboard.press('ControlOrMeta+z')
  await page.waitForFunction(`window.value === ${JSON.stringify(dragContent)}`, undefined, { timeout: 3000 })
  assert.equal(await source.getAttribute('data-mew-line-numbers'), '3')
  await page.getByRole('button', { name: 'Load tasks', exact: true }).click()
  const tasks = editor.locator('ul[data-type=taskList]').first()
  const nested = tasks.locator('li li')
  await nested.waitFor()
  const parent = tasks.locator(':scope > li').nth(1)
  await beginDrag(nested, parent)
  await marker.waitFor()
  await endDrag()
  assert.deepEqual(await tasks.locator(':scope > li > div > p').allTextContents(), ['첫 항목', '완료', '하위 할 일'],
    'dropping below a parent’s number lifts the nested item beside that parent')
  assert.equal(await tasks.locator('li li').count(), 0)
  assert.equal(await parent.locator('input').first().isChecked(), true)
  await cdp?.detach()
}

test('dragging Markdown line numbers selects and reorders whole blocks', { timeout: 30_000 }, async t => {
  const root = path.resolve(import.meta.dirname, '..')
  const editorPath = path.join(root, 'packages/editor/src/Editor.tsx')
  const tasks = '- [ ] 첫 항목\n- [x] 완료\n  - [ ] 하위 할 일'
  const source = `
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {Editor} from ${JSON.stringify(editorPath)};
    const api = {db:{}, fetchFile:async()=>({content:''})};
    function Fixture() {
      const [value,setValue] = React.useState(${JSON.stringify(dragContent)});
      const [readOnly,setReadOnly] = React.useState(true);
      window.value = value;
      return <><button onClick={()=>setReadOnly(false)}>Edit</button>
        <button onClick={()=>setValue(${JSON.stringify(tasks)})}>Load tasks</button>
        <div style={{height:600}}><Editor api={api} path="fixture.md" value={value} onChange={setValue} readOnly={readOnly}/></div></>;
    }
    createRoot(document.getElementById('root')).render(<Fixture/>);`
  const styles: string[] = []
  const bundle = await build({
    input: 'virtual:block-drag.tsx', write: false, platform: 'browser', output: { format: 'esm' },
    onLog(level, log, handler) { if (log.code !== 'MODULE_LEVEL_DIRECTIVE') handler(level, log) },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    plugins: [{
      name: 'block-drag-fixture',
      resolveId(id) { if (id === 'virtual:block-drag.tsx') return id },
      async load(id) {
        if (id === 'virtual:block-drag.tsx') return source
        if (id.endsWith('.css')) { styles.push(await fs.readFile(id, 'utf8')); return { code: '', moduleType: 'js' } }
      },
    }],
  })
  const compiler = await compile(await fs.readFile(path.join(root, 'src/index.css'), 'utf8'), { base: path.join(root, 'src'), onDependency() {} })
  const css = compiler.build([...new Set((source + await fs.readFile(editorPath, 'utf8')).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))]) + styles.join('\n')
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  for (const touch of [false, true]) {
    await t.test(touch ? 'touch and reduced motion' : 'mouse and animated drop', async context => {
      const page = await browser.newPage({ viewport: { width: touch ? 390 : 1280, height: 800 }, hasTouch: touch })
      context.after(() => page.close())
      page.setDefaultTimeout(5000)
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.route('http://mew-block-drag.test/**', route => route.fulfill(route.request().url().endsWith('/app.js')
        ? { contentType: 'text/javascript', body: chunk.code }
        : { contentType: 'text/html', body: `<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script type="module" src="/app.js"></script></html>` }))
      await page.goto('http://mew-block-drag.test/')
      await checkBlockDrag(page, touch)
      assert.deepEqual(errors, [])
    })
  }
})
