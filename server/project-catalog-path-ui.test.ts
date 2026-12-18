import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { readFile } from 'node:fs/promises'
import { compile } from '@tailwindcss/node'
import { build } from 'rolldown'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('project catalog preserves names and the ends of external paths in narrow rows', { timeout: 30_000 }, async () => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {ProjectCatalogPanel} from '${root}/src/components/project-catalog-panel.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
createRoot(document.getElementById('root')).render(<I18nProvider><ProjectCatalogPanel paths={[]} contextPath="/home/me/.mew/projects/managed" selection onOpen={()=>{}}/></I18nProvider>);`
  const bundle = await build({ onLog(level, log, handler) { if (log.code !== 'MODULE_LEVEL_DIRECTIVE') handler(level, log) }, input: 'virtual:catalog.tsx', write: false, platform: 'browser', output: { format: 'iife' }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{ name: 'fixture', resolveId(id) { if (id === 'virtual:catalog.tsx') return id; if (id.endsWith('.css')) return 'virtual:style' }, load(id) { if (id === 'virtual:catalog.tsx') return source; if (id === 'virtual:style') return '' } }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const component = await readFile(path.join(root, 'src/components/project-catalog-panel.tsx'), 'utf8')
  const compiler = await compile(await readFile(path.join(root, 'src/index.css'), 'utf8'), {
    base: path.join(root, 'src'), onDependency() {},
  })
  const css = compiler.build([...new Set(component.match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
  const externalPath = '/home/me/workspaces/shared/engineering/clients/BookStorage'
  const longName = 'BookStorage-document-indexing-service'
  const browser = await connectTestBrowser()
  try {
    const context = await browser.newContext()
    const page = await context.newPage()
    await context.route('http://catalog.test/**', route => {
      const url = new URL(route.request().url())
      if (url.pathname === '/api/project-registry') return route.fulfill({ json: { projects: [
        { path: '/home/me/.mew/projects/managed', name: 'managed', inManagedRoot: true, managed: true, mine: false, icon: null },
        { path: '/home/me/code/' + longName, name: longName, inManagedRoot: false, managed: false, mine: false, icon: null },
        { path: externalPath, name: 'BookStorage', inManagedRoot: false, managed: false, mine: false, icon: null },
      ] } })
      if (url.pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><style>${css}</style><div id="root" style="width:240px"></div><script src="/app.js"></script>` })
    })
    await page.goto('http://catalog.test/')
    const inside = page.locator('[data-catalog-project="/home/me/.mew/projects/managed"]')
    const outside = page.locator(`[data-catalog-project="${externalPath}"]`)
    await outside.waitFor()
    const background = (locator: typeof outside) => locator.evaluate(element => element.ownerDocument.defaultView!.getComputedStyle(element).backgroundColor)
    await outside.locator('.mew-project-catalog-open').hover()
    assert.notEqual(await background(outside), 'rgba(0, 0, 0, 0)')
    assert.equal(await background(inside), await background(outside), 'the context target stays highlighted when the pointer moves away')
    assert.equal(await background(outside.locator('.mew-project-catalog-open')), 'rgba(0, 0, 0, 0)')
    assert.equal(await inside.getByText('/home/me/.mew/projects/managed', { exact: true }).count(), 0)
    const open = outside.locator('.mew-project-catalog-open')
    assert.ok((await open.getAttribute('aria-label'))?.includes(externalPath))
    const name = open.getByText('BookStorage', { exact: true })
    assert.ok(await name.evaluate(element => element.scrollWidth === element.clientWidth), 'the full project name fits')

    const pathLabel = name.locator('xpath=following-sibling::*[1]')
    assert.equal(await pathLabel.textContent(), externalPath)
    const layout = await pathLabel.evaluate(element => {
      const range = element.ownerDocument.createRange()
      range.selectNodeContents(element)
      const text = range.getBoundingClientRect()
      const box = element.getBoundingClientRect()
      return {
        clippedOnLeft: text.left < box.left - 1,
        endVisible: text.right <= box.right + 1 && text.right > box.left + 1,
        overflow: element.ownerDocument.defaultView!.getComputedStyle(element).textOverflow,
      }
    })
    assert.deepEqual(layout, { clippedOnLeft: true, endVisible: true, overflow: 'ellipsis' })
    const longRow = page.locator(`[data-catalog-project="/home/me/code/${longName}"]`)
    const longLabel = longRow.getByText(longName, { exact: true })
    assert.ok(await longLabel.evaluate(element => element.scrollWidth > element.clientWidth), 'oversized names truncate')
    assert.ok(await longLabel.locator('xpath=following-sibling::*[1]').evaluate(element => element.clientWidth > 0), 'the path still has space')
    assert.ok(await longRow.evaluate(element => element.scrollWidth <= element.clientWidth), 'row controls fit')
    await context.close()
  } finally { await browser.close() }
})
