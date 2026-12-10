import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

test('root command menus pin reads, execution, editing and ordering while only the active row owns shortcuts', { timeout: 30_000 }, async t => {
  const root = path.resolve(import.meta.dirname, '..')
  const source = `
import React from 'react';import {createRoot} from 'react-dom/client';
import {I18nProvider} from '${root}/src/i18n.tsx';
import {CommandButtonMenu} from '${root}/src/components/CommandButtonMenu.tsx';
import {ProjectPreviewContext} from '${root}/src/workspace/project-preview-context.ts';
window.browserRequests=[];
localStorage.setItem('mew:locale','ko');
createRoot(document.getElementById('root')).render(<ProjectPreviewContext.Provider value={url=>window.browserRequests.push(url)}><I18nProvider>
  <CommandButtonMenu project=".workspace" workspacePath="/workspace/a" title="A 명령"/>
  <CommandButtonMenu project=".workspace" workspacePath="/workspace/b" title="B 명령" shortcutEnabled={false}/>
  <div id="project-scroll" style={{position:'fixed',top:80,bottom:8,left:12,width:300,overflowY:'auto'}}>
    <div style={{height:1100}}/>
    <CommandButtonMenu project=".workspace" workspacePath="/workspace/c" title="C 명령" shortcutEnabled={false}/>
    <div style={{height:200}}/>
  </div>
</I18nProvider></ProjectPreviewContext.Provider>);`
  const bundle = await build({ input: 'virtual:command-scopes.tsx', write: false, platform: 'browser', onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning) }, output: { format: 'iife', codeSplitting: false }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'command-scopes-fixture',
    resolveId(id) {
      if (id === 'virtual:command-scopes.tsx') return id
      if (id === '@mew/tmux-term') return 'virtual:terminal.tsx'
      if (id.endsWith('.css')) return 'virtual:style'
    },
    load(id) {
      if (id === 'virtual:command-scopes.tsx') return source
      if (id === 'virtual:terminal.tsx') return 'export const isHiddenTmuxSession=()=>false; export function TmuxTerminal(){return <div>Terminal fixture</div>}'
      if (id === 'virtual:style') return ''
    },
  }] })
  const content = (await Promise.all(['src/components/CommandButtonMenu.tsx', 'src/components/SessionTerminalPopup.tsx'].map(file => fs.readFile(path.join(root, file), 'utf8')))).join('\n')
  const compiler = await compile(await fs.readFile(path.join(root, 'src/index.css'), 'utf8'), { base: path.join(root, 'src'), onDependency() {} })
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 } })
  page.setDefaultTimeout(5_000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const requests: Array<{ method: string; workspacePath: string; name?: string }> = []
  const deliveryRoots: string[] = []
  let previewActive = true
  let entries = [{ name: 'Build', command: 'echo build' }, { name: 'Test', command: 'echo test', oneShot: true }]
  let releaseBottom!: () => void
  const bottomResponse = new Promise<void>(resolve => { releaseBottom = resolve })
  await page.route('http://mew-command-scopes.test/**', async route => {
    const request = route.request(), url = new URL(request.url()), method = request.method()
    if (url.pathname.startsWith('/api/cmd-buttons')) {
      const body = method === 'GET' ? undefined : request.postDataJSON()
      const workspacePath = method === 'GET' ? url.searchParams.get('workspacePath')! : body.workspacePath
      assert.equal(method === 'GET' ? url.searchParams.get('project') : body.project, '.workspace')
      const name = method === 'GET' ? url.searchParams.get('name') : body?.name
      requests.push({ method, workspacePath, ...(name ? { name } : {}) })
      if (url.pathname.endsWith('/result')) return route.fulfill({ json: { result: name === 'Test' ? { command: 'echo test', state: 'failed', exitCode: 7, text: 'workspace b failure', archived: true } : null } })
      if (workspacePath === '/workspace/c') {
        await bottomResponse
        return route.fulfill({ json: { buttons: Array.from({ length: 20 }, (_, index) => ({ name: `Bottom ${index}`, command: 'echo bottom', session: `bottom-${index}`, running: false })) } })
      }
      if (method === 'PUT') entries = body.buttons
      if (url.pathname.endsWith('/run')) return route.fulfill({ json: { ok: true, session: 'fixture' } })
      return route.fulfill({ json: { buttons: entries.map(button => ({ ...button, session: `${workspacePath}:${button.name}`, running: previewActive && workspacePath === '/workspace/b' && button.name === 'Build', previewUrls: previewActive && workspacePath === '/workspace/b' && button.name === 'Build' ? ['http://localhost:4321/'] : [] })) } })
    }
    if (['/api/project-pipelines', '/api/release-providers', '/api/project-actions', '/api/project-actions/available-artifacts'].includes(url.pathname)) {
      const workspacePath = url.searchParams.get('workspacePath')!
      deliveryRoots.push(workspacePath)
      if (url.pathname === '/api/project-pipelines') return route.fulfill({ json: { projectRoot: workspacePath, pipelines: [], runs: [], readiness: {}, warnings: [], needsAgent: true } })
      if (url.pathname === '/api/release-providers') return route.fulfill({ json: { connections: [], runs: [] } })
      if (url.pathname === '/api/project-actions/available-artifacts') return workspacePath === '/workspace/a'
        ? route.fulfill({ status: 503, json: { error: 'Files unavailable' } })
        : route.fulfill({ json: { artifacts: [{ path: 'build/app-debug.apk', name: 'app-debug.apk', size: 100 }] } })
      return route.fulfill({ json: { projectRoot: workspacePath, actions: [], runs: [], warnings: [], needsAgent: true } })
    }
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="ko"><meta charset="utf-8"><style>${css}body{margin:12px}button{color:inherit}</style><div id="root"></div><script>${bundle.output.find(item => item.type === 'chunk')!.code}</script></html>` })
  })
  await page.goto('http://mew-command-scopes.test/')
  const active = page.getByRole('button', { name: 'A 명령', exact: true }), inactive = page.getByRole('button', { name: 'B 명령', exact: true })
  assert.equal(await active.getAttribute('aria-keyshortcuts'), 'Alt+R Control+E')
  assert.equal(await inactive.getAttribute('aria-keyshortcuts'), null)
  const activeFilesLoaded = page.waitForResponse(response => new URL(response.url()).pathname === '/api/project-actions/available-artifacts')
  const activeActionsLoaded = page.waitForResponse(response => new URL(response.url()).pathname === '/api/project-actions')
  await page.keyboard.press('Alt+r')
  const menu = page.locator('[data-command-menu]')
  await menu.getByRole('button', { name: 'Build', exact: true }).waitFor()
  assert.equal(await active.getAttribute('aria-expanded'), 'true')
  assert.equal(await inactive.getAttribute('aria-expanded'), 'false')
  assert.ok(requests.every(request => request.workspacePath === '/workspace/a'))
  assert.equal(await menu.locator('[data-command-preview]').count(), 0, 'another project’s web address is not shown')
  await Promise.all([activeFilesLoaded, activeActionsLoaded])
  await menu.getByText('빌드 파일을 찾지 못했습니다.').waitFor()
  assert.equal(await menu.getByRole('button', { name: 'Build 실행', exact: true }).isEnabled(), true, 'artifact discovery failures do not disable commands')
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })

  deliveryRoots.length = 0
  const inactiveFilesLoaded = page.waitForResponse(response => new URL(response.url()).pathname === '/api/project-actions/available-artifacts')
  const inactiveActionsLoaded = page.waitForResponse(response => new URL(response.url()).pathname === '/api/project-actions')
  await inactive.click()
  await menu.getByRole('button', { name: 'Build', exact: true }).waitFor()
  await menu.getByRole('button', { name: '다운로드 app-debug.apk', exact: true }).waitFor()
  await Promise.all([inactiveFilesLoaded, inactiveActionsLoaded])
  assert.deepEqual(deliveryRoots, ['/workspace/b', '/workspace/b'], 'an inactive row finds files in its own workspace')
  deliveryRoots.length = 0
  assert.equal(requests.at(-1)?.workspacePath, '/workspace/b')
  await menu.getByRole('button', { name: '새 탭에서 앱 열기 · Build · http://localhost:4321/', exact: true }).click()
  assert.deepEqual(await page.locator('#root').evaluate(el => (el.ownerDocument.defaultView as unknown as { browserRequests: string[] }).browserRequests), ['http://localhost:4321/'])
  previewActive = false
  const reopenedFiles = page.waitForResponse(response => new URL(response.url()).pathname === '/api/project-actions/available-artifacts')
  const reopenedActions = page.waitForResponse(response => new URL(response.url()).pathname === '/api/project-actions')
  await inactive.click()
  await menu.getByRole('button', { name: 'Build', exact: true }).waitFor()
  await Promise.all([reopenedFiles, reopenedActions])
  deliveryRoots.length = 0
  const providersLoaded = page.waitForResponse(response => new URL(response.url()).pathname === '/api/release-providers')
  const actionsLoaded = page.waitForResponse(response => new URL(response.url()).pathname === '/api/project-actions')
  await menu.getByRole('button', { name: '결과·출시', exact: true }).click()
  const release = page.getByRole('dialog', { name: '결과·출시', exact: true })
  await release.getByRole('heading', { name: '만든 것 확인하기', exact: true }).waitFor()
  await Promise.all([providersLoaded, actionsLoaded])
  assert.deepEqual(deliveryRoots, ['/workspace/b', '/workspace/b', '/workspace/b'], 'an inactive row opens delivery in its own workspace')
  await release.getByRole('button', { name: '닫기', exact: true }).click()
  await inactive.click()
  await Promise.all([
    page.waitForResponse(response => response.request().method() === 'POST'),
    menu.getByRole('button', { name: 'Build 실행', exact: true }).click(),
  ])
  assert.deepEqual(requests.find(request => request.method === 'POST'), { method: 'POST', workspacePath: '/workspace/b', name: 'Build' })
  await menu.locator('[data-command-drag-handle]').first().focus()
  await Promise.all([
    page.waitForResponse(response => response.request().method() === 'PUT'),
    page.keyboard.press('ArrowDown'),
  ])
  assert.equal(requests.find(request => request.method === 'PUT')?.workspacePath, '/workspace/b')
  assert.deepEqual(entries.map(button => button.name), ['Test', 'Build'])

  await menu.getByRole('button', { name: '명령 추가', exact: true }).click()
  const editor = page.getByRole('dialog', { name: '명령 추가', exact: true })
  await editor.waitFor()
  assert.match(await editor.textContent() ?? '', /실행 폴더: \/workspace\/b/)
  await editor.getByPlaceholder('빌드', { exact: true }).fill('Preview')
  await editor.getByPlaceholder('npm run build', { exact: true }).fill('echo preview')
  await editor.getByRole('button', { name: '저장', exact: true }).click()
  await editor.waitFor({ state: 'hidden' })
  assert.equal(requests.filter(request => request.method === 'PUT').at(-1)?.workspacePath, '/workspace/b')
  assert.equal(entries.at(-1)?.name, 'Preview')

  await inactive.click()
  await menu.getByRole('button', { name: 'Preview 실행 기록 보기', exact: true }).click()
  const popup = page.getByRole('dialog', { name: 'Preview', exact: true })
  await popup.getByRole('button', { name: '실행', exact: true }).click()
  await popup.getByText('Terminal fixture', { exact: true }).waitFor()
  assert.deepEqual(requests.filter(request => request.method === 'POST').at(-1), { method: 'POST', workspacePath: '/workspace/b', name: 'Preview' })
  await popup.getByRole('button', { name: '닫기', exact: true }).click()
  await inactive.click()
  await menu.getByRole('button', { name: 'Test 실행 기록 보기', exact: true }).click()
  const saved = page.getByRole('dialog', { name: 'Test', exact: true })
  await saved.getByText('workspace b failure').waitFor()
  assert.match(await saved.textContent() ?? '', /실패 · 종료 코드 7/)
  assert.deepEqual(requests.filter(request => request.name === 'Test').at(-1), { method: 'GET', workspacePath: '/workspace/b', name: 'Test' })
  const archive = new URL((await saved.getByRole('link', { name: '전체 출력 다운로드' }).getAttribute('href'))!, page.url())
  assert.equal(archive.pathname, '/api/cmd-buttons/archive')
  assert.equal(archive.searchParams.get('workspacePath'), '/workspace/b')
  assert.equal(archive.searchParams.get('name'), 'Test')
  await saved.getByRole('button', { name: '닫기', exact: true }).click()
  await page.keyboard.press('Control+e')
  await menu.getByRole('button', { name: 'Preview', exact: true }).waitFor()
  assert.equal(await active.getAttribute('aria-expanded'), 'true')
  assert.equal(await inactive.getAttribute('aria-expanded'), 'false')
  assert.equal(requests.at(-1)?.workspacePath, '/workspace/a')
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })

  const bottomTrigger = page.getByRole('button', { name: 'C 명령', exact: true })
  await page.locator('#project-scroll').evaluate(el => {
    const button = el.querySelector('button')!
    el.scrollTop = button.offsetTop + button.offsetHeight - el.clientHeight + 2
  })
  await bottomTrigger.click()
  await menu.getByRole('status', { name: '불러오는 중…', exact: true }).waitFor()
  await menu.getByRole('button', { name: '다운로드 app-debug.apk', exact: true }).waitFor()
  const settleLayout = () => menu.evaluate(el => new Promise<void>(resolve => {
    const view = el.ownerDocument.defaultView!
    view.requestAnimationFrame(() => view.requestAnimationFrame(() => resolve()))
  }))
  await settleLayout()
  const loadingBox = await menu.boundingBox(), triggerBox = await bottomTrigger.boundingBox()
  assert.ok(loadingBox && triggerBox)
  assert.ok(loadingBox.y >= 8 && loadingBox.y + loadingBox.height <= triggerBox.y, 'the bottom-row loading menu flips above its trigger')
  releaseBottom()
  await menu.getByRole('button', { name: 'Bottom 0', exact: true }).waitFor()
  await settleLayout()
  const loadedBox = await menu.boundingBox()
  assert.ok(loadedBox && loadedBox.height > loadingBox.height)
  assert.ok(loadedBox.y >= 8 && loadedBox.y + loadedBox.height <= triggerBox.y, 'asynchronous command loading keeps the expanded menu above the row')
  assert.ok(loadedBox.y + loadedBox.height <= 792)
  await page.locator('#project-scroll').evaluate(el => { el.scrollTop += 60 })
  await settleLayout()
  const scrolledBox = await menu.boundingBox()
  assert.ok(scrolledBox && Math.abs(scrolledBox.y - loadedBox.y + 60) < 1, 'sidebar scrolling moves the anchored menu with its row')
  await page.setViewportSize({ width: 390, height: 500 })
  await bottomTrigger.scrollIntoViewIfNeeded()
  await settleLayout()
  const narrowBox = await menu.boundingBox()
  assert.ok(narrowBox && narrowBox.x >= 8 && narrowBox.x + narrowBox.width <= 382)
  assert.ok(narrowBox.y >= 8 && narrowBox.y + narrowBox.height <= 492, 'viewport resizing clamps the menu within the visible screen')
  assert.deepEqual(errors, [])
})
