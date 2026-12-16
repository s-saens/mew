import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')
test('quota battery displays shortest headroom in desktop/mobile themes, coalesces reads, and keeps unknown distinct', { timeout: 30_000 }, async () => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {I18nProvider} from '${root}/src/i18n.tsx';
import {AgentQuotaBattery} from '${root}/src/components/AgentQuotaBattery.tsx';
window.renderBattery=(runtime,account='test',model)=>root.render(React.createElement(I18nProvider,null,React.createElement('div',{className:'flex gap-1 bg-surface p-3'},[0,1].map(key=>React.createElement(AgentQuotaBattery,{key,runtime,account,model,enabled:true})))));
const root=createRoot(document.getElementById('root')); window.renderBattery('codex');`
  const bundle = await build({ input: 'virtual:quota', platform: 'browser', write: false, output: { format: 'esm' }, transform: { jsx: 'react-jsx' }, plugins: [{ name: 'quota-fixture', resolveId(id) { if (id === 'virtual:quota') return id; if (id.endsWith('.css')) return 'virtual:style' }, load(id) { if (id === 'virtual:quota') return source; if (id === 'virtual:style') return '' } }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const content = source + await fs.readFile(`${root}/src/components/AgentQuotaBattery.tsx`, 'utf8')
  const css = compiler.build([...new Set(content.match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 600 } })
      page.setDefaultTimeout(4000)
      let reads = 0, unavailable = false
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.addInitScript(() => localStorage.setItem('mew:locale', 'ko'))
      await page.route('http://mew-quota.test/**', route => {
        const pathname = new URL(route.request().url()).pathname
        if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (pathname.startsWith('/api/agent-runtimes/')) {
          reads++
          const runtime = pathname.split('/')[3]
          const futureReset = new Date(Date.now() + 3_600_000).toISOString()
          const quota = unavailable ? [] : runtime === 'codex' ? [{ remainingPercent: 28, windowMinutes: 10080, resetsAt: null }]
            : runtime === 'claude' ? [{ remainingPercent: 0, windowMinutes: 300, resetsAt: null }, { remainingPercent: 90, windowMinutes: 10080, resetsAt: null }]
            : runtime === 'kimi' ? [{ remainingPercent: 99.8, windowMinutes: 300, resetsAt: null }]
            : runtime === 'antigravity' ? [
              { remainingPercent: 0, windowMinutes: 10080, resetsAt: futureReset, name: 'Gemini Models', models: ['Gemini 4 Neon'] },
              { remainingPercent: 100, windowMinutes: 300, resetsAt: null, name: 'Claude and GPT models', models: ['Claude Opus 5.5'] },
            ] : []
          return route.fulfill({ json: { account: { runtime, quota } } })
        }
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="${width === 1100 ? 'dark' : ''}"><meta charset="utf-8"><style>${css}</style><div id="root"></div><script src="/app.js"></script></html>` })
      })
      await page.goto('http://mew-quota.test/')
      await page.getByRole('meter', { name: '구독 한도 1주 · 28% 남음' }).first().waitFor()
      assert.equal(reads, 1, 'multiple panels share one read')
      const meter = page.getByRole('meter').first()
      assert.equal(await meter.innerText(), '28')
      const bounds = await meter.boundingBox()
      assert.equal(bounds?.width, 40)
      assert.equal(bounds?.height, 20)
      assert.ok(await meter.evaluate(el => parseFloat(el.ownerDocument.defaultView!.getComputedStyle(el).borderRadius) >= 10))
      const fill = meter.locator('span').first()
      assert.ok(Math.abs((await fill.boundingBox())!.width / (bounds!.width - 2) * 100 - 28) < 1)
      await meter.click()
      const popup = page.getByRole('dialog', { name: '전체 구독 한도' })
      await popup.waitFor()
      assert.equal(await popup.getByText('28%', { exact: true }).isVisible(), true)
      const popupBounds = (await popup.boundingBox())!
      assert.ok(popupBounds.y > bounds!.y + bounds!.height)
      assert.ok(popupBounds.x >= 0 && popupBounds.x + popupBounds.width <= width)
      await page.screenshot({ path: path.join(os.tmpdir(), `mew-quota-popup-${width}.png`) })
      await page.keyboard.press('Escape')
      await popup.waitFor({ state: 'hidden' })
      await page.evaluate("window.renderBattery('claude')")
      await page.getByRole('meter', { name: '구독 한도 5시간 · 0% 남음' }).first().waitFor()
      assert.equal(await page.getByRole('meter').first().innerText(), '0')
      await page.getByRole('meter').first().click()
      await popup.waitFor()
      assert.equal(await popup.getByText('0%', { exact: true }).isVisible(), true)
      assert.equal(await popup.getByText('90%', { exact: true }).isVisible(), true)
      await page.getByRole('meter').first().click()
      await popup.waitFor({ state: 'hidden' })
      await page.getByRole('meter').first().click()
      await popup.waitFor()
      await page.mouse.click(width - 4, 550)
      await popup.waitFor({ state: 'hidden' })
      await page.evaluate("window.renderBattery('kimi')")
      await page.getByRole('meter', { name: '구독 한도 5시간 · 99% 남음' }).first().waitFor()
      await page.evaluate("window.renderBattery('codex','different-user')")
      await page.getByRole('meter', { name: '구독 한도 1주 · 28% 남음' }).first().waitFor()
      assert.equal(reads, 4, 'account switch uses a separate cache')
      await page.evaluate("window.renderBattery('antigravity','test','Gemini 4 Neon')")
      const optIn = page.getByRole('button', { name: '구독 잔여량 조회 켜기' }).first()
      await optIn.waitFor()
      assert.equal(reads, 4, 'Antigravity CLI is not run before opt-in')
      await optIn.click()
      await page.getByRole('meter', { name: /^구독 한도 1주 · Gemini Models · 0% 남음/ }).first().waitFor()
      assert.equal(reads, 5)
      assert.equal(await page.evaluate("localStorage.getItem('mew:agent-quota-opt-in:test:antigravity')"), '1')
      await page.getByRole('meter').first().click()
      await popup.waitFor()
      assert.equal(await popup.getByText('agy CLI 계정 기준').isVisible(), true)
      assert.equal(await popup.getByText('100%', { exact: true }).isVisible(), true, 'popup keeps every group')
      const agyPopupBounds = (await popup.boundingBox())!
      assert.ok(agyPopupBounds.x >= 0 && agyPopupBounds.x + agyPopupBounds.width <= width, 'antigravity popup stays inside viewport')
      assert.ok(agyPopupBounds.width > popupBounds.width, 'popup width hugs longer group names instead of locking to one size')
      const gauges: { x: number; width: number }[] = []
      for (const groupLabel of ['5시간 · Claude and GPT models', '1주 · Gemini Models']) {
        const rowLabel = popup.getByText(groupLabel, { exact: true })
        const metrics = await rowLabel.evaluate(el => {
          const style = el.ownerDocument.defaultView!.getComputedStyle(el)
          const rect = el.getBoundingClientRect()
          const gauge = el.nextElementSibling!.getBoundingClientRect()
          const percent = el.nextElementSibling!.nextElementSibling!.getBoundingClientRect()
          return {
            scrollWidth: el.scrollWidth, clientWidth: el.clientWidth,
            height: rect.height, lineHeight: parseFloat(style.lineHeight),
            gaugeWidth: gauge.width, gaugeX: gauge.x,
            sameRow: Math.abs((rect.top + rect.height / 2) - (gauge.top + gauge.height / 2)) <= 2
              && Math.abs((rect.top + rect.height / 2) - (percent.top + percent.height / 2)) <= 2,
          }
        })
        assert.ok(metrics.scrollWidth <= metrics.clientWidth, `${groupLabel} is not truncated (${metrics.scrollWidth} <= ${metrics.clientWidth})`)
        assert.ok(metrics.height <= metrics.lineHeight * 1.5, `${groupLabel} stays on a single line`)
        assert.ok(metrics.gaugeWidth >= 60, `${groupLabel} keeps a readable gauge width (${metrics.gaugeWidth})`)
        assert.equal(metrics.sameRow, true, `${groupLabel} stays aligned with gauge and percentage`)
        gauges.push({ x: metrics.gaugeX, width: metrics.gaugeWidth })
      }
      assert.ok(Math.abs(gauges[0].x - gauges[1].x) < 1 && Math.abs(gauges[0].width - gauges[1].width) < 1, 'gauges align across rows')
      await page.screenshot({ path: path.join(os.tmpdir(), `mew-quota-antigravity-${width}.png`) })
      await popup.getByRole('button', { name: '잔여량 조회 끄기' }).click()
      await popup.waitFor({ state: 'hidden' })
      await optIn.waitFor()
      assert.equal(await page.evaluate("localStorage.getItem('mew:agent-quota-opt-in:test:antigravity')"), null)
      const longName = 'Extremely Long Provider Group Name That Exceeds A Narrow Mobile Viewport Width By Plenty Of Characters'
      await page.route('http://mew-quota.test/api/agent-runtimes/kimi/account', route => route.fulfill({
        json: { account: { runtime: 'kimi', quota: [{ remainingPercent: 55, windowMinutes: 300, resetsAt: null, name: longName }] } },
      }))
      await page.evaluate("window.renderBattery('kimi','long-label')")
      await page.getByRole('meter', { name: `구독 한도 5시간 · ${longName} · 55% 남음` }).first().waitFor()
      await page.getByRole('meter').first().click()
      await popup.waitFor()
      const longPopupBounds = (await popup.boundingBox())!
      assert.ok(longPopupBounds.x >= 0 && longPopupBounds.x + longPopupBounds.width <= width, 'oversized group name stays inside viewport')
      const longRow = await popup.getByText(`5시간 · ${longName}`, { exact: true }).evaluate(el => ({
        scrollWidth: el.scrollWidth, clientWidth: el.clientWidth,
        gaugeWidth: el.nextElementSibling!.getBoundingClientRect().width,
        percentWidth: el.nextElementSibling!.nextElementSibling!.getBoundingClientRect().width,
      }))
      assert.ok(longRow.gaugeWidth >= 60 && longRow.percentWidth > 15, 'oversized group name preserves gauge and percentage')
      if (width === 1100) assert.ok(longRow.scrollWidth <= longRow.clientWidth, 'wide viewport fits long group name without truncation')
      if (width === 390) assert.ok(longRow.scrollWidth > longRow.clientWidth, 'narrow viewport truncates only when exceeding viewport width')
      await page.keyboard.press('Escape')
      await popup.waitFor({ state: 'hidden' })
      unavailable = true
      await page.evaluate("window.renderBattery('codex','unknown')")
      await page.getByRole('img', { name: '구독 잔여량을 확인할 수 없음' }).first().waitFor()
      assert.equal(await page.getByRole('img').first().innerText(), '—')
      await page.evaluate("window.renderBattery('cursor')")
      assert.equal(await page.getByRole('meter').count(), 0)
      assert.equal(await page.getByRole('img').count(), 0)
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await browser.close() }
})
