import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import type { DictationStatus } from '../shared/dictation.ts'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('Settings > Speech recognition chooses models and device, and shows downloads and problems', { timeout: 60_000 }, async t => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {I18nProvider} from '${root}/src/i18n.tsx';
import {SettingsModal} from '${root}/src/components/SettingsModal.tsx';
import {applyThemePalette,THEME_PRESETS} from '${root}/src/utils/theme-color.ts';
if(!localStorage.getItem('mew:locale'))localStorage.setItem('mew:locale','ko');
const params=new URL(location.href).searchParams,noop=()=>{};
const palette=THEME_PRESETS.find(theme=>theme.id===(params.get('theme')??'dark')).palette;
applyThemePalette(palette);
createRoot(document.getElementById('root')).render(<I18nProvider><SettingsModal canEditIgnore={false} canDictate
  sectionRequest={{section:'dictation',id:1}} themeSettings={{palette,custom:[]}} fontPreferences={{ui:'Arial',markdown:'Arial',mono:'monospace'}} mewcatSkin={null}
  onClose={noop} onFontPreferencesChange={noop} onThemeSettingsChange={noop} onMewcatSkinChange={noop}/></I18nProvider>);`
  const bundle = await build({
    input: 'virtual:dictation-settings.tsx', write: false, platform: 'browser', output: { format: 'iife', codeSplitting: false },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    plugins: [{
      name: 'dictation-settings-fixture',
      resolveId(id) {
        if (id === 'virtual:dictation-settings.tsx') return id
        if (id.endsWith('.css')) return 'virtual:style'
      },
      async load(id) {
        if (id === 'virtual:dictation-settings.tsx') return source
        if (id === 'virtual:style') return ''
        if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
      },
    }],
  })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const content = (await Promise.all(['src/components/SettingsModal.tsx', 'src/components/language-settings.tsx', 'src/components/dictation-settings.tsx', 'packages/ui/src/select-field.tsx']
    .map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!&:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  t.after(() => browser.close())

  await Promise.all([1100, 390].map(async width => {
    const page = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion: 'reduce', hasTouch: width < 768, isMobile: width < 768 })
    page.setDefaultTimeout(5000)
    const errors: string[] = [], saves: unknown[] = []
    page.on('pageerror', error => errors.push(error.message))
    const live = { label: 'Live', bytes: 683e6, state: 'installed' as const }
    let status: DictationStatus = {
      supported: true, settings: { correction: 'cohere-nano', device: 'cpu' }, downloads: [live, { label: 'Cohere', bytes: 555e6, state: 'missing' }],
      gpu: { name: 'RTX 5060 Ti', problem: null, bytes: 3.8e9, failed: false },
    }
    await page.route('http://mew-dictation-settings.test/**', route => {
      const { pathname } = new URL(route.request().url())
      if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
      if (pathname === '/api/dictation/settings') {
        if (route.request().method() === 'PUT') {
          const settings = route.request().postDataJSON()
          saves.push(settings)
          status = { ...status, settings, downloads: [live, { label: 'GPU files', bytes: 3.8e9, state: 42 }], gpu: { ...status.gpu, failed: false } }
        }
        return route.fulfill({ json: status })
      }
      if (pathname.startsWith('/api/')) return route.fulfill({ json: {} })
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script src="/app.js"></script>` })
    })
    const url = 'http://mew-dictation-settings.test/'
    const field = (name: string) => page.getByRole('combobox', { name, exact: true })
    const models = page.getByRole('group', { name: '모델', exact: true })
    const shot = (name: string) => process.env.MEW_SCREENSHOTS ? page.screenshot({ path: `${process.env.MEW_SCREENSHOTS}/dictation-settings-${name}-${width}.png` }) : undefined
    await page.goto(url)
    await field('보정 모델').filter({ hasText: 'Cohere Nano (추천)' }).waitFor()
    for (const name of ['말하는 언어', '보정 모델', '실시간 인식 장치']) {
      const box = (await field(name).boundingBox())!
      assert.ok(box.x >= 0 && box.x + box.width <= width, `${name} fits a ${width}px viewport`)
    }
    await page.getByText('RTX 5060 Ti에서 실행하려면 3.8 GB를 더 내려받습니다.').waitFor()
    await models.getByText('555 MB').waitFor()
    await shot('cpu')

    await field('실시간 인식 장치').click()
    await page.getByRole('listbox', { name: '실시간 인식 장치' }).getByRole('option', { name: 'GPU', exact: true }).click()
    await models.getByText('42% / 3.8 GB').waitFor()
    assert.deepEqual(saves, [{ correction: 'cohere-nano', device: 'gpu' }])
    await shot('downloading')
    // A running download is followed until it ends.
    status = { ...status, downloads: [live, { label: 'GPU files', bytes: 3.8e9, state: 'failed' }], gpu: { ...status.gpu, failed: true } }
    await models.getByText('받기 실패').waitFor()
    await page.getByRole('alert').filter({ hasText: 'CPU를 쓰고 있습니다' }).waitFor()
    await shot('failed')
    await models.getByRole('button', { name: '다시 시도' }).click()
    await models.getByText('42% / 3.8 GB').waitFor()
    assert.deepEqual(saves[1], saves[0], 'retrying saves the same choice again')

    status = { ...status, settings: { correction: 'off', device: 'cpu' }, downloads: [live], gpu: { name: null, problem: 'missing', bytes: 3.8e9, failed: false } }
    await page.reload()
    await page.getByText('NVIDIA 그래픽카드를 찾지 못했습니다.').waitFor()
    await field('실시간 인식 장치').click()
    assert.equal(await page.getByRole('option', { name: 'GPU', exact: true }).getAttribute('aria-disabled') ?? await page.getByRole('option', { name: 'GPU', exact: true }).isDisabled().then(String), 'true')
    await page.keyboard.press('Escape')

    status = { ...status, supported: false }
    await page.reload()
    await page.getByText('음성 인식을 지원하지 않습니다').waitFor()
    assert.equal(await page.getByRole('combobox').count(), 1)
    assert.deepEqual(errors, [])
    await page.close()
  }))
})
