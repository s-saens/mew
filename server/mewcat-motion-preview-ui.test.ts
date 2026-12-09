import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'
import { mewpetUiFixture } from './mewpet-ui-fixture.ts'

const root = path.resolve(import.meta.dirname, '..')

test('Clicking motion images in Mewcat skin editor switches live motions and previews unsaved drafts', { timeout: 90_000 }, async () => {
  const source = `
import React,{useState} from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {I18nProvider} from '${root}/src/i18n.tsx';
import {Mewcat} from '${root}/src/components/Mewcat.tsx';
import {SettingsModal} from '${root}/src/components/SettingsModal.tsx';
import {loadFontPreferences} from '${root}/src/utils/fontPreferences.ts';
import {loadMewcatSkin,saveMewcatSkin} from '${root}/src/utils/mewcatSkin.ts';
import {publishMewcatNotice,clearMewcatNotices} from '${root}/src/utils/mewcat-notifications.ts';
import {setBrowserStorageScope,scopedBrowserStorage} from '${root}/packages/ui/src/browser-storage-scope.ts';
Object.defineProperty(document,'fullscreenEnabled',{value:false});
Math.random=()=>0.45;
window.publishNotice=()=>publishMewcatNotice({kind:'done',source:'Preview',message:'Toast during preview'});
window.clearNotices=clearMewcatNotices;
setBrowserStorageScope('test-account','preview');
scopedBrowserStorage().setItem('mew:locale','ko');
function Fixture(){
 const [skin,setSkin]=useState(loadMewcatSkin),[open,setOpen]=useState(true);
 const change=value=>{saveMewcatSkin(value);setSkin(value)};
 return <><Mewcat skin={skin}/>{open&&<SettingsModal email={null} displayName={null} avatarDataUrl={null} canEditIgnore={false} theme="dark" themeColor="#4432a8" fontPreferences={loadFontPreferences()} mewcatSkin={skin} mewcatHideDesktop={false} onMewcatSkinChange={change} onMewcatHideDesktopChange={()=>{}} onFontPreferencesChange={()=>{}} onThemeColorChange={()=>{}} onToggleTheme={()=>{}} onClose={()=>setOpen(false)} onLoggedOut={()=>{}} onProfileChanged={()=>{}}/>}</>
}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const bundle = await build({
    input: 'virtual:motion-preview.tsx',
    write: false,
    platform: 'browser',
    onLog() {},
    output: { format: 'iife', codeSplitting: false },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    plugins: [{
      name: 'fixture',
      resolveId(id) {
        if (id === 'virtual:motion-preview.tsx') return id
        if (id.endsWith('.css')) return 'virtual:style'
      },
      load(id) {
        if (id === 'virtual:motion-preview.tsx') return source
        if (id === 'virtual:style') return ''
      },
    }],
  })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const files = ['src/components/SettingsModal.tsx', 'src/components/mewcat-skin-settings.tsx', 'src/components/mewcat-break.tsx', 'packages/ui/src/color-picker.tsx']
  const content = source + (await Promise.all(files.map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const css = compiler.build(content.match(/[A-Za-z0-9_@:/.[\]()%,-]+/g) ?? [])
  const petFiles = await mewpetUiFixture()
  const browser = await connectTestBrowser()
  try {
    for (const mobile of [false, true]) {
      const page = await browser.newPage({ viewport: { width: mobile ? 390 : 1100, height: 900 }, hasTouch: mobile })
      page.setDefaultTimeout(6000)
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.route('http://preview.test/**', async route => {
        const pathname = new URL(route.request().url()).pathname
        if (/^\/mewcat\/capybara\/[a-z-]+\.png$/.test(pathname)) {
          return route.fulfill({ contentType: 'image/png', body: await fs.readFile(`${root}/assets/mewpet/capybara/source/${path.basename(pathname)}`) })
        }
        return route.fulfill({
          contentType: 'text/html',
          body: `<html class="${mobile ? '' : 'dark'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script>${chunk.code}</script></html>`,
        })
      })
      await page.clock.install()
      await petFiles.route(page)
      await page.goto('http://preview.test/')
      const settings = page.getByRole('dialog')
      await settings.getByRole('button', { name: '뮤펫', exact: true }).click()
      const sprite = page.locator('.mewcat > .mewcat-art > .mewcat-sprite')
      await sprite.waitFor()
      const cat = page.locator('.mewcat')

      await settings.getByRole('button', { name: '스킨 수정: 카피바라', exact: true }).click()
      assert.equal(await settings.evaluate(el => el.scrollWidth <= el.clientWidth), true, 'motion preview buttons keep settings within viewport width')

      await page.clock.pauseAt(new Date(await page.evaluate('Date.now()') as number + 100))

      const walkButton = settings.getByRole('button', { name: '걷기 모션으로 전환', exact: true })
      await walkButton.click()
      assert.equal(await cat.getAttribute('data-activity'), 'walk')
      const savedWalkHref = await sprite.locator('image').getAttribute('href')
      const xBeforeWalk = await cat.evaluate(el => el.getBoundingClientRect().left)
      await page.clock.runFor(450)
      const xAfterWalk = await cat.evaluate(el => el.getBoundingClientRect().left)
      assert.notEqual(Math.round(xAfterWalk), Math.round(xBeforeWalk), 'walking preview moves across the floor')

      await settings.getByRole('button', { name: '뛰기 모션으로 전환', exact: true }).click()
      assert.equal(await cat.getAttribute('data-activity'), 'run')

      await settings.getByRole('button', { name: '가만히 있기 모션으로 전환', exact: true }).click()
      assert.equal(await cat.getAttribute('data-activity'), 'idle')

      await settings.getByRole('button', { name: '쓰다듬기 모션으로 전환', exact: true }).click()
      assert.equal(await cat.getAttribute('data-activity'), 'love')
      await page.clock.fastForward(2500)
      await page.clock.runFor(50)
      assert.ok(['idle', 'walk', 'run'].includes((await cat.getAttribute('data-activity')) ?? ''), 'love returns to normal roaming')

      await settings.getByRole('button', { name: '목덜미 잡기 모션으로 전환', exact: true }).click()
      assert.equal(await cat.getAttribute('data-activity'), 'struggle')
      await page.clock.fastForward(2500)
      await page.clock.runFor(50)
      assert.ok(['idle', 'walk', 'run'].includes((await cat.getAttribute('data-activity')) ?? ''), 'struggle returns to normal roaming')

      const floorY = await cat.evaluate(el => el.getBoundingClientRect().bottom)
      await settings.getByRole('button', { name: '공중 상승 모션으로 전환', exact: true }).click()
      assert.equal(await cat.getAttribute('data-activity'), 'jump')
      await page.clock.runFor(150)
      const jumpY = await cat.evaluate(el => el.getBoundingClientRect().bottom)
      assert.ok(jumpY < floorY - 10, 'jump preview rises off the floor')
      await page.clock.runFor(1400)
      assert.ok(['idle', 'walk', 'run'].includes((await cat.getAttribute('data-activity')) ?? ''), 'jump lands and resumes roaming')

      await settings.getByRole('button', { name: '공중 하강 모션으로 전환', exact: true }).click()
      assert.equal(await cat.getAttribute('data-activity'), 'fall')
      const fallStartY = await cat.evaluate(el => el.getBoundingClientRect().bottom)
      assert.ok(fallStartY < floorY - 40, 'fall preview starts above the floor')
      await page.clock.runFor(1100)
      assert.ok(['idle', 'walk', 'run'].includes((await cat.getAttribute('data-activity')) ?? ''), 'fall lands and resumes roaming')

      // Unsaved draft edits (10-frame strip + duration + movement speed) reflect live before saving
      await page.clock.resume()
      const tenFrameWalkPng = await page.locator('#root').evaluate(el => {
        const canvas = el.ownerDocument.createElement('canvas')
        canvas.width = 1000
        canvas.height = 100
        const ctx = canvas.getContext('2d')!
        for (let i = 0; i < 10; i++) {
          ctx.fillStyle = `hsl(${i * 32} 75% 50%)`
          ctx.fillRect(i * 100 + 25, 20, 50, 80)
        }
        return canvas.toDataURL('image/png').split(',')[1]
      })
      const twoFrameTransitionPng = await page.locator('#root').evaluate(el => {
        const canvas = el.ownerDocument.createElement('canvas')
        canvas.width = 200
        canvas.height = 100
        const ctx = canvas.getContext('2d')!
        for (let i = 0; i < 2; i++) {
          ctx.fillStyle = `hsl(${i * 120 + 40} 75% 50%)`
          ctx.fillRect(i * 100 + 25, 20, 50, 80)
        }
        return canvas.toDataURL('image/png').split(',')[1]
      })

      await settings.getByLabel('걷기 프레임 수', { exact: true }).fill('10')
      await settings.getByLabel('걷기 재생 시간 (초)', { exact: true }).fill('0.5')
      await settings.getByLabel('이동 속도 (배)', { exact: true }).fill('2')
      await settings.getByLabel('걷기 스프라이트', { exact: true }).setInputFiles({
        name: 'draft-walk.png',
        mimeType: 'image/png',
        buffer: Buffer.from(tenFrameWalkPng, 'base64'),
      })
      await settings.locator(`button[aria-label="걷기 모션으로 전환"]:not([disabled]) image:not([href="${savedWalkHref}"])`).waitFor()
      await page.clock.pauseAt(new Date(await page.evaluate('Date.now()') as number + 100))
      await walkButton.click()
      assert.equal(await cat.getAttribute('data-activity'), 'walk')
      const draftWalkHref = await sprite.locator('image').getAttribute('href')
      assert.notEqual(draftWalkHref, savedWalkHref, 'unsaved draft walk strip replaces live pet sprite')
      const seenFrames = new Set<number>()
      for (let step = 0; step < 12; step++) {
        await page.clock.runFor(45)
        seenFrames.add(Number(await sprite.getAttribute('data-frame')))
      }
      assert.ok(Math.max(...seenFrames) >= 8, `unsaved 10-frame draft strip plays frames beyond saved 8-frame limit (saw ${[...seenFrames].join(',')})`)

      // Optional transitions: attach unsaved transition strips and preview each type
      await page.clock.resume()
      await settings.locator('summary').filter({ hasText: '전환 모션 (선택)' }).click()
      for (const label of ['걷기 → 뛰기', '바닥 → 점프', '낙하 → 착지', '상승 → 하강']) {
        await settings.getByLabel(`${label} 스프라이트`, { exact: true }).setInputFiles({
          name: `${label}.png`,
          mimeType: 'image/png',
          buffer: Buffer.from(twoFrameTransitionPng, 'base64'),
        })
      }
      for (const label of ['걷기 → 뛰기', '바닥 → 점프', '낙하 → 착지', '상승 → 하강']) {
        await settings.locator(`button[aria-label="${label} 모션으로 전환"]:not([disabled])`).waitFor()
      }
      await page.clock.pauseAt(new Date(await page.evaluate('Date.now()') as number + 100))
      await settings.getByRole('button', { name: '걷기 → 뛰기 모션으로 전환', exact: true }).click()
      assert.equal(await cat.getAttribute('data-transition'), 'walk-run')
      assert.equal(await cat.getAttribute('data-activity'), 'run')
      await page.clock.fastForward(400)
      await page.clock.runFor(50)
      assert.equal(await cat.getAttribute('data-transition'), null, 'walk-run transition completes into run')

      await settings.getByRole('button', { name: '바닥 → 점프 모션으로 전환', exact: true }).click()
      assert.equal(await cat.getAttribute('data-transition'), 'takeoff')
      assert.equal(await cat.getAttribute('data-activity'), 'takeoff')
      await page.clock.runFor(350)
      assert.ok(['jump', 'fall'].includes((await cat.getAttribute('data-activity')) ?? ''), 'takeoff launches into jump arc')
      await page.clock.runFor(1400)

      await settings.getByRole('button', { name: '낙하 → 착지 모션으로 전환', exact: true }).click()
      assert.equal(await cat.getAttribute('data-transition'), 'landing')
      assert.equal(await cat.getAttribute('data-activity'), 'land')
      await page.clock.fastForward(400)
      await page.clock.runFor(50)
      assert.equal(await cat.getAttribute('data-transition'), null, 'landing transition settles into idle')

      await settings.getByRole('button', { name: '상승 → 하강 모션으로 전환', exact: true }).click()
      assert.equal(await cat.getAttribute('data-transition'), 'apex')
      assert.equal(await cat.getAttribute('data-activity'), 'fall')
      await page.clock.runFor(1300)
      assert.ok(['idle', 'walk', 'run'].includes((await cat.getAttribute('data-activity')) ?? ''), 'apex descends and resumes roaming')

      // Active toast notifications do not cancel a clicked motion preview
      await page.evaluate('window.publishNotice()')
      await page.clock.runFor(50)
      assert.equal(await cat.getAttribute('data-notification'), 'true')
      const xBeforeToastWalk = await cat.evaluate(el => el.getBoundingClientRect().left)
      await walkButton.click()
      await page.clock.runFor(450)
      assert.equal(await cat.getAttribute('data-activity'), 'walk', 'clicked walk preview stays active during a toast notification')
      assert.notEqual(Math.round(await cat.evaluate(el => el.getBoundingClientRect().left)), Math.round(xBeforeToastWalk), 'clicked walk preview still moves during a toast notification')
      await page.evaluate('window.clearNotices()')

      // Removing a basic motion image disables both its preview button and dependent transition preview buttons
      await settings.getByRole('button', { name: '공중 상승 이미지 제거', exact: true }).click()
      assert.equal(await settings.getByRole('button', { name: '공중 상승 모션으로 전환', exact: true }).isDisabled(), true)
      assert.equal(await settings.getByRole('button', { name: '바닥 → 점프 모션으로 전환', exact: true }).isDisabled(), true)

      // Disabling a basic motion also disables dependent transitions
      await settings.getByLabel('공중 상승 활성화', { exact: true }).uncheck()
      assert.equal(await settings.getByRole('button', { name: '공중 상승 모션으로 전환', exact: true }).isDisabled(), true)
      assert.equal(await settings.getByRole('button', { name: '바닥 → 점프 모션으로 전환', exact: true }).isDisabled(), true)

      // Canceling the draft reverts the live Mewpet back to the saved skin
      await settings.getByRole('button', { name: '취소', exact: true }).click()
      await page.clock.runFor(60)
      await settings.getByRole('button', { name: '스킨 수정: 카피바라', exact: true }).click()
      await walkButton.click()
      assert.equal(await sprite.locator('image').getAttribute('href'), savedWalkHref, 'canceling draft restores original saved sprite')

      await page.clock.resume()
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally {
    await browser.close()
    await petFiles.close()
  }
})
