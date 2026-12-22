import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')
const GB = 1024 ** 3
const claude = { id: 'agent:claude:a:/work/mew-ide', kind: 'agent', runtime: 'claude', workspace: '/work/mew-ide' }
const codex = { id: 'agent:codex:b:/work/shop', kind: 'agent', runtime: 'codex', workspace: '/work/shop' }
const server = { id: 'server', kind: 'server' }, terminal = { id: 'terminal', kind: 'terminal' }
// Eight cores: a per-core 80% is 10% of the machine.
const processes = [
  { pid: 100, name: 'MainThread', cmd: 'node server/start.mjs', cpu: 80, memMb: 512, gpuMemMb: 0, mew: server },
  { pid: 110, name: 'MainThread', cmd: 'node /mew/server/agentHost.bundle.mjs --host claude a /work/mew-ide', cpu: 0, memMb: 128, gpuMemMb: 0, mew: claude },
  { pid: 111, name: 'claude', cmd: 'claude', cpu: 40, memMb: 896, gpuMemMb: 0, mew: claude },
  { pid: 120, name: 'codex', cmd: 'codex app-server', cpu: 16, memMb: 384, gpuMemMb: 0, mew: codex },
  { pid: 130, name: 'zsh', cmd: '/usr/bin/zsh -l', cpu: 0, memMb: 128, gpuMemMb: 0, mew: terminal },
  ...Array.from({ length: 40 }, (_, index) => ({ pid: 900 + index, name: `daemon-${index}`, cmd: `/usr/sbin/daemon-${index}`, cpu: 1, memMb: 40, gpuMemMb: 0 })),
]
const stats = (list: unknown[]) => ({
  cpu: { usage: 40, cores: 8, model: 'Fixture CPU', temperature: 51, loadavg: [1, 1, 1] },
  memory: { used: 8 * GB, total: 16 * GB, available: 8 * GB }, gpus: [], processes: list, hostname: 'fixture', uptime: 7200,
})

test('the resource popup totals Mew, groups its processes, and keeps the rest folded', { timeout: 60_000 }, async (t) => {
  const source = `import React from 'react';import {createRoot} from 'react-dom/client';
import {SystemStatsModal} from '${root}/src/components/SystemStatsModal.tsx';import {I18nProvider,useI18n} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');
function Fixture(){window.locale=useI18n().setLocale;return <SystemStatsModal onClose={()=>{}} presence={{selfId:'one',sessions:[]}}/>}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const bundle = await build({
    input: 'virtual:resources.tsx', cwd: root, write: false, platform: 'browser', output: { format: 'iife', codeSplitting: false },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    plugins: [{
      name: 'fixture',
      async resolveId(id, importer) {
        if (id === 'virtual:resources.tsx') return `${root}/server/virtual-resources.tsx`
        if (id.endsWith('.css')) return 'virtual:style'
        if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
      },
      async load(id) {
        if (id === `${root}/server/virtual-resources.tsx`) return source
        if (id === 'virtual:style') return ''
        if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
      },
    }],
  })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const files = ['SystemStatsModal.tsx', 'system-processes.tsx', 'network-usage-panel.tsx', 'active-sessions-panel.tsx', 'agentRuntimeIcons.tsx']
  const content = (await Promise.all(files.map(file => fs.readFile(`${root}/src/components/${file}`, 'utf8')))).join('\n')
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const css = compiler.build([...new Set(content.match(/[A-Za-z0-9_@:/.[\]()%,-]+/g))])

  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  const open = async (list: unknown[], viewport = { width: 1100, height: 900 }) => {
    const page = await browser.newPage({ viewport })
    page.setDefaultTimeout(5000)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('http://resources.test/**', route => {
      const { pathname } = new URL(route.request().url())
      if (pathname === '/api/system-stats') return route.fulfill({ json: stats(list) })
      if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="ko" class="dark"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><body class="bg-surface-deep"><div id="root"></div><script src="/app.js"></script></body></html>` })
    })
    await page.goto('http://resources.test/')
    const dialog = page.getByRole('dialog', { name: '시스템 자원', exact: true })
    await dialog.getByPlaceholder('이름 · 명령줄 · pid 검색').waitFor()
    return { page, dialog, errors }
  }

  const { page, dialog, errors } = await open(processes)
  const allocation = (await dialog.locator('[data-mew-allocation]').innerText()).replace(/\s+/g, ' ')
  // CPU (80 + 40 + 16) / 8 = 17%; memory 2048 MB of 16 GB = 12.5%.
  for (const text of ['Mew 전체', '프로세스 5개', '17.0%', '2.0 GB', '12.5%']) assert.ok(allocation.includes(text), `${text} in ${allocation}`)

  const rows = dialog.locator('button[aria-expanded]')
  const labels = async () => (await rows.allInnerTexts()).map(text => text.replace(/\s+/g, ' ').trim())
  assert.deepEqual(await labels(), [
    'Claude Agent mew-ide Mew의 50% 5.0% 1.0 GB', 'Mew 서버 Mew의 25% 10.0% 512 MB',
    'Codex shop Mew의 19% 2.0% 384 MB', '터미널 Mew의 6% 0.0% 128 MB', '다른 프로세스 40',
  ])
  await dialog.getByRole('button', { name: 'CPU', exact: true }).click()
  assert.deepEqual((await labels()).slice(0, 2), ['Mew 서버 Mew의 59% 10.0% 512 MB', 'Claude Agent mew-ide Mew의 29% 5.0% 1.0 GB'])

  assert.equal(await dialog.getByRole('button', { name: /^daemon-0 / }).count(), 0, 'unrelated processes start folded')
  await rows.filter({ hasText: 'Claude Agent' }).click()
  await dialog.getByRole('button', { name: /^agentHost\.bundle\.mjs 110/ }).click()
  await page.getByText('pid 110', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByText('pid 110', { exact: true }).waitFor({ state: 'hidden' })
  await dialog.getByPlaceholder('이름 · 명령줄 · pid 검색').fill('daemon-7')
  await dialog.getByRole('button', { name: /^daemon-7 907/ }).waitFor()
  assert.equal(await rows.count(), 1, 'search opens matching sections and hides the others')
  await dialog.getByPlaceholder('이름 · 명령줄 · pid 검색').fill('')

  await dialog.locator('polyline:not([points=""])').first().waitFor({ state: 'attached' })
  const captures = process.env.MEW_UI_CAPTURE_DIR
  for (const width of [320, 390, 1100]) for (const theme of ['dark', 'light']) {
    await page.setViewportSize({ width, height: 900 })
    await page.locator('html').evaluate((el, dark) => el.classList.toggle('dark', dark), theme === 'dark')
    assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), `dialog fits ${width}px ${theme}`)
    if (captures) await page.screenshot({ path: path.join(captures, `resources-${width}-${theme}.png`) })
  }
  for (const [locale, text] of [['en', 'Mew total'], ['zh-CN', 'Mew 合计'], ['ja', 'Mew 全体']]) {
    await page.evaluate(`window.locale(${JSON.stringify(locale)})`)
    await page.getByRole('heading', { name: text, exact: true }).waitFor()
    await page.setViewportSize({ width: 320, height: 900 })
    assert.ok(await page.getByRole('dialog').evaluate(el => el.scrollWidth <= el.clientWidth), `dialog fits 320px ${locale}`)
  }
  assert.deepEqual(errors, [])

  // A server that predates process attribution still gets a usable, open list.
  const older = await open(processes.map(({ mew: _mew, ...row }: { mew?: unknown; pid: number }) => row))
  assert.equal(await older.dialog.locator('[data-mew-allocation]').count(), 0)
  await older.dialog.getByRole('button', { name: /^claude 111/ }).waitFor()
  assert.deepEqual(older.errors, [])
})
