import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'
import { webhookGuidePlugin } from './webhook-guide-plugin.ts'

const root = path.resolve(import.meta.dirname, '..')

test('notification settings gear beside View all opens notification settings and manages Web Push and webhooks', { timeout: 60_000 }, async t => {
  const source = `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nProvider, useI18n } from '${root}/src/i18n.tsx';
import { HeaderMenu } from '${root}/src/components/HeaderMenu.tsx';
import { SettingsModal } from '${root}/src/components/SettingsModal.tsx';
import { publishMewcatNotice } from '${root}/src/utils/mewcat-notifications.ts';

publishMewcatNotice({ key: 'bg-complete', kind: 'complete', level: 'success', source: 'Antigravity · mew-ide', target: { tabId: 'tab-1', cwd: '/work' } });

function Fixture() {
  const { setLocale } = useI18n();
  window.setLocale = setLocale;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sectionRequest, setSectionRequest] = useState({ section: 'appearance', id: 0 });
  const openNotificationSettings = () => {
    setSectionRequest(prev => ({ section: 'notifications', id: prev.id + 1 }));
    setSettingsOpen(true);
  };
  return (
    <>
      <header className="flex h-10 justify-end px-2">
        <HeaderMenu
          notifications
          onOpenNotificationSettings={openNotificationSettings}
          items={[{ id: 'settings', group: 'mew', label: '설정', icon: null, onSelect: () => setSettingsOpen(true) }]}
        />
      </header>
      {settingsOpen && (
        <SettingsModal
          sectionRequest={sectionRequest}
          canEditIgnore={false}
          fontPreferences={{ ui: 'Arial', markdown: 'Arial', mono: 'monospace' }}
          mewcatSkin={null}
          onFontPreferencesChange={() => {}}
          onMewcatSkinChange={() => {}}
          onClose={() => { setSettingsOpen(false); setSectionRequest(prev => ({ ...prev, id: 0 })); }}
        />
      )}
    </>
  );
}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture /></I18nProvider>);
`

  const bundle = await build({
    input: 'virtual:notif-settings-ui.tsx',
    write: false,
    platform: 'browser',
    onLog(level, log, handler) { if (log.code !== 'MODULE_LEVEL_DIRECTIVE') handler(level, log) },
    output: { format: 'iife', codeSplitting: false },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    plugins: [webhookGuidePlugin(), {
      name: 'fixture',
      resolveId(id) {
        if (id === 'virtual:notif-settings-ui.tsx') return id
        if (id.endsWith('.css')) return 'virtual:style'
      },
      load(id) {
        if (id === 'virtual:notif-settings-ui.tsx') return source
        if (id === 'virtual:style') return ''
      },
    }],
  })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const files = [
    'src/components/HeaderMenu.tsx',
    'src/components/header-menu-popup.tsx',
    'src/components/header-notifications.tsx',
    'src/components/SettingsModal.tsx',
    'src/components/mewcat-notifications.tsx',
    'src/components/notification-channels-settings.tsx',
    'src/components/webhook-settings.tsx',
    'packages/ui/src/dialog-frame.tsx',
    'packages/ui/src/select-field.tsx',
  ]
  const content = source + (await Promise.all(files.map(file => fs.readFile(path.join(root, file), 'utf8')))).join('\n')
  const compiler = await compile(await fs.readFile(path.join(root, 'src/index.css'), 'utf8'), { base: path.join(root, 'src'), onDependency() {} })
  const css = compiler.build([...new Set(content.match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
    + await fs.readFile(path.join(root, 'src/components/workspace-menu.css'), 'utf8')

  const guides = new Map<string, string>()
  for (const item of bundle.output) {
    if (item.type === 'asset' && item.fileName.startsWith('guides/')) guides.set('/' + item.fileName, String(item.source))
  }
  assert.equal(guides.size, 4)

  const browser = await connectTestBrowser()
  t.after(() => browser.close())

  for (const [width, dark] of [[1100, true], [390, false], [320, true]] as const) {
    const page = await browser.newPage({ viewport: { width, height: 800 }, hasTouch: width < 768 })
    page.setDefaultTimeout(5000)
    const errors: string[] = []
    page.on('pageerror', err => errors.push(err.message))
    await page.addInitScript("localStorage.setItem('mew:locale','ko')")

    let missingConfig = width === 390
    let owner = true
    await page.context().route('http://mew-notif-ui.test/guides/**', route => {
      const body = guides.get(new URL(route.request().url()).pathname)
      return route.fulfill({ status: body ? 200 : 404, contentType: 'text/html', body })
    })
    let settingsState = {
      pushEnabled: true,
      pushOnlyWhenAway: true,
      pushShowSource: true,
      pushShowPreview: true,
      pushEvents: ['complete', 'permission', 'error', 'stopped'],
      webhookOnlyWhenAway: false,
      hostDesktopEnabled: false,
      hostDesktopOnlyWhenAway: true,
      locale: 'ko',
    }
    const subscriptions = [{
      id: 'sub-1',
      label: 'iPhone · Safari',
      endpointHost: 'web.push.apple.com',
      endpointHash: 'abc123',
      createdAt: Date.now(),
    }]
    let webhooks: Array<{
      id: string; name: string; format: string; resolvedFormat: string; urlPreview: string; enabled: boolean; onlyWhenAway: boolean
      events: string[]; hasSecret: boolean; headers: Array<{ name: string; valueMask: string }>; createdAt: number; updatedAt: number
      lastStatus?: { ok: boolean; statusCode: number; at: number; durationMs?: number; attempts?: number }
      recentDeliveries: Array<{ id: string; event: string; ok: boolean; statusCode?: number; durationMs?: number; attempts?: number; at: number }>
    }> = []

    await page.route('http://mew-notif-ui.test/**', async route => {
      const req = route.request()
      const pathname = new URL(req.url()).pathname
      if (pathname === '/api/notifications/config') {
        if (missingConfig) return route.fulfill({ status: 404, json: {} })
        return route.fulfill({ json: { vapidPublicKey: 'BPtestPublicKey1234', settings: settingsState, subscriptions, webhooks, canManageWebhooks: owner, hostDesktopSupported: true, hostDesktopPlatform: 'macOS' } })
      }
      if (pathname === '/api/notifications/settings' && req.method() === 'PUT') {
        settingsState = { ...settingsState, ...req.postDataJSON() }
        return route.fulfill({ json: { settings: settingsState } })
      }
      if (pathname === '/api/notifications/push/test' && req.method() === 'POST') {
        return route.fulfill({ json: { sent: 1, failed: 0, removed: 0, results: [{ id: 'sub-1', label: 'iPhone · Safari', ok: true, statusCode: 201 }] } })
      }
      if (pathname === '/api/notifications/desktop/test' && req.method() === 'POST') {
        return route.fulfill({ json: { ok: true } })
      }
      if (pathname === '/api/notifications/webhooks' && req.method() === 'POST') {
        const body = req.postDataJSON()
        const created = {
          id: 'wh-1',
          name: body.name || 'Discord',
          format: body.format || 'auto',
          resolvedFormat: 'discord',
          urlPreview: 'https://discord.com…9876',
          enabled: true,
          onlyWhenAway: body.onlyWhenAway === true,
          events: body.events || ['complete', 'permission', 'error', 'stopped'],
          hasSecret: !!body.secret,
          headers: Object.entries(body.headers ?? {}).map(([name, value]) => ({ name, valueMask: `****${String(value).slice(-4)}` })),
          createdAt: Date.now(),
          updatedAt: Date.now(),
          recentDeliveries: [],
        }
        webhooks = [...webhooks, created]
        return route.fulfill({ json: { webhook: created } })
      }
      if (pathname === '/api/notifications/webhooks/wh-1' && req.method() === 'PUT') {
        const body = req.postDataJSON()
        assert.equal(body.url, undefined)
        assert.equal(body.secret, undefined)
        webhooks = webhooks.map(hook => ({ ...hook, enabled: body.enabled, onlyWhenAway: body.onlyWhenAway ?? hook.onlyWhenAway }))
        return route.fulfill({ json: { webhook: webhooks[0] } })
      }
      if (pathname === '/api/notifications/webhooks/wh-1/test' && req.method() === 'POST') {
        const status = { ok: true, statusCode: 204, durationMs: 85, attempts: 1, at: Date.now() }
        webhooks = webhooks.map(item => item.id === 'wh-1'
          ? { ...item, lastStatus: status, recentDeliveries: [{ id: 'del-1', event: 'test', ...status }, ...item.recentDeliveries] }
          : item)
        return route.fulfill({ json: status })
      }
      if (pathname === '/api/notifications/webhooks/wh-1' && req.method() === 'DELETE') {
        webhooks = webhooks.filter(item => item.id !== 'wh-1')
        return route.fulfill({ json: { ok: true, removed: true } })
      }
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html class="${dark ? 'dark' : ''}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script>${chunk.code}</script></html>`,
      })
    })

    await page.goto('http://mew-notif-ui.test/')
    const menuTrigger = page.getByRole('button', { name: '메뉴', exact: true })
    await menuTrigger.click()
    const menu = page.locator('[data-workspace-menu]')
    await menu.waitFor()

    // Gear icon button sits to the right of "전체" and "모두 확인" on the same heading row.
    const viewAll = menu.getByRole('menuitem', { name: '전체', exact: true })
    const clearAll = menu.getByRole('menuitem', { name: '모두 확인', exact: true })
    const gear = menu.getByRole('menuitem', { name: '알림 설정', exact: true })
    await gear.waitFor()
    const viewAllBox = (await viewAll.boundingBox())!
    const clearAllBox = (await clearAll.boundingBox())!
    const gearBox = (await gear.boundingBox())!
    assert.ok(clearAllBox.x >= viewAllBox.x + viewAllBox.width - 1, 'clear all button sits to the right of All')
    assert.ok(gearBox.x >= clearAllBox.x + clearAllBox.width - 1, 'gear button sits to the right of clear all')
    assert.ok(Math.abs((gearBox.y + gearBox.height / 2) - (viewAllBox.y + viewAllBox.height / 2)) <= 3, 'gear aligns vertically with All')

    // Clicking the gear closes the menu and opens Settings straight on the Notifications section.
    await gear.click()
    await menu.waitFor({ state: 'detached' })
    const dialog = page.getByRole('dialog', { name: '설정', exact: true })
    await dialog.waitFor()
    if (missingConfig) {
      await dialog.getByRole('alert').filter({ hasText: /Mew 서버 버전/ }).waitFor()
      missingConfig = false
      await dialog.getByRole('button', { name: '다시 시도' }).click()
    }
    await dialog.getByRole('heading', { name: '백그라운드 웹 푸시', exact: true }).waitFor()
    await dialog.getByRole('heading', { name: '웹훅 발송', exact: true }).waitFor()
    assert.equal(await dialog.locator('select').count(), 0, 'no native select elements allowed')

    const webhooksSection = dialog.getByRole('region', { name: '웹훅 발송' })
    const guide = webhooksSection.getByRole('link', { name: '설정 가이드' })
    await guide.waitFor()
    assert.equal(await dialog.locator('h3').first().textContent(), '웹훅 발송')
    assert.equal(await guide.getAttribute('target'), '_blank')
    assert.equal(await guide.getAttribute('rel'), 'noopener noreferrer')

    // Registered push device is shown, setup guide expands, and host desktop alert works.
    await dialog.getByText('iPhone · Safari').waitFor()
    await dialog.getByText('모바일·데스크탑 탭 닫힘 알림 가이드').click()
    await dialog.getByText(/macOS Safari/).waitFor()
    const awayToggle = dialog.getByRole('checkbox', { name: '자리를 비웠을 때만 푸시', exact: true })
    assert.equal(await awayToggle.isChecked(), true)
    await awayToggle.uncheck()
    assert.equal(settingsState.pushOnlyWhenAway, false)
    const preview = dialog.getByRole('checkbox', { name: /답변 첫 문장 표시/ })
    assert.equal(await preview.isChecked(), true)
    await preview.uncheck()
    assert.equal(settingsState.pushShowPreview, false)

    await dialog.getByRole('checkbox', { name: '브라우저가 닫혀도 이 컴퓨터 OS 알림 표시', exact: true }).check()
    assert.equal(settingsState.hostDesktopEnabled, true)
    await dialog.getByRole('button', { name: 'OS 알림 테스트', exact: true }).click()
    await dialog.getByText('호스트 OS 알림을 보냈습니다.').waitFor()

    // The guide opens separately and leaves the unsaved webhook intact.
    await dialog.getByRole('button', { name: '웹훅 추가', exact: true }).click()
    assert.equal(await dialog.locator('select').count(), 0, 'webhook format uses custom SelectField')
    assert.equal(await webhooksSection.getByRole('link').count(), 1)
    await dialog.getByLabel('이름', { exact: true }).fill('내 디스코드')
    await dialog.getByLabel('웹훅 URL', { exact: true }).fill('https://discord.com/api/webhooks/123/secret9876')
    assert.equal(await dialog.locator('[data-webhook-guide]').count(), 0)
    const [guidePage] = await Promise.all([page.waitForEvent('popup'), guide.click()])
    assert.equal(guidePage.url(), 'http://mew-notif-ui.test/guides/webhooks-ko.html')
    await guidePage.getByRole('heading', { name: '웹훅 알림 설정하기' }).waitFor({ timeout: 5000 })
    assert.equal(await guidePage.evaluate('document.documentElement.scrollWidth <= innerWidth'), true)
    assert.equal(await guidePage.evaluate('window.opener'), null)
    await guidePage.close()
    assert.equal(await dialog.getByLabel('이름', { exact: true }).inputValue(), '내 디스코드')
    assert.equal(await dialog.getByLabel('웹훅 URL', { exact: true }).inputValue(), 'https://discord.com/api/webhooks/123/secret9876')
    await dialog.getByRole('button', { name: '헤더 추가', exact: true }).click()
    await dialog.getByLabel('헤더 이름 (예: X-API-Key)', { exact: true }).fill('X-Env')
    await dialog.getByLabel('헤더 값', { exact: true }).fill('prod-1234')
    await dialog.getByRole('button', { name: '저장', exact: true }).click()
    await dialog.getByText('내 디스코드').waitFor()
    await dialog.getByText('https://discord.com…9876').waitFor()

    await dialog.getByRole('button', { name: '웹훅 편집: 내 디스코드' }).click()
    assert.equal(await dialog.getByLabel('웹훅 URL', { exact: true }).inputValue(), '')
    await guide.waitFor()
    await dialog.getByRole('checkbox', { name: '자리를 비웠을 때만 발송', exact: true }).check()
    await dialog.getByRole('button', { name: '저장', exact: true }).click()
    await dialog.getByRole('button', { name: '웹훅 추가', exact: true }).waitFor()
    assert.equal(webhooks[0].onlyWhenAway, true)
    await dialog.getByRole('checkbox', { name: '사용: 내 디스코드' }).click()
    await dialog.getByRole('checkbox', { name: '사용: 내 디스코드', checked: false }).waitFor()
    assert.equal(webhooks[0].enabled, false)
    await dialog.getByRole('checkbox', { name: '사용: 내 디스코드' }).click()
    await dialog.getByRole('checkbox', { name: '사용: 내 디스코드', checked: true }).waitFor()
    assert.equal(webhooks[0].enabled, true)
    await dialog.getByRole('button', { name: '테스트 발송: 내 디스코드', exact: true }).click()
    await dialog.getByText(/테스트 웹훅을 보냈습니다.*204/).waitFor()
    await dialog.getByRole('button', { name: '최근 전송 기록: 내 디스코드', exact: true }).click()
    await dialog.getByText('85ms').waitFor()

    // Ensure no horizontal overflow on narrow mobile widths.
    assert.equal(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), true)

    await dialog.getByRole('button', { name: '웹훅 삭제: 내 디스코드', exact: true }).click()
    await dialog.getByText('등록된 웹훅이 없습니다.').waitFor()

    // Verify all 4 locales render cleanly while open.
    for (const [locale, dialogName, heading] of [['en', 'Settings', 'Webhooks'], ['ja', '設定', 'Webhook 配信'], ['zh-CN', '设置', 'Webhook 推送']] as const) {
      await page.evaluate(loc => { (globalThis as unknown as { setLocale(value: string): void }).setLocale(loc) }, locale)
      const localized = page.getByRole('dialog', { name: dialogName, exact: true })
      await localized.getByRole('heading', { name: heading, exact: true }).waitFor()
      const href = await localized.getByRole('region', { name: heading }).getByRole('link').getAttribute('href')
      assert.equal(href, `./guides/webhooks-${locale}.html`)
      assert.ok(guides.get(href.slice(1))?.includes(`<html lang="${locale}">`))
    }
    await page.evaluate(() => { (globalThis as unknown as { setLocale(value: string): void }).setLocale('ko') })

    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })

    // Also verify the gear button inside the full notification history dialog.
    await menuTrigger.click()
    await menu.getByRole('menuitem', { name: '전체', exact: true }).click()
    const historyDialog = page.getByRole('dialog', { name: '알림', exact: true })
    await historyDialog.waitFor()
    await historyDialog.getByRole('button', { name: '알림 설정', exact: true }).click()
    await historyDialog.waitFor({ state: 'detached' })
    await dialog.waitFor()
    await dialog.getByRole('heading', { name: '웹훅 발송', exact: true }).waitFor()

    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    owner = false
    await menuTrigger.click()
    await gear.click()
    await dialog.getByRole('heading', { name: '백그라운드 웹 푸시' }).waitFor()
    assert.equal(await webhooksSection.count(), 0)
    assert.deepEqual(errors, [])
    await page.close()
  }
})
