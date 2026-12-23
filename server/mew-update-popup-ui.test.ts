import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('bottom-right MewUpdatePopup transitions Update -> progress gauge -> Refresh while remaining non-blocking', { timeout: 90_000 }, async t => {
  const source = `
import React, { useState } from '${root}/node_modules/react/index.js';
import { createRoot } from '${root}/node_modules/react-dom/client.js';
import { I18nProvider } from '${root}/src/i18n.tsx';
import { MewUpdatePopup } from '${root}/src/components/mew-update-popup.tsx';
import { applyThemePalette, THEME_PRESETS } from '${root}/src/utils/theme-color.ts';
applyThemePalette(THEME_PRESETS.find(preset => preset.id === 'midnight').palette);
localStorage.setItem('mew:locale', 'ko');
function Harness() {
  const [text, setText] = useState('');
  const [stage, setStage] = useState(window.__INIT_STAGE__ || 'available');
  const [canUpdate, setCanUpdate] = useState(window.__CAN_UPDATE__ !== false);
  const [reloads, setReloads] = useState(0);
  window.__setStage = setStage;
  window.__setCanUpdate = setCanUpdate;
  const mew = {
    supported: true,
    canUpdate,
    branch: null,
    localHash: null,
    remoteHash: null,
    installChannel: canUpdate ? 'curl' : 'container',
    currentVersion: '0.1.16',
    latestVersion: '0.1.17',
    ahead: 0,
    behind: 0,
    available: true,
    dirty: false,
    running: stage === 'downloading' || stage === 'restarting',
    managedByMew: canUpdate,
    error: null,
    job: stage === 'downloading'
      ? { state: 'running', startedAt: 1, finishedAt: null, message: null, progress: { phase: 'downloading', percent: 42 } }
      : stage === 'restarting'
      ? { state: 'running', startedAt: 1, finishedAt: null, message: null, progress: { phase: 'restarting', percent: 100 } }
      : stage === 'failed'
      ? { state: 'failed', startedAt: 1, finishedAt: 2, message: 'boom', progress: null }
      : null,
  };
  return (
    <div style={{ height: '100vh', padding: 16 }}>
      <input aria-label="workspace-input" value={text} onChange={e => setText(e.target.value)} />
      <span data-testid="reloads">{reloads}</span>
      <MewUpdatePopup
        mew={mew}
        updating={stage === 'downloading' || stage === 'restarting'}
        awaitingReload={stage === 'done'}
        reconnecting={stage === 'restarting'}
        onUpdate={() => setStage('downloading')}
        onOpenDetails={() => setReloads(n => n + 1)}
        onDismiss={() => {}}
      />
    </div>
  );
}
createRoot(document.getElementById('root')).render(<I18nProvider><Harness /></I18nProvider>);
`
  const bundle = await build({
    input: 'virtual:update-popup.tsx',
    write: false,
    platform: 'browser',
    output: { format: 'iife', codeSplitting: false },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning) },
    plugins: [{
      name: 'update-popup-fixture',
      resolveId(id) {
        if (id === 'virtual:update-popup.tsx') return id
        if (id.endsWith('.css')) return 'virtual:style'
      },
      load(id) {
        if (id === 'virtual:update-popup.tsx') return source
        if (id === 'virtual:style') return ''
      },
    }],
  })
  const code = bundle.output.filter(item => item.type === 'chunk').map(item => item.code).join('\n')
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const componentCss = await fs.readFile(`${root}/src/components/mew-update-popup.tsx`, 'utf8')
  const css = compiler.build([...new Set((source + componentCss).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  t.after(() => browser.close())

  for (const width of [1100, 390]) {
    await t.test(`${width}px: non-blocking transition across states`, async () => {
      const page = await browser.newPage({ viewport: { width, height: 844 } })
      page.setDefaultTimeout(6000)
      await page.route('http://update-popup.test/**', async route => {
        const url = new URL(route.request().url())
        if (url.pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: code })
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="dark"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/app.js"></script></html>` })
      })
      await page.goto('http://update-popup.test/')

      const popup = page.locator('[data-mew-update-popup]')
      await popup.waitFor()
      const box = await popup.boundingBox()
      assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.y + box.height <= 844, 'popup stays within viewport')
      assert.ok(Math.abs(box.x + box.width - (width - 12)) < 4 && box.y > 700, 'popup anchors at bottom-right')

      // Click Update -> transforms into progress bar
      await popup.getByRole('button', { name: '업데이트', exact: true }).click()
      const bar = popup.getByRole('progressbar')
      await bar.waitFor()
      assert.equal(await bar.getAttribute('aria-valuenow'), '42')
      assert.ok((await bar.textContent())?.includes('42%'))

      // User can continue working while updating
      const input = page.getByLabel('workspace-input')
      await input.fill('still working!')
      assert.equal(await input.inputValue(), 'still working!')

      // Reconnecting shows Restarting
      await popup.evaluate(el => (el.ownerDocument.defaultView as unknown as { __setStage: (s: string) => void }).__setStage('restarting'))
      assert.ok((await popup.getByRole('progressbar').textContent())?.includes('재시작 중'))

      // Done transforms gauge into Refresh button
      await popup.evaluate(el => (el.ownerDocument.defaultView as unknown as { __setStage: (s: string) => void }).__setStage('done'))
      await popup.getByRole('button', { name: '새로고침' }).waitFor()

      // Failed shows Retry button
      await popup.evaluate(el => (el.ownerDocument.defaultView as unknown as { __setStage: (s: string) => void }).__setStage('failed'))
      await popup.getByRole('button', { name: '다시 시도' }).waitFor()

      // Container / manual install shows guide button
      await popup.evaluate(el => {
        const w = el.ownerDocument.defaultView as unknown as { __setStage: (s: string) => void; __setCanUpdate: (v: boolean) => void }
        w.__setCanUpdate(false)
        w.__setStage('available')
      })
      await popup.getByRole('button', { name: '안내 보기' }).waitFor()

      await page.close()
    })
  }
})
