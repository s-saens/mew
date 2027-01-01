import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('the size slider resizes session cards, fills them with more text and is remembered', { timeout: 60_000 }, async () => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentGridSizeSlider,AgentSessionGrid} from '${root}/src/components/agent-session-grid.tsx';
import {createSessionStore} from '${root}/src/utils/agent-session-items.ts';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');
const none=()=>{},long='Several words that keep going until the card runs out of room. '.repeat(20);
const tabs=['a','b','c','d','e','f','g'].map(id=>({id,label:'Codex',runtime:'codex',cwd:'/workspace',title:'Session '+id}));
const items=[{kind:'user',text:long,attachments:[],images:[]},{kind:'turn',children:[{kind:'agent',text:long}],stopReason:'end_turn'}];
const store=createSessionStore(),queues=createSessionStore();
createRoot(document.getElementById('root')).render(<I18nProvider><div className="flex h-full flex-col"><div className="flex h-9 justify-center"><AgentGridSizeSlider min={innerWidth<768?100:undefined}/></div>
 <AgentSessionGrid tabs={tabs} workspacePath="/workspace" queues={queues} infos={{}} store={store} savedItems={()=>items} openId={null} composingId={null} onOpen={none} onCompose={none} onClose={none} onRename={none} onReorder={none} onAdd={none}/></div></I18nProvider>);`
  const bundle = await build({ input: 'virtual:size.tsx', write: false, platform: 'browser', onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning) }, output: { format: 'iife', codeSplitting: false }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'fixture',
    async resolveId(id, importer) {
      if (id === 'virtual:size.tsx') return id
      if (id.endsWith('.css')) return 'virtual:style'
      if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
    },
    async load(id) {
      if (id === 'virtual:size.tsx') return source
      if (id === 'virtual:style') return ''
      if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
    },
  }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const content = source + await fs.readFile(`${root}/src/components/agent-session-grid.tsx`, 'utf8')
  const css = compiler.build([...new Set(content.match(/[A-Za-z0-9_@!&*:/.[\]()%,+-]+/g))])
  const browser = await connectTestBrowser()
  try {
    for (const width of [1100, 390]) {
      const phone = width < 768
      const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: phone, isMobile: phone })
      page.setDefaultTimeout(5000)
      await page.route('http://mew-size.test/**', route => route.request().url().endsWith('/app.js')
        ? route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        : route.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style></head><body><div id="root"></div><script src="/app.js"></script></body></html>` }))
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.goto('http://mew-size.test/')
      const slider = page.getByRole('slider', { name: '카드 크기' })
      const measure = () => page.locator('[data-agent-session-card]').evaluateAll(cards => {
        const boxes = cards.map(card => card.getBoundingClientRect())
        const [question, answer] = cards[0]!.querySelectorAll('[data-agent-session-bubble]')
        return {
          columns: boxes.filter(box => box.top === boxes[0]!.top).length,
          height: boxes[0]!.height,
          lines: [question!, answer!].map(bubble => Math.round((bubble.getBoundingClientRect().height - 8) / 18)),
          clear: answer!.getBoundingClientRect().bottom <= cards[0]!.querySelector('[data-agent-session-compose]')!.getBoundingClientRect().top,
        }
      })
      const resize = async (size: number) => { await slider.fill(String(size)); return measure() }
      await slider.waitFor().catch(error => { throw new Error(`${error.message} ${JSON.stringify(errors)}`) })
      const normal = { columns: phone ? 2 : 4, height: 148, lines: [1, 1], clear: true }
      assert.deepEqual(await measure(), normal, `default cards at ${width}px`)
      if (phone) assert.equal(await slider.getAttribute('min'), '100', 'phones already show the smallest useful cards')
      else assert.deepEqual(await resize(70), { ...normal, columns: 6 }, 'small cards fit more columns and keep both previews')
      for (const size of [125, 150, 175, 200]) {
        const { columns, height, lines, clear } = await resize(size)
        const extra = (size - 100) / 25
        assert.ok(columns < normal.columns, `${size}% shows fewer columns`)
        assert.ok(Math.abs(height - 148 * size / 100) < 0.1, `${size}% is taller`)
        assert.deepEqual(lines, [1 + extra, 1 + extra], `${size}% shows more text`)
        assert.ok(clear, `${size}% keeps the text above the card's buttons`)
      }
      if (process.env.MEW_TEST_SHOT) await page.screenshot({ path: `${process.env.MEW_TEST_SHOT}-cards-${width}.png` })
      await page.reload()
      await slider.waitFor()
      assert.equal(await slider.inputValue(), '200', 'the size survives a reload')
      await slider.press('ArrowLeft')
      assert.equal(await slider.getAttribute('aria-valuetext'), '195%')
      await page.close()
    }
  } finally {
    await browser.close()
  }
})
