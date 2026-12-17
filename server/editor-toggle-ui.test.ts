import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

test('Hotview | quote and > toggle input, collapse/expand, layout, and read-only behavior on desktop and mobile', { timeout: 45_000 }, async () => {
  const editorPath = new URL('../packages/editor/src/Editor.tsx', import.meta.url).pathname
  const source = `
import React from ${JSON.stringify(import.meta.resolve('react'))};
import {createRoot} from ${JSON.stringify(import.meta.resolve('react-dom/client'))};
import {Editor} from ${JSON.stringify(editorPath)};
const api={db:{},fetchFile:async()=>({content:''}),fetchLinkPreview:async()=>({title:null,description:null})};
function Fixture(){
  const [value,setValue]=React.useState('');
  const [readOnly,setReadOnly]=React.useState(false);
  window.value=value;
  return <>
    <button onClick={()=>setValue('')}>Reset</button>
    <button onClick={()=>setReadOnly(v=>!v)}>Toggle read-only</button>
    <div style={{height:600}}><Editor readOnly={readOnly} value={value} onChange={setValue} api={api} path="toggle.md"/></div>
  </>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);`

  const styles: string[] = []
  const bundle = await build({
    input: 'virtual:toggle.tsx', write: false, platform: 'browser', output: { format: 'esm' },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    plugins: [{
      name: 'toggle-fixture',
      resolveId(id) { if (id === 'virtual:toggle.tsx') return id },
      async load(id) {
        if (id === 'virtual:toggle.tsx') return source
        if (id.endsWith('.css')) { styles.push(await fs.readFile(id, 'utf8')); return { code: '', moduleType: 'js' } }
      },
    }],
  })
  const root = path.resolve(import.meta.dirname, '..')
  const compiler = await compile(await fs.readFile(path.join(root, 'src/index.css'), 'utf8'), { base: path.join(root, 'src'), onDependency() {} })
  const css = compiler.build([...new Set((source + await fs.readFile(editorPath, 'utf8')).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))]) + styles.join('\n')
  const chunk = bundle.output.find(item => item.type === 'chunk')!

  const browser = await connectTestBrowser()
  try {
    for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport })
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.route('http://mew-toggle.test/**', route => route.fulfill(route.request().url().endsWith('/app.js')
        ? { contentType: 'text/javascript', body: chunk.code }
        : { contentType: 'text/html', body: `<!doctype html><html class="dark"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script type="module" src="/app.js"></script></html>` }))
      await page.goto('http://mew-toggle.test/')

      const editable = page.locator('.tiptap')
      await editable.waitFor()
      await editable.click()

      // 1) | + Space creates blockquote
      await page.keyboard.type('| 인용문')
      assert.equal(await editable.locator('blockquote').count(), 1)
      assert.equal(await editable.locator('.mew-toggle').count(), 0)
      assert.equal(String(await page.evaluate('window.value')).trim(), '> 인용문')

      // Reset and test > + Space toggle
      await page.getByRole('button', { name: 'Reset' }).click()
      await editable.click()
      await page.keyboard.type('> 토글 제목')
      await page.keyboard.press('Enter')
      await page.keyboard.type('하위 줄')

      assert.equal(await editable.locator('blockquote').count(), 0)
      assert.equal(await editable.locator('.mew-toggle').count(), 1)
      assert.equal(await editable.locator('.mew-toggle-summary').textContent(), '토글 제목')
      assert.equal(await editable.locator('.mew-toggle-content').textContent(), '하위 줄')
      assert.match(String(await page.evaluate('window.value')), /<details open>\n<summary>토글 제목<\/summary>\n\n하위 줄\n\n<\/details>/)

      // Verify button does not overlap summary text in both dark and light themes
      for (const theme of ['dark', 'light']) {
        await page.locator('html').evaluate((el, cls) => { el.className = cls }, theme)
        const geom = await editable.locator('.mew-toggle').first().evaluate((el) => {
          const button = el.querySelector('.mew-toggle-button')!.getBoundingClientRect()
          const summary = el.querySelector('.mew-toggle-summary')!.getBoundingClientRect()
          const content = el.ownerDocument.defaultView!.getComputedStyle(el.querySelector('.mew-toggle-content')!).display
          return { buttonRight: button.right, summaryLeft: summary.left, contentDisplay: content }
        })
        assert.ok(geom.buttonRight <= geom.summaryLeft + 1, `${theme}: toggle button does not overlap summary`)
        assert.notEqual(geom.contentDisplay, 'none')
      }

      // Click toggle button to collapse
      const toggleButton = editable.locator('.mew-toggle-button').first()
      await toggleButton.click()
      assert.equal(await toggleButton.getAttribute('aria-expanded'), 'false')
      assert.equal(await editable.locator('.mew-toggle-content').evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).display), 'none')
      assert.match(String(await page.evaluate('window.value')), /<details>\n<summary>토글 제목<\/summary>/)

      // Click toggle button to expand again
      await toggleButton.click()
      assert.equal(await toggleButton.getAttribute('aria-expanded'), 'true')
      assert.notEqual(await editable.locator('.mew-toggle-content').evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).display), 'none')
      assert.match(String(await page.evaluate('window.value')), /<details open>\n<summary>토글 제목<\/summary>/)

      // Read-only mode collapses locally without mutating saved markdown
      const beforeReadOnly = String(await page.evaluate('window.value'))
      await page.getByRole('button', { name: 'Toggle read-only' }).click()
      await toggleButton.click()
      assert.equal(await toggleButton.getAttribute('aria-expanded'), 'false')
      assert.equal(await editable.locator('.mew-toggle-content').evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).display), 'none')
      assert.equal(String(await page.evaluate('window.value')), beforeReadOnly)

      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally {
    await browser.close()
  }
})
