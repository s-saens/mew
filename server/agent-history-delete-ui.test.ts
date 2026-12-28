import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('history rows support right-click and mobile long-press delete menu with confirmation', { timeout: 60_000 }, async () => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentEmptyHistory} from '${root}/src/components/agent-history-list.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');
window.picked=[];
function Harness(){
  return <AgentEmptyHistory cwd="/workspace" active takenIds={['taken-id']} refreshClaims={async()=>{}} onPick={s=>window.picked.push(s.sessionId)} />;
}
createRoot(document.getElementById('root')).render(
  <I18nProvider>
    <div style={{height:'100vh',display:'flex',padding:'16px'}}><Harness /></div>
  </I18nProvider>
);`
  const bundle = await build({
    input: 'virtual:history-delete.tsx',
    write: false,
    platform: 'browser',
    output: { format: 'iife' },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    onwarn() {},
    plugins: [{
      name: 'history-delete-fixture',
      async resolveId(id, importer) {
        if (id === 'virtual:history-delete.tsx') return id
        if (id.endsWith('.css')) return 'virtual:style'
        if (id.endsWith('?raw')) {
          const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true })
          if (resolved) return `${resolved.id}?raw`
        }
      },
      async load(id) {
        if (id === 'virtual:history-delete.tsx') return source
        if (id === 'virtual:style') return ''
        if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
      },
    }],
  })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const content = (await Promise.all([
    'src/components/agent-history-list.tsx',
    'packages/ui/src/action-menu.tsx',
  ].map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
    + await fs.readFile(`${root}/packages/ui/src/loading-indicator.css`, 'utf8')
  const browser = await connectTestBrowser()
  try {
    // 1. Desktop right-click -> Delete -> Confirm
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } })
    page.setDefaultTimeout(6000)
    const deleted: string[] = []
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('http://mew-history-delete.test/**', async route => {
      const request = route.request(), url = new URL(request.url()), pathname = url.pathname
      if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
      if (pathname === '/api/agent/history/search') {
        return route.fulfill({
          json: {
            sessions: [
              { sessionId: 'first-id', runtime: 'codex', title: 'First task', snippet: 'Delete me' },
              { sessionId: 'second-id', runtime: 'claude', title: 'Second task', snippet: 'Keep me' },
              { sessionId: 'taken-id', runtime: 'codex', title: 'Open task', snippet: 'Disabled' },
            ],
          },
        })
      }
      if (pathname.startsWith('/api/agent/history/') && request.method() === 'DELETE') {
        deleted.push(`${url.searchParams.get('runtime')}:${pathname.slice('/api/agent/history/'.length)}`)
        return route.fulfill({ json: { ok: true } })
      }
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html class="dark" lang="ko"><meta charset="utf-8"><style>${css}html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/app.js"></script></html>`,
      })
    })
    await page.addInitScript(`(() => {
      const copied = [];
      window.copied = copied;
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async (text) => { copied.push(text); } },
      });
    })()`)
    await page.goto('http://mew-history-delete.test/')
    const first = page.getByRole('button', { name: /First task/ })
    await first.waitFor()
    await first.click({ button: 'right' })
    const copyMenu = page.getByRole('menu')
    await copyMenu.waitFor()
    await copyMenu.getByRole('menuitem', { name: '세션ID 복사' }).click()
    assert.deepEqual(await page.evaluate('window.copied'), ['first-id'])
    assert.deepEqual(await page.evaluate('window.picked'), [])
    await first.click({ button: 'right' })
    const menu = page.getByRole('menu')
    await menu.waitFor()
    await menu.getByRole('menuitem', { name: '삭제' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    await dialog.getByRole('button', { name: '삭제' }).click()
    await first.waitFor({ state: 'detached' })
    assert.deepEqual(deleted, ['codex:first-id'])
    assert.deepEqual(await page.evaluate('window.picked'), [])
    await page.getByRole('button', { name: /Second task/ }).waitFor()
    assert.deepEqual(errors, [])
    await page.close()

    // 2. Mobile touch long-press opens menu without triggering click/resume
    const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
    mobile.setDefaultTimeout(6000)
    const mobileErrors: string[] = []
    mobile.on('pageerror', error => mobileErrors.push(error.message))
    await mobile.route('http://mew-history-delete-mobile.test/**', async route => {
      const request = route.request(), pathname = new URL(request.url()).pathname
      if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
      if (pathname === '/api/agent/history/search') {
        return route.fulfill({
          json: {
            sessions: [
              { sessionId: 'touch-id', runtime: 'codex', title: 'Touch task', snippet: 'Long press me' },
            ],
          },
        })
      }
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html class="dark" lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/app.js"></script></html>`,
      })
    })
    await mobile.goto('http://mew-history-delete-mobile.test/')
    const row = mobile.getByRole('button', { name: /Touch task/ })
    await row.waitFor()
    await row.dispatchEvent('pointerdown', { pointerType: 'touch', clientX: 120, clientY: 160, isPrimary: true })
    await mobile.waitForTimeout(550)
    await row.dispatchEvent('pointerup', { pointerType: 'touch', clientX: 120, clientY: 160, isPrimary: true })
    await row.dispatchEvent('click')
    const mobileMenu = mobile.getByRole('menu')
    await mobileMenu.waitFor()
    assert.equal(await mobileMenu.getByRole('menuitem', { name: '세션ID 복사' }).count(), 1)
    assert.equal(await mobileMenu.getByRole('menuitem', { name: '삭제' }).count(), 1)
    assert.deepEqual(await mobile.evaluate('window.picked'), [])
    assert.deepEqual(mobileErrors, [])
    await mobile.close()
  } finally {
    await browser.close()
  }
})
