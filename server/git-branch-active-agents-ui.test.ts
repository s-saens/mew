import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'
import { installLiveFixture } from './live-ui-fixture.ts'

const root = path.resolve(import.meta.dirname, '..')
const require = createRequire(`${root}/package.json`)

test('branch switch and detached checkout confirm before stopping active agents', { timeout: 60_000 }, async () => {
  const files = [
    'src/components/git-panel.tsx',
    'src/components/GitWorkbench.tsx',
    'src/components/git-branch-picker.tsx',
    'src/components/git-workbench-tabs.tsx',
    'src/components/git-commit-composer.tsx',
    'packages/ui/src/ConfirmDialog.tsx',
    'packages/ui/src/dialog-frame.tsx',
    'src/components/DockWorkspace.tsx',
  ]
  const content = (await Promise.all(files.map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const source = `
import React, { useState } from '${require.resolve('react')}';
import { createRoot } from '${require.resolve('react-dom/client')}';
import { I18nProvider } from '${root}/src/i18n.tsx';
import { DockWorkspace } from '${root}/src/components/DockWorkspace.tsx';
import { GitPanel } from '${root}/src/components/git-panel.tsx';
function Fixture() {
  const [screen, setScreen] = useState({ kind: 'changes' });
  const noop = () => {};
  return <div className="flex h-dvh flex-col bg-surface-deep text-ink">
    <DockWorkspace value={null} onChange={noop} onEditorDrop={() => ''} foreground="git">
      <GitPanel visible initialState={null} workspacePath="/fixture" onChange={noop} onNotice={noop}
        navigation={{ view: screen, onChange: setScreen, back: () => true }}
        onClose={noop} onPanelFocus={noop} />
    </DockWorkspace>
  </div>;
}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture /></I18nProvider>);
`
  const bundle = await build({
    input: 'virtual:git-agents.tsx',
    write: false,
    platform: 'browser',
    output: { format: 'iife' },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    plugins: [{
      name: 'fixture',
      resolveId(id) {
        if (id === 'virtual:git-agents.tsx') return id
        if (id.endsWith('.css')) return 'virtual:style'
      },
      async load(id) {
        if (id === 'virtual:git-agents.tsx') return source
        if (id === 'virtual:style') return ''
        if (id.endsWith('?raw')) return 'export default ' + JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))
      },
    }],
  })
  const chunk = bundle.output.find(item => item.type === 'chunk')
  assert.ok(chunk && chunk.type === 'chunk')
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@:/.[\]()%,-]+/g))])

  const browser = await connectTestBrowser()
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    page.setDefaultTimeout(6000)
    const errors: string[] = []
    let branch = 'main'
    const branchRequests: Array<{ action: string; ref: string; stopAgents?: boolean }> = []
    const actionRequests: Array<{ action: string; hash: string; stopAgents?: boolean }> = []
    const commitHash = '0123456789abcdef0123456789abcdef01234567'
    const info = () => ({
      repository: true,
      workspace: '/fixture',
      path: '',
      branch,
      detached: false,
      dirty: false,
      ahead: 0,
      behind: 0,
      remotes: ['origin'],
      originUrl: 'https://github.com/owner/repo',
    })
    const liveData = () => ({
      info: info(),
      commits: [{
        hash: commitHash,
        parents: [],
        refs: ['main'],
        subject: 'Initial commit',
        author: 'Tester',
        email: 'tester@example.test',
        date: '2026-12-27T12:00:00Z',
        branches: [{ name: 'main', ref: 'refs/heads/main', kind: 'local', hash: commitHash }],
      }],
      workingTree: { files: [] },
    })

    page.on('pageerror', err => errors.push(err.message))
    await page.route('http://localhost:48977/**', async route => {
      const url = new URL(route.request().url())
      const p = url.pathname
      if (p === '/') {
        return route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: `<!doctype html><html class="dark" lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script src="/app.js"></script></html>`,
        })
      }
      if (p === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
      if (p === '/api/git/repository') return route.fulfill({ json: info() })
      if (p === '/api/git/log') return route.fulfill({ json: { commits: liveData().commits } })
      if (p === '/api/git/working-tree') return route.fulfill({ json: { files: [] } })
      if (p === '/api/git-connections/github') return route.fulfill({ json: { available: true, login: null, environmentToken: false, busy: false, job: null } })
      if (p === '/api/git/ai-commit') return route.fulfill({ json: { job: null } })
      if (p === '/api/git/branches') {
        if (route.request().method() === 'GET') {
          return route.fulfill({
            json: {
              branches: [
                { name: 'main', ref: 'refs/heads/main', kind: 'local', hash: commitHash },
                { name: 'feat', ref: 'refs/heads/feat', kind: 'local', hash: commitHash },
              ],
            },
          })
        }
        const body = route.request().postDataJSON()
        branchRequests.push(body)
        if (!body.stopAgents) {
          return route.fulfill({
            status: 409,
            json: {
              code: 'git-active-agents',
              error: '현재 브랜치에서 작업 중인 에이전트가 있습니다.',
              agents: { count: 1, runtimes: ['Claude Agent'] },
            },
          })
        }
        branch = body.ref.replace('refs/heads/', '')
        return route.fulfill({ json: info() })
      }
      if (p === '/api/git/action') {
        const body = route.request().postDataJSON()
        actionRequests.push(body)
        if (body.action === 'checkout' && !body.stopAgents) {
          return route.fulfill({
            status: 409,
            json: {
              code: 'git-active-agents',
              error: '현재 브랜치에서 작업 중인 에이전트가 있습니다.',
              agents: { count: 1, runtimes: ['Claude Agent'] },
            },
          })
        }
        return route.fulfill({ json: info() })
      }
      return route.fulfill({ status: 404, json: { error: `unexpected ${p}` } })
    })

    await installLiveFixture(page, async () => liveData())
    await page.addInitScript(() => localStorage.setItem('mew:locale', 'ko'))
    await page.goto('http://localhost:48977/')

    const branchButton = page.getByRole('button', { name: '브랜치 선택', exact: true })
    await branchButton.getByText('main', { exact: true }).waitFor()
    const titleInput = page.getByLabel('커밋 제목', { exact: true })
    await titleInput.fill('KEEP DRAFT')

    // Canceling the warning keeps the current branch and never sends stopAgents.
    await branchButton.click()
    const popup = page.getByRole('dialog', { name: '브랜치 선택', exact: true })
    await popup.getByRole('row', { name: 'feat', exact: true }).click()
    const warning = page.getByRole('dialog', { name: '에이전트 작업 중 — 종료하고 전환할까요?' })
    await warning.waitFor()
    assert.ok((await warning.innerText()).includes('Claude Agent'))
    assert.equal(await warning.getByRole('button', { name: '취소', exact: true }).evaluate(el => el === el.ownerDocument.activeElement), true)
    await warning.getByRole('button', { name: '취소', exact: true }).click()
    await warning.waitFor({ state: 'hidden' })
    await popup.waitFor({ state: 'hidden' })
    assert.equal(branch, 'main')
    assert.equal(branchRequests.length, 1)
    assert.equal(branchRequests[0].stopAgents, undefined)

    // Esc dismisses the warning without switching.
    await branchButton.click()
    await popup.getByRole('row', { name: 'feat', exact: true }).click()
    await warning.waitFor()
    await page.keyboard.press('Escape')
    await warning.waitFor({ state: 'hidden' })
    await popup.waitFor({ state: 'hidden' })
    assert.equal(branch, 'main')

    // Confirming retries with stopAgents: true and preserves the commit draft.
    await branchButton.click()
    await popup.getByRole('row', { name: 'feat', exact: true }).click()
    await warning.waitFor()
    await warning.getByRole('button', { name: '종료하고 전환', exact: true }).click()
    await warning.waitFor({ state: 'hidden' })
    await popup.waitFor({ state: 'hidden' })
    await branchButton.getByText('feat', { exact: true }).waitFor()
    assert.equal(branch, 'feat')
    assert.equal(branchRequests.at(-1)?.stopAgents, true)
    assert.equal(await titleInput.inputValue(), 'KEEP DRAFT')

    // Detached checkout from commit history context menu also shows the warning and retries.
    await page.getByRole('tab', { name: /커밋 기록/ }).click()
    await page.getByText('Initial commit', { exact: true }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: '이 커밋 checkout', exact: true }).click()
    const checkoutConfirm = page.getByRole('dialog', { name: '이 커밋을 detached HEAD로 checkout할까요?' })
    await checkoutConfirm.waitFor()
    await checkoutConfirm.getByRole('button', { name: '실행', exact: true }).click()
    await warning.waitFor()
    await warning.getByRole('button', { name: '종료하고 전환', exact: true }).click()
    await warning.waitFor({ state: 'hidden' })
    assert.equal(actionRequests.length, 2)
    assert.equal(actionRequests[0].stopAgents, undefined)
    assert.equal(actionRequests[1].stopAgents, true)

    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})
