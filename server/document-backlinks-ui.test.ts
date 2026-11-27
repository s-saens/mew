import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

test('document navigation popups support desktop/touch, themes, failures, cancellation and external document opening', { timeout: 45_000 }, async () => {
  const root = path.resolve(import.meta.dirname, '..')
  const source = `
import React from ${JSON.stringify(import.meta.resolve('react'))};
import {createRoot} from ${JSON.stringify(import.meta.resolve('react-dom/client'))};
import {I18nProvider} from ${JSON.stringify(path.join(root, 'src/i18n.tsx'))};
import {FrontmatterPanel} from ${JSON.stringify(path.join(root, 'packages/editor/src/editor/FrontmatterPanel.tsx'))};
import {DocumentBacklinks,ParentDocumentButton} from ${JSON.stringify(path.join(root, 'packages/editor/src/editor/DocumentBacklinks.tsx'))};
import {useTabs} from ${JSON.stringify(path.join(root, 'src/hooks/useTabs.ts'))};
import {createEditorApi} from ${JSON.stringify(path.join(root, 'src/api/client.ts'))};
import {editorLinkTabPath} from ${JSON.stringify(path.join(root, 'src/utils/editor-files.ts'))};
const noop=()=>{}, api=createEditorApi('docs'), workspace={path:'/projects/current',docsPath:'/projects/current/docs'};
function Fixture(){const [docPath,setDocPath]=React.useState('target.md');window.changePath=setDocPath;
const tabs=useTabs('.workspace',noop,noop,'/projects/current');window.tabs=tabs;
const open=(p,options)=>{window.openIntent={path:p,options};tabs.openFile(editorLinkTabPath('docs',p,workspace),{preview:false})};
const links={path:docPath,fetchBacklinks:api.fetchBacklinks,onOpenLink:open,className:'rounded border p-1.5'};
return <div style={{height:650}}>{tabs.activeTab&&!tabs.activeTab.loading&&<pre>{tabs.activeTab.content}</pre>}<div className="editor-root">
<div data-editor-navigation><ParentDocumentButton {...links} fetchParent={api.fetchParent}/><DocumentBacklinks {...links}/></div>
<FrontmatterPanel data={{title:'Current document',fields:[{key:'상위파일',value:'parent.md'},{key:'related',value:'[Related](source.md)'}]}} docPath={docPath} readOnly onChange={noop} onOpenLink={open}/></div></div>}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const bundle = await build({ input: 'virtual:backlinks.tsx', write: false, platform: 'browser', output: { format: 'iife' }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{ name: 'fixture', resolveId(id) { if (id === 'virtual:backlinks.tsx') return id; if (id.endsWith('.css')) return 'virtual:style' }, load(id) { if (id === 'virtual:backlinks.tsx') return source; if (id === 'virtual:style') return '' } }] })
  const compiler = await compile(await fs.readFile(path.join(root, 'src/index.css'), 'utf8'), { base: path.join(root, 'src'), onDependency() {} })
  const candidates = await Promise.all(['packages/editor/src/editor/FrontmatterPanel.tsx', 'packages/editor/src/editor/FrontmatterPopover.tsx', 'packages/editor/src/editor/DocumentBacklinks.tsx'].map(file => fs.readFile(path.join(root, file), 'utf8')))
  const css = compiler.build([...new Set((source + candidates.join('\n')).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))]) + await fs.readFile(path.join(root, 'packages/editor/src/editor/editor.css'), 'utf8')
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const browser = await connectTestBrowser()
  try {
    for (const width of [1280, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width < 500, isMobile: width < 500 })
      page.setDefaultTimeout(4000)
      await page.addInitScript(() => { localStorage.setItem('mew:locale', 'ko'); localStorage.setItem('mew:ui-locale', 'ko') })
      const errors: string[] = [], requested: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      let parentCount = 1
      let mode: 'normal' | 'empty' | 'error' | 'slow' = 'normal'
      await page.route('http://mew-backlinks.test/**', async route => {
        const url = new URL(route.request().url())
        if (url.pathname === '/api/docs/backlinks') {
          const lookupMode = mode, parents = parentCount
          requested.push(url.searchParams.get('path')!)
          if (lookupMode === 'slow') await new Promise(resolve => setTimeout(resolve, 250))
          if (lookupMode === 'error') return route.fulfill({ status: 500, json: { error: 'Lookup failed' } })
          return route.fulfill({ json: { documents: lookupMode === 'empty' ? [] : [
            { title: 'External source', path: '/projects/other/read me.md' },
            { title: 'Local source', path: '/projects/current/docs/source.md' },
          ], parents: Array.from({length:parents},(_,i)=>({title:'Parent '+(i+1),path:'/projects/other/parent'+(i+1)+'.md'})), skipped: 0 } })
        }
        if (url.pathname === '/api/fs/file') return route.fulfill({ json: { path: url.searchParams.get('path'), content: 'Opened external document' } })
        if (url.pathname.startsWith('/api/')) return route.fulfill({ json: [] })
        return route.fulfill(url.pathname === '/app.js' ? { contentType: 'text/javascript; charset=utf-8', body: chunk.code }
          : { contentType: 'text/html; charset=utf-8', body: `<html class="dark"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script src="/app.js"></script></html>` })
      })
      await page.goto('http://mew-backlinks.test/')
      const arrow = page.getByRole('button', { name: '백링크', exact: true }), popup = page.getByRole('dialog', { name: '백링크', exact: true })
      assert.equal(await page.getByRole('textbox', { name: '제목' }).getAttribute('readonly'), '')
      assert.equal(await page.locator('input[value="상위파일"]').count(), 0, 'parent metadata is hidden from property rows')
      assert.equal(await page.locator('.frontmatter-panel').getByRole('button', { name: '백링크', exact: true }).count(), 0)
      for (const theme of ['dark', 'light']) {
        await page.locator('html').evaluate((el, theme) => { el.className = theme }, theme)
        await arrow.click()
        await popup.getByRole('button', { name: /External source/ }).waitFor()
        const box = (await popup.boundingBox())!
        assert.ok(box.x >= 0 && box.x + box.width <= width + 1 && box.y >= 0 && box.y + box.height <= 844)
        assert.equal(await page.locator('html').evaluate(el => el.scrollWidth > el.clientWidth), false)
        await page.keyboard.press('ArrowDown')
        assert.equal(await popup.getByRole('button', { name: /Local source/ }).evaluate(el => el === el.ownerDocument.activeElement), true)
        if (process.env.MEW_EDITOR_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.MEW_EDITOR_SCREENSHOT_DIR}/backlinks-${width}-${theme}.png` })
        await page.keyboard.press('Escape')
        assert.equal(await popup.count(), 0)
        assert.equal(await arrow.evaluate(el => el === el.ownerDocument.activeElement), true)
      }
      const fieldLink = page.getByRole('link', { name: 'Related', exact: true })
      await fieldLink.click()
      assert.deepEqual(await page.evaluate('window.openIntent'), { path: 'source.md', options: { newTab: false } })
      await fieldLink.click({ modifiers: ['Meta'] })
      assert.deepEqual(await page.evaluate('window.openIntent'), { path: 'source.md', options: { newTab: true } })
      await arrow.click(); await popup.getByRole('button', { name: /External source/ }).waitFor()
      await arrow.click(); await popup.waitFor({ state: 'detached' })
      await arrow.click(); await popup.getByRole('button', { name: /External source/ }).waitFor()
      await page.goBack(); await popup.waitFor({ state: 'detached' })
      mode = 'empty'; await arrow.click()
      await popup.getByText('이 문서를 참조하는 문서가 없습니다').waitFor()
      await page.locator('html').click({ position: { x: width - 2, y: 2 } }); await popup.waitFor({ state: 'detached' })
      mode = 'error'; await arrow.click(); await popup.getByRole('alert').waitFor()
      mode = 'normal'; await popup.getByRole('button', { name: '다시 시도', exact: true }).click()
      await popup.getByRole('button', { name: /External source/ }).waitFor()
      await page.keyboard.press('Escape')
      mode = 'slow'; await arrow.click(); await popup.getByRole('status').waitFor()
      await page.evaluate('window.changePath("other.md")')
      await popup.waitFor({ state: 'detached' })
      mode = 'normal'; await arrow.click(); await popup.getByRole('button', { name: /External source/ }).waitFor()
      assert.equal(requested.at(-1), 'other.md', 'document switch cannot reuse stale lookup data')
      await popup.getByRole('button', { name: /External source/ }).click({ modifiers: ['Control'] })
      assert.deepEqual(await page.evaluate('window.openIntent'), { path: '/projects/other/read me.md', options: { newTab: true } })
      await page.getByText('Opened external document', { exact: true }).waitFor()
      assert.equal(await page.evaluate('window.tabs.activeTab.path'), '@fs:/projects/other/read me.md')
      const parentArrow = page.getByRole('button', { name: '상위파일', exact: true })
      const parentPopup = page.getByRole('dialog', { name: '상위파일', exact: true })
      assert.equal(await parentArrow.getAttribute('data-tip'), null)
      mode = 'slow'
      await parentArrow.click({ modifiers: ['Meta'] })
      assert.equal(await parentPopup.count(), 0, 'a pending parent lookup never opens a popup')
      await page.waitForFunction('window.tabs.activeTab.path === "@fs:/projects/other/parent1.md"')
      assert.deepEqual(await page.evaluate('window.openIntent'), { path: '/projects/other/parent1.md', options: { newTab: true } })
      assert.equal(await parentPopup.count(), 0, 'a single parent opens directly')
      mode = 'normal'
      parentCount = 2
      await parentArrow.click()
      await page.waitForFunction('window.openIntent.path === "/projects/other/parent1.md" && !window.openIntent.options.newTab')
      assert.equal(await parentPopup.count(), 0, 'multiple parents open the first target directly')
      mode = 'slow'
      await page.evaluate('window.openIntent=null')
      await Promise.all([page.waitForRequest(request => request.url().includes('/api/docs/backlinks?path=other.md')), parentArrow.click()])
      await page.evaluate('window.changePath("changed.md")')
      mode = 'normal'
      parentCount = 0
      await parentArrow.click()
      await page.getByRole('status').getByText('열 수 있는 상위파일이 없습니다').waitFor()
      assert.equal(await page.evaluate('window.openIntent'), null, 'switching documents cancels parent navigation')
      mode = 'error'
      await parentArrow.click()
      await page.getByRole('status').getByText('상위파일을 불러오지 못했습니다').waitFor()
      assert.equal(await parentPopup.count(), 0)
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await browser.close() }
})
