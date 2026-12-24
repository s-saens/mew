import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

async function bundle(source: string) {
  const output = await build({ input: 'virtual:tab-overview.tsx', write: false, platform: 'browser', output: { format: 'iife' },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning) },
    plugins: [{
      name: 'tab-overview-fixture',
      async resolveId(id, importer) {
        if (id === 'virtual:tab-overview.tsx') return id
        if (id === '@mew/tmux-term') return 'virtual:terminal'
        if (id.endsWith('.css')) return 'virtual:style'
        if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
      },
      async load(id) {
        if (id === 'virtual:tab-overview.tsx') return source
        if (id === 'virtual:terminal') return 'export const isHiddenTmuxSession=()=>false;export function TmuxTerminal(){return null}'
        if (id === 'virtual:style') return ''
        if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
      },
    }] })
  return output.output.filter(item => item.type === 'chunk').map(item => item.code).join('\n')
}

async function styles(source: string, files: string[]) {
  const contents = await Promise.all(files.map(file => fs.readFile(`${root}/${file}`, 'utf8')))
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  return compiler.build([...new Set((source + contents.join('\n')).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
}

test('the editor tab overview covers its pane, selects by number or click, reorders, and closes with Esc', { timeout: 30_000 }, async t => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {TabBar} from '${root}/src/components/TabBar.tsx';
window.activations=[];window.reorders=[];
function Fixture(){
  const [active,setActive]=React.useState('2');
  const tabs=Array.from({length:12},(_,i)=>({id:String(i+1),path:'docs/note-'+(i+1)+'.md',preview:false}));
  return <div id="pane" data-tab-overview-host style={{position:'relative',height:320,display:'flex',flexDirection:'column'}}>
    <div style={{display:'flex',height:36,opacity:.6}}><TabBar tabs={tabs} activeId={active} activePath={null} presence={{}}
      onActivate={(_,id)=>{window.activations.push(id);setActive(id)}} onPin={()=>{}} onClose={()=>{}} onReorder={(a,b)=>window.reorders.push([a,b])}/></div>
    <textarea id="body" aria-label="Body" style={{flex:1}}/>
  </div>
}
createRoot(document.getElementById('root')).render(<React.StrictMode><Fixture/></React.StrictMode>);`
  const code = await bundle(source)
  const css = await styles(source, ['src/components/TabBar.tsx', 'src/components/tab-overview.tsx', 'packages/ui/src/tab-scroll-area.tsx'])
  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  for (const width of [1000, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 480 }, hasTouch: width < 500 })
    page.setDefaultTimeout(3000)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.setContent(`<!doctype html><html class="${width > 500 ? 'dark' : ''}"><meta charset="utf-8"><style>${css} body{margin:0} #root{width:${width > 500 ? 520 : 360}px}</style><div id="root"></div></html>`)
    await page.addScriptTag({ content: code })
    const button = page.locator('[data-tab-overview-button]')
    const strip = page.locator('.mew-tab-scroll-viewport')
    const buttonBox = (await button.boundingBox())!, stripBox = (await strip.boundingBox())!
    assert.ok(buttonBox.x + buttonBox.width <= stripBox.x + 0.5, 'the button sits left of the scrolling strip')
    assert.equal(await strip.locator('[data-tab-overview-button]').count(), 0, 'the button does not scroll with tabs')
    const count = button.locator('[data-tab-count]')
    assert.equal(await count.innerText(), '12', 'the button shows the number of tabs')
    const countBox = (await count.boundingBox())!
    assert.deepEqual([countBox.width, countBox.height], [18, 18], 'a two-digit count keeps the icon square')

    await button.click()
    const overview = page.locator('[data-tab-overview]')
    const cover = (await overview.boundingBox())!, pane = (await page.locator('#pane').boundingBox())!
    assert.deepEqual([cover.x, cover.y, cover.width, cover.height], [pane.x, pane.y, pane.width, pane.height], 'the overview covers the tab bar and body')
    assert.equal(await overview.evaluate(element => element.ownerDocument.defaultView!.getComputedStyle(element.parentElement!).opacity), '1', 'tab-bar dimming does not apply to the cover')
    const close = overview.getByRole('button', { name: '전체 탭 보기' })
    assert.ok(Math.abs((await close.boundingBox())!.x - buttonBox.x) < 1, 'the close toggle replaces the opening button in place')
    const rows = overview.locator('[data-tab-overview-item]')
    assert.equal(await rows.count(), 12)
    assert.deepEqual(await rows.locator('kbd').allTextContents(), Array.from({ length: 12 }, (_, i) => String(i + 1)))
    assert.equal(await overview.locator('[aria-current="true"]').getAttribute('data-tab-overview-item'), '2')
    assert.equal(await overview.evaluate(element => element.ownerDocument.activeElement?.closest('[data-tab-overview-item]')?.getAttribute('data-tab-overview-item')), '2', 'focus starts on the current tab')

    await page.keyboard.press('ArrowDown')
    await rows.nth(0).getByRole('button', { name: /드래그해서 순서 변경/ }).press('ArrowDown')
    assert.deepEqual(await page.evaluate('window.reorders'), [[0, 1]], 'the row handle reorders tabs from the keyboard')

    await page.keyboard.press('Escape')
    assert.equal(await overview.count(), 0)
    assert.equal(await button.evaluate(element => element.ownerDocument.activeElement === element), true, 'Esc returns focus to the button')

    await button.click()
    await page.keyboard.press('7')
    assert.equal(await overview.count(), 0, 'choosing a number closes the overview')
    await button.click()
    await overview.locator('[data-tab-overview-item="11"] [data-tab-overview-select]').click()
    assert.deepEqual(await page.evaluate('window.activations'), ['7', '11'])
    await button.click()
    await close.click()
    assert.equal(await overview.count(), 0, 'the toggle closes the overview')
    assert.deepEqual(errors, [])
    await page.close()
  }
})
