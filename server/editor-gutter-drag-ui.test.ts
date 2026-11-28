import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Locator, Page } from 'playwright-core'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const dragContent = '# Agenda\n\nMove **this**\n\nKeep here\n\nLast\n'
const tasksContent = '- [ ] 첫 항목\n- [x] 완료\n  - [ ] 하위 할 일'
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
  const press = async (block: Locator) => {
    const point = await gutterPoint(block)
    if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
    else {
      await page.mouse.move(point.x, point.y)
      await page.mouse.down()
    }
  }
  const moveBelow = async (point: { x: number; y: number }) => {
    const end = { ...point, y: point.y + 5 }
    if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [end] })
    else await page.mouse.move(end.x, end.y)
  }
  const endDrag = async () => {
    if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    else await page.mouse.up()
  }
  const rows = editor.locator(':scope > p')
  const rowPositions = () => rows.evaluateAll(elements => elements.filter(el => el.textContent)
    .map(el => ({ name: el.textContent!, y: el.getBoundingClientRect().top })).sort((a, b) => a.y - b.y))
  const slides = (wait: boolean) => rows.evaluateAll(async (elements, wait) => {
    await new Promise(resolve => elements[0].ownerDocument.defaultView!.requestAnimationFrame(resolve))
    const animations = elements.flatMap(el => el.getAnimations().filter((animation: ReturnType<typeof el.getAnimations>[number]) =>
      animation.playState !== 'finished' && Number(animation.effect?.getTiming().duration) > 0 &&
      animation.effect?.getKeyframes().some((frame: Record<string, unknown>) => 'translate' in frame || 'transform' in frame)))
    if (wait) await Promise.all(animations.map(animation => animation.finished.catch(() => {})))
    return animations.length
  }, wait)
  const original = await rowPositions()
  const checkSlots = async (order: string[]) => {
    const positions = await rowPositions()
    assert.deepEqual(positions.map(row => row.name), order, 'visual order follows the pointer before the drop')
    assert.ok(positions.every((row, i) => Math.abs(row.y - original[i].y) < 1), `rows occupy the proposed paragraph slots: expected ${original.map(r => r.y)}, got ${positions.map(r => r.y)}`)
  }
  const afterTarget = await gutterPoint(target)
  const afterLast = await gutterPoint(editor.getByText('Last', { exact: true }))
  await press(source)
  await moveBelow(afterTarget)
  await endDrag()
  assert.deepEqual(await rowPositions(), original)
  assert.equal(await page.evaluate('window.value'), dragContent, 'read-only gutter cannot reorder content')
  await page.getByRole('button', { name: 'Edit' }).click()
  await page.locator('.tiptap[contenteditable=true]').waitFor()
  const number = await gutterPoint(source)
  if (cdp) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [number] })
    await endDrag()
  } else await page.mouse.click(number.x, number.y)
  assert.equal(await source.evaluate(el => el.classList.contains('ProseMirror-selectednode')), true, 'click or tap selects the entire block')
  const editsBeforeDrag = await page.evaluate('window.edits')
  await press(source)
  await moveBelow(afterTarget)
  const moving = await slides(true)
  if (touch) assert.equal(moving, 0, 'reduced motion places rows in the new order immediately')
  else assert.ok(moving >= 2, 'the grabbed paragraph and its displaced neighbor both animate during the drag')
  const middleOrder = ['Keep here', 'Move this', 'Last']
  await checkSlots(middleOrder)
  await moveBelow(afterLast)
  await slides(true)
  await checkSlots(['Keep here', 'Last', 'Move this'])
  await moveBelow(afterTarget)
  await slides(true)
  await checkSlots(middleOrder)
  assert.equal(await page.evaluate('window.value'), dragContent, 'changing direction previews the order without saving it')
  if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
  else {
    await page.keyboard.press('Escape')
    await endDrag()
  }
  await slides(true)
  assert.deepEqual(await rowPositions(), original, 'cancel restores the original row positions')
  assert.equal(await page.evaluate('window.value'), dragContent, 'canceling preserves the original order')
  await press(source)
  await moveBelow(afterTarget)
  await slides(true)
  await checkSlots(middleOrder)
  assert.equal(await page.evaluate('window.edits'), editsBeforeDrag, 'previewing and canceling never emit document edits')
  await endDrag()
  assert.equal(await slides(false), 0, 'releasing the block commits without replaying its movement')
  await checkSlots(middleOrder)
  await page.waitForFunction(`window.value === ${JSON.stringify(reorderedContent)}`, undefined, { timeout: 3000 })
  assert.equal(await page.evaluate('window.edits'), Number(editsBeforeDrag) + 1, 'release emits a single edit')
  assert.equal(await source.getAttribute('data-mew-line-numbers'), '5')
  assert.equal(await source.evaluate(el => el.classList.contains('ProseMirror-selectednode')), true, 'the moved block stays selected')
  await page.keyboard.press('ControlOrMeta+z')
  await page.waitForFunction(`window.value === ${JSON.stringify(dragContent)}`, undefined, { timeout: 3000 })
  assert.equal(await source.getAttribute('data-mew-line-numbers'), '3')
  const heading = editor.getByRole('heading', { name: 'Agenda' })
  const mixedPositions = () => editor.locator(':scope > :is(h1, p)').evaluateAll(elements => elements.filter(el => el.textContent)
    .map(el => ({ name: el.textContent!, top: el.getBoundingClientRect().top })).sort((a, b) => a.top - b.top))
  await press(heading)
  await moveBelow(afterLast)
  await slides(true)
  const preview = await mixedPositions()
  assert.deepEqual(preview.map(row => row.name), ['Move this', 'Keep here', 'Last', 'Agenda'])
  await endDrag()
  const committed = await mixedPositions()
  assert.deepEqual(committed.map(row => row.name), preview.map(row => row.name))
  assert.ok(committed.every((row, i) => Math.abs(row.top - preview[i].top) < 1),
    `mixed-height rows hold the same positions across release: before ${preview.map(r => r.top)}, after ${committed.map(r => r.top)}`)
  await page.keyboard.press('ControlOrMeta+z')
  await page.waitForFunction(`window.value === ${JSON.stringify(dragContent)}`, undefined, { timeout: 3000 })
  await page.getByRole('button', { name: 'Load tasks', exact: true }).click()
  const tasks = editor.locator('ul[data-type=taskList]').first()
  const nested = tasks.locator('li li')
  await nested.waitFor()
  const parent = tasks.locator(':scope > li').nth(1)
  const parentPoint = await gutterPoint(parent)
  const parentLeft = (await parent.boundingBox())!.x
  const nestedLeft = (await nested.boundingBox())!.x
  assert.ok(nestedLeft > parentLeft)
  await press(nested)
  await moveBelow(parentPoint)
  await page.waitForFunction(el => Math.abs(el.getBoundingClientRect().left - Number(el.parentElement?.closest('li')?.getBoundingClientRect().left)) < 1,
    await nested.elementHandle(), { timeout: 3000 })
  assert.equal(await page.evaluate('window.value'), tasksContent, 'the checklist hierarchy changes only on release')
  await endDrag()
  assert.deepEqual(await tasks.locator(':scope > li > div > p').allTextContents(), ['첫 항목', '완료', '하위 할 일'],
    'dropping below a parent’s number lifts the nested item beside that parent')
  assert.equal(await tasks.locator('li li').count(), 0)
  assert.equal(await parent.locator('input').first().isChecked(), true)
  await page.keyboard.press('ControlOrMeta+z')
  assert.equal(await tasks.locator('li li').count(), 1, 'one Undo restores the nested checklist item')
  await cdp?.detach()
}

const windowedRows = Array.from({ length: 240 }, (_, i) => `Paragraph ${i + 1}`)

async function checkWindowedDrag(page: Page) {
  await page.goto('http://mew-block-drag.test/?long')
  const editor = page.locator('.tiptap')
  const scroller = page.locator('.editor-root')
  const row = (n: number) => editor.getByText(`Paragraph ${n}`, { exact: true })
  const source = row(4)
  const target = row(238)
  await editor.locator('.mew-virtual-block').first().waitFor({ state: 'attached' })
  await row(1).click()
  const retained = await source.elementHandle()
  assert.ok(retained)
  const start = await gutterPoint(source)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(start.x, 5)
  await scroller.evaluate(el => { el.scrollTop = el.scrollHeight })
  await target.waitFor()
  assert.ok(await retained.evaluate(el => el.isConnected), 'the source block remains mounted outside the render window')
  const destination = await gutterPoint(target)
  await page.mouse.move(destination.x, destination.y + 5)
  const next = await row(239).elementHandle()
  const neighbor = await target.elementHandle()
  assert.ok(neighbor && next)
  await page.waitForFunction(({ source, target, next }) => {
    const top = source.getBoundingClientRect().top
    return target.getBoundingClientRect().bottom <= top && top < next.getBoundingClientRect().top &&
      top >= 0 && top < source.ownerDocument.defaultView!.innerHeight
  }, { source: retained, target: neighbor, next }, { timeout: 3000 })
  assert.equal(await page.evaluate('window.value'), windowedRows.join('\n\n'), 'a distant preview does not save the document')
  await page.mouse.up()
  const reordered = windowedRows.filter(name => name !== 'Paragraph 4')
  reordered.splice(reordered.indexOf('Paragraph 238') + 1, 0, 'Paragraph 4')
  assert.equal((await page.evaluate('window.value') as string).trimEnd(), reordered.join('\n\n'))
}

test('dragging Markdown line numbers selects and reorders whole blocks', { timeout: 30_000 }, async t => {
  const root = path.resolve(import.meta.dirname, '..')
  const editorPath = path.join(root, 'packages/editor/src/Editor.tsx')
  const source = `
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {Editor} from ${JSON.stringify(editorPath)};
    const api = {db:{}, fetchFile:async()=>({content:''})};
    window.edits = 0;
    function Fixture() {
      const long = new URLSearchParams(location.search).has('long');
      const [value,setValue] = React.useState(long ? ${JSON.stringify(windowedRows.join('\n\n'))} : ${JSON.stringify(dragContent)});
      const [readOnly,setReadOnly] = React.useState(!long);
      window.value = value;
      return <><button onClick={()=>setReadOnly(false)}>Edit</button>
        <button onClick={()=>setValue(${JSON.stringify(tasksContent)})}>Load tasks</button>
        <div style={{height:600}}><Editor api={api} path="fixture.md" value={value} onChange={next=>{window.edits++;setValue(next)}} readOnly={readOnly}/></div></>;
    }
    createRoot(document.getElementById('root')).render(<Fixture/>);`
  const styles: string[] = []
  const bundle = await build({
    input: 'virtual:block-drag.tsx', write: false, platform: 'browser', output: { format: 'esm' },
    onLog(level, log, handler) { if (log.code !== 'MODULE_LEVEL_DIRECTIVE') handler(level, log) },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('production') } },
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
    await t.test(touch ? 'touch and reduced motion' : 'mouse and live block movement', async context => {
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
      if (!touch) await checkWindowedDrag(page)
      assert.deepEqual(errors, [])
    })
  }
})
