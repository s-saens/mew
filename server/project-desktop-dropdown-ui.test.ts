import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('desktop project switcher opens a dropdown with Add as the last item, closes on selection, and preserves search input keys', { timeout: 60_000 }, async () => {
  const source = `import React,{useState} from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {ProjectSwitcher} from '${root}/src/components/ProjectSwitcher.tsx';
import {ProjectAddInline} from '${root}/src/components/project-add-inline.tsx';
import {CommandButtonMenu} from '${root}/src/components/CommandButtonMenu.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
window.activations=[];window.outsideClicks=0;
function Fixture(){
  const [paths,setPaths]=useState(['/projects/alpha','/projects/beta','/external/gamma']);
  const [active,setActive]=useState('/projects/alpha');
  const add=<ProjectAddInline paths={paths} basePath="/projects" onOpen={p=>{window.activations.push(p);setActive(p)}}/>;
  return <main className="h-screen bg-surface text-ink">
    <header className="flex h-9 items-stretch border-b border-edge">
      <ProjectSwitcher paths={paths} activePath={active} fallbackLabel="work" canOpen canChangeIcon={false} icons={{'/projects/alpha':'i:folder','/projects/beta':'i:code'}}
        projectAdd={add} onActivate={p=>{window.activations.push(p);setActive(p)}} onIconChange={()=>{}} onReorder={setPaths} onOpen={()=>{}}/>
      <CommandButtonMenu project=".workspace" title="명령 목록"/>
    </header>
    <button id="outside" className="fixed right-4 bottom-4 rounded border border-edge px-3 py-1" onClick={()=>window.outsideClicks++}>Outside</button>
  </main>;
}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const bundle = await build({
    input: 'virtual:desktop-project-dropdown.tsx',
    write: false,
    platform: 'browser',
    output: { format: 'iife' },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning) },
    plugins: [{
      name: 'fixture',
      resolveId(id) { if (id === 'virtual:desktop-project-dropdown.tsx') return id; if (id.endsWith('.css')) return 'virtual:style' },
      async load(id) {
        if (id === 'virtual:desktop-project-dropdown.tsx') return source
        if (id === 'virtual:style') return ''
        if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
      },
    }],
  })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const files = ['src/components/ProjectSwitcher.tsx', 'src/components/project-catalog-panel.tsx', 'src/components/project-add-inline.tsx', 'src/components/CommandButtonMenu.tsx', 'packages/ui/src/action-menu.tsx', 'packages/ui/src/dialog-frame.tsx']
  const content = source + (await Promise.all(files.map(file => fs.readFile(path.join(root, file), 'utf8')))).join('\n')
  const compiler = await compile(await fs.readFile(path.join(root, 'src/index.css'), 'utf8'), { base: path.join(root, 'src'), onDependency() {} })
  const css = compiler.build([...new Set(content.match(/[A-Za-z0-9_@:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 700 } })
    page.setDefaultTimeout(4000)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.addInitScript("localStorage.setItem('mew:locale','ko')")
    await page.route('http://mew-project-dropdown.test/**', route => {
      const url = new URL(route.request().url())
      if (url.pathname === '/api/project-registry') {
        return route.fulfill({ json: { projects: [
          { path: '/projects/alpha', name: 'alpha', inManagedRoot: true, icon: 'i:folder' },
          { path: '/projects/beta', name: 'beta', inManagedRoot: true, icon: 'i:code' },
          { path: '/external/gamma', name: 'gamma', inManagedRoot: false, icon: 'i:folder' },
        ] } })
      }
      if (url.pathname === '/api/cmd-buttons') return route.fulfill({ json: { buttons: [] } })
      if (url.pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="ko" class="dark"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}body{margin:0;font-family:sans-serif}</style><div id="root"></div><script src="/app.js"></script></html>` })
    })
    await page.goto('http://mew-project-dropdown.test/')
    const trigger = page.locator('button[data-project-switcher]')
    const dropdown = page.locator('[data-project-menu][role="menu"]')
    const commandButton = page.getByRole('button', { name: '명령 목록', exact: true })
    await trigger.waitFor()
    assert.equal(await trigger.getAttribute('aria-haspopup'), 'menu')
    assert.equal(await commandButton.isVisible(), true)
    assert.equal(await page.locator('[data-project-sidebar]').count(), 0)

    // Open with Alt+P and verify dropdown, not sidebar, and + as the last item.
    await page.keyboard.press('Alt+p')
    await dropdown.waitFor()
    await dropdown.locator('[data-catalog-project="/projects/alpha"]').waitFor()
    assert.equal(await page.locator('[data-project-sidebar]').count(), 0)
    assert.equal(await commandButton.isVisible(), true, 'header command button remains visible while dropdown is open')
    const menuRect = await dropdown.boundingBox()
    assert.ok(menuRect && menuRect.width === 308, 'desktop project dropdown uses command-menu width')
    const rows = dropdown.locator('.mew-project-catalog-open')
    const addButton = dropdown.locator('.mew-project-menu-add').getByRole('button', { name: '프로젝트 추가', exact: true })
    const lastRowBox = await rows.last().boundingBox()
    const addBox = await addButton.boundingBox()
    assert.ok(lastRowBox && addBox && addBox.y > lastRowBox.y + lastRowBox.height, '+ button is rendered below the last project row')
    assert.equal(await dropdown.locator('.mew-project-menu-content > :last-child').evaluate(el => el.classList.contains('mew-project-menu-add')), true, '+ button container is the last item in the dropdown')

    if (process.env.MEW_DROPDOWN_SCREENSHOT) {
      await page.screenshot({ path: process.env.MEW_DROPDOWN_SCREENSHOT })
    }

    // Keyboard navigation reaches the final + button.
    await page.waitForFunction("document.activeElement?.classList.contains('mew-project-catalog-open')")
    await page.keyboard.press('End')
    assert.equal(await addButton.evaluate(el => el === el.ownerDocument.activeElement), true, 'End focuses the final + button')
    await page.keyboard.press('Home')
    assert.equal(await rows.first().evaluate(el => el === el.ownerDocument.activeElement), true, 'Home focuses the first project row')

    // Search input retains cursor movement keys instead of ActionMenu stealing them.
    const search = dropdown.getByRole('textbox', { name: '프로젝트 검색', exact: true })
    await search.fill('beta')
    await search.evaluate(el => (el as unknown as { setSelectionRange(start: number, end: number): void }).setSelectionRange(4, 4))
    await page.keyboard.press('ArrowLeft')
    assert.equal(await search.evaluate(el => el === el.ownerDocument.activeElement), true, 'ArrowLeft keeps focus inside search input')
    assert.equal(await search.evaluate(el => (el as unknown as { selectionStart: number | null }).selectionStart), 3, 'ArrowLeft moves caret inside search input')
    await page.keyboard.press('ArrowDown')
    assert.equal(await dropdown.locator('[data-catalog-project="/projects/beta"] .mew-project-catalog-open').evaluate(el => el === el.ownerDocument.activeElement), true, 'ArrowDown moves from search to the first visible project')
    await page.keyboard.press('Enter')

    // Selecting a project activates it, closes the dropdown, and restores trigger focus.
    await dropdown.waitFor({ state: 'detached' })
    assert.equal(await trigger.textContent(), 'beta')
    assert.equal(await trigger.evaluate(el => el === el.ownerDocument.activeElement), true, 'selection restores focus to trigger')

    // Clicking + opens the Add project dialog while preserving the dropdown, and closing restores focus to +.
    await trigger.click()
    await dropdown.waitFor()
    await addButton.click()
    const addDialog = page.getByRole('dialog', { name: '프로젝트 추가', exact: true })
    await addDialog.waitFor()
    assert.equal(await dropdown.isVisible(), true)
    await page.keyboard.press('Escape')
    await addDialog.waitFor({ state: 'detached' })
    assert.equal(await dropdown.isVisible(), true)
    assert.equal(await addButton.evaluate(el => el === el.ownerDocument.activeElement), true)

    // Outside click dismisses without clicking through.
    await page.locator('#outside').click()
    await dropdown.waitFor({ state: 'detached' })
    assert.equal(await page.evaluate('window.outsideClicks'), 0)

    // Escape closes and restores focus to trigger.
    await trigger.click()
    await dropdown.waitFor()
    await page.keyboard.press('Escape')
    await dropdown.waitFor({ state: 'detached' })
    assert.equal(await trigger.evaluate(el => el === el.ownerDocument.activeElement), true)

    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})
