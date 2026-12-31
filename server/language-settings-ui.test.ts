import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('Settings > Language keeps display, voice, response, commit, and document languages together', { timeout: 60_000 }, async t => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {I18nProvider} from '${root}/src/i18n.tsx';
import {SettingsModal} from '${root}/src/components/SettingsModal.tsx';
import {applyThemePalette,THEME_PRESETS} from '${root}/src/utils/theme-color.ts';
if(!localStorage.getItem('mew:locale'))localStorage.setItem('mew:locale','ko');
const params=new URL(location.href).searchParams,noop=()=>{};
const palette=THEME_PRESETS.find(theme=>theme.id===(params.get('theme')??'dark')).palette;
applyThemePalette(palette);
createRoot(document.getElementById('root')).render(<I18nProvider><SettingsModal canEditIgnore={false} canEditAgentLanguages={!params.has('limited')} canDictate={!params.has('limited')}
  sectionRequest={{section:'language',id:1}} themeSettings={{palette,custom:[]}} fontPreferences={{ui:'Arial',markdown:'Arial',mono:'monospace'}} mewcatSkin={null}
  onClose={noop} onFontPreferencesChange={noop} onThemeSettingsChange={noop} onMewcatSkinChange={noop}/></I18nProvider>);`
  const bundle = await build({
    input: 'virtual:language-settings.tsx', write: false, platform: 'browser', output: { format: 'iife', codeSplitting: false },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    plugins: [{
      name: 'language-settings-fixture',
      resolveId(id) {
        if (id === 'virtual:language-settings.tsx') return id
        if (id.endsWith('.css')) return 'virtual:style'
      },
      async load(id) {
        if (id === 'virtual:language-settings.tsx') return source
        if (id === 'virtual:style') return ''
        if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
      },
    }],
  })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const content = (await Promise.all(['src/components/SettingsModal.tsx', 'src/components/language-settings.tsx', 'packages/ui/src/select-field.tsx']
    .map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!&:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  t.after(() => browser.close())

  await Promise.all([1100, 390].map(async width => {
    const page = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion: 'reduce', hasTouch: width < 768, isMobile: width < 768 })
    page.setDefaultTimeout(5000)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    let reads = 0
    let state = { path: '/data/agent-guidance.md', content: '', revision: '1', settings: { language: 'inherit', commitLanguage: 'en', documentLanguage: 'inherit' } as Record<string, string> }
    await page.route('http://mew-language-settings.test/**', route => {
      const { pathname } = new URL(route.request().url())
      if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
      if (pathname === '/api/fs/agent-guidance') {
        if (route.request().method() === 'GET') reads++
        else {
          const input = route.request().postDataJSON()
          if (input.revision !== state.revision) return route.fulfill({ status: 409, json: { error: '지침 파일이 변경되었습니다.' } })
          state = { ...state, revision: `${Number(state.revision) + 1}`, settings: { ...state.settings, [input.key]: input.value } }
        }
        return route.fulfill({ json: state })
      }
      if (pathname.startsWith('/api/')) return route.fulfill({ json: {} })
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script src="/app.js"></script>` })
    })
    const url = 'http://mew-language-settings.test/'
    const field = (name: string) => page.getByRole('combobox', { name, exact: true })
    const choose = async (name: string, option: string) => {
      await field(name).click()
      await page.getByRole('listbox', { name, exact: true }).getByRole('option', { name: option, exact: true }).click()
    }
    const shows = (name: string, value: string) => field(name).filter({ hasText: value }).waitFor()
    await page.goto(url)
    await shows('답변', '지정 안 함')
    await shows('커밋 메시지', 'English')
    await shows('문서·지침', '답변 언어에 따름')
    await shows('음성 입력', '화면 언어에 따름')
    for (const name of ['화면', '음성 입력', '답변', '커밋 메시지', '문서·지침']) {
      const box = (await field(name).boundingBox())!
      assert.ok(box.x >= 0 && box.x + box.width <= width, `${name} fits a ${width}px viewport`)
    }

    for (const [name, key, option, value] of [['답변', 'language', '화면 언어에 따름', 'mew'], ['커밋 메시지', 'commitLanguage', '답변 언어에 따름', 'agent'], ['문서·지침', 'documentLanguage', '한국어', 'ko']]) {
      await choose(name, option)
      await shows(name, option)
      assert.equal(state.settings[key], value)
    }

    // Another window saved first: say so, adopt its version, and let the next choice succeed.
    state = { ...state, revision: '40', settings: { ...state.settings, language: 'ja' } }
    await choose('답변', 'English')
    await page.getByRole('alert').filter({ hasText: '변경되었습니다' }).waitFor()
    await shows('답변', '日本語')
    await choose('답변', 'English')
    await shows('답변', 'English')
    assert.equal(state.settings.language, 'en')
    assert.equal(await page.getByRole('alert').count(), 0)

    await field('음성 입력').click()
    const languages = await page.getByRole('listbox', { name: '음성 입력' }).getByRole('option').allTextContents()
    assert.deepEqual(languages.slice(0, 6), ['화면 언어에 따름', '한국어', 'English', '日本語', '简体中文', 'español'])
    if (process.env.MEW_SCREENSHOTS) await page.screenshot({ path: `${process.env.MEW_SCREENSHOTS}/language-menu-${width}.png` })
    await page.keyboard.press('Escape')
    await choose('음성 입력', 'English')
    assert.equal(await page.evaluate("localStorage.getItem('mew:dictation-language')"), 'en-US')
    if (process.env.MEW_SCREENSHOTS) await page.screenshot({ path: `${process.env.MEW_SCREENSHOTS}/language-${width}.png` })

    await choose('화면', 'English')
    await field('Voice input').waitFor()
    await page.reload()
    await shows('Voice input', 'English')
    if (process.env.MEW_SCREENSHOTS) {
      await page.goto(`${url}?theme=light`)
      await shows('Commit message', 'Same as responses')
      await page.screenshot({ path: `${process.env.MEW_SCREENSHOTS}/language-light-${width}.png` })
    }

    // Without agent and file access only the display language remains, and nothing is requested.
    const before = reads
    await page.goto(`${url}?limited`)
    await field('Display').waitFor()
    assert.equal(await page.getByRole('combobox').count(), 1)
    assert.equal(reads, before)
    assert.deepEqual(errors, [])
    await page.close()
  }))
})
