import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import type { Locator, Page } from 'playwright-core'
import { connectTestBrowser } from './test-browser.ts'
import { MEWCAT_ALL_SPRITE_ACTIONS, MEWCAT_TRANSITION_ACTIONS, MEWCAT_CYCLE_MS } from '../src/utils/mewcat-sprites.ts'
import { parseMewpetMotion, type MewpetMotion } from '../shared/mewpet-motion.ts'

const root = path.resolve(import.meta.dirname, '..')
async function advanceTo(page: Page, cat: Locator, attribute: string, value: string, timeout = 6000) {
  for (let elapsed = 0; elapsed <= timeout; elapsed += 32) {
    if (await cat.getAttribute(attribute) === value) return
    await page.clock.runFor(32)
  }
  assert.fail(`Expected ${attribute}=${value}, found ${await cat.getAttribute(attribute)}`)
}
async function finishTransition(page: Page, cat: Locator) {
  for (let elapsed = 0; elapsed <= 2000; elapsed += 16) {
    if (!await cat.getAttribute('data-transition')) return
    await page.clock.runFor(16)
  }
  assert.fail('Transition did not finish')
}
type MotionSample = { transition: string | undefined; activity: string | undefined; frame: number; y: number }
async function trackMotion(cat: Locator) {
  await cat.evaluate(el => {
    const view = el.ownerDocument.defaultView!
    const state = view as unknown as { motionTrace: MotionSample[] }
    state.motionTrace = []
    const sample = () => {
      const sprite = el.querySelector('.mewcat-sprite')!
      state.motionTrace.push({ transition: el.dataset.transition, activity: el.dataset.activity, frame: Number(sprite.getAttribute('data-frame')), y: el.getBoundingClientRect().y })
      view.requestAnimationFrame(sample)
    }
    view.requestAnimationFrame(sample)
  })
}
async function grabPoint(cat: Locator) {
  return cat.evaluate(el => {
    const box = el.getBoundingClientRect()
    for (let y = 16; y < 44; y += 2) for (let x = 16; x < 36; x += 2) {
      const point = { x: box.x + x, y: box.y + y }
      if ([-2, 0, 2].every(dx => [-2, 0, 2].every(dy => el.ownerDocument.elementFromPoint(point.x + dx, point.y + dy)?.closest('.mewcat') === el))) return point
    }
    throw new Error('No painted grab point')
  })
}

test('optional skin transitions play once; the bundled capybara and reduced motion remain usable without transitions', { timeout: 120_000 }, async () => {
  const source = `
import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {I18nProvider} from '${root}/src/i18n.tsx';
import {Mewcat} from '${root}/src/components/Mewcat.tsx';
import {setMewcatSize} from '${root}/src/utils/mewcat-size-preferences.ts';
import {publishMewcatNotice,useMewcatNotices} from '${root}/src/utils/mewcat-notifications.ts';
Object.defineProperty(document,'fullscreenEnabled',{value:false});
setMewcatSize(Number(new URLSearchParams(location.search).get('size')||48));
window.requestAttention=()=>publishMewcatNotice({key:'jump-stop',kind:'memory',level:'warning',source:'95%',target:'system'});
window.roamRandom=0.4; Math.random=()=>window.roamRandom;
function Fixture(){window.notices=useMewcatNotices();return <Mewcat skin={new URLSearchParams(location.search).get('skin')||'capybara'} assistant={{account:'transitions-test',enabled:true,runtime:null,projectRoot:null,onAction:async()=>{},onRuntimeChange:()=>{},onConnect:()=>{}}}/>}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const bundle = await build({ input: 'virtual:transitions.tsx', write: false, platform: 'browser', output: { format: 'iife', codeSplitting: false }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{ name: 'fixture', resolveId(id) { if (id === 'virtual:transitions.tsx') return id; if (id.endsWith('.css')) return 'virtual:style' }, load(id) { if (id === 'virtual:transitions.tsx') return source; if (id === 'virtual:style') return '' } }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const definitions = ['capybara'].map(id => [id, id])
  const bundledManifest = JSON.parse(await fs.readFile(`${root}/public/mewcat/capybara/skin.json`, 'utf8'))
  const catalog = { failed: false, skins: await Promise.all(definitions.map(async ([id, folder]) => ({ id, name: id, revision: 'test', managed: false, sprites: Object.fromEntries(await Promise.all(MEWCAT_ALL_SPRITE_ACTIONS.map(async action => {
    const image = await fs.readFile(`${root}/assets/mewpet/${folder}/source/${action}.png`)
    return [action, { width: image.readUInt32BE(16), height: image.readUInt32BE(20), frames: MEWCAT_TRANSITION_ACTIONS.some(transition => transition === action) ? 2 : 8, url: `/api/mewpet/skins/${id}/${action}?v=test` }]
  }))) }))) }
  const routeSprites = async (page: Page, missing = false, motion?: MewpetMotion) => {
    await page.route('**/api/mewpet/skins**', async route => {
      const url = new URL(route.request().url())
      if (url.pathname === '/api/mewpet/skins') {
        const skins = catalog.skins.map(skin => ({ ...skin, motion, sprites: Object.fromEntries(Object.entries(skin.sprites).filter(([action]) => !missing || Object.hasOwn(bundledManifest.sprites, action))) }))
        return route.fulfill({ json: { skins, failed: false, canManage: false } })
      }
      const [, id, action] = url.pathname.match(/^\/api\/mewpet\/skins\/([^/]+)\/([^/]+)$/) ?? []
      const folder = definitions.find(([candidate]) => candidate === id)?.[1]
      assert.ok(folder && MEWCAT_ALL_SPRITE_ACTIONS.some(candidate => candidate === action))
      return route.fulfill({ contentType: 'image/png', body: await fs.readFile(`${root}/assets/mewpet/${folder}/source/${action}.png`) })
    })
    await page.route('**/mewcat/**', async route => {
      const url = new URL(route.request().url())
      const action = path.basename(url.pathname, '.png')
      if (missing && MEWCAT_TRANSITION_ACTIONS.some(transition => transition === action)) return route.fulfill({ status: 404 })
      await route.fulfill({ contentType: 'image/png', body: await fs.readFile(`${root}/assets/mewpet/capybara/source/${path.basename(url.pathname)}`) })
    })
  }
  assert.equal(catalog.failed, false)
  assert.equal(catalog.skins.length, 1)
  for (const skin of catalog.skins) for (const action of MEWCAT_TRANSITION_ACTIONS) {
    assert.equal(skin.sprites[action]?.width, 256)
    assert.equal(skin.sprites[action]?.height, 128)
    assert.equal(skin.sprites[action]?.frames, 2)
  }
  const browser = await connectTestBrowser()
  try {
    for (const mobile of [false, true]) for (const skin of catalog.skins) {
      const page = await browser.newPage({ viewport: { width: mobile ? 390 : 1000, height: 700 }, hasTouch: mobile, isMobile: mobile })
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.clock.install({ time: new Date('2026-10-08T00:00:00Z') })
      await page.clock.pauseAt(new Date('2026-10-08T00:00:01Z'))
      await page.route('http://transitions.test/**', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="${mobile ? '' : 'dark'}"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${compiler.build([])}</style><div id="root"></div><script>${chunk.code}</script></html>` }))
      await routeSprites(page)
      await page.goto(`http://transitions.test/?skin=${skin.id}`)
      const cat = page.locator('.mewcat'), sprite = cat.locator('.mewcat-sprite')
      await sprite.waitFor()
      await advanceTo(page, cat, 'data-activity', 'walk')
      await finishTransition(page, cat)
      const sheetHref = await sprite.locator('image').getAttribute('href')
      assert.ok(sheetHref?.startsWith('blob:'), `${skin.id}: active sprite renders from a prepared blob sheet`)
      await trackMotion(cat)
      for (const [random, transition] of [[0.7, 'walk-run'], [0.4, 'run-walk'], [0, 'walk-idle'], [0.4, 'idle-walk'], [0.7, 'walk-run'], [0, 'run-idle'], [0.7, 'idle-run']] as const) {
        await page.evaluate(`window.roamRandom=${random}`)
        await advanceTo(page, cat, 'data-transition', transition)
        const strip = await sprite.getAttribute('data-source')
        assert.equal(await sprite.locator('image').getAttribute('href'), sheetHref, `${skin.id}: ${transition} keeps the shared skin atlas href`)
        assert.equal(await sprite.getAttribute('data-frame'), '0')
        await page.clock.runFor(MEWCAT_CYCLE_MS[transition] / 2 + 16)
        assert.equal(await cat.getAttribute('data-transition'), transition)
        assert.equal(await sprite.getAttribute('data-frame'), '1', `${skin.id}: transition plays its second frame`)
        const ground = (await cat.boundingBox())!.y
        await finishTransition(page, cat)
        assert.equal(await cat.getAttribute('data-transition'), null)
        assert.notEqual(await sprite.getAttribute('data-source'), strip, `${skin.id}: transition completes into the target strip`)
        assert.equal(await sprite.locator('image').getAttribute('href'), sheetHref, `${skin.id}: target strip keeps the shared skin atlas href`)
        assert.equal(await sprite.getAttribute('data-frame'), '0', `${skin.id}: target gait starts at its first frame`)
        assert.ok(Math.abs((await cat.boundingBox())!.y - ground) < 0.01, 'changing strips keeps the neutral ground anchor')
        const source = await cat.evaluate((el, action) => {
          const state = el.ownerDocument.defaultView! as unknown as { motionTrace: { transition: string | undefined; activity: string | undefined; frame: number }[] }
          const start = state.motionTrace.findLastIndex((sample, index, samples) => sample.transition === action && samples[index - 1]?.transition !== action)
          return state.motionTrace[start - 1]
        }, transition)
        assert.ok(source?.frame === 7, `source gait finishes at its last frame before ${transition}; found ${source?.frame}`)
      }
      await page.evaluate('window.roamRandom=0.95')
      await advanceTo(page, cat, 'data-activity', 'takeoff')
      assert.equal(await cat.getAttribute('data-transition'), 'takeoff')
      assert.equal(await sprite.locator('image').getAttribute('href'), sheetHref, `${skin.id}: takeoff keeps the shared skin atlas href`)
      const ground = (await cat.boundingBox())!
      await page.clock.runFor(96)
      assert.ok(Math.abs((await cat.boundingBox())!.y - ground.y) < 1, 'anticipation stays grounded')
      await advanceTo(page, cat, 'data-activity', 'jump')
      assert.equal(await sprite.locator('image').getAttribute('href'), sheetHref, `${skin.id}: jump keeps the shared skin atlas href`)
      await page.evaluate('window.roamRandom=0')
      await page.clock.runFor(96)
      assert.ok((await cat.boundingBox())!.y < ground.y - 20, 'autonomous jump rises under the same physics as a throw')
      await advanceTo(page, cat, 'data-transition', 'apex', 1500)
      assert.equal(await cat.getAttribute('data-activity'), 'fall')
      assert.equal(await sprite.locator('image').getAttribute('href'), sheetHref, `${skin.id}: apex keeps the shared skin atlas href`)
      const atApex = (await cat.boundingBox())!
      await page.clock.runFor(64)
      assert.ok((await cat.boundingBox())!.y > atApex.y, 'gravity continues during the apex transition')
      await advanceTo(page, cat, 'data-transition', 'landing', 1500)
      assert.equal(await cat.getAttribute('data-activity'), 'land')
      assert.equal(await sprite.locator('image').getAttribute('href'), sheetHref, `${skin.id}: landing keeps the shared skin atlas href`)
      assert.ok(Math.abs((await cat.boundingBox())!.y + 48 - 700) < 2, 'landing reaches the viewport floor')
      await page.clock.runFor(300)
      assert.equal(await cat.getAttribute('data-transition'), null)
      assert.equal(await cat.getAttribute('data-activity'), 'idle')

      await page.evaluate('window.roamRandom=0.95')
      await advanceTo(page, cat, 'data-activity', 'takeoff')
      const point = await grabPoint(cat)
      await page.mouse.move(point.x, point.y)
      await page.mouse.down()
      assert.equal(await cat.getAttribute('data-transition'), null, 'grabbing cancels anticipation immediately')
      await page.clock.runFor(500)
      assert.equal(await cat.getAttribute('data-activity'), 'idle', 'a held pet does not launch on its own')
      await page.mouse.move(point.x - 30, point.y - 80)
      await page.mouse.up()
      assert.equal(await cat.getAttribute('data-activity'), 'jump')
      assert.equal(await cat.getAttribute('data-transition'), null, 'throwing launches directly without grounded anticipation')
      assert.match(await cat.getAttribute('style') ?? '', /scaleX\(-1\)/, 'throw direction remains authoritative')
      assert.deepEqual(errors, [])
      await page.close()
    }
    for (const mode of ['missing', 'reduce'] as const) {
      const page = await browser.newPage({ viewport: { width: 800, height: 700 }, reducedMotion: mode === 'reduce' ? 'reduce' : 'no-preference' })
      await page.clock.install({ time: new Date('2026-10-08T00:00:00Z') })
      await page.clock.pauseAt(new Date('2026-10-08T00:00:01Z'))
      await page.route('http://transitions.test/**', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><style>${compiler.build([])}</style><div id="root"></div><script>${chunk.code}</script>` }))
      await routeSprites(page, mode === 'missing')
      await page.goto('http://transitions.test/')
      const cat = page.locator('.mewcat')
      await cat.locator('.mewcat-sprite').waitFor()
      await page.evaluate('window.roamRandom=0.95')
      await advanceTo(page, cat, 'data-activity', mode === 'missing' ? 'jump' : 'run')
      assert.equal(await cat.getAttribute('data-transition'), null)
      if (mode === 'missing') {
        await page.evaluate('window.roamRandom=0')
        await advanceTo(page, cat, 'data-activity', 'fall')
        assert.equal(await cat.getAttribute('data-transition'), null)
        await advanceTo(page, cat, 'data-activity', 'land')
        assert.ok(Number(await cat.locator('.mewcat-sprite').getAttribute('data-frame')) >= 4, 'absent landing uses the second half of the required fall strip')
      } else {
        const sprite = cat.locator('.mewcat-sprite')
        const firstFrame = await sprite.getAttribute('data-frame')
        await page.clock.runFor(MEWCAT_CYCLE_MS.run / 8 + 16)
        assert.notEqual(await sprite.getAttribute('data-frame'), firstFrame, 'reduced motion keeps the running gait animated')
        await page.clock.runFor(6000)
        assert.equal(await cat.getAttribute('data-activity'), 'run', 'reduced motion skips autonomous jumps')
        assert.equal(await cat.getAttribute('data-transition'), null, 'reduced motion still skips extra transitions')
      }
      await page.close()
    }
    for (const size of [48, 144]) for (const movementSpeed of [1, 2]) {
      const page = await browser.newPage({ viewport: { width: 1000, height: 700 } })
      await page.clock.install({ time: new Date('2026-10-08T00:00:00Z') })
      await page.clock.pauseAt(new Date('2026-10-08T00:00:01Z'))
      await page.route('http://transitions.test/**', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><style>${compiler.build([])}</style><div id="root"></div><script>${chunk.code}</script>` }))
      const motion = parseMewpetMotion({ stride: { walk: 40.96, run: 49.0666667 }, durations: { walk: 640, run: 320 }, movementSpeed })
      await routeSprites(page, false, motion)
      await page.goto(`http://transitions.test/?size=${size}`)
      const cat = page.locator('.mewcat'), sprite = cat.locator('.mewcat-sprite')
      await sprite.waitFor()
      await advanceTo(page, cat, 'data-activity', 'walk')
      await finishTransition(page, cat)
      const before = (await cat.boundingBox())!
      await page.clock.runFor(320 / movementSpeed)
      const after = (await cat.boundingBox())!
      assert.ok(Math.abs(after.x - before.x - motion.stride!.walk * size / 128 / 2) < 0.01, `stride remains calibrated at ${size}px and ${movementSpeed}x`)
      assert.equal(await sprite.getAttribute('data-frame'), '4', 'screen movement and gait phase advance together')
      await page.close()
    }
    {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
      await page.clock.install({ time: new Date('2026-10-08T00:00:00Z') })
      await page.clock.pauseAt(new Date('2026-10-08T00:00:01Z'))
      await page.route('http://transitions.test/**', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${compiler.build([])}</style><div id="root"></div><script>${chunk.code}</script>` }))
      await routeSprites(page, false, parseMewpetMotion({ enabled: { takeoff: false } }))
      await page.goto('http://transitions.test/')
      const cat = page.locator('.mewcat'), sprite = cat.locator('.mewcat-sprite')
      await sprite.waitFor()
      await advanceTo(page, cat, 'data-activity', 'walk')
      await finishTransition(page, cat)
      await page.evaluate('window.roamRandom=0.95')
      await advanceTo(page, cat, 'data-transition', 'walk-idle')
      while (await sprite.getAttribute('data-frame') === '0') await page.clock.runFor(16)
      await page.clock.runFor(96)
      assert.equal(await cat.getAttribute('data-transition'), 'walk-idle')
      await page.evaluate('window.requestAttention()')
      await page.clock.runFor(16)
      assert.equal(await cat.getAttribute('data-activity'), 'idle', 'attention on the stop boundary cancels a queued jump even without takeoff artwork')
      const toast = page.getByRole('status')
      const stopped = (await cat.boundingBox())!
      await page.evaluate('window.roamRandom=0.7')
      await page.clock.runFor(2000)
      assert.ok(await toast.isVisible())
      assert.equal((await cat.boundingBox())!.x, stopped.x, 'the pet pauses while the notification is visible')
      await page.clock.runFor(700)
      assert.equal(await toast.count(), 0)
      await advanceTo(page, cat, 'data-activity', 'run')
      await page.clock.runFor(160)
      assert.ok(Math.abs((await cat.boundingBox())!.x - stopped.x) > 1, 'an unread notification allows roaming after its toast expires')

      const point = await grabPoint(cat)
      await page.touchscreen.tap(point.x, point.y)
      const bubble = page.locator('.mewcat-notifications')
      await bubble.waitFor()
      assert.equal(await bubble.getByText('95%', { exact: true }).count(), 0, 'the Mewpet bubble shows only the assistant and hides recent notices')
      assert.equal(await page.evaluate('window.notices.some(notice => notice.source === "95%")'), true, 'roaming preserves the unread notice')
      await page.evaluate('window.roamRandom=0.95')
      await page.clock.runFor(4000)
      assert.equal(await cat.getAttribute('data-activity'), 'idle', 'the open bubble still pauses autonomous motion')
      await page.keyboard.press('Escape')
      await advanceTo(page, cat, 'data-activity', 'jump')
      await page.clock.runFor(64)
      assert.ok((await cat.boundingBox())!.y < stopped.y - 10, 'closing the bubble allows an autonomous jump with the notice still unread')
      await page.close()
    }
    for (const stride of [undefined, { walk: 40.96, run: 49.0666667 }]) {
      const page = await browser.newPage({ viewport: { width: 1000, height: 700 } })
      await page.clock.install({ time: new Date('2026-10-08T00:00:00Z') })
      await page.clock.pauseAt(new Date('2026-10-08T00:00:01Z'))
      await page.route('http://transitions.test/**', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><style>${compiler.build([])}</style><div id="root"></div><script>${chunk.code}</script>` }))
      await routeSprites(page, false, parseMewpetMotion({ stride, durations: { apex: 320 } }))
      await page.goto('http://transitions.test/')
      const cat = page.locator('.mewcat'), sprite = cat.locator('.mewcat-sprite')
      await sprite.waitFor()
      await advanceTo(page, cat, 'data-activity', 'walk')
      await finishTransition(page, cat)
      await trackMotion(cat)
      const point = await grabPoint(cat)
      await page.mouse.move(point.x, point.y)
      await page.mouse.down()
      await page.mouse.move(point.x, point.y - 12)
      for (let step = 0; step < 5; step++) {
        await page.clock.runFor(100)
        await page.mouse.move(point.x, point.y - 13 - step)
      }
      await page.mouse.up()
      assert.equal(await cat.getAttribute('data-activity'), 'jump')
      await page.clock.runFor(500)
      const trace = await cat.evaluate(el => (el.ownerDocument.defaultView! as unknown as { motionTrace: MotionSample[] }).motionTrace)
      const apex = trace.filter(sample => sample.transition === 'apex')
      assert.ok(apex.length > 0, 'short upward throws still use the apex strip')
      const prepared = trace.findIndex(sample => sample.activity === 'fall' && !sample.transition)
      const landed = trace.findIndex(sample => sample.activity === 'land')
      if (stride) {
        assert.ok(prepared >= 0 && prepared < landed, `shortened apex finishes into a prepared fall pose before the floor: ${JSON.stringify(trace.filter(sample => sample.activity === 'jump' || sample.activity === 'fall' || sample.activity === 'land'))}`)
        assert.equal(trace[prepared].frame, 0)
        assert.equal(apex.at(-1)!.frame, 1, 'the complete two-frame fixture follows the shortened duration')
        await page.evaluate('window.roamRandom=0.95')
        await advanceTo(page, cat, 'data-transition', 'apex')
        await page.clock.runFor(160)
        assert.equal(await cat.getAttribute('data-transition'), 'apex', 'a later full jump restores the configured apex duration')
        await finishTransition(page, cat)
        assert.equal(await cat.getAttribute('data-activity'), 'fall')
        assert.equal(await sprite.getAttribute('data-frame'), '0')
      } else {
        assert.equal(prepared, -1, 'legacy non-stride skins retain the configured apex duration')
      }
      await page.close()
    }
  } finally { await browser.close() }
})
