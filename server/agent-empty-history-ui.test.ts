import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { build } from 'rolldown'
import { compile } from '@tailwindcss/node'
import { connectTestBrowser } from './test-browser.ts'

const root = path.resolve(import.meta.dirname, '..')

test('empty agent session shows searchable history, locks claimed sessions, resumes in place, and falls back when empty', { timeout: 60_000 }, async () => {
  const source = `import React from '${root}/node_modules/react/index.js';
import {createRoot} from '${root}/node_modules/react-dom/client.js';
import {AgentPanel} from '${root}/src/components/AgentPanel.tsx';
import {DockWorkspace} from '${root}/src/components/DockWorkspace.tsx';
import {I18nProvider} from '${root}/src/i18n.tsx';
localStorage.setItem('mew:locale','ko');window.messages=[];window.urls=[];
const message=(role,text)=>({type:'update',update:{sessionUpdate:role+'_message_chunk',content:{type:'text',text}}});
const page=(id,events)=>({generation:'live-'+id,sessionId:id,start:0,end:events.length,total:events.length,usersBefore:0,mode:'replace',events,controls:[]});
const meta=(id,turns)=>({type:'meta',meta:{sessionId:id,startedAt:new Date().toISOString(),turns,busy:false,queued:[],usage:null,canLoad:true,canList:true}});
class Socket {
 static OPEN=1;readyState=0;
 constructor(url){window.urls.push(url);const params=new URL(url,location.href).searchParams;const resume=params.get('resume');
  setTimeout(()=>{this.readyState=1;this.onopen?.();
   if(resume){this.emit({type:'history',page:page(resume,[message('user',resume+' question'),message('agent',resume+' answer')])});this.emit(meta(resume,1))}
   else{this.emit(meta('fresh-empty',0))}
  },10)}
 emit(event){this.onmessage?.({data:JSON.stringify(event)})}
 send(raw){const msg=JSON.parse(raw);window.messages.push(msg);if(msg.type==='load_session'){setTimeout(()=>{this.emit({type:'history',page:page(msg.sessionId,[message('user',msg.sessionId+' question'),message('agent',msg.sessionId+' answer')])});this.emit(meta(msg.sessionId,1))},10)}}
 close(){this.readyState=3;this.onclose?.()}
}
window.WebSocket=Socket;
createRoot(document.getElementById('root')).render(<I18nProvider><div style={{height:'100vh',display:'flex'}}><DockWorkspace value={null} onChange={()=>{}} foreground="agent" apiRef={null} onEditorDrop={()=>'main'}><AgentPanel cacheAccount="alice" project="test" workspacePath="/workspace" tree={[]} focusedFilePath={null} onOpenFile={()=>{}} onClose={()=>{}} /></DockWorkspace></div></I18nProvider>);`
  const bundle = await build({ input: 'virtual:empty-history.tsx', write: false, platform: 'browser', output: { format: 'iife' }, transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } }, plugins: [{
    name: 'empty-history-fixture',
    async resolveId(id, importer) {
      if (id === 'virtual:empty-history.tsx') return id
      if (id === '@mew/tmux-term') return 'virtual:terminal'
      if (id.endsWith('.css')) return 'virtual:style'
      if (id.endsWith('?raw')) { const resolved = await this.resolve(id.slice(0, -4), importer, { skipSelf: true }); if (resolved) return `${resolved.id}?raw` }
    },
    async load(id) {
      if (id === 'virtual:empty-history.tsx') return source
      if (id === 'virtual:terminal') return 'export const isHiddenTmuxSession=()=>false;export function TmuxTerminal(){return null}'
      if (id === 'virtual:style') return ''
      if (id.endsWith('?raw')) return `export default ${JSON.stringify(await fs.readFile(id.slice(0, -4), 'utf8'))}`
    },
  }] })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const compiler = await compile(await fs.readFile(`${root}/src/index.css`, 'utf8'), { base: `${root}/src`, onDependency() {} })
  const content = (await Promise.all([
    'src/components/AgentPanel.tsx',
    'src/components/agent-history-list.tsx',
    'src/components/agent-session-grid.tsx',
    'src/components/DockWorkspace.tsx',
  ].map(file => fs.readFile(`${root}/${file}`, 'utf8')))).join('\n')
  const css = compiler.build([...new Set((source + content).match(/[A-Za-z0-9_@!:/.[\]()%,-]+/g))])
    + await fs.readFile(`${root}/packages/ui/src/loading-indicator.css`, 'utf8')
  const browser = await connectTestBrowser()
  try {
    for (const [width, dark] of [[1100, true], [390, false]] as const) {
      const page = await browser.newPage({ viewport: { width, height: 844 } })
      page.setDefaultTimeout(6000)
      let state: unknown = {
        tabs: [
          { id: 'empty', label: 'Codex', renamed: false, runtime: 'codex', cwd: '/workspace' },
          { id: 'other', label: 'Other', renamed: true, runtime: 'codex', cwd: '/workspace', sessionIds: { [JSON.stringify(['codex', '/workspace'])]: 'open-elsewhere' } },
        ],
        activeId: 'empty',
      }
      let historyMode: 'populated' | 'empty' | 'error' = 'populated'
      const errors: string[] = []
      const queries: string[] = []
      const savedTabs: { id: string; runtime?: string; sessionIds?: Record<string, string> }[] = []
      page.on('pageerror', error => errors.push(error.message))
      await page.route('http://mew-empty-history.test/**', async route => {
        const request = route.request(), pathname = new URL(request.url()).pathname
        if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
        if (pathname === '/api/user-ui/agent-tabs') {
          if (request.method() === 'PUT') { state = request.postDataJSON(); savedTabs.push(...(request.postDataJSON()?.tabs ?? [])) }
          return route.fulfill({ json: { state, claims: [{ sessionId: 'claimed-remote', tabId: 'remote-tab' }] } })
        }
        if (pathname === '/api/agent/history/search') {
          const body = request.postDataJSON() as { query?: string }
          const query = body?.query ?? ''
          queries.push(query)
          if (historyMode === 'error') return route.fulfill({ status: 500, json: { error: 'boom' } })
          if (historyMode === 'empty') return route.fulfill({ json: { sessions: [] } })
          const all = [
            { sessionId: 'codex-old', runtime: 'codex', title: 'Codex past task', snippet: 'First snippet', updatedAt: '2026-12-26T07:00:00Z' },
            { sessionId: 'claude-old', runtime: 'claude', title: 'Claude past task', snippet: 'Second snippet', updatedAt: '2026-12-26T06:00:00Z' },
            { sessionId: 'open-elsewhere', runtime: 'codex', title: 'Already open locally', updatedAt: '2026-12-26T05:00:00Z' },
            { sessionId: 'claimed-remote', runtime: 'codex', title: 'Already open remotely', updatedAt: '2026-12-26T04:00:00Z' },
          ]
          const sessions = query ? all.filter(s => s.title.toLowerCase().includes(query.toLowerCase())) : all
          return route.fulfill({ json: { sessions } })
        }
        if (pathname === '/api/updates/status') return route.fulfill({ json: { items: [], job: { running: false, items: [] } } })
        if (pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
        if (pathname === '/api/projects') return route.fulfill({ json: [] })
        if (pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [] } })
        return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="${dark ? 'dark' : ''}" lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/app.js"></script></html>` })
      })

      await page.goto('http://mew-empty-history.test/')
      const cards = page.locator('[data-agent-session-card]')
      await cards.nth(1).waitFor()
      await cards.nth(0).locator('[data-agent-session-open]').dblclick()

      const chat = page.locator('[data-agent-session-host="chat"]')
      const list = chat.locator('[data-agent-empty-history]')
      await list.getByRole('button', { name: /Codex past task/ }).hover()
      assert.equal(await list.getByText('히스토리', { exact: true }).count(), 0)
      const [emptyStateBox, listBox] = await Promise.all([
        chat.locator('[data-agent-empty-state]').boundingBox(),
        list.boundingBox(),
      ])
      assert.ok(emptyStateBox && listBox && Math.abs(listBox.width - emptyStateBox.width) < 1, JSON.stringify({ emptyStateBox, listBox }))
      const surfaces = await list.locator('[role="region"], [role="region"] button').evaluateAll(nodes => nodes.map(node => {
        const style = node.ownerDocument.defaultView!.getComputedStyle(node)
        return [style.backgroundColor, style.borderWidth]
      }))
      assert.equal(surfaces.length, 5)
      for (const surface of surfaces) assert.deepEqual(surface, ['rgba(0, 0, 0, 0)', '0px'])
      assert.equal(await chat.getByText('채팅을 시작하세요', { exact: true }).count(), 0)
      assert.equal(await list.getByRole('button', { name: /Already open locally/ }).isDisabled(), true)
      assert.equal(await list.getByRole('button', { name: /Already open remotely/ }).isDisabled(), true)

      // Search filters results and clicking search input does not dismiss the popup.
      const searchInput = list.getByRole('textbox', { name: '대화 검색' })
      const search = list.getByRole('button', { name: '검색', exact: true })
      const clear = list.getByRole('button', { name: '검색 지우기' })
      assert.equal(await clear.count(), 0)
      await searchInput.click()
      assert.equal(await chat.isVisible(), true)
      await searchInput.fill('no-match-xyz')
      const [left, field, right] = await Promise.all([search, searchInput, clear].map(control => control.boundingBox()))
      assert.ok(left && field && right && left.x + left.width <= field.x && field.x + field.width <= right.x)
      assert.ok(left.height >= 32 && right.height >= 32)
      await search.click()
      await list.getByText('일치하는 대화가 없습니다.', { exact: true }).waitFor()
      await clear.click()
      assert.equal(await searchInput.inputValue(), '')
      assert.equal(await searchInput.evaluate(input => input.ownerDocument.activeElement === input), true)
      assert.equal(await clear.count(), 0)
      await list.getByRole('button', { name: /Codex past task/ }).waitFor()

      // Search error renders as an alert distinct from no results.
      historyMode = 'error'
      await searchInput.fill('err-test')
      await searchInput.press('Enter')
      await list.getByRole('alert').waitFor()

      // Picking a cross-runtime session resumes it inside the same tab without adding a third card.
      historyMode = 'populated'
      await searchInput.fill('Claude')
      await searchInput.press('Enter')
      await list.getByRole('button', { name: /Claude past task/ }).click()
      await chat.getByText('claude-old question', { exact: true }).waitFor()
      assert.equal(await cards.count(), 2)
      const urls = await page.evaluate('window.urls') as string[]
      const last = new URL(urls.at(-1)!, 'http://mew-empty-history.test/').searchParams
      assert.equal(last.get('runtime'), 'claude')
      assert.equal(last.get('resume'), 'claude-old')
      assert.equal(await page.evaluate('window.messages.some(m => m.type === "close_session")'), true)
      assert.equal(savedTabs.findLast(tab => tab.id === 'empty')?.sessionIds?.[JSON.stringify(['claude', '/workspace'])], 'claude-old')

      // When a workspace has no saved sessions, an empty session falls back to "채팅을 시작하세요".
      await page.goto('about:blank')
      historyMode = 'empty'
      state = { tabs: [{ id: 'fresh', label: 'Codex', renamed: false, runtime: 'codex', cwd: '/workspace' }], activeId: 'fresh' }
      await page.goto('http://mew-empty-history.test/')
      await cards.first().locator('[data-agent-session-open]').dblclick()
      await page.locator('[data-agent-session-host="chat"]').getByText('채팅을 시작하세요', { exact: true }).waitFor()

      assert.deepEqual(errors, [])
      assert.equal(queries.includes(''), true)
      await page.close()
    }

    // Same-runtime resume switches sessions in place via load_session without closing/reconnecting the socket.
    const samePage = await browser.newPage({ viewport: { width: 1100, height: 844 } })
    samePage.setDefaultTimeout(6000)
    const sameErrors: string[] = []
    const sameSavedTabs: { id: string; sessionIds?: Record<string, string> }[] = []
    samePage.on('pageerror', error => sameErrors.push(error.message))
    await samePage.route('http://mew-empty-same.test/**', async route => {
      const request = route.request(), pathname = new URL(request.url()).pathname
      if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: chunk.code })
      if (pathname === '/api/user-ui/agent-tabs') {
        if (request.method() === 'PUT') sameSavedTabs.push(...(request.postDataJSON()?.tabs ?? []))
        const state = { tabs: [{ id: 'empty', label: 'Codex', renamed: false, runtime: 'codex', cwd: '/workspace' }], activeId: 'empty' }
        return route.fulfill({ json: { state, claims: [] } })
      }
      if (pathname === '/api/agent/history/search') {
        return route.fulfill({ json: { sessions: [{ sessionId: 'codex-old', runtime: 'codex', title: 'Codex past task', snippet: 'Resume me' }] } })
      }
      if (pathname === '/api/updates/status') return route.fulfill({ json: { items: [], job: { running: false, items: [] } } })
      if (pathname === '/api/agent-cwd') return route.fulfill({ json: { cwd: '/workspace' } })
      if (pathname === '/api/projects') return route.fulfill({ json: [] })
      if (pathname.startsWith('/api/')) return route.fulfill({ json: { settings: null, skills: [], jobs: [], commands: [], runtimes: [] } })
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html><html class="dark" lang="ko"><meta charset="utf-8"><style>${css}html,body,#root{height:100%;margin:0}</style><div id="root"></div><script src="/app.js"></script></html>` })
    })
    await samePage.goto('http://mew-empty-same.test/')
    await samePage.locator('[data-agent-session-card="empty"] [data-agent-session-open]').dblclick()
    const sameChat = samePage.locator('[data-agent-session-host="chat"]')
    await sameChat.locator('[data-agent-empty-history]').getByRole('button', { name: /Codex past task/ }).click()
    await sameChat.getByText('codex-old question', { exact: true }).waitFor()
    assert.equal(await samePage.locator('[data-agent-session-card]').count(), 1)
    assert.equal(await samePage.evaluate('window.urls.length'), 1)
    assert.equal(await samePage.evaluate('window.messages.some(m => m.type === "close_session")'), false)
    assert.equal(await samePage.evaluate('window.messages.some(m => m.type === "load_session" && m.sessionId === "codex-old")'), true)
    assert.equal(sameSavedTabs.findLast(tab => tab.id === 'empty')?.sessionIds?.[JSON.stringify(['codex', '/workspace'])], 'codex-old')
    assert.deepEqual(sameErrors, [])
    await samePage.close()
  } finally {
    await browser.close()
  }
})
