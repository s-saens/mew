import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import type { Locator, Page } from 'playwright-core'
import { SUBSCRIPTION_URLS } from '../shared/agent-access.ts'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')
async function assertPlacement(dialog: Locator, page: Page) {
  const rect = await dialog.boundingBox()
  const viewport = page.viewportSize()!
  assert.ok(rect)
  assert.ok(Math.abs(rect.x + rect.width / 2 - viewport.width / 2) <= 1, 'dialog is horizontally centered')
  if (viewport.width < 640) {
    assert.equal(rect.width, viewport.width, 'mobile sheet spans the viewport')
    assert.ok(Math.abs(rect.y + rect.height - viewport.height) <= 1, 'mobile sheet meets the bottom edge')
  } else {
    assert.ok(Math.abs(rect.y + rect.height / 2 - viewport.height / 2) <= 1, 'desktop panel centers its current content height')
  }
  assert.ok(rect.x >= 0 && rect.width <= viewport.width && rect.y >= 0 && rect.height <= viewport.height)
}

async function captureThemes(page: Page, tab: string, runtime = 'codex') {
  const directory = process.env.MEW_RUNTIME_SETTINGS_CAPTURES
  if (!directory) return
  await fs.mkdir(directory, { recursive: true })
  const html = page.locator('html')
  const wasDark = await html.evaluate(el => el.classList.contains('dark'))
  const device = page.viewportSize()!.width < 640 ? 'mobile' : 'desktop'
  for (const theme of ['light', 'dark']) {
    await html.evaluate((el, dark) => el.classList.toggle('dark', dark), theme === 'dark')
    await page.screenshot({ animations: 'disabled', path: path.join(directory, `${runtime}-${device}-${theme}-${tab}.png`) })
  }
  await html.evaluate((el, dark) => el.classList.toggle('dark', dark), wasDark)
}

test('runtime settings adapt to the viewport and preserve account, execution and removal actions', { timeout: 60_000 }, async t => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {I18nProvider} from '${root}/src/i18n.tsx';
import {RuntimeSettingsButton} from '${root}/src/components/RuntimeSettingsModal.tsx';
localStorage.setItem('mew:locale','ko');
window.addEventListener('mew:open-agent-runtime', event => { document.getElementById('root').dataset.loginRuntime = event.detail });
createRoot(document.getElementById('root')).render(<I18nProvider><RuntimeSettingsButton runtimeId="codex" label="Codex"/><RuntimeSettingsButton runtimeId="claude" label="Claude Agent"/></I18nProvider>);`
  const bundle = await build({ input: 'virtual:fixture.tsx', write: false, platform: 'browser', onLog(level, log, handler) { if (log.code !== 'MODULE_LEVEL_DIRECTIVE') handler(level, log) }, output: { format: 'iife', codeSplitting: false }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'fixture', resolveId(id) { if (id === 'virtual:fixture.tsx') return id; if (id.endsWith('.css')) return 'virtual:style' },
    async load(id) { if (id === 'virtual:fixture.tsx') return source; if (id === 'virtual:style') return ''; if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}` },
  }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const componentFiles = chunk.moduleIds.filter(id => id.endsWith('.tsx') &&
    (id.startsWith(path.join(root, 'src/')) || id.startsWith(path.join(root, 'packages/'))))
  const componentSources = await Promise.all(componentFiles.map(file => fs.readFile(file, 'utf8')))
  const compiler = await compile(await fs.readFile(path.join(root, 'src/index.css'), 'utf8'), { base: path.join(root, 'src'), onDependency() {} })
  const css = compiler.build(componentSources.join('\n').match(/[A-Za-z0-9_@!&>:/.[\]()%,-]+/g) ?? [])
  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  for (const width of [360, 1100]) {
    const page = await browser.newPage({ viewport: { width, height: 700 }, locale: 'ko-KR' })
    page.setDefaultTimeout(5000)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    let saved: unknown
    let connected = true, logoutRequests = 0
    let resetRequests = 0, uninstallRequests = 0, installed = true
    let removesFiles = false
    let removal: 'uninstalled' | 'disconnected' | undefined
    let polls = 0
    let releaseStatus!: () => void
    const initialStatus = new Promise<void>(resolve => { releaseStatus = resolve })
    await page.route('http://mew-settings.test/**', async route => {
      const req = route.request(), pathname = new URL(req.url()).pathname
      if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: chunk.code })
      if (pathname === '/api/agent-runtimes') await initialStatus
      if (pathname === '/api/agent-runtimes') return route.fulfill({ json: { runtimes: [
        { id: 'codex', label: 'Codex', surface: 'acp', installed, connectorInstalled: true, installing: false, installable: true, uninstallable: true, logoutable: true, cliInstalled: installed || !removesFiles, removal },
        { id: 'claude', label: 'Claude Agent', surface: 'acp', installed: true, connectorInstalled: true, installing: false, installable: true, uninstallable: true, logoutable: true },
      ] } })
      if (pathname === '/api/agent-runtimes/codex/removal') return route.fulfill({ json: { removesFiles, revision: 'confirmed' } })
      if (pathname === '/api/agent-runtimes/codex/install' && req.method() === 'DELETE') {
        assert.equal(new URL(req.url()).searchParams.get('revision'), 'confirmed')
        uninstallRequests++
        assert.equal(new URL(req.url()).searchParams.get('background'), '1')
        return route.fulfill({ status: 202, json: { attempt: 'remove-attempt', status: { id: 'codex', installing: true, removing: true }, output: '' } })
      }
      if (pathname === '/api/agent-runtimes/codex/install' && req.method() === 'GET') {
        assert.equal(new URL(req.url()).searchParams.get('attempt'), 'remove-attempt')
        if (++polls === 1) return route.fulfill({ json: { status: { id: 'codex', installing: true, removing: true }, output: '' } })
        installed = false
        removal = removesFiles ? 'uninstalled' : 'disconnected'
        return route.fulfill({ json: { status: { id: 'codex', installed, installing: false, removal }, output: '' } })
      }
      if (pathname === '/api/agent-runtimes/codex/settings') {
        if (req.method() === 'DELETE') { resetRequests++; return route.fulfill({ json: { ok: true } }) }
        if (req.method() === 'PUT') { saved = req.postDataJSON(); return route.fulfill({ json: { settings: {} } }) }
        return route.fulfill({ json: { settings: { cmd: '/adapter', extraArgs: ['--debug'], env: { OLD_KEY: '****cret', KEEP_KEY: '****1234' } } } })
      }
      if (pathname === '/api/agent-runtimes/codex/logout' && req.method() === 'POST') {
        logoutRequests++
        connected = false
        return route.fulfill({ json: { output: '' } })
      }
      if (pathname === '/api/agent-runtimes/claude/settings') return route.fulfill({ json: { settings: null } })
      if (pathname === '/api/agent-runtimes/claude/account') return route.fulfill({ json: { account: {
        runtime: 'claude', authentication: 'signed_out', account: null, subscription: 'unknown', plan: null,
        subscriptionUrl: SUBSCRIPTION_URLS.claude, issue: null, note: null, checkedAt: '2026-11-18T00:00:00Z',
      } } })
      if (pathname === '/api/agent-runtimes/codex/account') return route.fulfill({ json: { account: {
        runtime: 'codex', authentication: connected ? 'connected' : 'signed_out', account: connected ? 'dev@example.test' : null,
        subscription: connected ? 'paid' : 'unknown', plan: connected ? 'Plus' : null,
        subscriptionUrl: SUBSCRIPTION_URLS.codex, issue: null, note: null, checkedAt: '2026-11-18T00:00:00Z',
      } } })
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="ko" class="${width >= 640 ? 'dark' : ''}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style><body class="bg-surface-deep text-ink"><div id="root"></div><script src="/app.js"></script></body></html>` })
    })
    await page.goto('http://mew-settings.test/')
    const open = page.getByRole('button', { name: 'Codex 설정', exact: true })
    const dialog = page.getByRole('dialog', { name: 'Codex 설정', exact: true })
    const overview = dialog.getByRole('tab', { name: '개요', exact: true })
    const advanced = dialog.getByRole('tab', { name: '고급 실행 설정', exact: true })
    const management = dialog.getByRole('tab', { name: '관리', exact: true })
    const save = dialog.getByRole('button', { name: '저장', exact: true })
    const reset = dialog.getByRole('button', { name: '실행 설정 초기화' })
    const remove = dialog.getByRole('button', { name: '런타임 삭제' })
    const command = dialog.getByLabel('Codex 연결 프로그램 실행 파일', { exact: true })

    await open.click()
    await dialog.getByRole('tabpanel').getByRole('status').waitFor()
    assert.ok((await dialog.getByRole('tabpanel').boundingBox())!.height > 60)
    const frame = dialog.locator('.runtime-settings-size')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    assert.equal(await frame.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).transitionDuration), '0s')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    assert.equal(await frame.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).transitionProperty), 'height')
    releaseStatus()
    await dialog.getByText('dev@example.test').waitFor()
    await dialog.getByText('연결 프로그램', { exact: true }).waitFor()
    await dialog.getByText('Codex CLI', { exact: true }).waitFor()
    assert.equal(await overview.getAttribute('aria-selected'), 'true')
    assert.equal(await save.isVisible(), false)
    assert.equal(await remove.isVisible(), false)
    assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true)
    await assertPlacement(dialog, page)
    await captureThemes(page, 'overview')
    if (width === 1100) {
      for (const boundary of [639, 640, width]) {
        await page.setViewportSize({ width: boundary, height: 700 })
        await assertPlacement(dialog, page)
      }
    }

    await overview.focus()
    await page.keyboard.press('ArrowRight')
    await command.waitFor()
    await assertPlacement(dialog, page)
    assert.equal(await advanced.getAttribute('aria-selected'), 'true')
    await captureThemes(page, 'advanced')
    assert.equal(await save.isDisabled(), true)
    await command.fill('/different-adapter')
    assert.equal(await save.isEnabled(), true)
    await command.fill('/adapter')
    assert.equal(await save.isDisabled(), true)
    await command.fill('')
    await dialog.getByLabel('추가 인자').fill('')
    await dialog.getByRole('button', { name: '줄 삭제' }).first().click()
    assert.equal(await save.isEnabled(), true)
    await advanced.focus()
    await page.keyboard.press('End')
    await reset.waitFor()
    await assertPlacement(dialog, page)
    assert.equal(await management.getAttribute('aria-selected'), 'true')
    await captureThemes(page, 'management')
    assert.equal(await remove.isEnabled(), true)
    await remove.click()
    await page.getByText(/Mew에서 연결만 해제합니다/).waitFor()
    await page.getByRole('button', { name: '취소', exact: true }).click()
    assert.equal(uninstallRequests, 0)
    await reset.click()
    await page.getByText(/모델 기본값과 공급자 로그인은 유지됩니다/).waitFor()
    await page.getByRole('button', { name: '취소', exact: true }).click()
    assert.equal(resetRequests, 0)
    await management.focus()
    await page.keyboard.press('Home')
    assert.equal(await overview.getAttribute('aria-selected'), 'true')
    await advanced.click()
    assert.equal(await command.inputValue(), '')
    assert.equal(await dialog.getByLabel('추가 인자').inputValue(), '')
    assert.equal(await dialog.getByLabel('환경 변수 이름').count(), 1)
    assert.equal(await dialog.getByLabel('환경 변수 이름').inputValue(), 'KEEP_KEY')
    const addVariable = dialog.getByRole('button', { name: '추가', exact: true })
    for (let i = 0; i < 14; i++) await addVariable.click()
    const lastVariable = dialog.getByLabel('환경 변수 이름').last()
    const close = dialog.getByRole('button', { name: '닫기', exact: true })
    const closeBox = await close.boundingBox()
    const footer = await save.boundingBox()
    await lastVariable.scrollIntoViewIfNeeded()
    assert.equal(await lastVariable.evaluate(el => {
      for (let parent = el.parentElement; parent && parent !== el.closest('[role="dialog"]'); parent = parent.parentElement) {
        if (parent.scrollTop > 0) return true
      }
      return false
    }), true, 'long execution settings scroll inside the dialog')
    assert.deepEqual(await close.boundingBox(), closeBox, 'scrolling editable rows keeps Close reachable')
    assert.deepEqual(await save.boundingBox(), footer, 'scrolling editable rows keeps Save reachable')
    assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true)
    await assertPlacement(dialog, page)
    const saveBox = await save.boundingBox()
    assert.ok(saveBox && saveBox.x >= 0 && saveBox.x + saveBox.width <= width && saveBox.y >= 0 && saveBox.y + saveBox.height <= 700)
    await save.click()
    await dialog.waitFor({ state: 'hidden' })
    assert.deepEqual(saved, { cmd: null, extraArgs: [], removeEnv: ['OLD_KEY'] })

    await open.click()
    await management.click()
    await reset.click()
    await page.getByRole('button', { name: '초기화', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(resetRequests, 1)
    await open.click()
    const logout = dialog.getByRole('button', { name: '로그아웃', exact: true })
    const login = dialog.getByRole('button', { name: '로그인', exact: true })
    const confirmation = page.getByRole('dialog', { name: /로그아웃할까요/ })
    await logout.click()
    await confirmation.getByRole('button', { name: '취소', exact: true }).click()
    assert.equal(logoutRequests, 0)
    await logout.click()
    await confirmation.getByRole('button', { name: '로그아웃', exact: true }).click()
    await login.waitFor()
    assert.equal(logoutRequests, 1)
    assert.equal(await logout.isVisible(), false)
    await assertPlacement(dialog, page)
    await login.click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await page.locator('#root').getAttribute('data-login-runtime'), 'codex')
    removesFiles = width > 400
    await open.click()
    await management.click()
    await remove.click()
    await page.getByText(removesFiles ? /호스트에서 확인된 설치 파일을 삭제합니다/ : /Mew에서 연결만 해제합니다/).waitFor()
    await page.getByRole('button', { name: '삭제', exact: true }).click()
    await dialog.getByRole('status').filter({ hasText: '삭제 중…' }).waitFor()
    await dialog.getByRole('status').filter({ hasText: 'Mew에서 제거됨' }).waitFor()
    await dialog.getByText(removesFiles ? '확인된 설치 파일을 삭제했습니다.' : '실행 파일을 보존하고 Mew에서 연결을 해제했습니다.').waitFor()
    assert.equal(await remove.isDisabled(), true)
    assert.equal(uninstallRequests, 1)
    await overview.click()
    const overviewPanel = dialog.getByRole('tabpanel', { name: '개요' })
    await overviewPanel.getByText('연결 프로그램', { exact: true }).locator('..').getByText('설치됨', { exact: true }).waitFor()
    await overviewPanel.getByText('Codex CLI', { exact: true }).locator('..').getByText(removesFiles ? '설치되지 않음' : '설치됨', { exact: true }).waitFor()
    await dialog.getByRole('button', { name: '설치', exact: true }).waitFor()
    assert.equal(await dialog.getByRole('button', { name: '로그인', exact: true }).isVisible(), false)
    await dialog.getByRole('button', { name: '닫기', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await open.evaluate(el => el === el.ownerDocument.activeElement), true)
    if (width < 640) {
      await page.getByRole('button', { name: 'Claude Agent 설정', exact: true }).click()
      const claude = page.getByRole('dialog', { name: 'Claude Agent 설정', exact: true })
      const claudeLogin = claude.getByRole('button', { name: '로그인', exact: true })
      await claudeLogin.waitFor()
      await claude.getByText('Claude CLI', { exact: true }).locator('..').getByText('별도 설치 불필요', { exact: true }).waitFor()
      await assertPlacement(claude, page)
      await captureThemes(page, 'overview', 'claude')
      await claudeLogin.click()
      await claude.waitFor({ state: 'hidden' })
      assert.equal(await page.locator('#root').getAttribute('data-login-runtime'), 'claude')
    }
    assert.deepEqual(errors, [])
    await page.close()
  }
})
