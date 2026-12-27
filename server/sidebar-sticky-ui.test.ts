import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('sidebar stacks open ancestors while scrolling and releases them at each subtree end', { timeout: 30_000 }, async () => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {FileTree} from '${root}/src/components/FileTree.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');
const noop=()=>{}; const file=path=>({path,name:path.split('/').pop(),type:'file'});
const files=(path,count)=>Array.from({length:count},(_,i)=>file(path+'/note-'+i+'.md'));
const branch=(path,level)=>({path,name:path.split('/').pop(),type:'dir',children:level<3?[...files(path+'/before',12),branch(path+'/child',level+1),...files(path+'/after',12)]:files(path,location.search.includes('large')?300:40)});
const tree=[...files('prefix',12),branch('parent',1),...files('outside',20)];
window.selected=[];
function Fixture(){
  const [selected,setSelected]=React.useState(null),[signal,setSignal]=React.useState(0);
  return <><button id="reveal" onClick={()=>{setSelected('parent/child/child/note-0.md');setSignal(n=>n+1)}}>Reveal</button>
  <div style={{height:320,width:320}}><FileTree documentPages={new URLSearchParams(location.search).has('docs')} project=".workspace" tree={tree}
    accountState={{openDirs:['parent','parent/child','parent/child/child'],scrollTop:0}} selectedPath={selected} readOnly={true} searchFocusSignal={0}
    newFileSignal={{n:0,parentPath:null}} revealSignal={signal} presence={{}} onSelect={path=>window.selected.push(path)}
    onFileCreated={noop} onFolderCreated={noop} onRenamed={noop} onDeleted={noop} onNotice={noop} registerSearchCancel={noop}/></div></>;
}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const bundle = await build({ input: 'virtual:sidebar-sticky.tsx', write: false, platform: 'browser', output: { format: 'iife' }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{ name: 'fixture', resolveId(id) { if (id === 'virtual:sidebar-sticky.tsx') return id; if (id.endsWith('.css')) return 'virtual:style' }, async load(id) { if (id === 'virtual:sidebar-sticky.tsx') return source; if (id === 'virtual:style') return ''; if (id.endsWith('?raw')) return 'export default ' + JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8')) } }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const content = (await Promise.all(['src/components/file-action-menu.tsx', 'src/components/FileTree.tsx', 'src/hooks/use-tree-touch-gesture.ts'].map(file => fs.readFile(path.join(root, file), 'utf8')))).join('\n')
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  try {
    const context = await browser.newContext({ viewport: { width: 1100, height: 700 }, hasTouch: true })
    const page = await context.newPage()
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    page.setDefaultTimeout(3000)
    await page.route('http://mew-sticky.test/**', async route => {
      const url = new URL(route.request().url())
      if (url.pathname.startsWith('/api/')) { await route.fulfill({ json: {} }); return }
      await route.fulfill(url.pathname === '/app.js' ? { contentType: 'text/javascript', body: chunk.code } : { contentType: 'text/html', body: `<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script src="/app.js"></script></html>` })
    })
    await page.goto('http://mew-sticky.test/')
    const list=page.locator('[data-tree-key] > div[tabindex]');
    const header=(depth:number)=>page.locator('[data-tree-sticky-depth="'+depth+'"]');
    const scrollTo=async (path:string,offset:number)=>{
      await list.dispatchEvent('wheel', { deltaY: 1 });
      await page.locator('[data-path="'+path+'"]').evaluate((el,offset)=>{
        const list=el.closest('[data-tree-key]')!.querySelector(':scope > div[tabindex]')!;
        list.scrollTop+=el.getBoundingClientRect().top-list.getBoundingClientRect().top-offset;
      },offset);
      await page.waitForTimeout(80);
    };
    for(const mobile of [false,true]) {
      await page.setViewportSize(mobile?{width:390,height:844}:{width:1100,height:700});
      for(const docs of [false,true]) {
        await page.evaluate(()=>localStorage.clear());
        await page.goto('http://mew-sticky.test/'+(docs?'?docs':''));
        await page.locator('[data-path="parent/child/child/note-20.md"]').waitFor();
        await scrollTo('parent/child/child/note-20.md',100);
        const listBox=await list.boundingBox();assert.ok(listBox);
        const stackTop=listBox.y;
        for(let depth=0;depth<3;depth++) {
          const box=await header(depth).boundingBox();assert.ok(box);
          assert.ok(Math.abs(box.y-stackTop-depth*28)<1,JSON.stringify({mobile,docs,depth,box,listBox,scroll:await list.evaluate(el=>el.scrollTop)}));
          assert.equal(box.height,28);
          const hits=await header(depth).evaluate(el=>{
            const rect=el.getBoundingClientRect();const hit=el.ownerDocument.elementFromPoint(rect.x+100,rect.y+rect.height/2);
            return !!hit&&el.contains(hit);
          });assert.equal(hits,true,'sticky ancestors cover scrolled child content');
        }
        if (docs) {
          const path = 'parent/child/child/note-20.md'
          const title = page.locator(`[data-path="${path}"]`)
          await page.keyboard.press('Tab')
          await title.focus()
          await scrollTo(path, 84)
          const focus = await title.evaluate(button => {
            const row = button.parentElement!
            const view = row.ownerDocument.defaultView!
            const style = view.getComputedStyle(row)
            const rect = row.getBoundingClientRect()
            return {
              width: rect.width, top: rect.top, outline: style.outlineWidth,
              offset: style.outlineOffset, inner: view.getComputedStyle(button).outlineStyle,
              visible: row.contains(row.ownerDocument.elementFromPoint(rect.left + 100, rect.top + 1)),
            }
          })
          assert.deepEqual(focus, { width: listBox.width, top: stackTop + 84, outline: '2px', offset: '-2px', inner: 'none', visible: true })
        }
        for(const theme of ['dark','light']) {
          await page.locator('html').evaluate((el,theme)=>{el.className=theme},theme);
          await page.screenshot({path:'/tmp/mew-sticky-'+(docs?'docs':'files')+'-'+(mobile?'mobile':'desktop')+'-'+theme+'.png'});
          const shot = await page.screenshot({ clip: listBox });
          const expected = await page.locator('[data-tree-guide]').first().evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).backgroundColor);
          const guidePixels = await list.evaluate(async (el, { data, base }) => {
            const doc = el.ownerDocument;
            const img = doc.createElement('img');
            img.src = 'data:image/png;base64,' + data;
            await img.decode();
            const canvas = doc.createElement('canvas');
            canvas.width = img.width; canvas.height = img.height;
            const ctx = canvas.getContext('2d')!;
            ctx.drawImage(img, 0, 0);
            return [[base, 42], [base, 70], [base + 14, 70]].map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data).slice(0, 3));
          }, { data: shot.toString('base64'), base: docs ? 12 : 13 });
          const rgb = expected.match(/\d+/g)!.slice(0, 3).map(Number);
          for (const pixel of guidePixels) assert.deepEqual(pixel, rgb, 'ancestor guide lines remain visible through each deeper pinned row');

        }
        await page.locator('[data-path="parent/child/child/note-20.md"]').dblclick();
        assert.ok((await page.evaluate('window.selected') as string[]).includes('parent/child/child/note-20.md'));
        await scrollTo('parent/child/after/note-2.md',84);
        const third=await header(2).boundingBox();assert.ok(third);
        assert.ok(third.y+third.height<=stackTop+56,'deepest ancestor leaves at its subtree end');
        const second=await header(1).boundingBox();assert.ok(second);assert.equal(second.y,stackTop+28);
        await scrollTo('parent/after/note-2.md',56);
        const child=await header(1).boundingBox();assert.ok(child);assert.ok(child.y+child.height<=stackTop+28);
        await scrollTo('outside/note-2.md',0);
        const parent=await header(0).boundingBox();assert.ok(parent);assert.ok(parent.y+parent.height<=stackTop,'root ancestor does not follow outside its folder');
        await page.locator('#reveal').click();
        await page.waitForTimeout(150);
        const revealed=await page.locator('[data-path="parent/child/child/note-0.md"]').boundingBox();assert.ok(revealed);
        assert.ok(revealed.y>=stackTop+84-1,JSON.stringify({mobile,docs,revealed,stackTop}));
        assert.ok(revealed.y+revealed.height<=listBox.y+listBox.height);
        await scrollTo('parent/child/child/note-20.md', 100)
        const folder = page.locator('[data-path="parent/child"]')
        const toggle = docs ? page.locator('[data-document-page="parent/child"] > div:first-child button[aria-expanded]') : folder
        const note = page.locator('[data-path="parent/child/child/note-20.md"]')
        const before = await list.evaluate(el => el.scrollTop)
        await toggle.click()
        const during = await list.evaluate(async el => {
          const view = el.ownerDocument.defaultView!
          await new Promise(resolve => view.requestAnimationFrame(() => view.requestAnimationFrame(resolve)))
          return el.scrollTop
        })
        await note.waitFor({ state: 'detached' })
        const after = await list.evaluate(el => el.scrollTop)
        assert.ok(during < before && during > after, 'collapse scrolls upward over multiple frames')
        assert.ok(Math.abs((await folder.boundingBox())!.y - stackTop - 28) < 1, 'collapsed folder stays below its parent')
        assert.equal(await page.locator('[data-tree-sticky-depth]').count(),1,'closing a pinned ancestor removes descendant headers');
        await toggle.click()
        await note.waitFor({ state: 'attached' })
        const group = header(1).locator('..').locator(':scope > div:nth-child(2)')
        assert.ok(await group.evaluate(el => el.clientHeight < el.scrollHeight), 'opening reveals children progressively')
        await group.and(page.locator('[style*="height:"]')).waitFor({ state: 'detached' })
        assert.equal(await group.evaluate(el => el.clientHeight), await group.evaluate(el => el.scrollHeight))
      }
    }
    const virtual = page.locator('[data-tree-virtual]')
    const deepest = page.locator('[data-path="parent/child/child"]')
    for (const reducedMotion of ['no-preference', 'reduce'] as const) {
      await page.evaluate(() => localStorage.clear())
      await page.emulateMedia({ reducedMotion })
      await page.goto('http://mew-sticky.test/?large')
      await virtual.waitFor()
      await list.dispatchEvent('wheel', { deltaY: 1 })
      await virtual.evaluate(el => {
        const list = el.closest('[data-tree-key]')!.querySelector(':scope > div[tabindex]')!
        list.scrollTop += el.getBoundingClientRect().top - list.getBoundingClientRect().top + 240 * 28
      })
      await page.locator('[data-path="parent/child/child/note-245.md"]').waitFor()
      if (reducedMotion === 'reduce') {
        await deepest.press('Enter')
        assert.equal(await virtual.count(), 0)
      } else await deepest.tap()
      await virtual.waitFor({ state: 'detached' })
      assert.ok(Math.abs((await deepest.boundingBox())!.y - (await list.boundingBox())!.y - 56) < 1)
    }
    // Fractional display scales and workspace zoom must not open seams, and the scrollbar gutter must match the rows.
    await Promise.all([1, 1.25, 1.5, 1.75].map(async deviceScaleFactor => {
      const scaled = await browser.newContext({ viewport: { width: 700, height: 700 }, deviceScaleFactor })
      const page = await scaled.newPage()
      await page.route('http://mew-sticky.test/**', route => {
        const { pathname } = new URL(route.request().url())
        return route.fulfill(pathname.startsWith('/api/') ? { json: {} } : pathname === '/app.js'
          ? { contentType: 'text/javascript', body: chunk.code }
          : { contentType: 'text/html', body: `<!doctype html><html><meta charset="utf-8"><style>${css}
            /* Red content and a green backdrop expose any uncovered pixel. */
            :root { --color-surface-deep: rgb(0, 0, 0) !important }
            #root > div { position: relative; top: .3px }
            [data-tree-key] { background: rgb(0, 255, 0) !important }
            [data-tree-key] > div { padding-right: 14px }
            [data-tree-key] > div > div { background: rgb(255, 0, 0) }</style><div id="root"></div><script src="/app.js"></script></html>` })
      })
      await page.goto('http://mew-sticky.test/')
      const target = page.locator('[data-path="parent/child/child/note-20.md"]')
      await target.waitFor()
      const list = page.locator('[data-tree-key] > div[tabindex]')
      await list.dispatchEvent('wheel', { deltaY: 1 })
      for (const zoom of [0.8, 0.9, 1, 1.1, 1.25]) {
        await page.locator('html').evaluate((el, zoom) => { el.style.zoom = String(zoom) }, zoom)
        for (const offset of [100, 113.3]) {
          await target.evaluate((el, { offset, zoom }) => {
            const list = el.closest('[data-tree-key]')!.querySelector(':scope > div[tabindex]')!
            list.scrollTop += (el.getBoundingClientRect().top - list.getBoundingClientRect().top) / zoom - offset
          }, { offset, zoom })
          await page.waitForTimeout(50)
          const data = (await page.screenshot()).toString('base64')
          const exposed = await list.evaluate(async (el, { data, scale }) => {
            const doc = el.ownerDocument
            const image = doc.createElement('img')
            image.src = 'data:image/png;base64,' + data
            await image.decode()
            const canvas = doc.createElement('canvas')
            canvas.width = image.width; canvas.height = image.height
            const context = canvas.getContext('2d')!
            context.drawImage(image, 0, 0)
            const rect = el.getBoundingClientRect()
            const zoom = el.currentCSSZoom
            // The outermost device row can blend with whatever lies outside the list.
            const top = Math.ceil(rect.top * scale) + 1
            const height = Math.floor((rect.top + 84 * zoom) * scale) - 2 - top
            return [rect.right - 60 * zoom, rect.right - 7 * zoom].map(x => {
              const pixels = context.getImageData(Math.round(x * scale), top, 1, height).data
              return pixels.reduce((max: number, value: number, index: number) => index % 4 === 3 ? max : Math.max(max, value), 0)
            })
          }, { data, scale: deviceScaleFactor })
          assert.deepEqual(exposed, [0, 0], JSON.stringify({ deviceScaleFactor, zoom, offset }))
        }
      }
      await scaled.close()
    }))
    assert.deepEqual(errors,[]);
  } finally {await browser.close()}
})
