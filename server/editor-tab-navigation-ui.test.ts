import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

test('editor floating navigation follows tab-local links and modified clicks open fresh tabs', { timeout: 60_000 }, async () => {
  const root = path.resolve(import.meta.dirname, '..')
  const owner = '일기 #100%/_일기 #100%.md'
  const row = '일기 #100%/이전 글/하루.md'
  const files: Record<string, string> = {
    'one.md': '# One\n\n[Four](./nested/four.md)\n\n[Child](./children/Child/_Child.md)',
    'two.md': '# Two', 'three.md': '# Three',
    'nested/four.md': '# Four\n\n[Five](./five.md)\n\n[Branch](./branch.md)\n\n[Origin](../one.md)',
    'nested/five.md': '# Five', 'nested/branch.md': '# Branch',
    'pages/_pages.md': '# Pages', 'pages/Leaf/_Leaf.md': '# Leaf',
    'children/Child/_Child.md': '---\ntitle: Child\n상위파일: ../../one.md\n---\n\n# Child\n\n[Six](../../six.md)', 'six.md': '# Six',
    [owner]: '# Journal\n\n<div data-mew-db="11111111-1111-4111-8111-111111111111"></div>',
    [row]: "---\ntitle: 하루\n_mew_database: 11111111-1111-4111-8111-111111111111\n_mew_row: 22222222-2222-4222-8222-222222222222\n상위파일: '../_일기 #100%.md'\n---\n\n# Entry",
  }
  const source = `import React from 'react';import {createRoot} from 'react-dom/client';
import {EditorPane} from '${root}/src/components/EditorPane.tsx';
import {FileHistoryModal} from '${root}/src/components/FileHistoryModal.tsx';
import {useTabs} from '${root}/src/hooks/useTabs.ts';
import {I18nProvider} from '${root}/src/i18n.tsx';
const noop=()=>{}, stored={docs:{unifiedScopes:true,panes:[{id:'main',activePath:'one.md',tabs:['one.md','two.md','three.md'].map(path=>({path,preview:false,viewMode:'hotview'}))}],layout:{kind:'leaf',pane:'main'},focusedPaneId:'main'}};
const callbacks=Object.fromEntries(['registerHandle','registerElement','registerTabBar','onFocus','onSetTocOpen','onOpenSidebar','onTabDragMove','onTabDrop'].map(k=>[k,noop]));
window.notices=[];
function Fixture(){const tabs=useTabs('docs',noop,m=>window.notices.push(m),'/fixture',stored);window.tabs=tabs;
const [showSidebarButton,setShowSidebarButton]=React.useState(false);window.setShowSidebarButton=setShowSidebarButton;
const [historyOpen,setHistoryOpen]=React.useState(false);
return <div className="mew-workspace flex h-dvh flex-col bg-surface-deep text-ink"><EditorPane {...callbacks} pane={tabs.panes[0]}
role="owner" authEmail="owner@example.test" canCollaborate={false} project="docs" tree={[]} presence={{}} focused isGuest={false} showSidebarButton={showSidebarButton} tocOpen={false} dropZone={null}
onOpenHistory={()=>setHistoryOpen(true)}
onActivate={(p,id)=>tabs.setActivePath(p,'main',id)} onPin={p=>tabs.pinTab(p,'main')} onCloseTab={(p,id)=>tabs.closeTab(p,'main',id)}
onReorder={(a,b)=>tabs.reorderTabs(a,b,'main')} onSetViewMode={(p,m)=>tabs.setTabViewMode(p,m,'main')} onChangeContent={tabs.updateTabContent}
onOpenLink={(p,o)=>tabs.openFile(p,{preview:false,forceNewTab:!!o?.newTab,replaceActive:!o?.newTab,paneId:'main'})}
onNavigateTab={d=>tabs.navigateTab(d,'main')}/>
{historyOpen && <FileHistoryModal path={tabs.activePath ?? 'one.md'} project="docs" canRevert={false} editorApi={{}} tree={[]} onRevert={async()=>{}} onClose={()=>setHistoryOpen(false)} />}</div>}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const styles: string[] = []
  const bundle = await build({
    onLog(level, log, handler) { if (log.code !== 'MODULE_LEVEL_DIRECTIVE') handler(level, log) }, input: 'virtual:editor-navigation.tsx', write: false, platform: 'browser', output: { format: 'esm', codeSplitting: false },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
      name: 'editor-navigation-fixture', resolveId(id) {
        if (id === 'virtual:editor-navigation.tsx') return id
        if (id === '@mew/editor') return path.join(root, 'packages/editor/src/index.ts')
        if (id === '@mew/editor/frontmatter') return path.join(root, 'packages/editor/src/utils/frontmatter.ts')
      },
      async load(id) {
        if (id === 'virtual:editor-navigation.tsx') return source
        if (id.endsWith('?raw')) return 'export default ' + JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))
        if (id.endsWith('.css')) { styles.push(await fs.readFile(id, 'utf8')); return { code: '', moduleType: 'js' } }
      },
    }],
  })
  const compiler = await compile(await fs.readFile(path.join(root, 'src/index.css'), 'utf8'), { base: path.join(root, 'src'), onDependency() {} })
  const sources = await Promise.all(['src/components/EditorPane.tsx', 'src/components/public-share-controls.tsx', 'src/components/FileHistoryModal.tsx', 'src/components/TabBar.tsx', 'packages/editor/src/Editor.tsx'].map(file => fs.readFile(path.join(root, file), 'utf8')))
  const css = compiler.build([...new Set((source + sources.join('\n')).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))]) + styles.join('\n')
  const code = bundle.output.find(item => item.type === 'chunk')!.code
  const browser = await connectTestBrowser()
  try {
    for (const { width, dark } of [{ width: 1280, dark: true }, { width: 390, dark: false }]) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width < 768 })
      page.setDefaultTimeout(6000)
      const errors: string[] = []
      const checkedOwners: string[] = []
      let rowBacklinkRequests = 0
      let ownerStatus = 403
      page.on('pageerror', error => errors.push(error.message))
      await page.addInitScript("localStorage.setItem('mew:locale','ko'); Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>window.copied=value}})")
      let published = false
      let name: string | null = null
      await page.route('http://mew-editor-navigation.test/**', async route => {
        const url = new URL(route.request().url())
        if (url.pathname === '/api/public-shares' || url.pathname === '/api/public-shares/name') {
          const body = route.request().postDataJSON()
          assert.equal(body?.project ?? url.searchParams.get('project'), 'docs')
          assert.equal(body?.path ?? url.searchParams.get('path'), 'one.md')
          if (body?.mode) published = body.mode === 'view'
          if (body?.name) name = body.name
          return route.fulfill({ json: { share: published ? { type: 'f', path: 'one.md', mode: 'view', code: 'aZ3kP9qx', name, url: '/' + (name ?? 'aZ3kP9qx') } : null } })
        }
        if (url.pathname === '/api/docs/backlinks') {
          if (url.searchParams.get('path') === row) rowBacklinkRequests++
          const child = url.searchParams.get('path') === 'children/Child/_Child.md'
          return route.fulfill({ json: { parents: child ? [{ path: 'one.md', title: 'One' }] : [], documents: child ? [{ path: 'two.md', title: 'Two' }] : [], skipped: 0 } })
        }
        if (url.pathname === '/api/raw' && route.request().method() === 'HEAD') {
          const target = url.searchParams.get('path')!
          assert.equal(url.searchParams.get('project'), 'docs')
          if (target !== owner) return route.fulfill({ status: target in files ? 200 : 404 })
          checkedOwners.push(target)
          return route.fulfill({ status: ownerStatus })
        }
        if (url.pathname === '/api/db/11111111-1111-4111-8111-111111111111') {
          return route.fulfill({ json: { id: '11111111-1111-4111-8111-111111111111', title: '일기', kind: 'managed', editable: false, columns: [{ id: 'title', name: '글', type: 'page' }], rows: [{ id: '22222222-2222-4222-8222-222222222222', cells: { title: '하루' }, pagePath: row }] } })
        }
        if (url.pathname === '/api/file') {
          if (route.request().method() === 'PUT') {
            const body = route.request().postDataJSON()
            files[body.path] = body.content
            return route.fulfill({ json: { ok: true, commit: null } })
          }
          const file = url.searchParams.get('path')!
          return route.fulfill(file in files ? { json: { path: file, content: files[file], editable: true } } : { status: 404, json: { error: `Missing fixture: ${file}` } })
        }
        if (url.pathname === '/api/comments') return route.fulfill({ json: { threads: [] } })
        if (url.pathname === '/api/members') return route.fulfill({ json: { members: [] } })
        if (url.pathname === '/api/table-layout') return route.fulfill({ json: { tables: [] } })
        if (url.pathname === '/api/file-history') return route.fulfill({ json: { history: [] } })
        if (url.pathname.startsWith('/api/')) return route.fulfill({ json: [] })
        return route.fulfill(url.pathname === '/app.js' ? { contentType: 'text/javascript', body: code } : { contentType: 'text/html', body: `<!doctype html><html class="${dark ? 'dark theme-gradient' : 'theme-gradient'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script type="module" src="/app.js"></script></html>` })
      })
      await page.goto('http://mew-editor-navigation.test/')
      const back = page.getByRole('button', { name: '뒤로가기', exact: true }), forward = page.getByRole('button', { name: '앞으로가기', exact: true })
      const navigation = page.locator('[data-editor-navigation]')
      const parent = navigation.getByRole('button', { name: '상위파일', exact: true })
      const backlinks = navigation.getByRole('button', { name: '백링크', exact: true })
      const heading = async (name: string) => {
        try {
          const target = Object.entries(files).find(([, content]) => content.split('\n').includes(`# ${name}`))![0]
          await page.waitForFunction(`window.tabs?.activePath === ${JSON.stringify(target)} && !window.tabs.activeTab.loading`)
          await page.locator('.ProseMirror').filter({ hasText: name }).waitFor()
        }
        catch (error) { assert.fail(`${error}\nPage errors: ${errors.join('\n')}\nBody: ${await page.locator('body').innerText()}\nState: ${await page.evaluate('JSON.stringify(window.tabs?.panes)')}`) }
      }
      const paths = () => page.evaluate<string[]>('window.tabs.tabs.map(tab=>tab.path)')
      await heading('One')
      assert.equal(await page.getByRole('button', { name: '음성 인식', exact: true }).count(), 0)
      assert.equal(await parent.count(), 0)
      await backlinks.waitFor()
      assert.equal(await back.isDisabled(), true)
      assert.equal(await forward.isDisabled(), true)
      assert.equal(await page.locator('[data-editor-tools] [data-editor-navigation]').count(), 0, 'navigation is separate from the right-hand tools')
      const toolbar = page.locator('[data-editor-toolbar]')
      const tabBarBox = (await page.locator('[data-dock-tab-bar]').boundingBox())!
      const toolbarBox = (await toolbar.boundingBox())!
      assert.equal(Math.round(toolbarBox.y), Math.round(tabBarBox.y + tabBarBox.height), 'editor toolbar sits directly below the tab bar')
      assert.equal(await page.getByRole('button', { name: '에디터 메뉴', exact: true }).count(), 0)
      const historyBtn = toolbar.getByRole('button', { name: '히스토리', exact: true })
      const hotviewBtn = toolbar.getByRole('button', { name: 'Hotview', exact: true })
      const plainBtn = toolbar.getByRole('button', { name: 'Plain', exact: true })
      const annotationsBtn = toolbar.getByRole('button', { name: '주석 목록', exact: true })
      const a = (await back.boundingBox())!, b = (await forward.boundingBox())!, c = (await historyBtn.boundingBox())!
      assert.equal(a.x, 8, 'Back stays at the left edge of the editor toolbar')
      assert.ok(a.x + a.width < b.x && b.x + b.width < c.x)
      assert.equal(a.y, c.y); assert.equal(a.height, c.height)
      const hotBox = (await hotviewBtn.boundingBox())!, plainBox = (await plainBtn.boundingBox())!
      const annotationBox = (await annotationsBtn.boundingBox())!
      assert.ok(c.x + c.width < hotBox.x && hotBox.x + hotBox.width <= plainBox.x && plainBox.x + plainBox.width < annotationBox.x)
      const tools = (await page.locator('[data-editor-tools]').boundingBox())!
      assert.equal(tools.x + tools.width, width - 8, 'file tools align to the right edge of the toolbar')
      const publishing = toolbar.getByRole('button', { name: '공개 설정' })
      const menu = page.getByRole('menu', { name: '공개 설정' })
      await publishing.click()
      await menu.getByRole('menuitemradio', { name: '읽기 허용' }).click()
      const copy = menu.getByRole('menuitem', { name: '공개 링크 복사' })
      await copy.waitFor()
      assert.equal(await copy.textContent(), 'http://mew-editor-navigation.test/aZ3kP9qx')
      await menu.getByRole('menuitem', { name: '주소 편집' }).click()
      await menu.getByRole('textbox').fill('baas')
      await menu.getByRole('button', { name: '저장' }).click()
      await copy.waitFor()
      assert.equal(await copy.textContent(), 'http://mew-editor-navigation.test/baas')
      const bounds = (await menu.boundingBox())!
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width)
      if (process.env.MEW_EDITOR_NAVIGATION_SCREENSHOTS) {
        await fs.mkdir(process.env.MEW_EDITOR_NAVIGATION_SCREENSHOTS, { recursive: true })
        await page.screenshot({ path: path.join(process.env.MEW_EDITOR_NAVIGATION_SCREENSHOTS, `publishing-${width}.png`) })
      }
      await copy.click()
      assert.equal(await page.evaluate('window.copied'), 'http://mew-editor-navigation.test/baas')
      await publishing.click()
      await menu.getByRole('menuitemradio', { name: '비공개' }).click()
      await copy.waitFor({ state: 'hidden' })
      assert.equal(published, false)
      await page.keyboard.press('Escape')
      await menu.waitFor({ state: 'hidden' })
      await historyBtn.click()
      const historyDialog = page.getByRole('dialog', { name: 'one.md', exact: true })
      await historyDialog.getByText('커밋 이력이 없습니다', { exact: true }).waitFor()
      const dialogBg = await historyDialog.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).backgroundColor)
      assert.notEqual(dialogBg, 'rgba(0, 0, 0, 0)', 'file history modal keeps an opaque background in gradient themes')
      await page.keyboard.press('Escape')
      await historyDialog.waitFor({ state: 'hidden' })
      for (const [paneWidth, expectedBtn, expectedIcon] of [['340px', 22, 12], ['260px', 18, 11]] as const) {
        await page.locator('#root').evaluate((el, size) => { el.style.width = size }, paneWidth)
        const narrowBack = (await back.boundingBox())!
        const narrowTools = (await page.locator('[data-editor-tools]').boundingBox())!
        const narrowBar = (await toolbar.boundingBox())!
        assert.ok(Math.abs(narrowBack.width - expectedBtn) < 1)
        assert.equal(await back.locator('svg').evaluate(el => Math.round(el.getBoundingClientRect().width)), expectedIcon)
        assert.ok(narrowTools.x + narrowTools.width <= narrowBar.x + narrowBar.width)
      }
      await page.locator('#root').evaluate(el => { el.style.removeProperty('width') })
      await page.evaluate('window.setShowSidebarButton(true)')
      const explorer = page.getByRole('button', { name: '파일 탐색기 열기', exact: true })
      await explorer.waitFor()
      const explorerBox = (await explorer.boundingBox())!
      assert.deepEqual(await back.boundingBox(), a, 'showing the explorer button does not move navigation')
      assert.ok(explorerBox.x >= b.x + b.width, 'the explorer button does not overlap navigation')
      assert.ok(explorerBox.x + explorerBox.width < tools.x, 'left controls remain separate from file tools')
      await page.evaluate('window.setShowSidebarButton(false)')
      await explorer.waitFor({ state: 'hidden' })
      await page.getByRole('link', { name: 'Four', exact: true }).click(); await heading('Four')
      assert.deepEqual(await paths(), ['nested/four.md', 'two.md', 'three.md'])
      assert.equal(await back.isDisabled(), false); assert.equal(await forward.isDisabled(), true)
      await back.click(); await heading('One')
      assert.equal(await back.isDisabled(), true); assert.equal(await forward.isDisabled(), false)
      await forward.click(); await heading('Four')
      await page.getByRole('link', { name: 'Five', exact: true }).click(); await heading('Five')
      assert.equal(await page.evaluate('window.tabs.activePath'), 'nested/five.md', 'relative links use the current document after navigation')
      await back.click(); await heading('Four')
      await page.getByRole('link', { name: 'Branch', exact: true }).click(); await heading('Branch')
      assert.equal(await forward.isDisabled(), true, 'a new visit after going back truncates forward history')
      await page.getByRole('tab', { name: /^Two/ }).click(); await heading('Two')
      assert.equal(await back.isDisabled(), true); assert.equal(await forward.isDisabled(), true)
      await page.getByRole('tab', { name: /^Branch/ }).click(); await heading('Branch')
      await back.click(); await heading('Four'); await back.click(); await heading('One')
      for (const modifier of ['Control', 'Meta'] as const) {
        await page.getByRole('link', { name: 'Four', exact: true }).click({ modifiers: [modifier] }); await heading('Four')
        assert.equal((await paths()).length, 4)
        assert.equal(await back.isDisabled(), true, `${modifier}+click starts fresh history`); assert.equal(await forward.isDisabled(), true)
        await page.getByRole('tab', { name: /^Four/ }).getByRole('button').click(); await heading('One')
        assert.equal(await page.evaluate('window.tabs.activePath'), 'one.md', 'closing a linked tab returns to its origin rather than its neighbor')
      }
      await page.getByRole('link', { name: 'Child', exact: true }).click(); await heading('Child')
      assert.deepEqual(await navigation.getByRole('button').allTextContents(), ['', '', '', ''])
      assert.deepEqual(await navigation.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label'))), ['뒤로가기', '앞으로가기', '상위파일', '백링크'])
      assert.equal(await page.locator('.frontmatter-panel').getByRole('button', { name: /상위파일|백링크/ }).count(), 0)
      await backlinks.click()
      const references = page.getByRole('dialog', { name: '백링크' })
      await references.getByRole('button', { name: /Two/ }).waitFor()
      await page.keyboard.press('Escape')
      await references.waitFor({ state: 'detached' })
      await parent.click(); await heading('One')
      assert.equal(await parent.count(), 0)
      await back.click(); await heading('Child')
      assert.equal((await paths()).length, 3, 'child documents replace the active document')
      await page.getByRole('link', { name: 'Six', exact: true }).click(); await heading('Six')
      await back.click(); await heading('Child'); await back.click(); await heading('One')
      assert.equal(await back.isDisabled(), true); assert.equal(await forward.isDisabled(), false)
      const originalId = await page.evaluate<string>('window.tabs.activeTab.id')
      await page.getByRole('link', { name: 'Four', exact: true }).click(); await heading('Four')
      await page.getByRole('link', { name: 'Origin', exact: true }).click({ modifiers: ['Control'] }); await heading('One')
      const freshId = await page.evaluate<string>('window.tabs.activeTab.id')
      assert.notEqual(freshId, originalId)
      await page.locator(`[data-editor-tab-id="${originalId}"]`).click(); await heading('Four')
      await back.click(); await heading('One')
      assert.equal(await page.evaluate('window.tabs.activeTab.id'), originalId, 'history traversal keeps the original tab even when another tab shows the same document')
      assert.equal(await page.getByRole('tab', { selected: true }).count(), 1)
      assert.equal(await page.getByRole('tab', { name: /^One/ }).count(), 2)
      await forward.click(); await heading('Four')
      await page.locator(`[data-editor-tab-id="${freshId}"]`).click(); await heading('One')
      assert.equal(await back.isDisabled(), true); assert.equal(await forward.isDisabled(), true)
      await page.locator(`[data-editor-tab-id="${freshId}"]`).getByRole('button').click(); await heading('Four')
      assert.equal((await paths()).length, 3, 'closing one duplicate does not close the other logical tab')
      assert.equal(await page.locator('html').evaluate(el => el.scrollWidth <= el.clientWidth), true)
      if (process.env.MEW_EDITOR_NAVIGATION_SCREENSHOTS) {
        await fs.mkdir(process.env.MEW_EDITOR_NAVIGATION_SCREENSHOTS, { recursive: true })
        await page.screenshot({ path: path.join(process.env.MEW_EDITOR_NAVIGATION_SCREENSHOTS, `navigation-${width}-${dark ? 'dark' : 'light'}.png`) })
      }
      await page.evaluate(`window.tabs.openFile(${JSON.stringify(owner)})`)
      await heading('Journal')
      await page.getByRole('button', { name: '하루 페이지 열기', exact: true }).click()
      await heading('Entry')
      const rowTab = await page.evaluate('window.tabs.activeTab.id')
      const pressParent = () => width < 768 ? parent.tap() : parent.click()
      await pressParent()
      await page.getByRole('status').getByText('열 수 있는 상위파일이 없습니다').waitFor()
      await heading('Entry')
      ownerStatus = 200
      await pressParent()
      await heading('Journal')
      assert.equal(await page.evaluate('window.tabs.activeTab.id'), rowTab)
      assert.deepEqual(checkedOwners, [owner, owner], 'only the declared owner is checked, including literal filename characters')
      assert.equal(rowBacklinkRequests, 0, 'opening the owner does not scan workspace backlinks')
      await back.click(); await heading('Entry')
      await page.evaluate(`window.tabs.openFile('pages/Leaf/_Leaf.md')`); await heading('Leaf')
      await pressParent(); await heading('Pages')
      assert.equal(await parent.count(), 0, 'root pages have no folder parent')
      assert.deepEqual(await page.evaluate('window.notices'), []); assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await browser.close() }
})
