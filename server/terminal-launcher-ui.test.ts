import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs/promises'
import { build } from 'rolldown'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

async function launch(hc: { installed: boolean; installable?: boolean; installs?: boolean }) {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {TerminalLauncher} from '${root}/src/components/TerminalLauncher.tsx';
import {WorkspaceApiProvider} from '${root}/src/api/workspace-api-context.tsx';
localStorage.setItem('mew:locale','ko');window.selected=[];window.installCalls=0;
const hc=${JSON.stringify(hc)};
const list=()=>[{id:'hc',label:'herdr-core (hc)',installed:hc.installed,installable:hc.installable},{id:'shell',label:'Shell',installed:true}];
createRoot(document.getElementById('root')).render(<WorkspaceApiProvider client={{fetch:async(url,init)=>{
  if(String(url)==='/api/terminal-backends/hc/install'&&init?.method==='POST'){window.installCalls++;hc.installed=!!hc.installs;hc.installable=undefined}
  return new Response(JSON.stringify({backends:list()}),{status:200,headers:{'Content-Type':'application/json'}});
}}}><TerminalLauncher onSelect={id=>window.selected.push(id)}/></WorkspaceApiProvider>);`
  const bundle = await build({ input: 'virtual:launcher.tsx', write: false, platform: 'browser', output: { format: 'iife', codeSplitting: false }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{ name: 'fixture', async resolveId(id, importer) { if (id === 'virtual:launcher.tsx') return id; if (id.endsWith('.css')) return 'virtual:style'; if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` } }, async load(id) { if (id === 'virtual:launcher.tsx') return source; if (id === 'virtual:style') return ''; if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}` } }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const browser = await connectTestBrowser()
  try {
    const page = await browser.newPage()
    await page.route('http://mew-launcher.test/**', route => route.fulfill({ contentType: 'text/html', body: `<html><head><meta charset="utf-8"></head><body><div id="root"></div><script>${chunk.code}</script></body></html>` }))
    page.setDefaultTimeout(3000)
    await page.goto('http://mew-launcher.test/')
    await page.waitForFunction('window.selected.length === 1')
    return await page.evaluate('({ selected: window.selected, installs: window.installCalls })')
  } finally { await browser.close() }
}

test('terminal launcher opens installed hc without a picker', { timeout: 30_000 }, async () => {
  assert.deepEqual(await launch({ installed: true }), { selected: ['hc'], installs: 0 })
})

test('terminal launcher installs hc before opening it', { timeout: 30_000 }, async () => {
  assert.deepEqual(await launch({ installed: false, installable: true, installs: true }), { selected: ['hc'], installs: 1 })
})

test('terminal launcher falls back to the system shell when hc is unavailable', { timeout: 30_000 }, async () => {
  assert.deepEqual(await launch({ installed: false }), { selected: ['shell'], installs: 0 })
})
