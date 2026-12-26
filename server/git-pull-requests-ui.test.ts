import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'
import { installLiveFixture } from './live-ui-fixture.ts'

const root = path.resolve(import.meta.dirname, '..'), require = createRequire(`${root}/package.json`)

test('the PR tab signs in, lists, creates, merges, closes, and reopens pull requests', { timeout: 60_000 }, async () => {
  const files = ['src/components/GitWorkbench.tsx', 'src/components/git-workbench-tabs.tsx', 'src/components/git-pull-requests.tsx', 'packages/ui/src/select-field.tsx', 'packages/ui/src/ConfirmDialog.tsx', 'packages/ui/src/dialog-frame.tsx']
  const content = (await Promise.all(files.map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const source = `
import React from '${require.resolve('react')}';
import {createRoot} from '${require.resolve('react-dom/client')}';
import {I18nProvider} from '${root}/src/i18n.tsx';
import {GitWorkbench} from '${root}/src/components/GitWorkbench.tsx';
window.notices=[];window.logins=0;
window.addEventListener('mew:git-login-required',event=>{event.preventDefault();window.logins++;event.detail.finish(true)});
const notice=message=>window.notices.push(message);
createRoot(document.getElementById('root')).render(<I18nProvider><div className="h-dvh bg-surface text-ink"><GitWorkbench project=".workspace" repositoryPath="" workspacePath="/fixture" onNotice={notice}/></div></I18nProvider>);`
  const bundle = await build({ input: 'virtual:pulls.tsx', write: false, platform: 'browser', output: { format: 'iife' }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{ name: 'fixture', resolveId(id) { if (id === 'virtual:pulls.tsx') return id; if (id.endsWith('.css')) return 'virtual:style' }, async load(id) { if (id === 'virtual:pulls.tsx') return source; if (id === 'virtual:style') return ''; if (id.endsWith('?raw')) return 'export default ' + JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8')) } }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')
  assert.ok(chunk && chunk.type === 'chunk')
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 720 } })
    page.setDefaultTimeout(6000)
    const errors: string[] = [], writes: Record<string, unknown>[] = [], listed: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    const sha = 'a'.repeat(40)
    const info = { repository: true, workspace: '/fixture', path: '', remotes: ['origin'], originUrl: 'https://github.com/org/repo', branch: 'topic', detached: false, dirty: false, ahead: 2, behind: 0 }
    let detailReads = 0, rejectMerge = true
    const pulls = [{ number: 7, title: 'A long pull request title that must stay on one line in a narrow panel', state: 'open', author: 'octocat', head: 'feature/long-branch-name', base: 'main', updatedAt: new Date().toISOString(), url: 'https://github.com/org/repo/pull/7' }]
    await installLiveFixture(page, async () => ({ info, commits: [], workingTree: { files: [] } }))
    await page.route('http://localhost:48975/**', async route => {
      const url = new URL(route.request().url()), p = url.pathname, method = route.request().method()
      if (p === '/api/git/pulls' && method === 'GET') {
        listed.push(url.search)
        if (!await page.evaluate('window.logins')) return route.fulfill({ status: 428, json: { error: 'login', code: 'git-auth-required' } })
        const closed = url.searchParams.get('state') === 'closed'
        return route.fulfill({ json: { repository: 'org/repo', defaultBranch: 'main', mergeMethods: ['merge', 'squash'], more: false, pulls: pulls.filter(pull => (pull.state === 'open') !== closed) } })
      }
      if (p === '/api/git/pull' && method === 'GET') {
        const pull = pulls.find(item => item.number === Number(url.searchParams.get('number')))!
        return route.fulfill({ json: { ...pull, body: 'Description', headSha: sha, mergeable: detailReads++ ? true : null, mergeState: 'clean', additions: 4, deletions: 1, changedFiles: 1, files: [{ path: 'src/a.ts', status: 'modified', additions: 4, deletions: 1 }] } })
      }
      if (p === '/api/git/pulls') {
        const body = route.request().postDataJSON(); writes.push(body)
        pulls.unshift({ ...pulls[0], state: 'open', number: 8, title: body.title, head: body.head, base: body.base, url: 'https://github.com/org/repo/pull/8' })
        return route.fulfill({ json: { number: 8 } })
      }
      if (p === '/api/git/pull') {
        const body = route.request().postDataJSON(); writes.push(body)
        if (body.action === 'merge' && rejectMerge) { rejectMerge = false; return route.fulfill({ status: 409, json: { error: 'GitHub: Head branch was modified', code: 'git-pull-rejected' } }) }
        pulls.find(item => item.number === body.number)!.state = body.action === 'merge' ? 'merged' : body.action === 'close' ? 'closed' : 'open'
        return route.fulfill({ json: { ok: true } })
      }
      if (p.startsWith('/api/')) return route.fulfill({ json: p === '/api/git/repository' ? info : p === '/api/git/log' ? { commits: [] } : p === '/api/git/ai-commit' ? { job: null } : p === '/api/git/branches' ? { branches: [{ name: 'origin/main', ref: 'refs/remotes/origin/main', kind: 'remote' }, { name: 'origin/release', ref: 'refs/remotes/origin/release', kind: 'remote' }] } : { files: [] } })
      return route.fulfill(p === '/app.js' ? { contentType: 'text/javascript', body: chunk.code } : { contentType: 'text/html', body: `<!doctype html><html class="dark" lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script src="/app.js"></script></html>` })
    })
    await page.addInitScript(() => localStorage.setItem('mew:locale', 'ko'))
    await page.goto('http://localhost:48975/')
    const shot = async (name: string) => {
      const dir = process.env.MEW_GIT_PULLS_SCREENSHOTS
      if (dir) { await fs.mkdir(dir, { recursive: true }); await page.screenshot({ path: path.join(dir, `${name}.png`) }) }
    }
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const tab = page.getByRole('tab', { name: 'PR', exact: true })
    await tab.waitFor()
    assert.equal(listed.length, 0, 'GitHub is not contacted until the tab opens')
    await tab.click()
    await page.getByText('PR을 보려면 GitHub에 로그인하세요.').waitFor()
    assert.equal(await page.evaluate('window.logins'), 0, 'opening the tab never opens the login dialog by itself')
    await button('GitHub 로그인').click()
    await page.locator('[data-git-pull]').waitFor()
    assert.equal(await page.evaluate('window.logins'), 1)
    await shot('list-mobile')
    await page.setViewportSize({ width: 320, height: 720 })
    assert.ok(await page.locator('[role="tablist"]').evaluate(el => el.scrollWidth <= el.clientWidth), 'three tabs fit the narrowest panel')
    await page.setViewportSize({ width: 390, height: 720 })

    await page.locator('[data-git-pull]').click()
    await page.getByText('병합 가능 여부를 확인하는 중…').waitFor()
    assert.equal(await button('병합').isEnabled(), false, 'unknown mergeability blocks merging')
    await page.getByText('병합 가능 여부를 확인하는 중…').waitFor({ state: 'detached' })
    await shot('detail-mobile')
    await page.getByRole('combobox', { name: '병합 방식', exact: true }).click()
    const squash = page.getByRole('option', { name: 'Squash', exact: true })
    await squash.hover()
    assert.equal(await page.locator('[role="option"][data-active]').count(), 1, 'hover moves the single highlight')
    assert.equal(await squash.getAttribute('data-active'), 'true')
    await page.waitForTimeout(200)
    await shot('select-open')
    await squash.click()
    await button('병합').click()
    const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'))
    await dialog.getByRole('button', { name: '취소', exact: true }).click()
    assert.equal(writes.length, 0, 'canceling the confirmation sends nothing')
    await button('병합').click()
    await dialog.getByRole('button', { name: '병합', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: 'Head branch was modified' }).waitFor()
    await button('병합').click()
    await dialog.getByRole('button', { name: '병합', exact: true }).click()
    await button('PR 닫기').waitFor({ state: 'detached' })
    assert.deepEqual(writes.at(-1), { path: '', workspace: '/fixture', number: 7, action: 'merge', method: 'squash', sha })
    assert.equal(await page.getByRole('alert').count(), 0)
    await button('뒤로 가기').click()
    await page.getByText('열린 PR이 없습니다').waitFor()

    await button('PR 만들기').click()
    const form = page.getByRole('form', { name: 'PR 만들기' })
    await form.getByText('Push하지 않은 커밋 2개는 PR에 포함되지 않습니다.').waitFor()
    await form.getByRole('combobox', { name: '대상 브랜치', exact: true }).click()
    await page.getByRole('option', { name: 'release', exact: true }).click()
    await form.getByLabel('제목', { exact: true }).fill('New PR')
    await form.getByLabel('초안으로 만들기').check()
    await shot('create-mobile')
    await form.getByRole('button', { name: '만들기', exact: true }).click()
    await page.getByRole('heading', { name: 'New PR' }).waitFor()
    assert.deepEqual(writes.at(-1), { path: '', workspace: '/fixture', title: 'New PR', body: '', head: 'topic', base: 'release', draft: true })

    await button('PR 닫기').click()
    await dialog.getByRole('button', { name: 'PR 닫기', exact: true }).click()
    await button('다시 열기').click()
    await button('PR 닫기').waitFor()
    assert.equal(writes.at(-1)?.action, 'reopen')
    assert.deepEqual(await page.evaluate('window.notices'), ['PR을 병합했습니다', 'PR을 만들었습니다', 'PR을 닫았습니다', 'PR을 다시 열었습니다'])
    await tab.click()
    await page.locator('[data-git-pull]').waitFor()
    await tab.press('ArrowRight')
    assert.equal(await page.getByRole('tab', { name: '커밋 기록', exact: true }).getAttribute('aria-selected'), 'true')
    await page.keyboard.press('End')
    assert.equal(await tab.getAttribute('aria-selected'), 'true')
    await page.setViewportSize({ width: 1100, height: 720 })
    await page.locator('html').evaluate(el => el.classList.remove('dark'))
    await shot('list-desktop-light')
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})
