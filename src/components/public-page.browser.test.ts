import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs/promises'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { chromium } from 'playwright-core'
import { domBrowserExecutable } from '../../server/browser-dom-executable.ts'

const root = new URL('../../', import.meta.url).pathname

test('path-addressed public pages open without workspace chrome, save editable documents, follow subpages and hide private paths', { skip: !domBrowserExecutable(), timeout: 60_000 }, async () => {
  const bundle = await build({
    input: `${root}src/main.tsx`, logLevel: 'silent', write: false, platform: 'browser', output: { format: 'esm' },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('production'), 'import.meta.hot': 'undefined' } },
    plugins: [{
      name: 'public-page',
      resolveId(source) {
        if (source.endsWith('.css')) return 'virtual:style'
        if (source.endsWith('AppBootstrap.tsx')) return 'virtual:forbidden-auth'
      },
      async load(source) {
        if (source === 'virtual:style') return ''
        if (source === 'virtual:forbidden-auth') return "throw new Error('Public pages must bypass workspace authentication');export default function Forbidden(){return null}"
        if (source.endsWith('?raw')) return 'export default ' + JSON.stringify(await fs.readFile(source.slice(0, -4), 'utf8'))
      },
    }],
  })
  const chunks = bundle.output.filter(chunk => chunk.type === 'chunk')
  const entry = chunks.find(chunk => chunk.isEntry)!
  const scripts = new Map(chunks.map(chunk => [`/${chunk.fileName}`, chunk.code]))
  const sources = ['src/components/public-page.tsx', 'src/components/not-found-page.tsx', 'packages/editor/src/Editor.tsx', 'packages/ui/src/loading-indicator.tsx']
  const content = (await Promise.all(sources.map(file => fs.readFile(`${root}${file}`, 'utf8')))).join('\n')
  const compiler = await compile(await fs.readFile(`${root}src/index.css`, 'utf8'), { base: `${root}src`, onDependency() {} })
  const styles = [compiler.build([...new Set(content.match(/[A-Za-z0-9_@:/.[\]()%,-]+/g))]), await fs.readFile(`${root}packages/editor/src/editor/editor.css`, 'utf8'), await fs.readFile(`${root}src/components/public-page.css`, 'utf8')].join('\n')
  const browser = await chromium.launch({ executablePath: domBrowserExecutable(), chromiumSandbox: true })
  try {
    const context = await browser.newContext({ viewport: { width: 1000, height: 760 }, locale: 'en-US' })
    const page = await context.newPage()
    page.setDefaultTimeout(6000)
    const errors: string[] = [], requests: string[] = []
    const saves: { path: string; content: string; baseVersion: string }[] = []
    page.on('pageerror', error => errors.push(error.message))
    let revision = 1
    let databaseRevision = 'first'
    let disconnected = true
    const databaseId = '11111111-1111-4111-8111-111111111111'
    const files = new Map([
      ['Tasks.md', '# Tasks\n\nOpen [Child](Tasks/Child.md).\n\n![pic](../../assets/pic.png)\n'],
      ['Tasks/Child.md', `# Child page\n\n<div data-mew-db="${databaseId}"></div>\n`],
    ])
    const info = (path: string) => ({ name: path.split('/').pop(), type: 'f', mode: path === 'Tasks.md' ? 'edit' : 'view', path, entry: null })
    await page.route('http://public-page.test/**', async route => {
      const url = new URL(route.request().url())
      requests.push(url.pathname + url.search)
      const target = url.searchParams.get('path') ?? ''
      if (url.pathname === '/api/public-shares/pages/baas') {
        await route.fulfill({ json: { ...info(''), name: 'BAAS.md' } }); return
      }
      if (url.pathname === '/api/public-shares/pages/baas/file' && target === '') {
        await route.fulfill({ json: { path: '', name: 'BAAS.md', content: '# BAAS', editable: false, version: { size: 6, mtimeMs: 1, tag: 'v1' } } }); return
      }
      if (url.pathname === '/api/public-shares/pages/aZ3kP9qx') {
        await route.fulfill(files.has(target) ? { json: info(target) } : { status: 404, json: { error: 'missing' } }); return
      }
      if (url.pathname === '/api/public-shares/pages/aZ3kP9qx/file') {
        if (route.request().method() === 'PUT') {
          const body = route.request().postDataJSON()
          saves.push(body)
          if (body.baseVersion !== `v${revision}`) {
            await route.fulfill({ status: 409, json: { error: 'Conflict' } }); return
          }
          files.set(body.path, body.content)
          revision++
          await route.fulfill({ json: { version: { size: body.content.length, mtimeMs: revision, tag: `v${revision}` } } }); return
        }
        if (url.searchParams.has('since')) {
          if (disconnected) {
            disconnected = false
            await route.fulfill({ status: 503, json: { error: 'Offline' } }); return
          }
          await new Promise(resolve => setTimeout(resolve, 100))
          if (url.searchParams.get('since') === `v${revision}` && url.searchParams.get('databases') === databaseRevision) {
            await route.fulfill({ contentType: 'application/json', body: 'null' }); return
          }
        }
        const text = files.get(target)!
        await route.fulfill({ json: { path: target, name: target.split('/').pop(), content: text, databaseRevision, editable: target === 'Tasks.md', version: { size: text.length, mtimeMs: revision, tag: `v${revision}` } } }); return
      }
      if (url.pathname === `/api/public-shares/pages/aZ3kP9qx/db/${databaseId}` && url.searchParams.get('from') === 'Tasks/Child.md') {
        await route.fulfill({ json: {
          id: databaseId, title: 'Team', kind: 'managed', editable: false, ownerPath: null,
          columns: [{ id: 'name', name: 'Name', type: 'text' }],
          rows: [{ id: 'one', pos: 0, cells: { name: databaseRevision === 'first' ? 'Alex' : 'Robin' } }],
        } }); return
      }
      if (url.pathname === '/api/public-shares/pages/aZ3kP9qx/raw') {
        await route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64') }); return
      }
      if (url.pathname.startsWith('/api/')) { await route.fulfill({ status: 403, json: { error: 'Workspace access is unavailable' } }); return }
      const script = scripts.get(url.pathname)
      await route.fulfill(script !== undefined ? { contentType: 'text/javascript', body: script }
        : { contentType: 'text/html', body: `<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${styles}</style><div id="root"></div><script type="module" src="/${entry.fileName}"></script></html>` })
    })
    await page.addInitScript("localStorage.setItem('mew:locale','ko')")
    await page.goto('http://public-page.test/baas')
    await page.locator('.tiptap h1', { hasText: 'BAAS' }).waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'en')
    assert.equal(await page.evaluate(() => localStorage.getItem('mew:locale')), 'ko', 'public pages must not overwrite saved workspace locale')
    assert.equal(await page.locator('.tiptap').getAttribute('contenteditable'), 'false')
    await page.goto('http://public-page.test/aZ3kP9qx/Tasks.md')
    await page.locator('.tiptap h1').waitFor()
    assert.equal(await page.locator('.tiptap').getAttribute('contenteditable'), 'true')
    assert.equal(await page.locator('aside, nav, [data-dock], [role="menubar"]').count(), 0, 'no workspace panels, dock or menus')
    assert.equal(requests.some(request => request.startsWith('/api/auth/')), false)
    await page.locator('.tiptap img').waitFor()
    assert.ok(requests.some(request => request === '/api/public-shares/pages/aZ3kP9qx/raw?from=Tasks.md&src=..%2F..%2Fassets%2Fpic.png'), 'images load through the referencing page')

    files.set('Tasks.md', '# Revised\n\nUpdated by owner.\n')
    revision++
    await page.locator('.tiptap h1', { hasText: 'Revised' }).waitFor()
    assert.equal(saves.length, 0, 'receiving an update does not write it back')
    await page.locator('.tiptap h1').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' updated')
    await page.waitForFunction(() => document.title === 'Tasks')
    const deadline = Date.now() + 5000
    while (!saves.length && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50))
    assert.equal(saves.length >= 1, true, 'edits save automatically')
    assert.equal(saves[0]!.path, 'Tasks.md')
    assert.equal(saves[0]!.baseVersion, 'v2')
    assert.match(saves.at(-1)!.content, /^# Revised updated/)
    await page.screenshot({ path: '/tmp/mew-public-page-edit.png' })

    await page.evaluate(() => { history.pushState(null, '', '/aZ3kP9qx/Tasks/Child.md'); dispatchEvent(new PopStateEvent('popstate')) })
    await page.locator('.tiptap h1', { hasText: 'Child page' }).waitFor()
    assert.equal(await page.locator('.tiptap').getAttribute('contenteditable'), 'false', 'view-only pages stay read-only')
    await page.locator('td[data-db-cell]', { hasText: 'Alex' }).waitFor()
    databaseRevision = 'second'
    await page.locator('td[data-db-cell]', { hasText: 'Robin' }).waitFor()
    files.set('Tasks/Child.md', '# New child heading\n')
    revision++
    await page.locator('.tiptap h1', { hasText: 'New child heading' }).waitFor()
    assert.equal(await page.locator('td[data-db-cell]').count(), 0)
    assert.equal(await page.locator('[data-db-add-row]').count(), 0)
    assert.equal(requests.some(request => request.startsWith('/api/db')), false)

    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('http://public-page.test/aZ3kP9qx/Tasks.md')
    await page.locator('.tiptap h1').waitFor()
    await page.locator('.tiptap h1').click()
    assert.equal(await page.locator('[data-mobile-key-bar]').count(), 0, 'public pages hide the mobile key bar')
    assert.equal(await page.locator('.tiptap [data-mew-line-numbers]').first().evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el, '::before').content), 'none', 'public pages hide line numbers')
    // Mobile toolbars can make 100dvh disagree with the visible area; the page follows the measured viewport instead.
    await page.evaluate(() => { document.documentElement.style.height = '700px' })
    await page.waitForFunction(() => document.querySelector('.mew-workspace')!.getBoundingClientRect().bottom === 700)
    await page.screenshot({ path: '/tmp/mew-public-page-mobile.png' })
    await page.keyboard.press('End')
    await page.keyboard.type(' local draft')
    files.set('Tasks.md', '# Simultaneous owner edit\n')
    revision++
    await page.getByRole('alert').filter({ hasText: 'changed elsewhere' }).waitFor()
    assert.match(await page.locator('.tiptap h1').innerText(), /local draft/)

    await page.goto('http://public-page.test/aZ3kP9qx/Private.md')
    await page.getByText('404').waitFor()
    assert.equal(await page.locator('.tiptap').count(), 0)
    await page.getByRole('heading', { name: 'This page has wandered off.' }).waitFor()
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'languages', { configurable: true, value: ['ja-JP', 'en-US'] })
      window.dispatchEvent(new Event('languagechange'))
    })
    await page.getByRole('heading', { name: 'このページは迷子になったようです。' }).waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'ja')
    assert.equal(await page.evaluate(() => localStorage.getItem('mew:locale')), 'ko')

    const fallbackContext = await browser.newContext({ viewport: { width: 1000, height: 760 }, locale: 'fr-FR' })
    const fallbackPage = await fallbackContext.newPage()
    fallbackPage.setDefaultTimeout(6000)
    fallbackPage.on('pageerror', error => errors.push(error.message))
    await fallbackPage.route('http://public-page.test/**', async route => {
      const url = new URL(route.request().url())
      if (url.pathname.startsWith('/api/public-shares/pages/aZ3kP9qx')) { await route.fulfill({ status: 404, json: { error: 'missing' } }); return }
      if (url.pathname.startsWith('/api/')) { await route.fulfill({ status: 403, json: { error: 'Workspace access is unavailable' } }); return }
      const script = scripts.get(url.pathname)
      await route.fulfill(script !== undefined ? { contentType: 'text/javascript', body: script }
        : { contentType: 'text/html', body: `<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${styles}</style><div id="root"></div><script type="module" src="/${entry.fileName}"></script></html>` })
    })
    await fallbackPage.addInitScript("localStorage.setItem('mew:locale','ko')")
    await fallbackPage.goto('http://public-page.test/aZ3kP9qx/Private.md')
    await fallbackPage.getByRole('heading', { name: 'This page has wandered off.' }).waitFor()
    assert.equal(await fallbackPage.evaluate(() => document.documentElement.lang), 'en')
    assert.equal(await fallbackPage.evaluate(() => localStorage.getItem('mew:locale')), 'ko')
    await fallbackContext.close()
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})
