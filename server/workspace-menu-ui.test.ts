import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')
test('workspace menu groups compact actions, limits notification previews, and preserves keyboard/touch navigation', { timeout: 60_000 }, async t => {
  const source = `import React from 'react';import {createRoot} from 'react-dom/client';
import {I18nProvider,useI18n} from '${root}/src/i18n.tsx';
import {HeaderMenu} from '${root}/src/components/HeaderMenu.tsx';
import {publishMewcatNotice,setNotificationPreferences,clearMewcatNotices} from '${root}/src/utils/mewcat-notifications.ts';
window.actions=[];window.clearNotices=clearMewcatNotices;window.setNotificationPreferences=setNotificationPreferences;
window.addEventListener('mew:open-notification',e=>window.actions.push(e.detail.source));
for(let i=0;i<6;i++)publishMewcatNotice({key:'notice-'+i,kind:'error',level:i===1?'danger':'success',source:'Agent '+i,target:{tabId:'agent-'+i,cwd:'/work/Agent '+i},...(i===5?{summary:'알림을 고쳤습니다.'}:{})});
function Fixture(){const {setLocale}=useI18n();window.setLocale=setLocale;const items=[
...['원격 데스크톱','원격 브라우저','서버 파일 탐색기','예약 작업'].map((label,i)=>({id:'tool'+i,group:'tools',label,icon:null,hint:i===2?'Alt+E':i===3?'Alt+S':undefined,onSelect:()=>window.actions.push(label)})),
...['업데이트','Mewlink','설정'].map((label,i)=>({id:'mew'+i,group:'mew',label,icon:null,hint:i===0?'Ctrl+U':undefined,onSelect:()=>window.actions.push(label)}))];return <><header className="flex h-10 justify-end px-2"><HeaderMenu notifications account={{email:'alex@example.test',displayName:'Alex Kim',avatarDataUrl:'data:image/png;base64,broken',mfaMissing:true,onSelect:()=>window.actions.push('profile')}} items={items}/></header><main tabIndex={-1}>Workspace</main><div className="mobile-dock fixed inset-x-0 bottom-0 h-12 md:hidden">Dock</div></>}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const bundle = await build({ input: 'virtual:workspace-menu.tsx', write: false, platform: 'browser', output: { format: 'iife' }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{ name: 'fixture', resolveId(id) { if (id === 'virtual:workspace-menu.tsx') return id; if (id.endsWith('.css')) return 'virtual:style' }, load(id) { if (id === 'virtual:workspace-menu.tsx') return source; if (id === 'virtual:style') return '' } }] })
  const files = ['src/components/HeaderMenu.tsx', 'src/components/header-menu-popup.tsx', 'src/components/header-notifications.tsx', 'packages/ui/src/dialog-frame.tsx']
  const content = source + (await Promise.all(files.map(file => fs.readFile(path.join(root, file), 'utf8')))).join('\n')
  const compiler = await compile(await fs.readFile(path.join(root, 'src/index.css'), 'utf8'), { base: path.join(root, 'src'), onDependency() {} })
  const css = compiler.build([...new Set(content.match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))]) + await fs.readFile(path.join(root, 'src/components/workspace-menu.css'), 'utf8')
  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  for (const width of [1100, 390, 320]) for (const dark of [false, true]) {
    const page = await browser.newPage({ viewport: { width, height: 740 }, hasTouch: width < 768 })
    page.setDefaultTimeout(4000)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.addInitScript("localStorage.setItem('mew:locale','ko')")
    await page.route('http://mew-workspace-menu.test/**', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="${dark ? 'dark' : ''}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script>${bundle.output.find(item => item.type === 'chunk')!.code}</script></html>` }))
    await page.goto('http://mew-workspace-menu.test/')
    const trigger = page.getByRole('button', { name: '메뉴', exact: true })
    assert.equal(await page.locator('header [data-menu-notification-count]').innerText(), '6')
    assert.equal(await page.locator('header button').count(), 1, 'notifications share the hamburger trigger')
    assert.equal(await trigger.getAttribute('aria-describedby'), 'workspace-menu-notification-count')
    assert.equal(await page.locator('#workspace-menu-notification-count').innerText(), '읽지 않은 알림: 6')
    await trigger.click()
    const menu = page.locator('[data-workspace-menu]')
    await menu.waitFor()
    assert.equal(await menu.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).animationName), 'mew-workspace-menu-enter')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    assert.equal(await menu.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).animationName), 'none', 'reduced motion disables the entrance animation')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await menu.evaluate(el => el.getAnimations().forEach((animation: { finish(): void }) => animation.finish()))
    assert.deepEqual(await menu.getByRole('group').evaluateAll(elements => elements.map(el => el.getAttribute('aria-label'))), ['사용자 및 계정', '알림', '도구', 'Mew'])
    assert.equal(await menu.locator('[data-menu-notice]').count(), 4)
    assert.equal(await menu.locator('[data-workspace-zoom-section]').evaluate(el => {
      const style = el.ownerDocument.defaultView!.getComputedStyle(el)
      const body = el.nextElementSibling
      const close = el.querySelector('[data-workspace-row="close"]')
      return el === el.parentElement?.firstElementChild
        && body?.classList.contains('mew-workspace-menu-body')
        && body.firstElementChild?.getAttribute('aria-label') === '사용자 및 계정'
        && el.ownerDocument.defaultView!.getComputedStyle(body).borderTopStyle !== 'none'
        && style.backgroundColor === 'rgba(0, 0, 0, 0)'
        && !!close && el.ownerDocument.defaultView!.getComputedStyle(close).backgroundColor === 'rgba(0, 0, 0, 0)'
    }), true)
    assert.equal(await menu.locator('[data-menu-notice]').first().innerText(), 'Agent 1\n에이전트에서 오류가 발생했어요', 'urgent notices stay first')
    assert.equal(await menu.locator('[data-menu-notice]').nth(1).innerText(), 'Agent 5\n알림을 고쳤습니다.', 'the reply sentence replaces the status')
    assert.equal(await menu.locator('img').count(), 0, 'broken profile images recover to initials')
    assert.equal(await menu.locator('.mew-workspace-menu-avatar').innerText(), 'AL')
    const mfaBadge = menu.locator('[data-account-mfa-warning]')
    assert.equal(await mfaBadge.isVisible(), true, 'missing 2FA shows warning badge on account row')
    if (width >= 768) {
      await mfaBadge.hover()
      await page.getByRole('tooltip').filter({ hasText: '2단계 인증을 등록해 계정을 보호하세요' }).waitFor()
    }
    for (const row of await menu.locator('[data-header-menu-item]').all()) assert.equal((await row.boundingBox())!.height, width < 768 ? 36 : 32)
    for (const row of await menu.locator('[data-menu-notice]').all()) assert.ok((await row.boundingBox())!.height <= 40)
    const bounds = (await menu.boundingBox())!
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width)
    assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= (width < 768 ? 688 : 740))
    await page.screenshot({ path: `/tmp/mew-workspace-menu-${width}-${dark ? 'dark' : 'light'}.png` })
    if (width < 768) {
      const row = menu.locator('[data-workspace-zoom-section]')
      const close = row.getByRole('menuitem', { name: '닫기', exact: true })
      const body = menu.locator('.mew-workspace-menu-body')
      for (let step = 0; step < 5; step++) await row.locator('[data-workspace-row="zoom"]').last().tap()
      assert.equal(await row.locator('[data-workspace-row="zoom-value"]').innerText(), '200%')
      assert.ok((await row.boundingBox())!.height <= 88)
      assert.ok(await row.evaluate(el => el.scrollWidth <= el.clientWidth))
      const before = (await close.boundingBox())!
      await body.evaluate(el => { el.scrollTop = el.scrollHeight })
      assert.ok(await body.evaluate(el => el.scrollTop > 0))
      assert.ok(Math.abs((await close.boundingBox())!.y - before.y) < 2)
      await page.touchscreen.tap(before.x + before.width / 2, before.y + before.height / 2)
      await menu.waitFor({ state: 'detached' })
      await trigger.tap()
      await menu.locator('[data-workspace-row="zoom-value"]').tap()
    }
    await page.keyboard.press('End')
    assert.equal(await menu.getByRole('menuitem', { name: '설정', exact: true }).evaluate(el => el === el.ownerDocument.activeElement), true)
    await page.keyboard.press('Home')
    assert.equal(await menu.getByRole('menuitem', { name: '축소', exact: true }).evaluate(el => el === el.ownerDocument.activeElement), true)
    await menu.getByRole('menuitem', { name: '전체', exact: true }).click()
    await menu.waitFor({ state: 'detached' })
    const history = page.getByRole('dialog', { name: '알림', exact: true })
    await history.waitFor()
    assert.equal(await history.locator('li').count(), 6)
    await history.getByRole('button', { name: '닫기', exact: true }).click()
    assert.equal(await trigger.evaluate(el => el === el.ownerDocument.activeElement), true)
    await trigger.click()
    const dismiss = menu.getByRole('menuitem', { name: '알림 닫기: Agent 1', exact: true })
    await dismiss.focus(); await dismiss.press('Enter')
    await menu.locator('[data-menu-notice]').nth(1).getByRole('menuitem').first().evaluate(el => new Promise<void>(resolve => el.ownerDocument.defaultView!.requestAnimationFrame(() => resolve())))
    assert.equal(await menu.evaluate(el => el.contains(el.ownerDocument.activeElement)), true, 'keyboard acknowledgment retains menu focus')
    assert.equal(await menu.locator('[data-menu-notice]').count(), 4, 'dismissal reveals the next queued notification')
    assert.equal(await page.locator('[data-menu-notification-count]').innerText(), '5')
    await menu.locator('[data-menu-notice]').first().getByRole('menuitem').first().click()
    await menu.waitFor({ state: 'detached' })
    assert.deepEqual(await page.evaluate('window.actions'), ['Agent 5'])
    await trigger.click()
    await menu.getByRole('menuitem', { name: '모두 확인', exact: true }).click()
    await menu.getByText('새 알림이 없습니다', { exact: true }).waitFor()
    assert.equal(await page.locator('[data-menu-notification-count]').count(), 0)
    assert.equal(await menu.getByRole('menuitem', { name: '모두 확인', exact: true }).isDisabled(), true)
    for (const [locale, group] of [['en', 'User & Account'], ['zh-CN', '用户与账户'], ['ja', 'ユーザーとアカウント']]) {
      await page.evaluate(`window.setLocale('${locale}')`)
      await menu.getByRole('group', { name: group, exact: true }).waitFor()
    }
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'detached' })
    if (width === 1100 && !dark) {
      await page.evaluate("window.setLocale('en')")
      await page.getByRole('button', { name: 'Menu', exact: true }).click()
      await menu.getByRole('menuitem', { name: 'Zoom in', exact: true }).click()
      assert.equal(await menu.getByRole('menuitem', { name: 'Reset zoom', exact: true }).innerText(), '110%')
      assert.equal(await page.locator('html').evaluate(el => el.style.zoom), '110%')
      const zoomBounds = (await menu.boundingBox())!
      assert.ok(zoomBounds.x >= 0 && zoomBounds.x + zoomBounds.width <= width)
      assert.equal(await page.evaluate("localStorage.getItem('mew:workspace-zoom')"), '110')
      await menu.getByRole('menuitem', { name: 'Zoom out', exact: true }).click()
      assert.equal(await menu.getByRole('menuitem', { name: 'Reset zoom', exact: true }).innerText(), '100%')
      await menu.getByRole('menuitem', { name: 'Zoom out', exact: true }).click()
      await menu.getByRole('menuitem', { name: 'Reset zoom', exact: true }).click()
      assert.equal(await menu.getByRole('menuitem', { name: 'Reset zoom', exact: true }).innerText(), '100%')
    }
    if (width === 1100 && dark) {
      await page.evaluate("window.setLocale('ko')")
      await trigger.click()
      await menu.waitFor()
      await menu.locator('[data-account-mfa-warning]').hover()
      await page.getByRole('tooltip').filter({ hasText: '2단계 인증을 등록해 계정을 보호하세요' }).waitFor()
      await page.screenshot({ path: '/tmp/mew-workspace-menu-mfa-warning-dark.png' })
      await page.keyboard.press('Escape')
      await menu.waitFor({ state: 'detached' })
    }
    assert.deepEqual(errors, [])
    await page.close()
  }
})
