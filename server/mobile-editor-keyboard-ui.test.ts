import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const mediaAttachments = [
  { name: 'photo.png', mimeType: 'image/png', tag: 'img' },
  { name: '1796118581624.jpg', mimeType: 'image/jpeg', tag: 'img' },
  { name: 'clip.mp4', mimeType: 'video/mp4', tag: 'video' },
  { name: 'voice.mp3', mimeType: 'audio/mpeg', tag: 'audio' },
] as const

test('editor body taps allow native keyboard focus and typing without a floating button', {
  timeout: 60_000,
}, async t => {
  const repo = path.resolve(import.meta.dirname, '..')
  const source = `
import React from 'react';import {createRoot} from 'react-dom/client';
import {EditorPane} from ${JSON.stringify(path.join(repo, 'src/components/EditorPane.tsx'))};
import {I18nProvider} from ${JSON.stringify(path.join(repo, 'src/i18n.tsx'))};
const noop=()=>{},defaults={path:'fixture.md',content:'Alpha selected text omega.',viewMode:'hotview',editable:true};
const callbacks=Object.fromEntries(['registerElement','registerTabBar','onFocus','onActivate','onPin','onCloseTab','onReorder','onOpenLink','onOpenHistory','onSetTocOpen','onOpenSidebar','onTabDragMove','onTabDrop'].map(key=>[key,noop]));
function Fixture(){const [state,setState]=React.useState(defaults);const handle=React.useRef(null);
 window.resetFixture=values=>setState({...defaults,...values});window.selectFixture=()=>handle.current?.getSelectedText();
 return <div data-fixture data-value={state.content} className="flex h-dvh flex-col"><button data-outside onClick={()=>window.outsideClicks=(window.outsideClicks??0)+1}>Outside editor</button><EditorPane {...callbacks}
 registerHandle={(_,value)=>handle.current=value} pane={{id:'main',tabs:[{...state,preview:false}],activePath:state.path}}
 onChangeContent={(_,content)=>setState(old=>({...old,content}))} onSetViewMode={(_,viewMode)=>setState(old=>({...old,viewMode}))}
 role="owner" authEmail="fixture@example.test" project="docs" workspace={{path:'/project',docsPath:'/project/docs'}} focused tree={[]} presence={{}} canCollaborate={false}
 showSidebarButton={false} tocOpen={false} dropZone={null}/></div>;
}createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const candidates = [source], styles: string[] = []
  const bundle = await build({ input: 'virtual:mobile-editor-keyboard.tsx', write: false, platform: 'browser', output: { format: 'esm', codeSplitting: false },
    onwarn(warning, warn) { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning) },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    plugins: [{ name: 'fixture', resolveId(id) { if (id === 'virtual:mobile-editor-keyboard.tsx') return id }, async load(id) {
      if (id === 'virtual:mobile-editor-keyboard.tsx') return source
      if (id.endsWith('.svg?raw')) return 'export default ' + JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))
      if (id.endsWith('.tsx')) candidates.push(await fs.readFile(id, 'utf8'))
      if (id.endsWith('.css')) { styles.push(await fs.readFile(id, 'utf8')); return { code: '', moduleType: 'js' } }
    } }],
  })
  const compiler = await compile(await fs.readFile(path.join(repo, 'src/index.css'), 'utf8'), { base: path.join(repo, 'src'), onDependency() {} })
  const css = compiler.build([...new Set(candidates.join('\n').match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))]) + styles.join('\n')
  const entry = bundle.output.find(item => item.type === 'chunk' && item.isEntry)!
  assert.ok(entry.type === 'chunk')
  const browser = await connectTestBrowser()
  t.after(() => browser.close())

  for (const [width, theme, nativeApi] of [[390, 'dark', true], [320, 'light', false], [1280, 'dark', true]] as const) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width < 768 })
    page.setDefaultTimeout(5000)
    const confirmMedia = () => page.getByRole('button', { name: /^첨부( \(\d+\))?$/ }).click()
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.addInitScript(`localStorage.setItem('mew:locale','ko');localStorage.setItem('mew:ui-locale','ko');
      window.keyboardCalls=0;window.keyboardHides=0;window.bodyFocus=[];window.bodyFocusRequests=[];
      const nativeFocus=HTMLElement.prototype.focus;
      HTMLElement.prototype.focus=function(...args){if(this.matches('.ProseMirror,.cm-content'))window.bodyFocusRequests.push(this.className);return nativeFocus.apply(this,args)};
      addEventListener('focusin',event=>{const el=event.target;if(el.matches('.ProseMirror,.cm-content'))window.bodyFocus.push({policy:el.getAttribute('virtualkeyboardpolicy'),mode:el.getAttribute('inputmode'),activation:navigator.userActivation.isActive})});
      Object.defineProperty(navigator,'virtualKeyboard',{configurable:true,value:${nativeApi ? `Object.assign(new EventTarget(),{overlaysContent:false,boundingRect:new DOMRect(),show(){window.keyboardCalls++},hide(){window.keyboardHides++}})` : 'undefined'}});`)
    await page.route('http://mew-mobile-editor-keyboard.test/**', route => {
      const url = new URL(route.request().url())
      if (url.pathname === '/api/comments') return route.fulfill({ json: { threads: [] } })
      if (url.pathname === '/api/members') return route.fulfill({ json: { members: [] } })
      if (url.pathname === '/api/upload') {
        const body = route.request().postData() ?? ''
        const filename = /filename="([^"]+)"/.exec(body)?.[1] ?? ''
        if (filename.startsWith('pasted')) {
          assert.match(body, /name="documentPath"\r\n\r\nnotes\/moved\.md/)
          return route.fulfill({ json: { path: `assets/${filename}`, href: `../../assets/${filename}`, name: filename, mimetype: 'image/png' } })
        }
        assert.match(body, /name="documentPath"\r\n\r\nfixture\.md/)
        const media = mediaAttachments.find(file => file.name === filename)
        if (media) return route.fulfill({ json: { path: 'assets/' + media.name, href: '../assets/' + media.name, name: media.name, mimetype: media.mimeType } })
        if (filename === 'dropped-2.png') return route.fulfill({ json: { path: 'assets/dropped-2.png', href: '../assets/dropped-2.png', name: 'dropped-2.png', mimetype: 'image/png' } })
        assert.match(filename, /^(?:notes|second|dropped-1)\.txt$/)
        return route.fulfill({ json: { path: `assets/${filename}`, href: `../assets/${filename}`, name: filename, mimetype: 'text/plain' } })
      }
      if (url.pathname.startsWith('/api/')) return route.fulfill({ json: [] })
      return route.fulfill(url.pathname === '/app.js' ? { contentType: 'text/javascript', body: entry.code }
        : { contentType: 'text/html', body: `<!doctype html><html class="${theme === 'dark' ? 'dark' : ''}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script type="module" src="/app.js"></script></html>` })
    })
    await page.goto('http://mew-mobile-editor-keyboard.test/')
    const button = page.locator('[data-mobile-editor-keyboard-button]')
    const attach = page.getByRole('button', { name: '파일 첨부', exact: true })
    const pressBody = (content: ReturnType<typeof page.locator>, x: number) => width < 768
      ? content.tap({ position: { x, y: 10 } })
      : content.click({ position: { x, y: 10 } })
    if (width < 768) {
      const content = page.locator('.ProseMirror')
      await content.waitFor()
      await pressBody(content, 40)
      await page.keyboard.press('End')
      await page.locator('[data-outside]').tap()
      const esc = page.getByRole('button', { name: 'Esc', exact: true })
      const attachBox = (await attach.boundingBox())!
      const escBox = (await esc.boundingBox())!
      assert.equal(attachBox.x, escBox.x, 'Attach is directly above Esc')
      assert.equal(attachBox.width, escBox.width)
      assert.ok(attachBox.y + attachBox.height <= escBox.y)
      assert.ok(attachBox.width >= 24 && attachBox.height >= 32)
      const lowerRow = page.locator('[data-mobile-key-bar] button:not([aria-label="파일 첨부"]):not([data-mobile-arrow="up"])')
      const misalignedKeys = await lowerRow.evaluateAll((keys, bottom) => keys
        .filter(key => Math.abs(key.getBoundingClientRect().bottom - bottom) >= 0.5)
        .map(key => key.getAttribute('aria-label')), escBox.y + escBox.height)
      assert.deepEqual(misalignedKeys, [], 'editor actions and the lower arrows align with Esc when Attach is present')
      await page.evaluate('window.bodyFocusRequests=[]')
      const [picker] = await Promise.all([page.waitForEvent('filechooser'), attach.tap()])
      assert.ok(picker.isMultiple(), 'mobile editor attachment picker allows multiple selection')
      await picker.setFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('attachment') })
      await page.waitForFunction('document.querySelector("[data-fixture]").dataset.value.includes("notes.txt")')
      assert.equal((await page.locator('[data-fixture]').getAttribute('data-value'))!.trimEnd(),
        'Alpha selected text omega.[notes.txt](../assets/notes.txt)')
      assert.deepEqual(await page.evaluate('window.bodyFocusRequests'), [], 'attaching does not request editing focus')
      assert.equal(await content.evaluate(el => el === el.ownerDocument.activeElement), false)

      await page.evaluate('window.resetFixture({})')
      await content.getByText('Alpha selected text omega.', { exact: true }).waitFor()
      await pressBody(content, 40)
      await page.keyboard.press('End')
      await page.locator('[data-outside]').tap()
      await page.evaluate('window.bodyFocusRequests=[]')
      const [multiPicker] = await Promise.all([page.waitForEvent('filechooser'), attach.tap()])
      assert.ok(multiPicker.isMultiple())
      await multiPicker.setFiles([
        { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('first') },
        { name: 'second.txt', mimeType: 'text/plain', buffer: Buffer.from('second') },
        { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('third') },
      ])
      await confirmMedia()
      await page.waitForFunction('document.querySelector("[data-fixture]").dataset.value.includes("photo.png")')
      assert.equal((await page.locator('[data-fixture]').getAttribute('data-value'))!.trimEnd(),
        'Alpha selected text omega.[notes.txt](../assets/notes.txt) [second.txt](../assets/second.txt)\n\n![photo](../assets/photo.png)')
      assert.deepEqual(await page.evaluate('window.bodyFocusRequests'), [], 'multi-attaching does not request editing focus')
      assert.equal(await content.evaluate(el => el === el.ownerDocument.activeElement), false)
    }
    if (width !== 320) {
      for (const media of mediaAttachments) {
        await page.evaluate('window.resetFixture({})')
        const content = page.locator('.ProseMirror')
        await content.getByText('Alpha selected text omega.', { exact: true }).waitFor()
        await pressBody(content, 40)
        await page.keyboard.press('End')
        const fromSlashMenu = width >= 768
        if (fromSlashMenu) await page.keyboard.type(' /upload')
        const pick = fromSlashMenu
          ? () => page.getByRole('button', { name: '파일 업로드 파일 첨부' }).click()
          : () => attach.tap()
        const [picker] = await Promise.all([page.waitForEvent('filechooser'), pick()])
        assert.ok(picker.isMultiple(), 'editor file picker allows multiple selection')
        await picker.setFiles({ name: media.name, mimeType: media.mimeType, buffer: Buffer.from('attachment') })
        await confirmMedia()
        const assetUrl = `../assets/${media.name}`
        const embed = content.locator(`${media.tag}[src="/api/raw?path=assets%2F${media.name}&project=.workspace"]`)
        await embed.waitFor()
        if (media.tag !== 'img') assert.notEqual(await embed.getAttribute('controls'), null)
        const markdown = (await page.locator('[data-fixture]').getAttribute('data-value'))!
        const expected = media.tag === 'img'
          ? `![${media.name.replace(/\.[^.]+$/, '')}](${assetUrl})`
          : `<${media.tag} src="${assetUrl}" controls></${media.tag}>`
        assert.ok(markdown.includes(expected), markdown)
        assert.ok(markdown.startsWith('Alpha selected text omega.'), markdown)
        assert.ok(!markdown.includes('/upload'), markdown)
      }
    }
    if (width >= 768) {
      await page.evaluate('window.resetFixture({})')
      const content = page.locator('.ProseMirror')
      await content.getByText('Alpha selected text omega.', { exact: true }).waitFor()
      await pressBody(content, 40)
      await page.keyboard.press('End')
      await page.keyboard.type(' /upload')
      const [multiSlashPicker] = await Promise.all([
        page.waitForEvent('filechooser'),
        page.getByRole('button', { name: '파일 업로드 파일 첨부' }).click(),
      ])
      assert.ok(multiSlashPicker.isMultiple())
      await multiSlashPicker.setFiles([
        { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('one') },
        { name: 'second.txt', mimeType: 'text/plain', buffer: Buffer.from('two') },
        { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('three') },
      ])
      await confirmMedia()
      await page.waitForFunction('document.querySelector("[data-fixture]").dataset.value.includes("photo.png")')
      const multiMarkdown = (await page.locator('[data-fixture]').getAttribute('data-value'))!.trimEnd()
      assert.equal(multiMarkdown, 'Alpha selected text omega. [notes.txt](../assets/notes.txt) [second.txt](../assets/second.txt)\n\n![photo](../assets/photo.png)')

      await page.evaluate("window.resetFixture({path:'notes/moved.md'})")
      await content.getByText('Alpha selected text omega.', { exact: true }).waitFor()
      await content.click()
      await page.evaluate(`{
        const data = new DataTransfer();
        data.items.add(new File(['image'], 'pasted.png', {type:'image/png'}));
        data.items.add(new File(['image2'], 'pasted-2.png', {type:'image/png'}));
        document.querySelector('.ProseMirror').dispatchEvent(new ClipboardEvent('paste', {clipboardData:data, bubbles:true, cancelable:true}));
      }`)
      await confirmMedia()
      await content.locator('img[src="/api/raw?path=assets%2Fpasted.png&project=.workspace"]').waitFor()
      await content.locator('img[src="/api/raw?path=assets%2Fpasted-2.png&project=.workspace"]').waitFor()
      const pastedMd = (await page.locator('[data-fixture]').getAttribute('data-value'))!
      assert.match(pastedMd, /!\[pasted\]\(\.\.\/\.\.\/assets\/pasted\.png\)/)
      assert.match(pastedMd, /!\[pasted-2\]\(\.\.\/\.\.\/assets\/pasted-2\.png\)/)
      assert.ok(pastedMd.indexOf('pasted.png') < pastedMd.indexOf('pasted-2.png'), pastedMd)

      await page.evaluate('window.resetFixture({})')
      await content.getByText('Alpha selected text omega.', { exact: true }).waitFor()
      await page.evaluate(`{
        const el = document.querySelector('.ProseMirror');
        const rect = el.getBoundingClientRect();
        const data = new DataTransfer();
        data.items.add(new File(['first'], 'dropped-1.txt', { type: 'text/plain' }));
        data.items.add(new File(['second'], 'dropped-2.png', { type: 'image/png' }));
        el.dispatchEvent(new DragEvent('drop', {
          dataTransfer: data,
          clientX: rect.right - 4,
          clientY: rect.top + 10,
          bubbles: true,
          cancelable: true,
        }));
      }`)
      await confirmMedia()
      await content.locator('img[src="/api/raw?path=assets%2Fdropped-2.png&project=.workspace"]').waitFor()
      const droppedMd = (await page.locator('[data-fixture]').getAttribute('data-value'))!
      assert.match(droppedMd, /\[dropped-1\.txt\]\(\.\.\/assets\/dropped-1\.txt\)/)
      assert.match(droppedMd, /!\[dropped-2\]\(\.\.\/assets\/dropped-2\.png\)/)
      assert.ok(droppedMd.indexOf('dropped-1.txt') < droppedMd.indexOf('dropped-2.png'), droppedMd)
    }
    for (const mode of [{}, { viewMode: 'plain' }, { path: 'fixture.ts', viewMode: 'plain' }]) {
      await page.evaluate(`window.resetFixture(${JSON.stringify(mode)})`)
      const content = page.locator('.ProseMirror, .cm-content')
      await content.waitFor()
      if (width >= 768 || mode.viewMode) await attach.waitFor({ state: 'hidden' })
      assert.equal(await button.count(), 0, 'the editor has no floating keyboard control')
      assert.equal(await content.getAttribute('virtualkeyboardpolicy'), null)
      assert.equal(await content.getAttribute('inputmode'), null)
      await page.locator('[data-outside]').click()
      await pressBody(content, 40)
      assert.equal(await content.evaluate(el => el === el.ownerDocument.activeElement), true, 'a body tap immediately focuses the editor')
      assert.deepEqual(await page.evaluate('window.bodyFocus.at(-1)'), { policy: null, mode: null, activation: true }, 'native keyboard input is allowed during the original user gesture')
      const focusCount = Number(await page.evaluate('window.bodyFocus.length'))
      await pressBody(content, 65)
      assert.equal(await content.evaluate(el => el === el.ownerDocument.activeElement), true)
      assert.equal(await page.evaluate('window.bodyFocus.length'), focusCount, 'moving the cursor does not blur and refocus the editor')
      await content.evaluate(el => {
        const doc = el.ownerDocument, node = doc.createTreeWalker(el, 4).nextNode()!
        const range = doc.createRange(); range.setStart(node, 6); range.setEnd(node, 14)
        const selection = doc.getSelection()!; selection.removeAllRanges(); selection.addRange(range)
        doc.dispatchEvent(new doc.defaultView!.Event('selectionchange'))
      })
      await page.waitForFunction('window.selectFixture() === "selected"')
      assert.equal(await page.locator('[data-fixture]').getAttribute('data-value'), 'Alpha selected text omega.')
      await page.keyboard.type('typed')
      await page.waitForFunction('document.querySelector("[data-fixture]").dataset.value.includes("typed")')
      assert.equal((await page.locator('[data-fixture]').getAttribute('data-value'))!.trimEnd(), 'Alpha typed text omega.')
      // Headless Chromium cannot show an OS keyboard; exercise the viewport signal separately.
      await content.evaluate(el => {
        const win = el.ownerDocument.defaultView!
        Object.defineProperty(win.visualViewport!, 'height', { configurable: true, value: 440 })
        win.visualViewport!.dispatchEvent(new win.Event('resize'))
      })
      assert.equal(await button.count(), 0)
      await content.evaluate(el => {
        const win = el.ownerDocument.defaultView!
        Reflect.deleteProperty(win.visualViewport!, 'height')
        win.visualViewport!.dispatchEvent(new win.Event('resize'))
      })
      const clicks = Number(await page.evaluate('window.outsideClicks ?? 0'))
      await page.locator('[data-outside]').click()
      assert.equal(await page.evaluate('window.outsideClicks'), clicks + 1, 'outside controls retain their action')
      assert.equal(await content.getAttribute('inputmode'), null, 'outside presses do not reinstall keyboard suppression')
      assert.equal(await content.getAttribute('virtualkeyboardpolicy'), null)
      assert.equal(await page.evaluate('window.keyboardCalls'), 0, 'native focus works without explicit keyboard API requests')
      assert.equal(await page.evaluate('window.keyboardHides'), 0, 'body and outside taps do not force API dismissal')
    }
    if (width < 768) for (const mode of [{}, { viewMode: 'plain' }, { path: 'fixture.ts', viewMode: 'plain' }]) {
      await page.evaluate(`window.resetFixture(${JSON.stringify(mode)})`)
      const content = page.locator('.ProseMirror, .cm-content')
      await content.waitFor()
      await pressBody(content, 40)
      const keys = page.locator('[data-mobile-key-bar]')
      await keys.waitFor()
      // Dismissing an OS keyboard can leave editing focus in place. A repeated
      // focus() request can reopen it even without another focusin event.
      for (const label of ['Tab', '←', '→', '↑', '↓', 'Ctrl', 'Ctrl', 'Shift', 'Tab', '되돌리기', '다시 실행',
        ...(mode.viewMode ? [] : ['코드블럭', '코드블럭', '표 삽입'])]) {
        const before = await page.locator('[data-fixture]').getAttribute('data-value')
        await page.evaluate('window.bodyFocusRequests=[]')
        await keys.getByRole('button', { name: label, exact: true }).tap()
        await page.waitForTimeout(80)
        assert.deepEqual(await page.evaluate('window.bodyFocusRequests'), [], `${JSON.stringify(mode)} ${label} never requests editing focus`)
        assert.equal(await content.evaluate(el => el === el.ownerDocument.activeElement), true, `${label} retains existing editing focus`)
        if (label === 'Tab') assert.notEqual(await page.locator('[data-fixture]').getAttribute('data-value'), before, 'indentation still changes the document')
        if (label === '표 삽입') assert.equal(await content.locator('table').count(), 1, 'table insertion still executes')
      }
      await keys.getByRole('button', { name: 'Esc', exact: true }).tap()
      await page.locator('[data-outside]').tap()
      assert.equal(await content.evaluate(el => el === el.ownerDocument.activeElement), false)
      for (const label of ['Tab', '←', '→', '↑', '↓', '되돌리기', '다시 실행',
        ...(mode.viewMode ? [] : ['코드블럭', '코드블럭', '표 삽입'])]) {
        await page.evaluate('window.bodyFocusRequests=[]')
        await keys.getByRole('button', { name: label, exact: true }).tap()
        await page.waitForTimeout(80)
        assert.deepEqual(await page.evaluate('window.bodyFocusRequests'), [], `unfocused ${label} never requests editing focus`)
        assert.equal(await content.evaluate(el => el === el.ownerDocument.activeElement), false, `${label} does not focus a blurred body`)
      }
      await pressBody(content, 40)
      assert.equal(await content.evaluate(el => el === el.ownerDocument.activeElement), true, 'body taps still activate native editing after auxiliary keys')
      await page.keyboard.type('after-keys')
      await page.waitForFunction('document.querySelector("[data-fixture]").dataset.value.includes("after-keys")')
      assert.equal(await content.getAttribute('inputmode'), null)
      assert.equal(await content.getAttribute('virtualkeyboardpolicy'), null)
      assert.equal(await page.evaluate('window.keyboardCalls'), 0)
      assert.equal(await page.evaluate('window.keyboardHides'), 0)
    }
    for (const state of [{ editable: false }, { loading: true }, { revalidating: true }, { viewMode: 'plain', anchorPreview: { lineStart: 1, lineEnd: 1 } }, { path: 'preview.svg', content: '<svg/>', viewMode: 'hotview' }, { path: 'image.png' }]) {
      await page.evaluate(`window.resetFixture(${JSON.stringify(state)})`)
      await page.waitForTimeout(50)
      assert.equal(await button.count(), 0, JSON.stringify(state))
      await attach.waitFor({ state: 'hidden' })
    }
    await page.evaluate('window.resetFixture({})')
    await page.locator('.ProseMirror').waitFor()
    await page.setViewportSize({ width: width < 768 ? 1280 : 390, height: 844 })
    await pressBody(page.locator('.ProseMirror'), 40)
    assert.equal(await page.locator('.ProseMirror').getAttribute('inputmode'), null, 'layout changes keep native input enabled')
    assert.equal(await page.locator('.ProseMirror').getAttribute('virtualkeyboardpolicy'), null)
    assert.equal(await button.count(), 0)
    assert.deepEqual(errors, [])
    await page.close()
  }
})
