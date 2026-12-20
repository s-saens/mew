import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { build } from 'rolldown'
import { connectTestBrowser } from './test-browser.ts'
import { yrsBrowserPlugin } from './yrs-browser-plugin.ts'
import { attachCollabWebSocket } from './collab.ts'

test('collab recovers stalled handshakes and sync without losing local edits', { timeout: 30_000 }, async () => {
  const source = `
import React from ${JSON.stringify(import.meta.resolve('react'))};
import {createRoot} from ${JSON.stringify(import.meta.resolve('react-dom/client'))};
import {useCollab} from ${JSON.stringify(new URL('../src/hooks/useCollab.ts', import.meta.url).pathname)};
import * as yrs from 'ywasm';
import {registerYrs} from ${JSON.stringify(new URL('../src/runtime/yrs.ts', import.meta.url).pathname)};
registerYrs(async () => yrs);
window.createUndo=()=>window.collab.ydoc.history(window.collab.ydoc.getText('draft'));
function Fixture(){
  const [path,setPath]=React.useState('file.md');
  window.changePath=setPath;
  const collab=useCollab('docs',path,'owner@example.test');
  if(path==='other.md' && collab?.ydoc===window.originalDoc) window.staleDocExposed=true;
  window.collab=collab;
  return <output>{collab?.connected ? 'connected' : 'waiting'}</output>;
}
const root=createRoot(document.getElementById('root'));
window.unmount=()=>root.unmount();
root.render(<Fixture/>);`
  const bundle = await build({
    input: 'virtual:collab.tsx', write: false, platform: 'browser', output: { format: 'esm' },
    transform: { jsx: 'react-jsx', define: { 'process.env.NODE_ENV': JSON.stringify('test') } },
    plugins: [yrsBrowserPlugin(), { name: 'collab-fixture', resolveId(id) { if (id === 'virtual:collab.tsx') return id }, load(id) { if (id === 'virtual:collab.tsx') return source } }],
  })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const browser = await connectTestBrowser()
  try {
    const page = await browser.newPage()
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') })
    await page.clock.pauseAt(new Date('2030-01-01T00:00:01Z'))
    // Explicitly model a transport that never emits close, even when asked to close.
    await page.addInitScript(`
      window.sockets=[];
      window.WebSocket=class {
        static OPEN=1;
        readyState=0;sent=[];
        constructor(){window.sockets.push(this)}
        send(bytes){this.sent.push(Array.from(bytes))}
        close(){this.readyState=3}
        open(){this.readyState=1;this.onopen?.({})}
        message(bytes){this.onmessage?.({data:new Uint8Array(bytes).buffer})}
        disconnect(){this.readyState=3;this.onclose?.({})}
      };
    `)
    await page.route('http://mew-collab.test/**', route => route.fulfill(route.request().url().endsWith('/app.js')
      ? { contentType: 'text/javascript', body: chunk.code }
      : { contentType: 'text/html', body: '<div id="root"></div><script type="module" src="/app.js"></script>' }))
    await page.goto('http://mew-collab.test/')
    await page.waitForFunction('window.collab && window.sockets.length === 1')
    await page.evaluate(`(() => {
      window.originalDoc=window.collab.ydoc;
      window.undo=window.createUndo();
      window.draft=window.collab.ydoc.getText('draft');
      window.collab.ydoc.edit(null, txn=>window.draft.insert(0,'unsent edit',undefined,txn));
      window.lateMessage=window.sockets[0].onmessage;
    })()`)
    await page.clock.runFor(9999)
    await page.evaluate(`window.dispatchEvent(new Event('mew:remote-reconnected'))`)
    await page.clock.runFor(1)
    assert.equal(await page.evaluate('window.sockets[0].readyState'), 0, 'verified recovery keeps the connecting socket past its previous sync deadline')
    await page.clock.runFor(9998)
    assert.equal(await page.evaluate('window.sockets[0].readyState'), 0, 'the connecting socket receives a fresh ten-second sync deadline')
    await page.clock.runFor(1)
    assert.equal(await page.evaluate('window.sockets[0].readyState'), 3, 'a genuine stall still expires at the new deadline')
    await page.clock.runFor(300)
    assert.equal(await page.evaluate('window.sockets.length'), 2, 'a stalled CONNECTING socket must retry without waiting for close')
    await page.evaluate(`(() => {
      window.lateMessage({data:new Uint8Array([0,1,2,0,0]).buffer});
      window.sockets[1].open();
      window.sockets[1].message([0,0,1,0]);
    })()`)
    assert.equal(await page.evaluate('window.collab.synced'), false, 'late responses and syncStep1 must not complete initial sync')
    await page.clock.runFor(9999)
    await page.evaluate(`window.dispatchEvent(new Event('mew:remote-reconnected'))`)
    await page.clock.runFor(1)
    assert.equal(await page.evaluate('window.sockets[1].readyState'), 1, 'an open socket awaiting its first document response also keeps its connection on verified recovery')
    await page.clock.runFor(10_600)
    assert.equal(await page.evaluate('window.sockets.length'), 3, 'an open socket with no document response must also retry')
    await page.evaluate(`window.dispatchEvent(new Event('mew:remote-reconnected'))`)
    assert.equal(await page.evaluate('window.sockets.length'), 3, 'verified recovery cannot replace a socket that is already connecting')
    await page.evaluate(`window.sockets[2].disconnect();window.dispatchEvent(new Event('online'));
      window.collab.ydoc.edit(null, txn=>window.draft.insert(11,' while disconnected',undefined,txn))`)
    assert.equal(await page.evaluate('window.sockets.length'), 3, 'network availability does not bypass verified Mewlink readiness')
    for (const count of [4, 5, 6]) {
      await page.evaluate(`window.dispatchEvent(new Event('mew:remote-reconnected'));window.dispatchEvent(new Event('mew:remote-reconnected'))`)
      assert.equal(await page.evaluate('window.sockets.length'), count, 'verified recovery opens exactly one socket without advancing its pending backoff')
      assert.equal(await page.evaluate('window.sockets.at(-1).sent.length'), 0, 'recovery never replays application operations before the new socket opens')
      if (count < 6) await page.evaluate('window.sockets.at(-1).disconnect()')
    }
    await page.clock.runFor(3000)
    assert.equal(await page.evaluate('window.sockets.length'), 6, 'the canceled three-second retry cannot open a duplicate socket')
    await page.evaluate('window.sockets[5].open(); window.sockets[5].message([0,1,2,0,0])')
    await page.getByText('connected', { exact: true }).waitFor()
    assert.equal(await page.evaluate('window.collab.ydoc === window.originalDoc'), true)
    assert.equal(await page.evaluate("window.collab.ydoc.getText('draft').toString()"), 'unsent edit while disconnected')
    await page.evaluate(`window.dispatchEvent(new Event('mew:remote-reconnected'));window.collab.ydoc.replay(window.undo,'undo')`)
    assert.equal(await page.evaluate('window.sockets.length'), 6, 'verified recovery cannot replace an open synchronized socket')
    assert.equal(await page.evaluate("window.collab.ydoc.getText('draft').toString()"), 'unsent edit')
    await page.evaluate('window.collab.ydoc.replay(window.undo,"redo")')
    assert.equal(await page.evaluate("window.collab.ydoc.getText('draft').toString()"), 'unsent edit while disconnected', 'the same undo history survives reconnection')
    await page.clock.runFor(30_000)
    assert.equal(await page.evaluate('window.sockets.length'), 6, 'successful sync cancels the deadline')
    await page.evaluate('window.sockets[5].disconnect()')
    await page.clock.runFor(300)
    assert.equal(await page.evaluate('window.sockets.length'), 7, 'successful sync resets the reconnect backoff')
    await page.evaluate("window.changePath('other.md')")
    await page.waitForFunction('window.sockets.length === 8')
    assert.equal(await page.evaluate('window.staleDocExposed === true'), false, 'a new path must never receive the previous room document, including the render before effects')
    assert.equal(await page.evaluate('window.originalDoc.closed'), true, 'path changes retire the previous document')
    await page.evaluate(`window.sockets[7].disconnect();window.unmount();window.dispatchEvent(new Event('mew:remote-reconnected'))`)
    await page.clock.runFor(20_000)
    assert.equal(await page.evaluate('window.sockets.length'), 8, 'unmount cancels pending retries and removes the verified recovery listener')
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})

test('concurrent opens and stale reconnects after room eviction never duplicate document content', { timeout: 30_000 }, async () => {
  const source = `
import * as yrs from 'ywasm';
import {registerYrs} from ${JSON.stringify(new URL('../src/runtime/yrs.ts', import.meta.url).pathname)};
registerYrs(async () => yrs);
import {connectCollab} from ${JSON.stringify(new URL('../src/utils/collab-connection.ts', import.meta.url).pathname)};
const sessions = {};
window.sessions = sessions;
window.openSession = (id, path, initialBody) => {
  const sockets = [];
  const state = { collab: null, sockets, paused: false, close: null };
  const close = connectCollab({
    project: 'zui${process.pid}',
    path,
    authEmail: 'owner@example.test',
    openSocket: (url) => {
      if (state.paused) {
        const blocked = {
          readyState: 3, binaryType: 'arraybuffer',
          send() {}, close() {},
          onopen: null, onmessage: null, onclose: null,
        };
        setTimeout(() => blocked.onclose?.({}), 0);
        return blocked;
      }
      const ws = new WebSocket(url);
      sockets.push(ws);
      return ws;
    },
  }, (collab) => {
    state.collab = collab;
    if (collab.synced) {
      const ytext = collab.ydoc.getText('content');
      if (ytext.length(undefined) === 0 && initialBody) {
        collab.ydoc.edit(null, txn => ytext.insert(0, initialBody, undefined, txn), false);
      }
      collab.markSeeded?.();
    }
  });
  state.close = close;
  sessions[id] = state;
};
window.pauseSession = (id) => {
  const s = sessions[id];
  s.paused = true;
  const active = s.sockets.at(-1);
  if (active && active.readyState <= 1) active.close();
};
window.resumeSession = (id) => {
  sessions[id].paused = false;
  window.dispatchEvent(new Event('mew:remote-reconnected'));
};
window.closeAllSessions = () => {
  for (const s of Object.values(sessions)) s.close?.();
};`
  const bundle = await build({
    input: 'virtual:collab-dedup.ts', write: false, platform: 'browser', output: { format: 'esm' },
    plugins: [yrsBrowserPlugin(), { name: 'collab-dedup-fixture', resolveId(id) { if (id === 'virtual:collab-dedup.ts') return id }, load(id) { if (id === 'virtual:collab-dedup.ts') return source } }],
  })
  const chunk = bundle.output.find(item => item.type === 'chunk')!
  const server = http.createServer((req, res) => {
    if (req.url === '/app.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' })
      res.end(chunk.code)
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end('<div id="root"></div><script type="module" src="/app.js"></script>')
  })
  attachCollabWebSocket(server as unknown as Parameters<typeof attachCollabWebSocket>[0])
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as { port: number }
  const browser = await connectTestBrowser()
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(5_000)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`http://127.0.0.1:${port}/`)
    await page.waitForFunction('typeof window.openSession === "function"')

    const body = '↳ Diary\n<div data-mew-db="schedule-1"></div>'

    // Scenario 1: Two sessions open the same empty room concurrently before either seeds.
    await page.evaluate(`(() => {
      window.openSession('c1', 'Home-concurrent.md', ${JSON.stringify(body)});
      window.openSession('c2', 'Home-concurrent.md', ${JSON.stringify(body)});
    })()`)
    await page.waitForFunction('window.sessions.c1.collab?.synced && window.sessions.c2.collab?.synced')
    await page.waitForTimeout(80)
    assert.equal(await page.evaluate("window.sessions.c1.collab.ydoc.getText('content').toString()"), body)
    assert.equal(await page.evaluate("window.sessions.c2.collab.ydoc.getText('content').toString()"), body)

    // Scenario 2: Mobile client syncs Gen 1, drops off so the server evicts Gen 1, a fresh client seeds Gen 2,
    // and then the stale mobile client wakes up and reconnects.
    await page.evaluate(`window.openSession('mobile', 'Home-evicted.md', ${JSON.stringify(body)})`)
    await page.waitForFunction('window.sessions.mobile.collab?.synced && window.sessions.mobile.collab?.connected')
    await page.evaluate('window.mobileGen1Doc = window.sessions.mobile.collab.ydoc')
    assert.equal(await page.evaluate("window.sessions.mobile.collab.ydoc.getText('content').toString()"), body)

    // Disconnect mobile and pause its retries so the server closes Gen 1 cleanly.
    await page.evaluate("window.pauseSession('mobile')")
    await page.waitForFunction('window.sessions.mobile.collab?.connected === false')
    await page.waitForTimeout(80)

    // Fresh desktop tab opens Home-evicted.md and seeds Gen 2 under new CRDT IDs.
    await page.evaluate(`window.openSession('desktop', 'Home-evicted.md', ${JSON.stringify(body)})`)
    await page.waitForFunction('window.sessions.desktop.collab?.synced && window.sessions.desktop.collab?.connected')
    assert.equal(await page.evaluate("window.sessions.desktop.collab.ydoc.getText('content').toString()"), body)

    // Mobile wakes up and reconnects to Gen 2 -> must reset its stale Gen 1 Yrs document instead of duplicating.
    await page.evaluate("window.resumeSession('mobile')")
    await page.waitForFunction('window.sessions.mobile.collab?.synced && window.sessions.mobile.collab?.connected')
    await page.waitForTimeout(80)

    assert.equal(await page.evaluate('window.sessions.mobile.collab.ydoc !== window.mobileGen1Doc'), true, 'stale client must replace its Yrs document when joining a new room lineage')
    assert.equal(await page.evaluate('window.mobileGen1Doc.closed'), true, 'retired stale Yrs document must be destroyed')
    assert.equal(await page.evaluate("window.sessions.mobile.collab.ydoc.getText('content').toString()"), body, 'reconnected mobile client must not duplicate document body')
    assert.equal(await page.evaluate("window.sessions.desktop.collab.ydoc.getText('content').toString()"), body, 'desktop client must not receive duplicated content from stale reconnect')

    // Subsequent edits continue to sync normally across both sessions.
    await page.evaluate("const t = window.sessions.mobile.collab.ydoc.getText('content'); window.sessions.mobile.collab.ydoc.edit(null,txn=>t.insert(t.length(txn), '\\n+ mobile edit',undefined,txn))")
    await page.waitForFunction("window.sessions.desktop.collab.ydoc.getText('content').toString().endsWith('+ mobile edit')")

    // Scenario 3: Brief disconnect against the SAME live room preserves Yrs document identity and offline edits.
    await page.evaluate('window.mobileGen2Doc = window.sessions.mobile.collab.ydoc')
    await page.evaluate("window.pauseSession('mobile')")
    await page.waitForFunction('window.sessions.mobile.collab?.connected === false')
    await page.evaluate("const t = window.sessions.mobile.collab.ydoc.getText('content'); window.sessions.mobile.collab.ydoc.edit(null,txn=>t.insert(t.length(txn), '\\n+ offline edit',undefined,txn))")
    await page.evaluate("window.resumeSession('mobile')")
    await page.waitForFunction('window.sessions.mobile.collab?.connected === true')
    await page.waitForFunction("window.sessions.desktop.collab.ydoc.getText('content').toString().endsWith('+ offline edit')")
    assert.equal(await page.evaluate('window.sessions.mobile.collab.ydoc === window.mobileGen2Doc'), true, 'same-lineage reconnect keeps the active Yrs document and undo history')
    assert.equal(
      await page.evaluate("window.sessions.desktop.collab.ydoc.getText('content').toString()"),
      `${body}\n+ mobile edit\n+ offline edit`,
    )

    await page.evaluate('window.closeAllSessions()')
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
