import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

test('inline prompts stay in the viewport and send only on explicit submission', { timeout: 60_000 }, async t => {
  const root = path.resolve(import.meta.dirname, '..')
  const source = `
import React from 'react'
import {createRoot} from 'react-dom/client'
import {CodePane} from '${root}/src/components/CodePane.tsx'
import {Editor} from '${root}/packages/editor/src/Editor.tsx'
import {I18nProvider} from '${root}/src/i18n.tsx'
import InlineAgent from '${root}/src/components/InlineAgent.tsx'
import {inlineAgentPrompt} from '${root}/src/utils/file-agent.ts'
const hot = location.search.includes('hot')
const api = {db:{},fetchTableLayout:async()=>[]}
window.sent = []
function Fixture(){
 const [value,onChange]=React.useState('Example'),[anchor,onInlineAgent]=React.useState(null)
 window.value=value
 const props={value,onChange,onInlineAgent,path:hot?'file.md':'file.ts',showMobileKeyBar:false,readOnly:false,serverLint:false}
 return <main style={{height:240,marginTop:hot?0:310}}>
   {hot?<Editor {...props} api={api}/>:<CodePane {...props}/>}
   {anchor&&<InlineAgent anchor={anchor} account="test" onClose={()=>onInlineAgent(null)}
     onSend={async(text,choice)=>window.sent.push({text:inlineAgentPrompt(props.path,{anchor,text,choice}),choice})}/>}
 </main>
}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>)`
  const candidates = [source]
  const bundle = await build({
    input: 'virtual:fixture.tsx', write: false, platform: 'browser', output: { format: 'esm', codeSplitting: false },
    onLog(level, log, handler) { if (log.code !== 'MODULE_LEVEL_DIRECTIVE') handler(level, log) },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    plugins: [{ name: 'inline-agent', resolveId(id) {
      if (id === 'virtual:fixture.tsx') return id
    }, async load(id) {
      if (id === 'virtual:fixture.tsx') return source
      if (id.endsWith('.tsx')) candidates.push(await fs.readFile(id, 'utf8'))
      if (id.endsWith('.css')) return { code: '', moduleType: 'js' }
      if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
    } }],
  })
  const chunk = bundle.output.find(item => item.type === 'chunk' && item.isEntry)!
  assert.ok(chunk.type === 'chunk')
  const compiler = await compile(await fs.readFile(path.join(root, 'src/index.css'), 'utf8'), { base: path.join(root, 'src'), onDependency() {} })
  const css = compiler.build([...new Set(candidates.join('\n').match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  for (const hot of [false, true]) await t.test(hot ? 'Hotview' : 'CodeMirror', async () => {
    const width = hot ? 360 : 860
    const page = await browser.newPage({ viewport: { width, height: 560 } })
    page.setDefaultTimeout(4500)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('http://inline.test/**', route => {
      const url = new URL(route.request().url())
      if (url.pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
      if (url.pathname === '/api/agent-runtimes') return route.fulfill({ json: { runtimes: ['codex','claude'].map(id => ({ id, installed: true, surface: 'acp' })) } })
      if (url.pathname.endsWith('/account')) return route.fulfill({ json: { account: { quota: [{ remainingPercent: url.pathname.includes('/claude/') ? 51 : 73, windowMinutes: 300, resetsAt: null }] } } })
      if (url.pathname.endsWith('/models')) return route.fulfill({ json: { models: ['medium','high'].map(level => ({ modelId: 'demo[' + level + ']', name: 'Demo' })) } })
      if (url.pathname.startsWith('/api/')) return route.fulfill({ json: [] })
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><style>' + css + '</style><div id="root"></div><script type="module" src="/app.js"></script>' })
    })
    await page.goto('http://inline.test/' + (hot ? '?hot' : ''))
    const editor = page.locator(hot ? '.ProseMirror' : '.cm-content')
    await editor.filter({ hasText: 'Example' }).click()
    await page.keyboard.press('Control+End')
    await page.keyboard.type('" ')
    assert.equal(await page.getByRole('dialog').count(), 0)
    await page.keyboard.press('Enter')
    await page.keyboard.type('" ')
    const input = page.getByRole('dialog').locator('textarea')
    await input.waitFor()
    await page.keyboard.press('Escape')
    await input.waitFor({ state: 'detached' })
    await page.keyboard.type('/ai ')
    await input.waitFor()
    assert.equal(await input.evaluate(el => el === el.ownerDocument.activeElement), true)
    assert.ok(!(await editor.innerText()).includes('/ai'))
    const panel = page.getByRole('dialog')
    await panel.locator('[data-composer-quota-pill][aria-valuenow="73"]').waitFor()
    assert.equal(await panel.locator('[data-quota-glyph]').getAttribute('aria-valuenow'), '73', 'the runtime icon and the battery agree')
    const fields = panel.getByRole('combobox')
    await fields.first().click()
    await page.getByRole('option', { name: 'Claude Agent' }).click()
    await panel.locator('[data-composer-quota-pill][aria-valuenow="51"]').waitFor()
    await panel.locator('[data-quota-glyph][aria-valuenow="51"]').waitFor()
    await fields.first().click()
    await page.getByRole('option', { name: 'Codex' }).click()
    await fields.nth(1).click()
    await page.getByRole('option', { name: 'Demo' }).click()
    const modelMetrics = await fields.nth(1).evaluate(el => {
      const style = el.ownerDocument.defaultView!.getComputedStyle(el)
      const range = el.ownerDocument.createRange()
      range.selectNodeContents(el.querySelector('span')!)
      return {
        width: el.getBoundingClientRect().width,
        contentWidth: range.getBoundingClientRect().width + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight),
      }
    })
    assert.ok(Math.abs(modelMetrics.width - modelMetrics.contentWidth) < 2, `inline model selector should hug its label (${modelMetrics.width} vs ${modelMetrics.contentWidth})`)
    await fields.nth(2).click()
    await page.getByRole('option', { name: 'high' }).click()
    await page.locator('[data-state="closed"]').waitFor({ state: 'detached' })
    const box = (await panel.boundingBox())!
    assert.ok(box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= 560)
    assert.ok(hot ? box.y > 0 : box.y + box.height < 350)
    await input.fill('Add tests')
    await input.press('Shift+Enter')
    assert.deepEqual(await page.evaluate('window.sent'), [])
    await input.press('Enter')
    await input.waitFor({ state: 'detached' })
    const sent = await page.evaluate<{text:string;choice:{runtime:string;modelId:string}}[]>('window.sent')
    assert.equal(sent.length, 1)
    assert.equal(sent[0].choice.runtime, 'codex')
    assert.equal(sent[0].choice.modelId, 'demo[high]')
    assert.match(sent[0].text, hot ? /precedingText.*Example/ : /"line":2,"column":1/)
    assert.deepEqual(errors, [])
    await page.close()
  })
})
