import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('publishing expands inline into private, view and edit choices, copies the path link and restricts management on desktop and mobile', { timeout: 40_000 }, async () => {
  const source = `import React,{useState} from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {I18nProvider,useI18n} from '${root}/src/i18n.tsx';
import {FileTree} from '${root}/src/components/FileTree.tsx';
const noop=()=>{};window.notices=[];
function Fixture(){const [manage,setManage]=useState(true);const [pages,setPages]=useState(false);const {setLocale}=useI18n();window.fixture={setManage,setPages,setLocale};
return <aside className="h-dvh w-full max-w-sm bg-surface-deep text-ink"><FileTree project=".workspace" tree={[{name:'MOC.md',path:'MOC.md',type:'file'},{name:'README.md',path:'README.md',type:'file'},{name:'private.txt',path:'private.txt',type:'file'},{name:'notes',path:'notes',type:'dir',children:[{name:'child.md',path:'notes/child.md',type:'file'}]}]} documentPages={pages} selectedPath={null} readOnly={false} canManagePublicShares={manage} newFileSignal={{n:0,parentPath:null}} revealSignal={0} presence={{}} onSelect={noop} onFileCreated={noop} onFolderCreated={noop} onRenamed={noop} onDeleted={noop} onNotice={message=>window.notices.push(message)}/></aside>}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const bundle = await build({ input: 'virtual:public-sharing.tsx', logLevel: 'silent', write: false, platform: 'browser', output: { format: 'iife' }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{ name: 'fixture', resolveId(id) { if (id === 'virtual:public-sharing.tsx') return id; if (id.endsWith('.css')) return 'virtual:style' }, async load(id) { if (id === 'virtual:public-sharing.tsx') return source; if (id === 'virtual:style') return ''; if (id.endsWith('?raw')) return 'export default ' + JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8')) } }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const files = ['src/components/FileTree.tsx', 'src/components/file-action-menu.tsx', 'src/components/public-share-controls.tsx', 'packages/ui/src/action-menu.tsx']
  const content = (await Promise.all(files.map(file => fs.readFile(path.join(root, file), 'utf8')))).join('\n')
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@:/.[\]()%,-]+/g))]) + await fs.readFile(`${root}/packages/ui/src/action-menu.css`, 'utf8') + await fs.readFile(`${root}/src/components/public-share-controls.css`, 'utf8')
  const browser = await connectTestBrowser()
  try {
    const context = await browser.newContext({ viewport: { width: 1100, height: 800 }, hasTouch: true })
    const page = await context.newPage()
    page.setDefaultTimeout(4000)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    const shares = new Map<string, { id: string; type: 'f' | 'd'; path: string; mode: string; url: string; code: string; name: string | null }>()
    const writes: string[] = []
    const cascades: boolean[] = []
    let failWrite = false
    let holdWrite: Promise<void> | null = null
    await page.route('http://mew-share.test/**', async route => {
      const url = new URL(route.request().url())
      if (url.pathname === '/api/public-shares/list') { await route.fulfill({ json: { shares: [...shares.values()] } }); return }
      if (url.pathname === '/api/public-shares/name') {
        const payload = route.request().postDataJSON()
        const share = shares.get(payload.path)!
        if (payload.name === 'taken') { await route.fulfill({ status: 409, json: { error: 'In use', code: 'name-taken' } }); return }
        share.name = payload.name
        share.url = '/' + encodeURIComponent(payload.name ?? share.code)
        await route.fulfill({ json: { share } }); return
      }
      if (url.pathname === '/api/public-shares') {
        if (route.request().method() !== 'PUT') {
          await route.fulfill({ json: { share: shares.get(url.searchParams.get('path')!) ?? null } }); return
        }
        const payload = route.request().postDataJSON()
        writes.push(payload.mode)
        cascades.push(payload.descendants === true)
        if (holdWrite) await holdWrite
        if (failWrite) { failWrite = false; await route.fulfill({ status: 500, json: { error: 'failed' } }); return }
        if (payload.mode === 'off') shares.delete(payload.path)
        else {
          const type = payload.path === 'notes' ? 'd' as const : 'f' as const
          const kept = shares.get(payload.path)
          const id = kept?.id ?? (payload.path === 'notes' ? 'd' : 'f').repeat(43)
          const code = kept?.code ?? (payload.path === 'notes' ? 'notesK3y' : 'aZ3kP9qx')
          shares.set(payload.path, { id, type, path: payload.path, mode: payload.mode, url: kept?.url ?? '/' + code, code, name: kept?.name ?? null })
        }
        await route.fulfill({ json: { share: shares.get(payload.path) ?? null } }); return
      }
      if (url.pathname.startsWith('/api/')) { await route.fulfill({ json: {} }); return }
      await route.fulfill(url.pathname === '/app.js' ? { contentType: 'text/javascript', body: chunk.code } : { contentType: 'text/html', body: `<!doctype html><html class="dark"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script src="/app.js"></script></html>` })
    })
    await page.addInitScript("localStorage.setItem('mew:locale','en');Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>window.copied=value}})")
    await page.goto('http://mew-share.test/')
    const row = (name: string) => page.locator(`button[data-path="${name}"]`)
    const select = async (name: string) => {
      await row(name).focus()
      await row(name).press('Space')
      assert.equal(await row(name).getAttribute('data-selected'), 'true')
    }
    const openPublishing = async (name: string, label = 'Publishing') => {
      await select(name)
      await row(name).click({ button: 'right' })
      assert.equal(await page.getByRole('menu').getByRole('menuitem').first().textContent(), label, 'publishing leads the file menu')
      await page.getByRole('menuitem', { name: label, exact: true }).click()
      await page.getByRole('group', { name: label, exact: true }).waitFor()
    }
    const choice = (name: string) => page.getByRole('menuitemradio', { name, exact: true })
    await row('README.md').waitFor()
    assert.equal(await page.locator('[data-public-share]').count(), 0)
    await openPublishing('README.md')
    assert.equal(await page.getByRole('menuitemradio').count(), 3, 'the entry expands in place into exactly three choices')
    assert.equal(await page.getByRole('dialog').count(), 0)
    assert.equal(await choice('Private').getAttribute('aria-checked'), 'true')
    for (const name of ['Private', 'Allow viewing', 'Allow editing']) assert.equal((await choice(name).textContent())?.trim(), '', `${name} shows only an icon`)
    assert.equal(await page.getByRole('menuitemcheckbox', { name: 'Apply to all nested items' }).count(), 0, 'files have no nested items')
    assert.equal(await page.getByRole('menuitem', { name: /^Copy public link/ }).count(), 0, 'private items have no link')
    let release: () => void = () => {}
    holdWrite = new Promise<void>(resolve => { release = resolve })
    await choice('Allow viewing').click()
    assert.ok(await choice('Allow editing').isDisabled(), 'choices lock while saving')
    holdWrite = null
    release()
    await row('README.md').locator('[data-public-share="view"]').waitFor()
    assert.equal(await choice('Allow viewing').getAttribute('aria-checked'), 'true')
    await choice('Allow editing').click()
    await row('README.md').locator('[data-public-share="edit"]').waitFor()
    const copyLink = page.getByRole('menuitem', { name: /^Copy public link/ })
    assert.equal((await copyLink.textContent())?.trim(), 'Copy public link/aZ3kP9qx', 'the copy row shows the address')
    await page.getByRole('menuitem', { name: 'Edit address', exact: true }).click()
    const field = page.getByRole('textbox', { name: 'Address name' })
    await field.fill('Taken')
    assert.equal(await field.inputValue(), 'taken', 'names are lowercase')
    await page.getByText('Anyone who guesses this address can edit the page.').waitFor()
    await page.screenshot({ path: '/tmp/mew-public-share-naming.png' })
    await field.press('Enter')
    await page.getByRole('alert').filter({ hasText: 'This address is already in use.' }).waitFor()
    await field.fill('readme')
    await field.press('Enter')
    await copyLink.filter({ hasText: '/readme' }).waitFor()
    await page.screenshot({ path: '/tmp/mew-public-share-address.png' })
    await copyLink.click()
    await page.waitForFunction('window.copied')
    assert.equal(await page.evaluate('window.copied'), 'http://mew-share.test/readme')
    assert.equal(await page.evaluate('window.notices.at(-1)'), 'Link copied')
    await page.screenshot({ path: '/tmp/mew-public-share-desktop.png' })

    await openPublishing('README.md')
    assert.equal(await choice('Allow editing').getAttribute('aria-checked'), 'true')
    failWrite = true
    await choice('Private').click()
    await page.getByRole('alert').waitFor()
    assert.equal(await choice('Allow editing').getAttribute('aria-checked'), 'true')
    await choice('Private').click()
    await row('README.md').locator('[data-public-share]').waitFor({ state: 'detached' })
    assert.equal(shares.has('README.md'), false)
    await page.keyboard.press('Escape')
    await page.getByRole('menu').waitFor({ state: 'detached' })
    assert.deepEqual(writes, ['view', 'edit', 'off', 'off'])

    await page.setViewportSize({ width: 390, height: 844 })
    await row('notes').evaluate(el => {
      const rect = el.getBoundingClientRect()
      const browserWindow = el.ownerDocument.defaultView!
      const touch = new browserWindow.Touch({ identifier: 1, target: el, clientX: rect.x + 30, clientY: rect.y + rect.height / 2 })
      el.dispatchEvent(new browserWindow.TouchEvent('touchstart', { bubbles: true, touches: [touch], changedTouches: [touch] }))
      setTimeout(() => el.dispatchEvent(new browserWindow.TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [touch] })), 600)
    })
    await page.getByRole('menuitem', { name: 'Publishing', exact: true }).click()
    const nested = page.getByRole('menuitemcheckbox', { name: 'Apply to all nested items', exact: true })
    assert.equal(await nested.getAttribute('aria-checked'), 'false')
    await choice('Allow viewing').click()
    await page.locator('button[data-path="notes"]').locator('..').locator('[data-public-share="view"]').waitFor()
    assert.equal(cascades.at(-1), false)
    await nested.click()
    await page.locator('[data-publishing-cascade][aria-checked="true"]').waitFor()
    await choice('Allow viewing').waitFor()
    while (cascades.length < 6) await new Promise(resolve => setTimeout(resolve, 20))
    assert.deepEqual([writes.at(-1), cascades.at(-1)], ['view', true], 'turning the switch on applies the current setting to the subtree')
    await choice('Allow editing').click()
    await page.locator('button[data-path="notes"]').locator('..').locator('[data-public-share="edit"]').waitFor()
    assert.deepEqual([writes.at(-1), cascades.at(-1)], ['edit', true], 'later choices also cover the subtree')
    await page.getByRole('menuitem', { name: /^Copy public link/ }).waitFor()
    const menu = await page.getByRole('menu').boundingBox()
    assert.ok(menu && menu.x >= 0 && menu.x + menu.width <= 390)
    await page.screenshot({ path: '/tmp/mew-public-share-mobile.png' })
    await page.keyboard.press('Escape')
    await row('notes').click()
    assert.equal(await row('notes/child.md').locator('[data-public-share]').count(), 0, 'folder publication does not mark children as explicitly published')
    await page.evaluate('window.fixture.setPages(true)')
    await page.locator('[data-document-page="notes"] [data-public-share="edit"]').waitFor()
    for (const [locale, label] of [['ko', '공개 설정'], ['ja', '公開設定'], ['zh-CN', '公开设置']]) {
      await page.evaluate(`window.fixture.setLocale(${JSON.stringify(locale)})`)
      await openPublishing('README.md', label)
      assert.equal(await page.getByRole('menuitemradio').count(), 3)
      await page.keyboard.press('Escape')
    }
    await page.evaluate("window.fixture.setLocale('en')")
    await page.evaluate('window.fixture.setManage(false)')
    await select('README.md')
    await row('README.md').click({ button: 'right' })
    await page.getByRole('menu').waitFor()
    assert.equal(await page.getByRole('menuitem', { name: 'Publishing', exact: true }).count(), 0, 'file write access alone cannot manage public links')
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})
