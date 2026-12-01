import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import http from 'node:http'
import express from 'express'
import { build } from 'rolldown'
import { chromium } from 'playwright-core'
import { domBrowserExecutable } from './browser-dom-executable.ts'
import { connectTestBrowser } from './test-browser.ts'
import type { RuntimeAccount } from '../shared/agent-access.ts'

async function accountBundle() {
  const bundle = await build({
    input: 'virtual:account', output: { format: 'esm' }, platform: 'browser', write: false, logLevel: 'silent',
    transform: { define: { 'process.env.NODE_ENV': JSON.stringify('test') }, jsx: 'react-jsx' },
    plugins: [{ name: 'account-fixture', resolveId(id) { if (id === 'virtual:account') return id; if (id.endsWith('.css')) return 'virtual:style' }, load(id) {
      if (id === 'virtual:style') return ''
      if (id === 'virtual:account') return `import React from ${JSON.stringify(import.meta.resolve('react'))};
import {createRoot} from ${JSON.stringify(import.meta.resolve('react-dom/client'))};
import {I18nProvider} from ${JSON.stringify(new URL('../src/i18n.tsx', import.meta.url).pathname)};
import {AgentAccountCard} from ${JSON.stringify(new URL('../src/components/AgentAccountCard.tsx', import.meta.url).pathname)};
import {DialogFrame} from ${JSON.stringify(new URL('../packages/ui/src/dialog-frame.tsx', import.meta.url).pathname)};
const settingsActions = location.search === '?settings' ? {
  onLogin: () => document.body.dataset.action = 'login',
  onLogout: () => document.body.dataset.action = 'logout',
  disabled: false,
} : undefined;
const card = React.createElement(AgentAccountCard,{runtime:'kimi',settingsActions});
const settings = settingsActions && React.createElement(DialogFrame,{labelledBy:'title',onClose:()=>{}},
  React.createElement('h2',{id:'title'},'Settings'),card);
createRoot(document.getElementById('root')).render(React.createElement(I18nProvider,null,settings || card));`
    } }],
  })
  const code = bundle.output.find((item) => item.type === 'chunk')!
  return code.code
}

test('account UI opens billing in a new tab and refreshes without sending a prompt', { skip: !domBrowserExecutable(), timeout: 45_000 }, async (t) => {
  const app = express()
  app.use(express.json())
  const requests: string[] = []
  let origin = '', reads = 0
  app.get('/api/agent-runtimes/kimi/account', (_req, res) => {
    reads++
    res.json({ account: { runtime: 'kimi', account: 'long-account-name-for-mobile-layout@example.test', plan: reads > 1 ? 'pro' : 'free', authentication: 'connected', subscription: reads > 1 ? 'paid' : 'free', issue: reads > 1 ? null : 'quota_exhausted', subscriptionUrl: `${origin}/billing`, checkedAt: new Date().toISOString(), note: null } })
  })
  app.get('/billing', (_req, res) => res.type('html').send('<html><body><h1>Subscription fixture</h1><button onclick="document.querySelector(\'h1\').textContent=\'Plan selected\'">Choose plan</button></body></html>'))
  const code = await accountBundle()
  app.get('/app.js', (_req, res) => res.type('js').send(code))
  // Use the existing app stylesheet for the optional local visual inspection.
  let css = ''
  const assets = new URL('../dist/assets/', import.meta.url)
  try { const file = (await fs.readdir(assets)).find((name) => name.endsWith('.css')); if (file) css = await fs.readFile(new URL(file, assets), 'utf8') } catch { /* behavioral test needs no production build */ }
  app.get('/style.css', (_req, res) => res.type('css').send(css))
  app.get('/', (_req, res) => res.type('html').send('<!doctype html><html lang="ko"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>'))
  const server = http.createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  const browser = await chromium.launch({ executablePath: domBrowserExecutable(), chromiumSandbox: true })
  t.after(async () => {
    await browser.close()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (req) => { if (req.method() === 'POST') requests.push(req.url()) })
  await page.addInitScript(() => localStorage.setItem('mew:locale', 'ko'))
  await page.goto(origin)
  await page.getByText('long-account-name-for-mobile-layout@example.test', { exact: true }).waitFor()
  assert.equal(await page.getByText('사용량 한도를 모두 사용했습니다', { exact: true }).isVisible(), true)
  assert.equal(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), true)
  if (process.env.MEW_ACCOUNT_UI_SCREENSHOTS === '1') {
    await page.screenshot({ path: path.join(os.tmpdir(), 'mew-account-mobile.png') })
    await page.setViewportSize({ width: 1100, height: 800 })
    await page.screenshot({ path: path.join(os.tmpdir(), 'mew-account-desktop.png') })
    await page.setViewportSize({ width: 390, height: 844 })
  }
  const [billing] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('link', { name: '구독하기', exact: true }).click(),
  ])
  await billing.getByRole('heading', { name: 'Subscription fixture' }).waitFor()
  assert.equal(billing.url(), `${origin}/billing`)
  assert.equal(await billing.locator('body').evaluate(el => el.ownerDocument.defaultView?.opener === null), true)
  await billing.close()
  await page.getByRole('button', { name: '다시 확인' }).click()
  await page.getByText('플랜: pro · 구독 중', { exact: true }).waitFor({ state: 'attached' })
  assert.equal(reads, 2)
  assert.deepEqual(requests, [])
  assert.deepEqual(errors, [])
})

test('settings account actions follow the provider sign-in state', { timeout: 45_000 }, async t => {
  const code = await accountBundle()
  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 360, height: 640 } })
  let authentication: RuntimeAccount['authentication'] = 'signed_out'
  await page.route('http://mew-account.test/**', route => {
    const pathname = new URL(route.request().url()).pathname
    if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: code })
    if (pathname.endsWith('/account')) return route.fulfill({ json: { account: {
      runtime: 'kimi', authentication, account: null, plan: null, subscription: 'unknown',
      issue: null, subscriptionUrl: authentication === 'api_key' ? null : 'https://example.test/billing', note: null, checkedAt: new Date().toISOString(),
    } satisfies RuntimeAccount } })
    return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><div id="root"></div><script type="module" src="/app.js"></script>' })
  })
  await page.addInitScript(() => localStorage.setItem('mew:locale', 'ko'))
  await page.goto('http://mew-account.test/?settings')
  const login = page.getByRole('button', { name: '로그인', exact: true })
  const logout = page.getByRole('button', { name: '로그아웃', exact: true })
  const refresh = page.getByRole('button', { name: '다시 확인' })
  await page.getByText('로그인 필요', { exact: true }).waitFor()
  assert.equal(await logout.count(), 0)
  await login.click()
  assert.equal(await page.locator('body').getAttribute('data-action'), 'login')

  authentication = 'api_key'
  await refresh.click()
  await page.getByText('API 키 연결', { exact: true }).waitFor()
  assert.equal(await page.getByText('API 사용 요금 별도').isVisible(), true)
  assert.equal(await page.getByText('플랜', { exact: true }).count(), 0)
  assert.equal(await login.count(), 0)
  await logout.click()
  assert.equal(await page.locator('body').getAttribute('data-action'), 'logout')

  authentication = 'unknown'
  await refresh.click()
  await page.getByText('확인할 수 없음', { exact: true }).first().waitFor()
  assert.equal(await login.isVisible(), true)
  assert.equal(await logout.isVisible(), true)
  const billing = page.getByRole('link', { name: '구독 페이지' })
  assert.equal(await billing.getAttribute('href'), 'https://example.test/billing')
  assert.equal(await billing.getAttribute('target'), '_blank')
  assert.equal(await page.getByRole('dialog', { name: 'Settings' }).isVisible(), true)
})
