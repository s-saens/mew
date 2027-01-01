import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('the composer microphone types speech at the caret and turns Send into Stop', { timeout: 60_000 }, async t => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {DockWorkspace} from '${root}/src/components/DockWorkspace.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');
window.prompts=[];window.releases=0;
class Socket {
  static OPEN=1;readyState=0;sent=[];
  constructor(url){
    this.url=url;const at=new URL(url,location.href);
    this.dictation=at.pathname==='/api/dictation/ws';
    if(this.dictation)window.dictation=this;
    setTimeout(()=>{
      if(this.readyState===3)return;
      this.readyState=1;this.onopen?.();
      if(this.dictation)return;
      this.emit({type:'replay',restored:false,events:[]});
      this.emit({type:'meta',meta:{sessionId:at.searchParams.get('tab')+'-sid',startedAt:new Date().toISOString(),turns:0,busy:false,queued:[],usage:null,canLoad:true,canList:true}});
    },10);
  }
  emit(value){this.onmessage?.({data:JSON.stringify(value)})}
  send(raw){
    if(this.dictation){this.sent.push(typeof raw==='string'?JSON.parse(raw):raw.byteLength);return}
    const message=JSON.parse(raw);if(message.type==='prompt')window.prompts.push(message.text);
  }
  close(){if(this.readyState===3)return;this.readyState=3;this.onclose?.()}
}
window.WebSocket=Socket;
Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>{
  if(window.denied)throw new DOMException('denied','NotAllowedError');
  const track=new EventTarget();track.stop=()=>{window.releases++};
  return {getTracks:()=>[track],getAudioTracks:()=>[track]};
}}});
window.AudioContext=class{state='running';sampleRate=16000;audioWorklet={addModule:async()=>{}};createMediaStreamSource(){return {connect(){}}}resume(){}close(){this.state='closed'}};
window.AudioWorkletNode=class{port={};constructor(){window.speak=(volume)=>this.port.onmessage({data:new Int16Array(800).fill(volume).buffer})}};
function Fixture(){
  const [layout,setLayout]=React.useState({version:1,groups:[{id:'agent',kind:'agent'}],tabs:{},active:{},tree:{id:'agent'}});
  const panel=<AgentPanel cacheAccount="alice" project="test" workspacePath="/workspace" tree={[]} focusedFilePath={null} onOpenFile={()=>{}} onClose={()=>{}} />;
  return <div style={{height:'100vh',display:'flex'}}><DockWorkspace value={layout} onChange={setLayout} foreground="agent" apiRef={null} onEditorDrop={()=>'main'}>{panel}</DockWorkspace></div>;
}
createRoot(document.getElementById('root')).render(<I18nProvider><Fixture/></I18nProvider>);`
  const bundle = await build({
    input: 'virtual:dictation.tsx', write: false, platform: 'browser', output: { format: 'iife', codeSplitting: false },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test'), 'import.meta.url': JSON.stringify('https://mew-dictation.test/app.js') } },
    plugins: [{
      name: 'dictation-fixture',
      async resolveId(id, importer) {
        if (id === 'virtual:dictation.tsx') return id
        if (id === '@mew/tmux-term') return 'virtual:terminal'
        if (id.endsWith('.css')) return 'virtual:style'
        if (id.endsWith('?raw')) {
          const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true })
          if (resolved) return `${resolved.id}?raw`
        }
      },
      async load(id) {
        if (id === 'virtual:dictation.tsx') return source
        if (id === 'virtual:terminal') return 'export const isHiddenTmuxSession=()=>false;export function TmuxTerminal(){return null}'
        if (id === 'virtual:style') return ''
        if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
      },
    }],
  })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const content = (await Promise.all(['AgentPanel', 'agent-dictation-button', 'agent-composer-toggles', 'agent-session-grid', 'MentionTextarea', 'DockWorkspace']
    .map(name => fs.readFile(`${root}/src/components/${name}.tsx`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
  const browser = await connectTestBrowser()
  t.after(() => browser.close())

  await Promise.all([1100, 390].map(async width => {
    const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width < 768, isMobile: width < 768 })
    page.setDefaultTimeout(5000)
    const errors: string[] = []
    let ledger: { tabs: unknown[]; activeId: string | null } = { tabs: [], activeId: null }
    page.on('pageerror', error => errors.push(error.message))
    await page.route('https://mew-dictation.test/**', route => {
      const { pathname } = new URL(route.request().url())
      if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
      if (pathname === '/api/user-ui/agent-tabs') {
        if (route.request().method() === 'PUT') { const body = route.request().postDataJSON(); ledger = { tabs: body.tabs, activeId: body.activeId } }
        return route.fulfill({ json: { state: ledger, claims: [] } })
      }
      if (pathname === '/api/agent-runtimes' || pathname === '/api/agent/runtimes') return route.fulfill({ json: { runtimes: [{ id: 'claude', installed: true }] } })
      if (pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
      if (pathname === '/api/projects') return route.fulfill({ json: [] })
      if (pathname === '/api/git/worktree-pool') return route.fulfill({ json: { supported: false, slots: [], primaryDirtyFiles: [] } })
      if (pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, sessions: [], skills: [], jobs: [], commands: [], runtimes: [] } })
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/app.js"></script></html>` })
    })
    await page.goto('https://mew-dictation.test/')
    await page.getByRole('button', { name: '새 세션', exact: true }).click()
    const chat = page.locator('[data-agent-session-host="chat"]')
    const mic = chat.locator('[data-composer-dictation]'), send = chat.locator('[data-composer-send]'), editor = chat.locator('.cm-content')
    const state = (value: string) => chat.locator(`[data-composer-dictation="${value}"]`).waitFor()
    const emit = (message: object) => page.evaluate(`window.dictation.emit(${JSON.stringify(message)})`)
    const text = () => editor.innerText()

    await state('idle')
    await page.waitForFunction(`document.querySelector('[data-agent-session-host="chat"] [data-composer-schedule]')?.disabled === false`)
    const [clock, microphone, submit] = await Promise.all([chat.locator('[data-composer-schedule]'), mic, send].map(item => item.boundingBox()))
    assert.ok(clock && microphone && submit)
    assert.ok(clock.x + clock.width <= microphone.x + 1 && microphone.x + microphone.width <= submit.x + 1, 'the microphone sits between Schedule and Send')
    assert.ok(submit.x + submit.width <= width, 'the composer stays inside the viewport')

    await editor.click()
    await page.keyboard.type('기존')
    await mic.click()
    await state('recording')
    assert.equal(await send.getAttribute('aria-label'), '녹음 중지')
    await page.waitForFunction('window.dictation.readyState===1&&window.dictation.sent.length>0')
    const typing = () => editor.evaluate(element => element === element.ownerDocument.activeElement)
    assert.equal(await typing(), width >= 768, 'speaking closes the on-screen keyboard and leaves a desktop caret alone')
    const level = () => chat.locator('.dictation-level').evaluate(element => Number(element.style.getPropertyValue('--dictation-level')))
    await page.evaluate('window.speak(0)')
    assert.equal(await level(), 0)
    await page.evaluate('window.speak(9000)')
    assert.ok(await level() > 0.8, 'loud speech drives the icon')
    assert.deepEqual(await page.evaluate('window.dictation.sent'), [{ type: 'start', sampleRate: 16_000, language: 'ko-KR', detect: true }, 1600, 1600])
    await emit({ type: 'text', text: '이 함수를' })
    await emit({ type: 'text', text: ' 고쳐 줘.' })
    assert.equal(await text(), '기존 이 함수를 고쳐 줘.')
    assert.equal(await typing(), width >= 768, 'recognized text does not bring the keyboard back')

    // The send shortcut follows the button, so it stops instead of sending half a sentence.
    if (width >= 768) await editor.press('Control+Enter')
    else await send.tap()
    await state('finishing')
    assert.equal(await page.evaluate('window.releases'), 1, 'the microphone closes before the last words arrive')
    assert.deepEqual(await page.evaluate('window.dictation.sent.at(-1)'), { type: 'stop' })
    assert.equal(await send.isDisabled(), true)
    await emit({ type: 'text', text: ' 고마워.' })
    await emit({ type: 'revise', before: '고마워.', after: '정말 고마워!' })
    assert.equal(await text(), '기존 이 함수를 고쳐 줘. 정말 고마워!')
    assert.equal(await typing(), width >= 768, 'a correction does not bring the keyboard back')
    await emit({ type: 'done' })
    await state('idle')
    assert.deepEqual(await page.evaluate('window.prompts'), [])
    await chat.getByRole('button', { name: '전송', exact: true }).click()
    await page.waitForFunction('window.prompts.length===1')
    assert.deepEqual(await page.evaluate('window.prompts'), ['기존 이 함수를 고쳐 줘. 정말 고마워!'])

    assert.equal(await typing(), width >= 768, 'stopping does not open the keyboard either')
    await page.evaluate("localStorage.setItem('mew:dictation-language','ja-JP')")
    await mic.click()
    await state('recording')
    await page.waitForFunction('window.dictation.sent.length>0')
    assert.deepEqual(await page.evaluate('window.dictation.sent[0]'), { type: 'start', sampleRate: 16_000, language: 'ja-JP' }, 'the saved speech language applies to the next recording')
    await emit({ type: 'download', percent: 37 })
    await state('downloading')
    assert.equal(await mic.innerText(), '37%')
    assert.equal(await page.evaluate('window.releases'), 2, 'the microphone is off during the download')
    assert.equal(await send.getAttribute('aria-label'), '전송')
    await emit({ type: 'installed' })
    await state('idle')

    // Corrections find their passage by its text: the same words typed by hand before the recording stay.
    await editor.fill('네 ')
    await editor.press('End')
    await mic.click()
    await state('recording')
    await page.waitForFunction('window.dictation.readyState===1&&window.dictation.sent.length>0')
    await emit({ type: 'text', text: '네' })
    await emit({ type: 'text', text: ' 좋아' })
    await emit({ type: 'text', text: ' 끝' })
    await emit({ type: 'revise', before: '네', after: '네!' })
    assert.equal(await text(), '네 네! 좋아 끝')
    await editor.press('End')
    for (let press = 0; press < 3; press++) await editor.press('Backspace')
    await emit({ type: 'revise', before: '좋아 끝', after: '나빠' })
    assert.equal(await text(), '네 네! 좋', 'a passage that the user edited stays')
    await emit({ type: 'done' })
    await state('idle')

    await page.evaluate('window.denied=true')
    await mic.click()
    await page.getByText('마이크 접근이 차단되었습니다.', { exact: false }).waitFor()
    await state('idle')
    assert.deepEqual(errors, [])
    await page.close()
  }))
})
