import test from 'node:test'
import { mewpetUiFixture } from './mewpet-ui-fixture.ts'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createRequire } from 'node:module'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { mewcatAssistantMessages } from '../src/components/mewcat-assistant-copy.ts'
import { mewcatNotificationCopy } from '../src/components/mewcat-notification-copy.ts'
import { LOCALES } from '../src/i18n-locales.ts'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')
const require = createRequire(`${root}/package.json`)

type MewcatFixture = {
  setLocale: (locale: string) => void
  clearNotices: () => void
  setAssistantEnabled: (enabled: boolean) => void
}

test('Mewcat notices and header resources fit themes, open targets and stop polling when permission is revoked', { timeout: 60_000 }, async () => {
  // In-memory fixture only: no app build, server, authenticated workspace or dist changes.
  const source = `
// This fixture covers cat behavior in a fullscreen-unavailable client.
Object.defineProperty(document,'fullscreenEnabled',{value:false,configurable:true});
import React from '${require.resolve('react')}';
import {createRoot} from '${require.resolve('react-dom/client')}';
import {I18nProvider,useI18n} from '${root}/src/i18n.tsx';
import {Mewcat} from '${root}/src/components/Mewcat.tsx';
import {HeaderResources} from '${root}/src/components/header-resources.tsx';
import {SystemStatsModal} from '${root}/src/components/SystemStatsModal.tsx';
import {MewcatNotificationSettings} from '${root}/src/components/mewcat-notifications.tsx';
import {publishMewcatNotice,clearMewcatNotices,resolveMewcatNotice} from '${root}/src/utils/mewcat-notifications.ts';
localStorage.setItem('mew:locale','ko');
Math.random=()=>0.7;
window.clearNotices=clearMewcatNotices;
window.approval=key=>publishMewcatNotice({key,kind:'permission',level:'warning',source:'Codex · 승인할 프로젝트',target:{tabId:'waiting',cwd:'/workspace'}});
window.resolveApproval=resolveMewcatNotice;
window.updateNotice=()=>publishMewcatNotice({key:'updates',kind:'updates',level:'success',source:'mew · Codex · Claude · 설치된 의존성 업데이트',target:'updates'});
window.addRecent=()=>{publishMewcatNotice({key:'older',kind:'complete',level:'success',source:'Older agent'});publishMewcatNotice({key:'newer',kind:'error',level:'danger',source:'Newest agent'});};
window.addAll=()=>['complete','stopped','error','permission','cpu','memory','gpu','temperature','test'].forEach(kind=>publishMewcatNotice({key:'locale:'+kind,kind,level:'warning',source:kind==='test'?'Mewcat':'Original agent',target:'system'}));
window.complete=(source='Codex · mew')=>publishMewcatNotice({key:'completion',kind:'complete',level:'success',source,target:{tabId:'completed-agent',cwd:'/workspace'}});
window.notify=()=>publishMewcatNotice({key:'sample',kind:'memory',level:'warning',source:'95%',target:'system'});
window.addEventListener('mew:open-notification',event=>window.openedTarget=event.detail.target);
function Fixture(){window.setLocale=useI18n().setLocale;const [open,setOpen]=React.useState(false);const [allowed,setAllowed]=React.useState(true);const [assistantEnabled,setAssistantEnabled]=React.useState(true);const [petKey,setPetKey]=React.useState(0);window.remountCat=()=>setPetKey(key=>key+1);window.setAllowed=setAllowed;window.setAssistantEnabled=setAssistantEnabled;return <><header style={{height:48,display:"flex",justifyContent:"flex-end"}}>{allowed&&<HeaderResources onOpen={()=>setOpen(true)}/>}</header><div style={{padding:24,maxWidth:480}}><MewcatNotificationSettings/></div><Mewcat key={petKey} skin="mew" assistant={{account:'mewcat-ui',enabled:assistantEnabled,runtime:null,projectRoot:null,onAction:async()=>{},onRuntimeChange:()=>{},onConnect:()=>{}}}/>{open&&<SystemStatsModal onClose={()=>setOpen(false)}/>}</>}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const bundle = await build({ input: 'virtual:mewcat.tsx', write: false, platform: 'browser', output: { format: 'iife', codeSplitting: false }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{ name: 'fixture', async resolveId(id, importer) { if (id === 'virtual:mewcat.tsx') return id; if (id.endsWith('.css')) return 'virtual:style'; if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` } }, async load(id) { if (id === 'virtual:mewcat.tsx') return source; if (id === 'virtual:style') return ''; if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}` } }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')
  assert.ok(chunk && chunk.type === 'chunk')
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const uiSource = (await Promise.all(['mewcat-notifications.tsx', 'mewcat-resources.tsx', 'mewcat-assistant.tsx', 'header-resources.tsx', 'SystemStatsModal.tsx', 'system-processes.tsx'].map(file => fs.readFile(`${root}/src/components/${file}`, 'utf8')))).join('\n')
  const toastSource = await fs.readFile(`${root}/packages/ui/src/Toast.tsx`, 'utf8')
  const css = compiler.build((uiSource + toastSource).match(/[A-Za-z0-9_:[\]/.%!#()-]+/g) ?? [])
  const petFiles = await mewpetUiFixture()
  const browser = await connectTestBrowser()
  try {
    for (const mobile of [false, true]) for (const light of [false, true]) {
      const width = mobile ? 390 : 1280
      const page = await browser.newPage({ viewport: { width, height: mobile ? 844 : 800 }, hasTouch: mobile })
      page.setDefaultTimeout(4000)
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      let samples = 0, unavailable = false, fail = false, cpu = 24
      await page.route('http://mewcat.test/**', route => {
        if (new URL(route.request().url()).pathname === '/api/system-stats') {
          samples++
          return route.fulfill(fail ? { status: 500, json: { error: 'unavailable' } } : { json: { cpu: { usage: cpu, cores: 8, model: 'Fixture CPU', temperature: null, loadavg: [1, 1, 1] }, memory: { used: 8 * 1024 ** 3, total: 16 * 1024 ** 3, available: 8 * 1024 ** 3 }, gpus: unavailable ? [] : [{ name: 'GPU A', utilization: 12, temperature: null, memoryUsedMb: null, memoryTotalMb: null }, { name: 'GPU B', utilization: 62, temperature: null, memoryUsedMb: null, memoryTotalMb: null }], processes: [], hostname: 'mew-test', uptime: 60 } })
        }
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html ${light ? '' : 'class="dark"'}><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script>${chunk.code}</script></html>` })
      })
      await page.route('**/mewcat/**', async route => route.fulfill({ contentType: 'image/png', body: await fs.readFile(`${root}/public${new URL(route.request().url()).pathname}`) }))
      await petFiles.route(page)
      await page.goto('http://mewcat.test/')
      await page.waitForSelector('.mewcat-sprite')
      const autoOpen = page.getByRole('checkbox', { name: mewcatNotificationCopy.ko.autoOpenApproval, exact: true })
      assert.equal(await autoOpen.isChecked(), true)
      await autoOpen.uncheck()
      assert.equal(await page.evaluate("JSON.parse(localStorage.getItem('mew:notification-preferences')).autoOpenApproval"), false)
      await page.screenshot({ path: `/tmp/mew-approval-settings-${width}-${light ? 'light' : 'dark'}.png` })
      await autoOpen.check()
      const noticeOrigin = await page.evaluate(`(() => {
        const box = document.querySelector('.mewcat').getBoundingClientRect();
        window.notify();
        return { x: box.x, y: box.y };
      })()`) as { x: number; y: number }
      const bubble = page.locator('.mewcat-notifications')
      const toast = page.getByRole('status')
      await toast.getByText(mewcatNotificationCopy.ko.memory, { exact: false }).waitFor()
      assert.equal(await bubble.count(), 0)
      const box = await toast.boundingBox()
      assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.y >= 0)
      const notifiedCat = (await page.locator('.mewcat').boundingBox())!
      assert.ok(Math.abs(notifiedCat.x - noticeOrigin.x) < 3)
      for (const locale of LOCALES) {
        await page.evaluate(locale => (globalThis as unknown as MewcatFixture).setLocale(locale), locale)
        await toast.getByText(mewcatNotificationCopy[locale].memory, { exact: false }).waitFor()
      }
      await page.evaluate(() => (globalThis as unknown as MewcatFixture).setLocale('ko'))
      await page.waitForTimeout(2700)
      assert.equal(await toast.count(), 0)
      await page.evaluate('window.complete()')
      await toast.getByText(mewcatNotificationCopy.ko.complete, { exact: false }).waitFor()
      await page.evaluate("window.complete('Codex · 아주 긴 프로젝트 이름과 에이전트 이름이 함께 표시되는 작업 완료 알림')")
      assert.equal(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), true)
      await page.evaluate('window.updateNotice()')
      await toast.getByText(mewcatNotificationCopy.ko.updates, { exact: false }).waitFor()
      await page.screenshot({ path: `/tmp/mewcat-toast-${mobile ? 'mobile' : 'desktop'}-${light ? 'light' : 'dark'}.png` })
      await page.evaluate('window.clearNotices()')
      const cat = page.getByRole('button', { name: '뮤펫', exact: true })
      await cat.evaluate(el => el.addEventListener('pointerdown', () => { (el.ownerDocument.defaultView as unknown as { tappedCatX: number }).tappedCatX = el.getBoundingClientRect().x }, { once: true }))
      if (mobile) await cat.tap({ force: true, position: { x: 24, y: 35 } }); else await cat.click({ force: true, position: { x: 24, y: 35 } })
      const summary = page.getByRole('complementary', { name: '뮤펫 도우미', exact: true })
      const resources = page.locator('header').getByRole('button', { name: '시스템 자원 보기', exact: true })
      await page.locator('header button[data-tip*="CPU 24%"]').waitFor()
      assert.match(await resources.getAttribute('data-tip') ?? '', /RAM 50% · GPU 62%/)
      const resourceDescription = await resources.getAttribute('aria-describedby')
      assert.ok(resourceDescription)
      assert.equal(await page.locator(`[id="${resourceDescription}"]`).textContent(), 'CPU 24% · RAM 50% · GPU 62%')
      assert.equal(await summary.getByText('최근 알림', { exact: true }).count(), 0)
      assert.equal(await summary.getByText('최근 알림이 없어요.', { exact: true }).count(), 0)
      for (const locale of LOCALES) {
        await page.evaluate(locale => (globalThis as unknown as MewcatFixture).setLocale(locale), locale)
        const assistantCopy = mewcatAssistantMessages(locale)
        await bubble.getByText(assistantCopy['mewcat.assistant.guide'], { exact: true }).waitFor()
        assert.equal(await bubble.getAttribute('aria-label'), assistantCopy['mewcat.assistant.title'])
        assert.equal(await bubble.getByText(mewcatNotificationCopy[locale].recent, { exact: true }).count(), 0)
        assert.equal(await bubble.getByText(mewcatNotificationCopy[locale].empty, { exact: true }).count(), 0)
        assert.match(await page.locator('header button[aria-describedby]').getAttribute('data-tip') ?? '', /RAM 50%/)
      }
      await page.evaluate('window.addAll()')
      await toast.getByText(mewcatNotificationCopy[LOCALES.at(-1)!].testBody, { exact: false }).waitFor()
      await page.locator('.mewcat').click({ force: true, position: { x: 24, y: 35 } })
      for (const locale of LOCALES) {
        await page.evaluate(locale => (globalThis as unknown as MewcatFixture).setLocale(locale), locale)
        const copy = mewcatNotificationCopy[locale]
        const assistantCopy = mewcatAssistantMessages(locale)
        await bubble.getByText(assistantCopy['mewcat.assistant.guide'], { exact: true }).waitFor()
        assert.equal(await bubble.getByText(copy.complete, { exact: true }).count(), 0)
        assert.equal(await bubble.getByText('Original agent', { exact: true }).count(), 0)
        const catName = locale === 'ko' ? '뮤펫' : 'Mewpet'
        assert.equal(await page.locator('.mewcat').getAttribute('aria-label'), catName)
        assert.equal(await page.evaluate('document.documentElement.lang'), locale)
        assert.equal(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), true)
        await page.screenshot({ path: `/tmp/mewcat-locale-${locale}-${mobile ? 'mobile' : 'desktop'}-${light ? 'light' : 'dark'}.png` })
      }
      await page.evaluate(() => {
        const fixture = globalThis as unknown as MewcatFixture
        fixture.clearNotices()
        fixture.setLocale('ko')
      })
      await page.evaluate('window.addRecent()')
      assert.equal(await summary.getByText('Newest agent', { exact: true }).count(), 0)
      assert.equal(await summary.getByText('Older agent', { exact: true }).count(), 0)
      cpu = 37
      const refreshStarted = Date.now()
      await page.locator('header button[data-tip*="CPU 37%"]').waitFor({ timeout: 3000 })
      assert.ok(Date.now() - refreshStarted < 3000, 'header refreshes within its two-second cadence')
      await page.waitForTimeout(650)
      await page.screenshot({ path: `/tmp/mewcat-resources-${mobile ? 'mobile' : 'desktop'}-${light ? 'light' : 'dark'}.png` })
      const tappedCatX = await page.evaluate('window.tappedCatX') as number
      assert.ok(Math.abs((await cat.boundingBox())!.x - tappedCatX) < 1, 'opening the summary does not teleport the cat after love animation')
      const summaryBox = await summary.boundingBox()
      assert.ok(summaryBox && summaryBox.x >= 0 && summaryBox.x + summaryBox.width <= width)
      const resourceBox = (await resources.boundingBox())!
      assert.equal(resourceBox.width, mobile ? 28 : 32, 'resource button follows the shared compact header dimensions')
      assert.equal(resourceBox.height, mobile ? 28 : 32)
      assert.ok(resourceBox.y < 48)
      assert.equal(await resources.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).fontFamily), await page.locator('body').evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).fontFamily))
      const gauges = await resources.evaluate(el => {
        const win = el.ownerDocument.defaultView!
        const columns = Array.from(el.firstElementChild!.children) as (typeof el)[]
        return columns.map(column => {
          const bounds = column.getBoundingClientRect()
          const fill = column.lastElementChild!
          const label = column.firstElementChild!
          const labelBounds = label.getBoundingClientRect()
          const fillStyle = win.getComputedStyle(fill)
          return { label: label.textContent, x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, bottom: bounds.bottom, labelX: labelBounds.x + labelBounds.width / 2, labelY: labelBounds.y + labelBounds.height / 2, radius: parseFloat(win.getComputedStyle(column).borderTopLeftRadius), clip: fillStyle.clipPath, fillColor: fillStyle.backgroundColor, textColor: fillStyle.color, hidden: column.parentElement!.getAttribute('aria-hidden') }
        })
      })
      assert.deepEqual(gauges.map(gauge => gauge.label), ['C', 'R', 'G'])
      assert.ok(gauges.every((gauge, index) => gauge.height === 20 && Math.abs(gauge.width - gauges[0].width) < 1 && gauge.bottom === gauges[0].bottom && gauge.radius === 4 && Math.abs(gauge.labelX - gauge.x - gauge.width / 2) < 1 && Math.abs(gauge.labelY - gauge.y - gauge.height / 2) < 1 && gauge.hidden === 'true' && (index === 0 || gauge.x > gauges[index - 1].x + gauges[index - 1].width)), 'compact rounded gauges share a baseline and center their letters in both directions')
      gauges.forEach((gauge, index) => {
        assert.match(gauge.clip, new RegExp(`^inset\\(${[63, 50, 38][index]}% `), 'usage fills each gauge from the bottom')
        assert.equal(gauge.fillColor, light ? 'rgb(82, 82, 82)' : 'rgb(163, 163, 163)')
        assert.equal(gauge.textColor, light ? 'rgb(248, 248, 248)' : 'rgb(23, 23, 23)')
      })
      await resources.screenshot({ path: `/tmp/mew-header-resources-${mobile ? 'mobile' : 'desktop'}-${light ? 'light' : 'dark'}.png` })
      const recolored = await resources.evaluate(el => {
        const root = el.ownerDocument.documentElement
        root.style.setProperty('--color-ink-secondary', '#0f766e')
        root.style.setProperty('--color-surface', '#ffffff')
        const colors = (Array.from(el.firstElementChild!.children) as (typeof el)[]).map(column => {
          const style = el.ownerDocument.defaultView!.getComputedStyle(column.lastElementChild!)
          return { fill: style.backgroundColor, text: style.color }
        })
        root.style.removeProperty('--color-ink-secondary')
        root.style.removeProperty('--color-surface')
        return colors
      })
      assert.ok(recolored.every(color => color.fill === 'rgb(15, 118, 110)' && color.text === 'rgb(255, 255, 255)'), 'all gauges follow changed theme secondary text and surface colors immediately')
      if (!mobile) {
        await resources.hover()
        await page.getByRole('tooltip').getByText('CPU 37% · RAM 50% · GPU 62%', { exact: false }).waitFor()
      }
      assert.equal(await summary.getByText('C', { exact: true }).count(), 0)
      await summary.getByRole('button', { name: '닫기', exact: true }).click()
      await resources.click()
      await page.getByText('mew-test ·', { exact: false }).waitFor()
      await page.keyboard.press('Escape')
      await page.getByText('mew-test ·', { exact: false }).waitFor({ state: 'detached' })
      const closedSamples = samples
      await page.waitForTimeout(2100)
      assert.ok(samples > closedSamples, 'header keeps polling while the pet summary is closed')
      await page.evaluate('window.clearNotices()')
      await cat.focus(); await page.keyboard.press('Enter')
      await summary.waitFor()
      await page.locator('header button[data-tip*="CPU 37%"]').waitFor()
      unavailable = true
      await page.locator('header button[data-tip*="GPU —"]').waitFor()
      assert.match(await resources.locator(':scope > span > span').nth(2).locator('span').last().getAttribute('style') ?? '', /inset\(100% /)
      fail = true
      await page.waitForFunction("document.querySelector('header button')?.getAttribute('data-tip') === '자원 현황을 불러오지 못했습니다'")
      assert.equal(await page.locator(`[id="${resourceDescription}"]`).textContent(), 'CPU — · RAM — · GPU —')
      assert.ok((await resources.locator(':scope > span > span > span:last-child').evaluateAll(fills => fills.map(fill => fill.getAttribute('style')))).every(style => style?.includes('inset(100% ')), 'failed samples clear every gauge')
      await page.keyboard.press('Escape')
      await summary.waitFor({ state: 'detached' })
      // Freeze roaming so edge positions and the tail can be checked exactly.
      await page.clock.install()
      await page.clock.pauseAt(new Date(Date.now() + 1000))
      for (const targetX of [0, (width - 48) / 2, width - 48]) {
        const before = (await cat.boundingBox())!
        await page.mouse.move(before.x + 24, before.y + 35)
        await page.mouse.down()
        await page.mouse.move(targetX + 24, before.y + 35)
        await page.clock.runFor(160)
        await page.mouse.up()
        await page.clock.runFor(32)
        const clicked = (await cat.boundingBox())!
        assert.ok(Math.abs(clicked.x - targetX) < 3, 'drag reaches the requested edge')
        // A zero-distance edge move is a tap and may already have opened the bubble.
        if (await cat.getAttribute('aria-expanded') !== 'true') { await cat.focus(); await page.keyboard.press('Enter') }
        await summary.waitFor()
        await page.waitForFunction("document.querySelector('.mewcat').getAttribute('aria-expanded') === 'true'")
        await page.clock.runFor(800)
        const still = (await cat.boundingBox())!
        assert.ok(Math.abs(still.x - clicked.x) < 1, `cat stays where clicked: ${JSON.stringify({targetX, clicked, still, activity: await cat.getAttribute('data-activity')})}`)
        const positioned = (await summary.boundingBox())!
        assert.ok(positioned.x >= 0 && positioned.x + positioned.width <= width && positioned.y >= 0)
        const tail = await summary.evaluate(el => {
          const style = el.ownerDocument.defaultView!.getComputedStyle(el, '::after')
          return el.getBoundingClientRect().left + 1 + parseFloat(style.left)
        })
        assert.ok(Math.abs(tail - (still.x + still.width / 2)) <= 8, 'tail tracks the cat when the bubble is clamped at the edge')
        await page.screenshot({ path: `/tmp/mewcat-anchor-${width}-${light ? 'light' : 'dark'}-${Math.round(targetX)}.png` })
        await page.keyboard.press('Escape')
        await summary.waitFor({ state: 'detached' })
      }
      await page.evaluate('window.setAllowed(false)')
      await page.locator('.mewcat').click({ force: true, position: { x: 24, y: 35 } })
      await summary.waitFor()
      assert.equal(await summary.getByRole('button', { name: '시스템 자원 보기', exact: true }).count(), 0, 'notifications remain available without resource permission')
      assert.equal(await resources.count(), 0, 'header hides without resource permission')
      const deniedSamples = samples
      await page.clock.runFor(1000)
      assert.equal(samples, deniedSamples, 'no resource requests without permission')
      // A new request replaces an open assistant bubble and stays active until answered.
      await page.evaluate("window.approval('approval-resource')")
      await toast.getByText(mewcatNotificationCopy.ko.permission, { exact: false }).waitFor()
      assert.equal(await summary.count(), 0)
      assert.equal(await bubble.count(), 0)
      await page.screenshot({ path: `/tmp/mew-approval-pet-${width}-${light ? 'light' : 'dark'}.png` })
      await page.evaluate("window.resolveApproval('approval-resource')")
      await bubble.waitFor({ state: 'detached' })
      // Without assistant permission, clicking Mewpet does not open a popup.
      await page.evaluate(() => (globalThis as unknown as MewcatFixture).setAssistantEnabled(false))
      await page.locator('.mewcat').click({ force: true, position: { x: 24, y: 35 } })
      assert.equal(await bubble.count(), 0)
      await page.evaluate(() => (globalThis as unknown as MewcatFixture).setAssistantEnabled(true))
      // Fullscreen onboarding yields to an actual approval, then resumes afterwards.
      await page.evaluate("Object.defineProperty(document,'fullscreenEnabled',{value:true});document.documentElement.requestFullscreen=async()=>{};window.remountCat()")
      await page.clock.runFor(32)
      await bubble.getByText(mewcatNotificationCopy.ko.fullscreenGuide, { exact: true }).waitFor()
      await page.evaluate("window.approval('approval-guide')")
      await page.clock.runFor(32)
      await toast.getByText(mewcatNotificationCopy.ko.permission, { exact: false }).waitFor()
      await page.evaluate("window.resolveApproval('approval-guide')")
      await bubble.getByText(mewcatNotificationCopy.ko.fullscreenGuide, { exact: true }).waitFor()
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await browser.close(); await petFiles.close() }
})
