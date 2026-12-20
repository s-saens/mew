import { readFileSync } from 'node:fs'
import { yrsBrowserPlugin } from './yrs-browser-plugin.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import type { Editor as TiptapEditor } from '@tiptap/core'
import type { Locator, Page } from 'playwright-core'
import { build } from 'rolldown'
import { connectTestBrowser } from './test-browser.ts'

const childLabels = ['생활', '식단', '운동', '취미']
const childLinks = childLabels.map(name => `[${name}](${encodeURIComponent(name)}.md)`)

const rowBody = (separator: string, suffix = '') => 'Previous paragraph\n\n' + childLinks.join(separator) + suffix + '\n\nNext paragraph\n'

const headingRowBody = '## 생활\n\n' + childLinks.join(' ') + '\n\n## 여행\n\n'
  + ['휴양지', '일본', '서울', '국내여행'].map(name => `[${name}](${encodeURIComponent(name)}.md)`).join('')
  + '\n\n## 집정리\n\n[방](room.md)\n'

function afterSelectionChange(editor: Locator) {
  return editor.evaluate(el => new Promise(resolve => {
    const win = el.ownerDocument.defaultView!
    win.requestAnimationFrame(() => win.requestAnimationFrame(resolve))
  }))
}

async function assertChildLinkBoundary(editor: Locator, crossed: number, beforeWrap = false) {
  await afterSelectionChange(editor)
  const caret = await editor.evaluate((el, { crossed, beforeWrap }) => {
    const selection = el.ownerDocument.getSelection()!
    const range = selection.getRangeAt(0).getBoundingClientRect()
    const links = [...el.querySelectorAll('a[data-file-link-kind="subdocument"]')]
    const view = (el as typeof el & { editor: TiptapEditor }).editor.view
    const boundaries = links.map(link => {
      const source = link.firstElementChild!
      const from = view.posAtDOM(source, 0)
      return { from, to: from + source.textContent!.length }
    })
    const head = view.state.selection.head
    const previous = links[crossed - 1]?.getBoundingClientRect()
    const next = links[crossed]?.getBoundingClientRect()
    const rowLink = (beforeWrap ? previous : next ?? previous)!
    return {
      visible: selection.isCollapsed && range.height > 0,
      modelBoundary: view.state.selection.empty && head >= (boundaries[crossed - 1]?.to ?? boundaries[0].from)
        && head <= (boundaries[crossed]?.from ?? boundaries.at(-1)!.to),
      x: range.x, left: previous?.right, right: beforeWrap ? undefined : next?.left,
      onRow: range.top < rowLink.bottom && range.bottom > rowLink.top,
    }
  }, { crossed, beforeWrap })
  assert.ok(caret.modelBoundary, `document selection at child link boundary ${crossed}`)
  assert.ok(caret.visible && caret.onRow, `visible caret on the child link row at boundary ${crossed}`)
  if (caret.left !== undefined) assert.ok(caret.x >= caret.left - 1, `caret after child link ${crossed}`)
  if (caret.right !== undefined) assert.ok(caret.x <= caret.right + 1, `caret before child link ${crossed + 1}`)
}

async function clickBeforeFirstChild(page: Page, editor: Locator) {
  const first = await editor.getByRole('link', { name: '생활패턴', exact: true }).boundingBox()
  assert.ok(first)
  await page.mouse.click(first.x - 2, first.y + first.height / 2)
}

async function checkChildLinkRow(page: Page, button: string, separator: string) {
  await page.getByRole('button', { name: button, exact: true }).click()
  const editor = page.locator('.tiptap')
  await editor.getByRole('link', { name: '생활패턴', exact: true }).waitFor()
  await clickBeforeFirstChild(page, editor)
  await assertChildLinkBoundary(editor, 0)
  await page.keyboard.press('End')
  await assertChildLinkBoundary(editor, childLinks.length)
  await page.keyboard.press('Home')
  await assertChildLinkBoundary(editor, 0)
  await page.keyboard.press('Shift+End')
  await afterSelectionChange(editor)
  const selectedText = await editor.evaluate(el => {
    const { doc, selection } = (el as typeof el & { editor: TiptapEditor }).editor.state
    return doc.textBetween(selection.from, selection.to)
  })
  assert.equal(selectedText, childLabels.join(separator))
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowDown')
  await assertChildLinkBoundary(editor, 0)
  for (let crossed = 1; crossed <= childLinks.length; crossed++) {
    await page.keyboard.press('ArrowRight')
    await assertChildLinkBoundary(editor, crossed)
  }
  for (let crossed = childLinks.length - 1; crossed >= 0; crossed--) {
    await page.keyboard.press('ArrowLeft')
    await assertChildLinkBoundary(editor, crossed)
  }
  await page.keyboard.press('End')
  await page.keyboard.insertText('!')
  await page.waitForFunction('window.value.includes(")!")', undefined, { timeout: 3000 })
  assert.equal(await page.evaluate('window.value'), rowBody(separator, '!'))
}

async function checkHeldArrowsAcrossHeadings(page: Page) {
  const editor = page.locator('.tiptap')
  await editor.locator('h2').first().click()
  await page.keyboard.press('Home')
  await afterSelectionChange(editor)
  const { right, left, initialDoc } = await editor.evaluate(el => {
    const { doc } = (el as unknown as { editor: TiptapEditor }).editor.state
    const right: number[] = [], left: number[] = []
    doc.forEach((block, offset) => {
      const start = offset + 1
      if (block.type.name === 'heading') {
        for (let i = 0; i <= block.content.size; i++) {
          right.push(start + i)
          left.push(start + i)
        }
      } else if (block.type.name === 'paragraph' && block.content.size) {
        right.push(start)
        block.forEach((node, pos) => {
          if (node.marks.some(mark => mark.type.name === 'link')) {
            right.push(start + pos + node.nodeSize)
            left.push(start + pos)
          }
        })
        left.push(start + block.content.size)
      }
    })
    return { right, left: left.reverse(), initialDoc: doc.toJSON() }
  })
  right.push(right.at(-1)!) // Holding Right at the final chip must keep the document intact.
  for (const [key, stops] of [['ArrowRight', right], ['ArrowLeft', left]] as const) {
    for (const expected of stops.slice(1)) {
      // Repeated keydowns reproduce holding the key without an intervening keyup.
      await page.keyboard.down(key)
      await afterSelectionChange(editor)
      const actual = await editor.evaluate(el => {
        const view = (el as typeof el & { editor: TiptapEditor }).editor.view
        const native = el.ownerDocument.getSelection()!
        return {
          head: view.state.selection.head,
          visibleHead: view.posAtDOM(native.focusNode!, native.focusOffset),
          caretHeight: native.getRangeAt(0).getBoundingClientRect().height,
          doc: view.state.doc.toJSON(),
        }
      })
      assert.ok(actual.caretHeight > 0, `visible caret after ${key} at ${expected}`)
      assert.deepEqual(actual.doc, initialDoc, `${key} must leave the document intact at ${expected}`)
      assert.deepEqual([actual.head, actual.visibleHead], [expected, expected], `${key} at ${expected}`)
    }
    await page.keyboard.up(key)
  }
}

async function checkWrappedChildLinkRow(page: Page) {
  await page.getByRole('button', { name: 'Spaced children', exact: true }).click()
  const editor = page.locator('.tiptap')
  await editor.getByRole('link', { name: '생활패턴', exact: true }).waitFor()
  const row = editor.locator('p:has(a[data-file-link])')
  const width = await row.evaluate(el =>
    el.querySelectorAll('a')[1].getBoundingClientRect().right - el.getBoundingClientRect().left)
  const style = await page.addStyleTag({ content: `.tiptap > p:has(a[data-file-link]) { max-width: ${width + 25}px; }` })
  const wrapped = await row.evaluate(el => {
    const [, second, third] = el.querySelectorAll('a')
    return second.getBoundingClientRect().bottom < third.getBoundingClientRect().top
  })
  assert.ok(wrapped, 'the third child link wraps below the second')
  await clickBeforeFirstChild(page, editor)
  await page.keyboard.press('End')
  await assertChildLinkBoundary(editor, 2, true)
  await style.evaluate(el => (el as unknown as { remove(): void }).remove())
}

test('file link keyboard navigation keeps the visible caret and insertion point together on desktop and mobile', { timeout: 30_000 }, async () => {
  const content = '[문서홈](./home.md)\n\n앞 [문서홈](./home.md) 뒤\n\n[첫 문서](./one.md)[둘째 문서](./two.md)'
  const source = `
import React from ${JSON.stringify(import.meta.resolve('react'))};
import * as Y from 'ywasm';import {YrsDocument} from '@mew/editor/yrs';
import {createRoot} from ${JSON.stringify(import.meta.resolve('react-dom/client'))};
import {Editor} from ${JSON.stringify(new URL('../packages/editor/src/Editor.tsx', import.meta.url).pathname)};
const ydoc = new YrsDocument(Y);
const collab = location.search.includes('collab') ? {ydoc,awareness:ydoc.awareness,synced:true} : undefined;
const api={db:{},fetchFile:async()=>({content:''}),fetchLinkPreview:async()=>({title:null,description:null})};
const fileLinkContext={path:'/docs/Life/_Life.md',docsRoot:'/docs',watchChildTitle(path,show){
  if (path.endsWith('/생활.md')) show('생활패턴');
  return ()=>{};
}};
function Fixture(){
  const [value,setValue]=React.useState(location.search.includes('headings') ? ${JSON.stringify(headingRowBody)} : ${JSON.stringify(content)});
  window.value=value;
  return <><button onClick={()=>setValue(${JSON.stringify(content)})}>Reset</button>
    <button onClick={()=>setValue('[External](https://example.com)')}>External link</button>
    <button onClick={()=>setValue(${JSON.stringify(rowBody(''))})}>Adjacent children</button>
    <button onClick={()=>setValue(${JSON.stringify(rowBody(' '))})}>Spaced children</button>
    <div style={{height:600}}><Editor collab={collab} fileLinkContext={fileLinkContext} value={value} onChange={setValue} api={api} path="fixture.md"/></div></>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);`
  const styles: string[] = []
  const bundle = await build({
    input: 'virtual:caret.tsx', write: false, platform: 'browser', output: { format: 'esm' },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    plugins: [yrsBrowserPlugin(), {
      name: 'caret-fixture',
      resolveId(id) { if (id === 'virtual:caret.tsx') return id },
      async load(id) { if (id.endsWith('.svg?raw')) return 'export default ' + JSON.stringify(readFileSync(id.slice(0, -4), 'utf8'))

        if (id === 'virtual:caret.tsx') return source
        if (id.endsWith('.css')) { styles.push(await fs.readFile(id, 'utf8')); return { code: '', moduleType: 'js' } }
      },
    }],
  })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const browser = await connectTestBrowser()
  try {
    for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport })
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.route('http://mew-caret.test/**', route => route.fulfill(route.request().url().endsWith('/app.js')
        ? { contentType: 'text/javascript', body: chunk.code }
        : { contentType: 'text/html', body: `<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${styles.join('\n')}</style><div id="root"></div><script type="module" src="/app.js"></script></html>` }))
      if (viewport.width === 1280) {
        for (const mode of ['headings', 'headings&collab']) {
          await page.goto('http://mew-caret.test/?' + mode)
          await checkHeldArrowsAcrossHeadings(page)
        }
      }
      await page.goto('http://mew-caret.test/')
      if (viewport.width === 1280) {
        await checkChildLinkRow(page, 'Adjacent children', '')
        await checkChildLinkRow(page, 'Spaced children', ' ')
        await page.getByRole('button', { name: 'External link' }).click()
        const external = page.getByRole('link', { name: 'External', exact: true })
        await external.evaluate(el => {
          const root = el.closest('.tiptap') as unknown as { editor: TiptapEditor }
          root.editor.commands.focus('end')
        })
        await afterSelectionChange(external)
        await page.keyboard.press('ArrowRight')
        await page.keyboard.insertText('next')
        await page.waitForFunction('window.value.trim() === "[External](https://example.com) next"')
      } else {
        await checkWrappedChildLinkRow(page)
      }
      for (const index of [0, 1, 2, 3]) {
        for (const direction of ['left', 'right']) {
          await page.getByRole('button', { name: 'Reset', exact: true }).click()
          await page.waitForFunction(`window.value === ${JSON.stringify(content)}
            && document.querySelectorAll('.tiptap a[data-file-link]').length === 4
            && document.querySelector('.tiptap').editor.state.doc.textContent === '문서홈앞 문서홈 뒤첫 문서둘째 문서'`)
          const link = page.locator('.tiptap a[data-file-link]').nth(index)
          await link.evaluate(async (el, direction) => {
            const doc = el.ownerDocument
            const root = el.closest('.tiptap') as typeof el & { editor: TiptapEditor }
            root.focus()
            await new Promise(resolve => doc.defaultView!.requestAnimationFrame(() => doc.defaultView!.requestAnimationFrame(resolve)))
            const boundary = root.editor.view.posAtDOM(el, 0) + (direction === 'left' ? el.textContent!.length : 0)
            root.editor.commands.setTextSelection(boundary)
            const range = doc.createRange()
            if (direction === 'left') range.setStartAfter(el)
            else range.setStartBefore(el)
            range.collapse(true)
            const selection = doc.getSelection()!
            selection.removeAllRanges(); selection.addRange(range)
            await new Promise(resolve => doc.defaultView!.requestAnimationFrame(() => doc.defaultView!.requestAnimationFrame(resolve)))
          }, direction)
          await page.waitForFunction(`(() => {
            const link = document.querySelectorAll('.tiptap a[data-file-link]')[${index}]
            const view = link.closest('.tiptap').editor.view
            const boundary = view.posAtDOM(link, 0) + ${direction === 'left' ? 'link.textContent.length' : '0'}
            return view.state.selection.empty && view.state.selection.head === boundary
          })()`)
          // Cross, return and cross again to exercise both directions without refocusing.
          const forwardKey = direction === 'left' ? 'ArrowLeft' : 'ArrowRight'
          for (const key of [forwardKey, direction === 'left' ? 'ArrowRight' : 'ArrowLeft', forwardKey]) {
            await page.keyboard.press(key)
            await afterSelectionChange(link)
            const caret = await link.evaluate(el => {
              const selection = el.ownerDocument.getSelection()!
              const node = selection.focusNode!
              const parent = node.nodeType === 3 ? node.parentElement : node as typeof el
              const rect = selection.rangeCount ? selection.getRangeAt(0).getBoundingClientRect() : null
              const linkRect = el.getBoundingClientRect()
              return { collapsed: selection.isCollapsed, insideLink: !!parent?.closest('a[data-file-link]'),
                height: rect?.height ?? 0, x: rect?.x ?? 0, left: linkRect.left, right: linkRect.right }
            })
            assert.equal(caret.collapsed, true)
            assert.equal(caret.insideLink, false, `${viewport.width}px link ${index} after ${key}`)
            assert.ok(caret.height > 0, `visible caret after ${key}`)
            assert.ok(key === 'ArrowLeft' ? caret.x <= caret.left : caret.x >= caret.right, `${viewport.width}px link ${index} crosses to the correct side after ${key}`)
          }
          const label = await link.textContent()
          const href = await link.getAttribute('href')
          await page.keyboard.insertText('Z한')
          await page.waitForFunction(`(({label, href, direction}) => window.value.includes(direction === 'left' ? 'Z한['+label+']' : '['+label+']('+href+')Z한'))(${JSON.stringify({ label, href, direction })})`)
          assert.equal(await link.textContent(), label)
          assert.doesNotMatch(await page.evaluate('window.value') as string, /\u200b|mew-file-link-caret/)
        }
      }
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await browser.close() }
})
