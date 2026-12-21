import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')
for (const targetRuntime of ['codex', 'antigravity']) test(`Agent choice separates ${targetRuntime} model/effort and reports ACP effort on desktop/mobile`, { timeout: 60_000 }, async () => {
  const exactId = (model: string, effort: string) => targetRuntime === 'codex' ? `${model}[${effort}]` : `${model}-opaque-${effort}`
  const baseId = (model: string) => targetRuntime === 'codex' ? model : model[0].toUpperCase() + model.slice(1)
  const optionName = (model: string) => targetRuntime === 'codex' ? `${baseId(model)[0].toUpperCase() + baseId(model).slice(1)} · ${model}` : baseId(model)
  const source = `
import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {I18nProvider} from '${root}/src/i18n.tsx';
import {AgentChoiceFields} from '${root}/src/components/AgentChoiceFields.tsx';
localStorage.setItem('mew:locale','ko');
Object.defineProperty(crypto,'randomUUID',{value:undefined});
function Fixture(){const [value,setValue]=React.useState(null);window.choice=value;return <AgentChoiceFields label="도우미" value={value} onChange={setValue}/>}
createRoot(document.getElementById('root')).render(<I18nProvider><div style={{height:'100dvh'}}><Fixture/></div></I18nProvider>);`
  const bundle = await build({ input: 'virtual:git-ai.tsx', write: false, platform: 'browser', output: { format: 'iife', codeSplitting: false }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'fixture', resolveId(id) { if (id === 'virtual:git-ai.tsx') return id; if (id.endsWith('.css')) return 'virtual:style' },
    async load(id) { if (id === 'virtual:git-ai.tsx') return source; if (id === 'virtual:style') return ''; if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}` },
  }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const files = ['src/components/GitWorkbench.tsx', 'src/components/git-ai-commit-dialog.tsx', 'src/components/AgentChoiceFields.tsx', 'packages/ui/src/dialog-frame.tsx', 'packages/ui/src/select-field.tsx']
  const content = (await Promise.all(files.map(file => fs.readFile(path.join(root, file), 'utf8')))).join('\n')
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 844 } })
      page.setDefaultTimeout(6500)
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.route('http://localhost:48977/**', route => {
        const p = new URL(route.request().url()).pathname
        if (p === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (p.endsWith('/models')) return route.fulfill({ json: p.includes(`/${targetRuntime}/`) ? { models: [
          { modelId: exactId('astra', 'low'), name: 'Astra (low)' }, { modelId: exactId('astra', 'high'), name: 'Astra (high)' },
          { modelId: exactId('other', 'medium'), name: 'Other (medium)' },
        ] } : { models: [{ modelId: 'claude', name: 'Claude' }], thinking: { configId: 'effort', options: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] } } })
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="${width === 390 ? '' : 'dark'}" lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script src="/app.js"></script></html>` })
      })
      await page.goto('http://localhost:48977/')
      assert.deepEqual(errors, [])
      const choice = () => page.evaluate('window.choice') as Promise<{ runtime: string; modelId: string; thinkingId?: string; thinkingConfigId?: string }>
      const runtime = page.getByRole('combobox', { name: '도우미 에이전트', exact: true })
      const model = page.getByRole('combobox', { name: '도우미 모델 (선택)', exact: true })
      const effort = page.getByRole('combobox', { name: '도우미 노력도 (선택)', exact: true })
      await runtime.click(); await page.getByRole('option', { name: targetRuntime === 'codex' ? 'Codex' : 'Antigravity', exact: true }).click()
      await model.fill('astra')
      await page.getByRole('option', { name: optionName('astra'), exact: true }).click()
      assert.equal(await model.inputValue(), baseId('astra'))
      await effort.click()
      assert.deepEqual(await page.getByRole('option').allTextContents(), ['low', 'high'])
      await page.getByRole('option', { name: 'high', exact: true }).click()
      await model.fill('other'); await page.getByRole('option', { name: optionName('other'), exact: true }).click()
      assert.match(await effort.textContent() ?? '', /medium/)
      await model.fill('astra'); await page.getByRole('option', { name: optionName('astra'), exact: true }).click()
      await effort.click(); await page.getByRole('option', { name: 'high', exact: true }).click()
      assert.deepEqual(await choice(), { runtime: targetRuntime, modelId: exactId('astra', 'high') })
      await runtime.click(); await page.getByRole('option', { name: 'Claude Agent', exact: true }).click()
      assert.equal(await model.inputValue(), '')
      await effort.click(); await page.getByRole('option', { name: 'High', exact: true }).click()
      assert.deepEqual(await choice(), { runtime: 'claude', modelId: '', thinkingId: 'high', thinkingConfigId: 'effort' })
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await browser.close() }
})

test('Agent choice uses native thought_level options for Antigravity models without effort suffixes', { timeout: 60_000 }, async () => {
  const source = `
import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {I18nProvider} from '${root}/src/i18n.tsx';
import {AgentChoiceFields} from '${root}/src/components/AgentChoiceFields.tsx';
localStorage.setItem('mew:locale','ko');
Object.defineProperty(crypto,'randomUUID',{value:undefined});
function Fixture(){const [value,setValue]=React.useState(null);window.choice=value;return <AgentChoiceFields label="도우미" value={value} onChange={setValue}/>}
createRoot(document.getElementById('root')).render(<I18nProvider><div style={{height:'100dvh'}}><Fixture/></div></I18nProvider>);`
  const bundle = await build({ input: 'virtual:agy-choice.tsx', write: false, platform: 'browser', output: { format: 'iife', codeSplitting: false }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'fixture', resolveId(id) { if (id === 'virtual:agy-choice.tsx') return id; if (id.endsWith('.css')) return 'virtual:style' },
    async load(id) { if (id === 'virtual:agy-choice.tsx') return source; if (id === 'virtual:style') return ''; if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}` },
  }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const files = ['src/components/AgentChoiceFields.tsx', 'packages/ui/src/select-field.tsx']
  const content = (await Promise.all(files.map(file => fs.readFile(path.join(root, file), 'utf8')))).join('\n')
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 844 } })
    page.setDefaultTimeout(6500)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('http://localhost:48978/**', route => {
      const p = new URL(route.request().url()).pathname
      if (p === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
      if (p.endsWith('/models')) return route.fulfill({ json: {
        models: [
          { modelId: 'gemini-helium', name: 'Gemini Helium' },
          { modelId: 'gemini-4-neon', name: 'Gemini Neon' },
        ],
        thinking: {
          configId: 'thought_level',
          options: [
            { id: 'low', name: 'Low' },
            { id: 'medium', name: 'Medium' },
            { id: 'high', name: 'High' },
            { id: 'xhigh', name: 'Extra' },
          ],
        },
      } })
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="dark" lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script src="/app.js"></script></html>` })
    })
    await page.goto('http://localhost:48978/')
    const runtime = page.getByRole('combobox', { name: '도우미 에이전트', exact: true })
    const model = page.getByRole('combobox', { name: '도우미 모델 (선택)', exact: true })
    const effort = page.getByRole('combobox', { name: '도우미 노력도 (선택)', exact: true })
    await runtime.click()
    await page.getByRole('option', { name: 'Antigravity', exact: true }).click()
    await model.fill('Gemini Helium')
    await page.getByRole('option', { name: 'Gemini Helium · gemini-helium', exact: true }).click()
    await effort.click()
    assert.deepEqual(await page.getByRole('option').allTextContents(), ['런타임 기본 노력도', 'Low', 'Medium', 'High', 'Extra'])
    await page.getByRole('option', { name: 'Extra', exact: true }).click()
    assert.deepEqual(await page.evaluate('window.choice'), {
      runtime: 'antigravity',
      modelId: 'gemini-helium',
      thinkingId: 'xhigh',
      thinkingConfigId: 'thought_level',
    })
    assert.deepEqual(errors, [])
    await page.close()
  } finally { await browser.close() }
})
