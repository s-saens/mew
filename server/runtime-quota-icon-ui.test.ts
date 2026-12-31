import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('composer and dropdown runtime icons show the quota of one shared model without reading it themselves', { timeout: 40_000 }, async () => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {I18nProvider} from '${root}/src/i18n.tsx';
import {AgentQuotaBattery} from '${root}/src/components/AgentQuotaBattery.tsx';
import {ComposerRuntimeButton} from '${root}/src/components/agent-composer-choice.tsx';
function Composer({name}){const [runtime,setRuntime]=React.useState('codex');
 return <div data-composer={name} className="flex items-center gap-1 p-3"><ComposerRuntimeButton runtime={runtime} account="test" model="Gemini 4 Neon" onSelect={setRuntime}/><AgentQuotaBattery runtime={runtime} account="test" enabled model="Gemini 4 Neon"/></div>}
createRoot(document.getElementById('root')).render(<I18nProvider><div style={{paddingTop:300}}><Composer name="a"/><Composer name="b"/></div></I18nProvider>);`
  const bundle = await build({ input: 'virtual:icon.tsx', write: false, platform: 'browser', output: { format: 'iife' }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'fixture',
    async resolveId(id, importer) {
      if (id === 'virtual:icon.tsx') return id
      if (id.endsWith('.css')) return 'virtual:style'
      if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
    },
    async load(id) {
      if (id === 'virtual:icon.tsx') return source
      if (id === 'virtual:style') return ''
      if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
    },
  }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const files = ['AgentQuotaBattery', 'agent-composer-choice', 'agent-header-select', 'agentRuntimeIcons', 'runtime-quota-icon']
  const content = (await Promise.all(files.map(file => fs.readFile(`${root}/src/components/${file}.tsx`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!&*:/.[\]()%,+-]+/g))])
  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 700 } })
      page.setDefaultTimeout(4000)
      const errors: string[] = []
      const reads: string[] = []
      const remaining: Record<string, number> = { codex: 36, kimi: 96 }
      let malformed = false
      page.on('pageerror', error => errors.push(error.message))
      await page.addInitScript(() => localStorage.setItem('mew:locale', 'ko'))
      await page.route('http://mew-icon.test/**', route => {
        const pathname = new URL(route.request().url()).pathname
        if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (pathname === '/api/agent-runtimes') return route.fulfill({ json: { runtimes: ['codex', 'claude', 'kimi', 'antigravity', 'opencode'].map(id => ({ id, installed: true, surface: 'acp' })) } })
        if (pathname.endsWith('/account')) {
          const runtime = pathname.split('/')[3]
          reads.push(runtime)
          if (malformed) return route.fulfill({ json: {} })
          const quota = runtime === 'claude' ? [] : runtime === 'antigravity'
            ? [{ remainingPercent: 20, windowMinutes: 300, resetsAt: null, name: 'Gemini Models', models: ['Gemini 4 Neon'] }]
            : [{ remainingPercent: remaining[runtime], windowMinutes: 300, resetsAt: null }]
          return route.fulfill({ json: { account: { runtime, authentication: runtime === 'claude' ? 'api_key' : 'connected', subscription: 'paid', quota } } })
        }
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="${width === 390 ? 'dark' : ''}"><meta charset="utf-8"><style>${css}</style><div id="root"></div><script src="/app.js"></script></html>` })
      })
      await page.clock.install()
      await page.goto('http://mew-icon.test/')
      const composer = (name: string) => page.locator(`[data-composer="${name}"]`)
      const icon = (name: string) => composer(name).locator('.composer-runtime-select [data-quota-glyph]')
      const fill = (gauge: ReturnType<typeof icon>) => gauge.evaluate(item => [item.getAttribute('aria-valuenow'), item.lastElementChild!.getAttribute('style'), item.getBoundingClientRect().width])
      const gauge = (value: number) => [String(value), `clip-path: inset(${100 - value}% 0px 0px);`, 14]
      for (const name of ['a', 'b']) await composer(name).getByRole('meter', { name: 'Codex · 구독 한도 5시간 · 36% 남음' }).waitFor()
      assert.deepEqual(await fill(icon('a')), gauge(36))
      assert.deepEqual(await fill(icon('b')), gauge(36))
      assert.deepEqual(reads, ['codex'], 'four views share one read')

      const open = (name: string) => composer(name).getByRole('combobox').click()
      const option = (name: string) => page.getByRole('option', { name, exact: true })
      await open('a')
      await option('Kimi Code').locator('[aria-valuenow="96"]').waitFor()
      assert.deepEqual(await fill(option('Codex').locator('[data-quota-glyph]')), gauge(36), 'the dropdown repeats the composer icon')
      assert.deepEqual(await fill(option('Kimi Code').locator('[data-quota-glyph]')), gauge(96))
      await option('Claude Agent').locator('[data-quota-glyph]').waitFor({ state: 'detached' })
      assert.ok(await option('Claude Agent').locator('svg').count() > 0, 'an API key connection keeps its plain icon')
      assert.equal(await option('OpenCode').locator('[data-quota-glyph]').count(), 0, 'a runtime without quota keeps its plain icon')
      assert.equal(await option('Antigravity').locator('[aria-valuenow]').count(), 0)
      assert.deepEqual([...reads].sort(), ['claude', 'codex', 'kimi'], 'opening reads only what is missing, and never agy before opt-in')
      if (process.env.MEW_TEST_SHOT) await page.screenshot({ path: `${process.env.MEW_TEST_SHOT}-icon-${width}.png` })

      // One view's choice reaches every other view through the model.
      await option('Antigravity').click()
      await open('b')
      await option('Antigravity').waitFor()
      await page.keyboard.press('Escape')
      await composer('a').getByRole('button', { name: '구독 잔여량 조회 켜기' }).click()
      await icon('a').and(page.locator('[aria-valuenow="20"]')).waitFor()
      assert.equal(reads.length, 4, 'reopening and opting in add only the new runtime')

      // One refresher updates every view of a runtime at once.
      await open('a')
      await option('Codex').click()
      remaining.codex = 8
      await page.clock.runFor(4 * 60_000)
      assert.equal(reads.length, 4, 'fresh results are not read again')
      await page.clock.runFor(2 * 60_000)
      for (const name of ['a', 'b']) await icon(name).and(page.locator('[aria-valuenow="8"]')).waitFor()
      assert.deepEqual(reads.slice(4), ['codex'], 'an expired result is read once for all views, and unwatched runtimes are left alone')

      // A bad response shows no quota, and the next refresh recovers.
      malformed = true
      await page.clock.runFor(6 * 60_000)
      for (const name of ['a', 'b']) await icon(name).and(page.locator(':not([aria-valuenow])')).waitFor()
      malformed = false
      await page.clock.runFor(6 * 60_000)
      for (const name of ['a', 'b']) await icon(name).and(page.locator('[aria-valuenow="8"]')).waitFor()
      assert.deepEqual(reads.slice(4), ['codex', 'codex', 'codex'])
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await browser.close() }
})
