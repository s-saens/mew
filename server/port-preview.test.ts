import './test-isolated-data.ts'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import net, { type Socket } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import tls from 'node:tls'
import http from 'node:http'
import test, { type TestContext } from 'node:test'
import express from 'express'
import { WebSocket, WebSocketServer } from 'ws'
import { localAppTarget, PORT_PREVIEW_WS_PREFIX, previewEntryPath, previewRemotePath } from '../shared/port-preview.ts'
import { createSession, destroySession, upsertUser, type AuthenticatedSession } from './auth.ts'
import { setFeature } from './access-policy.ts'
import { securityHeaders } from './security-headers.ts'
import { attachAuthContext } from './reqAuth.ts'
import { checkOrigin } from './authRoutes.ts'
import { bindRemoteSocket } from './remote-access-context.ts'
import { attachPortPreviewWebSocket, createPortPreviewMiddleware, createPortPreviewRoutes } from './port-preview.ts'
import { connectTestBrowser } from './test-browser.ts'

const owner: AuthenticatedSession = { email: 'app-preview@example.test', user: { hash: '', role: 'owner', mustChangePassword: false, createdAt: 1, passwordChangedAt: 0 } }
async function listen(server: net.Server, t: TestContext) {
  const sockets = new Set<Socket>()
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)) })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise<void>(resolve => { for (const socket of sockets) socket.destroy(); server.close(() => resolve()) }))
  return 'http://127.0.0.1:' + (server.address() as { port: number }).port
}
async function tunnelTo(host: string, t: TestContext) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'mew-app-tunnel-'))
  t.after(() => rm(directory, { force: true, recursive: true }))
  const key = path.join(directory, 'key.pem'), cert = path.join(directory, 'cert.pem')
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=127.0.0.1'], { stdio: 'ignore' })
  const destination = new URL(host)
  const tunnel = tls.createServer({ key: await readFile(key), cert: await readFile(cert) }, client => {
    const upstream = net.connect(Number(destination.port), destination.hostname)
    client.on('error', () => upstream.destroy()); upstream.on('error', () => client.destroy())
    client.once('close', () => upstream.destroy()); upstream.once('close', () => client.destroy())
    client.pipe(upstream).pipe(client)
  })
  return (await listen(tunnel, t)).replace('http:', 'https:')
}
function previewServer(scope?: (req: express.Request) => void) {
  const app = express(), server = http.createServer(app)
  if (scope) app.use((req, _res, next) => { scope(req); next() })
  app.use(securityHeaders)
  app.use(createPortPreviewMiddleware())
  app.use(checkOrigin)
  app.use('/api/port-preview', attachAuthContext, createPortPreviewRoutes())
  attachPortPreviewWebSocket(server)
  return { app, server }
}

test('entry preserves the URL and recognizes only loopback HTTP origins and scoped remote paths', () => {
  for (const url of ['https://[::1]:8443/app?q=hello%20there#route', 'http://127.0.0.2:3000/docs', 'http://localhost/',
    'https://127.0.0.1/?a=%2Ftest&b=b']) {
    assert.equal(new URL(previewEntryPath(url), 'https://mew.example').searchParams.get('url'), url)
  }
  for (const url of ['http://example.test/', 'file://localhost/app', 'http://user@localhost:3000/', '//localhost:3000/', 'http://localhost:0/', 'http://localhost\\@other/']) {
    assert.throws(() => localAppTarget(url))
  }
  assert.ok(previewRemotePath('/api/port-preview/v1.x/raw/assets/main.js?a=%2f'))
  assert.ok(previewRemotePath('/api/port-preview/ws?token=v1.x&path=/hmr', true))
  for (const path of ['/api/projects', '/api/port-preview/v1.x/raw/../../../auth/me', '/api/port-preview/v1.x/raw/%2f%2fhost', '//host/api/port-preview/ws']) {
    assert.equal(previewRemotePath(path), false)
  }
})

test('launch requires current command access, protects the Mew listener and invalidates content after logout', async t => {
  upsertUser(owner.email, owner.user)
  const token = createSession(owner.email), cookie = 'mew_session=' + token
  const { server } = previewServer()
  const mew = await listen(server, t)
  const upstream = await listen(http.createServer((_req, res) => { res.end('local app') }), t)
  const launch = (url: string, headers: Record<string, string> = { cookie }) => fetch(mew + previewEntryPath(url), { headers })
  assert.equal((await launch(upstream, {})).status, 403)
  assert.equal((await launch(mew)).status, 403)
  assert.equal((await launch('http://[::1]:4999/')).status, 403)
  assert.equal((await launch('http://localhost:' + (process.env.MEW_TEAM_PORT || '5000'))).status, 403)
  const issue = () => fetch(mew + '/api/port-preview/session', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ url: upstream }) })
  setFeature(owner.email, 'terminal', false)
  assert.equal((await launch(upstream)).status, 403)
  assert.equal((await issue()).status, 403)
  setFeature(owner.email, 'terminal', null)
  const session = await (await issue()).json() as { token: string; url: string }
  assert.equal(await (await fetch(mew + session.url)).text(), 'local app')
  assert.equal((await fetch(mew + '/api/port-preview/' + session.token + '/raw/', { headers: { cookie, 'x-mew-capability': 'port-preview' } })).status, 403)
  destroySession(token)
  assert.equal((await fetch(mew + session.url)).status, 403)
})

test('port shortcuts require a live login and only open the selected localhost app', async t => {
  upsertUser(owner.email, owner.user)
  const login = createSession(owner.email), cookie = 'mew_session=' + login
  const mew = await listen(previewServer().server, t)
  const upstream = await listen(http.createServer((req, res) => {
    assert.equal(req.headers.cookie, undefined)
    res.end(req.url)
  }), t)
  const shortcut = mew + '/p:' + new URL(upstream).port
  const headers = { cookie }
  assert.equal((await fetch(shortcut)).status, 403)
  assert.equal((await fetch(shortcut, { headers, method: 'HEAD' })).status, 405)
  for (const port of ['0', '65536', '4321x', '4321@other.test', '4321//other.test']) {
    assert.equal((await fetch(mew + '/p:' + port, { headers })).status, 400, port)
  }
  for (const port of [new URL(mew).port, '4999', process.env.MEW_TEAM_PORT || '5000']) {
    assert.equal((await fetch(mew + '/p:' + port, { headers })).status, 403)
  }
  setFeature(owner.email, 'terminal', false)
  try { assert.equal((await fetch(shortcut, { headers: { cookie, accept: 'text/html' } })).status, 403) }
  finally { setFeature(owner.email, 'terminal', null) }
  const entry = await fetch(shortcut, { headers })
  assert.equal(entry.status, 200)
  assert.match(entry.headers.get('cache-control')!, /no-store/)
  const frame = /src="(\/__mew_port_preview\/[^"]+)"/.exec(await entry.text())?.[1]
  assert.ok(frame)
  assert.equal(await (await fetch(mew + frame)).text(), '/')
  destroySession(login)
  assert.equal((await fetch(mew + frame)).status, 403)
  assert.equal((await fetch(shortcut, { headers })).status, 403)
})

test('the Mewlink port-only bridge preserves raw request bytes and cannot move a session to another origin or transport', async t => {
  const content = Buffer.from([0, 250, 13, 10, 200])
  const upstream = await listen(http.createServer(async (req, res) => {
    if (req.url === '/away') { res.writeHead(302, { Location: 'https://example.test/' }); res.end(); return }
    if (req.url === '/echo') {
      assert.equal(req.headers.cookie, undefined)
      assert.equal(req.headers['x-mew-session'], undefined)
      assert.equal(req.headers.authorization, 'Bearer app-token')
      for await (const part of req) res.write(part)
      res.end(); return
    }
    res.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': 'app=one; HttpOnly' }); res.end('<html><head></head><body>app</body></html>')
  }), t)
  let active = true
  const { server } = previewServer(req => {
    bindRemoteSocket(req.socket, { current: () => active ? owner : null, capability: req.url.endsWith('/session') ? undefined : 'port-preview' })
  })
  const mew = await listen(server, t)
  const handoff = await fetch(mew + '/api/port-preview/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: upstream, handoff: true }) })
  assert.equal(handoff.status, 403)
  const issue = await fetch(mew + '/api/port-preview/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: upstream + '/?query=1#entry' }) })
  assert.equal(issue.status, 200)
  const session = await issue.json() as { token: string; url: string }
  const raw = mew + '/api/port-preview/' + session.token + '/raw'
  const binary = await fetch(raw + '/echo', { method: 'PUT', headers: { 'content-type': 'application/octet-stream', 'x-mew-session': 'must-stay-on-host', authorization: 'Bearer app-token' }, body: content })
  assert.deepEqual(Buffer.from(await binary.arrayBuffer()), content)
  const first = await fetch(raw + '/')
  assert.equal(first.headers.get('set-cookie'), null)
  assert.match(await first.text(), /__mew_preview_runtime.js/)
  assert.equal((await fetch(raw + '/away')).status, 403)
  assert.equal((await fetch(mew + session.url)).status, 403)
  active = false
  assert.equal((await fetch(raw + '/')).status, 403)
})

test('Mewlink resolves absolute app references in HTML, stylesheets and modules on the isolated preview origin', async t => {
  const largeChunk = Buffer.alloc(8 * 1024 * 1024 + 1, 32)
  const upstream = await listen(http.createServer((req, res) => {
    const origin = 'http://' + req.headers.host
    if (req.url === '/large.js') {
      res.setHeader('content-type', 'text/javascript')
      res.write(`import "${origin}/dep.js";`)
      res.end(largeChunk)
    } else if (req.url === '/style.css') {
      res.setHeader('content-type', 'text/css')
      res.end(`@import "${origin}/theme.css"; body{background:url('${origin}/logo.svg?q=1#x')}`)
    } else if (req.url === '/script.js') {
      res.setHeader('content-type', 'text/javascript')
      res.end(`export { x } from '${origin}/dep.js'; import('${origin}/lazy.js'); import('./relative.js'); export const path = window.location.pathname;`)
    } else {
      res.setHeader('content-type', 'text/html')
      res.end(`<base href="${origin}/sub/"><script nonce="app" type="module" src="${origin}/script.js"></script>
        <link rel="stylesheet" href="//${req.headers.host}/style.css"><img src="relative.png" srcset="${origin}/one.png 1x, ${origin}/two.png 2x">
        <a href="https://external.invalid/help">Help</a><style>.logo{background:url(${origin}/logo.svg)}</style>`)
    }
  }), t)
  const { server } = previewServer(req => bindRemoteSocket(req.socket, { current: () => owner, capability: 'port-preview' }))
  const mew = await listen(server, t)
  const issued = await fetch(mew + '/api/port-preview/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: upstream }) })
  const { token } = await issued.json() as { token: string }
  const read = async (file: string) => (await fetch(mew + '/api/port-preview/' + token + '/raw/' + file)).text()
  const html = await read('')
  assert.match(html, /<script src="\/__mew_preview_runtime\.js"/)
  assert.match(html, /<base href="\/sub\/"/)
  assert.match(html, /nonce="app" type="module" src="\/script\.js"/)
  assert.match(html, /href="\/style\.css"/)
  assert.match(html, /src="relative\.png" srcset="\/one\.png 1x, \/two\.png 2x"/)
  assert.match(html, /href="https:\/\/external\.invalid\/help"/)
  assert.match(html, /url\(\/logo\.svg\)/)
  assert.doesNotMatch(html, /__mew_port_preview\/|127\.0\.0\.1/)
  assert.equal(await read('style.css'), '@import "/theme.css"; body{background:url(\'/logo.svg?q=1#x\')}')
  assert.equal(await read('script.js'), `export { x } from "/dep.js"; import("/lazy.js"); import('./relative.js'); export const path = window.location.pathname;`)
  const large = await read('large.js'), prefix = 'import "' + upstream + '/dep.js";'
  assert.ok(large.startsWith(prefix))
  assert.equal(large.length, prefix.length + largeChunk.length)
})

test('a direct native login can hand one isolated app tab to a browser with an empty cookie jar', { timeout: 15000 }, async t => {
  upsertUser(owner.email, owner.user)
  const login = createSession(owner.email), cookie = 'mew_session=' + login
  const { server } = previewServer()
  const released = new Promise<void>(resolve => server.on('request', (req, res) => {
    if (req.method === 'DELETE' && req.url?.includes('/control/')) res.once('finish', resolve)
  }))
  const mew = await listen(server, t)
  const upstream = await listen(http.createServer((req, res) => {
    assert.equal(req.headers.cookie, undefined)
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end('<output></output><script>document.querySelector("output").textContent = location.pathname + location.search + location.hash</script>')
  }), t)
  const createHandoff = (headers: Record<string, string> = { cookie }) => fetch(mew + '/api/port-preview/session', {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ url: upstream + '/start?q=hi#there', handoff: true }),
  })
  assert.equal((await createHandoff({})).status, 403)
  const issued = await (await createHandoff()).json() as { handoff: string }
  assert.deepEqual(Object.keys(issued), ['handoff'])
  assert.match(issued.handoff, /^\/__mew_app\?handoff=[A-Za-z0-9_-]{43}$/)
  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  const tab = await browser.newPage()
  const entry = await tab.goto(mew + issued.handoff)
  assert.equal(entry?.status(), 200)
  assert.match(entry!.headers()['referrer-policy'], /no-referrer/)
  await tab.frameLocator('iframe').getByText('/start?q=hi#there', { exact: true }).waitFor({ timeout: 5000 })
  assert.deepEqual(await tab.context().cookies(), [])
  assert.equal((await fetch(mew + issued.handoff)).status, 403)
  const content = await tab.locator('iframe').getAttribute('src')
  assert.ok(content)
  await tab.goto('about:blank')
  await released
  assert.equal((await fetch(mew + content)).status, 403)

  const abandoned = await (await createHandoff()).json() as { handoff: string }
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  t.mock.timers.tick(65_000)
  assert.equal((await fetch(mew + abandoned.handoff)).status, 403)
  const revoked = await (await createHandoff()).json() as { handoff: string }
  destroySession(login)
  assert.equal((await fetch(mew + revoked.handoff)).status, 403)
})

test('permission revocation stops open WebSocket and event streams', { timeout: 10000 }, async t => {
  upsertUser(owner.email, owner.user)
  const cookie = 'mew_session=' + createSession(owner.email)
  const upstream = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write('data: ready\n\n')
  })
  const hmr = new WebSocketServer({ server: upstream })
  hmr.on('connection', socket => socket.on('message', value => socket.send(value)))
  const target = await listen(upstream, t), { server } = previewServer()
  const mew = await listen(server, t)
  const issue = await fetch(mew + '/api/port-preview/session', {
    method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ url: target + '/events' }),
  })
  const session = await issue.json() as { token: string; url: string }
  const ws = new WebSocket(mew.replace('http:', 'ws:') + PORT_PREVIEW_WS_PREFIX + '/' + session.token + '/hmr', 'hmr')
  await once(ws, 'open')
  const echo = once(ws, 'message')
  ws.send('ready')
  assert.equal(String((await echo)[0]), 'ready')
  const response = await fetch(mew + session.url)
  const reader = response.body!.getReader()
  assert.equal(Buffer.from((await reader.read()).value!).toString(), 'data: ready\n\n')
  const ended = once(ws, 'close')
  setFeature(owner.email, 'terminal', false)
  t.after(() => setFeature(owner.email, 'terminal', null))
  await ended
  await assert.rejects(reader.read())
})

test('a new tab through a single TLS tunnel to Mew runs modules, POST, WebSocket and SPA navigation in an isolated frame', { timeout: 25000 }, async t => {
  upsertUser(owner.email, owner.user)
  const html = '<!doctype html><html><head><title>App</title></head><body><output>Loading</output><button>Open route</button><script type="module" src="/index.js"></script></body></html>'
  const headers: http.IncomingHttpHeaders[] = []
  const appServer = http.createServer(async (req, res) => {
    headers.push(req.headers)
    if (req.url === '/index.js') {
      res.setHeader('content-type', 'text/javascript')
      res.end(`
        import { name } from '/module.js';
        const value = await fetch('/api/save', { method: 'POST', headers: { Authorization: 'Bearer app-request', 'X-App-Revision': 'three' }, body: 'native' }).then(r => r.text());
        const ws = new WebSocket('ws://' + location.host + '/hmr', 'vite-hmr');
        const reply = await new Promise(resolve => { ws.onopen = () => ws.send('update'); ws.onmessage = e => { resolve(e.data); ws.close(); }; });
        let isolated = false; try { parent.document } catch { isolated = true; }
        const output = document.querySelector('output');
        output.textContent = [name, value, reply, location.pathname, location.search, location.hash, isolated].join(' ');
        document.querySelector('button').onclick = () => { history.pushState({}, '', '/next?q=updated#done'); output.textContent = location.pathname + location.search + location.hash; };
      `)
    } else if (req.url === '/module.js') { res.setHeader('content-type', 'text/javascript'); res.end('export const name = "module"') }
    else if (req.url === '/api/save') { for await (const part of req) res.write(part); res.end() }
    else { res.setHeader('content-type', 'text/html'); res.end(html) }
  })
  const upstream = await listen(appServer, t)
  const hmr = new WebSocketServer({ server: appServer })
  hmr.on('connection', socket => socket.on('message', () => socket.send('hmr')))
  const { app, server } = previewServer()
  const mew = await listen(server, t)
  const tunnel = await tunnelTo(mew, t)
  const entry = previewEntryPath(upstream + '/deep/start?q=one#two')
  app.get('/', (_req, res) => res.type('html').send('<a target="_blank" rel="noopener" href="' + entry + '">Open app</a>'))
  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ ignoreHTTPSErrors: true })
  await page.context().addCookies([{ name: 'mew_session', value: createSession(owner.email), url: tunnel, secure: true, httpOnly: true, sameSite: 'Lax' }])
  await page.context().setExtraHTTPHeaders({ authorization: 'Bearer tunnel-only', 'x-tunnel-identity': 'viewer' })
  await page.goto(tunnel)
  const opened = page.waitForEvent('popup')
  await page.getByRole('link').click()
  const tab = await opened
  await tab.waitForURL(tunnel + entry)
  const frame = tab.frameLocator('iframe')
  await frame.getByText('module native hmr /deep/start ?q=one #two true', { exact: true }).waitFor({ timeout: 6500 })
  await frame.getByRole('button').click()
  await frame.getByText('/next?q=updated#done', { exact: true }).waitFor()
  const shortcut = tunnel + '/p:' + new URL(upstream).port + '/deep/start?handoff=x&url=%2Ftest#two'
  await tab.goto(shortcut)
  await frame.getByText('module native hmr /deep/start ?handoff=x&url=%2Ftest #two true', { exact: true }).waitFor({ timeout: 6500 })
  assert.equal(tab.url(), shortcut)
  assert.ok(headers.every(header => !header.cookie && !header['x-forwarded-for'] && !header['x-tunnel-identity'] && header.authorization !== 'Bearer tunnel-only'))
  assert.ok(headers.some(header => header.authorization === 'Bearer app-request' && header['x-app-revision'] === 'three'))
})

test('Vite updates a running project in the same preview frame through a TLS tunnel', { timeout: 25_000 }, async t => {
  upsertUser(owner.email, owner.user)
  const directory = await mkdtemp(path.join(os.tmpdir(), 'mew-preview-vite-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await writeFile(path.join(directory, 'index.html'), '<main id="value"></main><script type="module" src="/main.js"></script>')
  await writeFile(path.join(directory, 'main.js'), `
    import { value } from './value.js'
    document.getElementById('value').textContent = value
    import.meta.hot.accept('./value.js', update => {
      document.getElementById('value').textContent = 'updated: ' + update.value
    })
  `)
  const source = path.join(directory, 'value.js')
  await writeFile(source, "export const value = 'original'")
  const { createServer } = await import('vite')
  const vite = await createServer({ root: directory, configFile: false, logLevel: 'silent', server: { host: '127.0.0.1', port: 0 } })
  t.after(() => vite.close())
  await vite.listen()
  const address = vite.httpServer?.address()
  assert.ok(address && typeof address === 'object')
  const direct = await listen(previewServer().server, t)
  const tunnel = await tunnelTo(direct, t)
  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ ignoreHTTPSErrors: true })
  await page.context().addCookies([{ name: 'mew_session', value: createSession(owner.email), url: tunnel, secure: true, httpOnly: true, sameSite: 'Lax' }])
  const connected = page.waitForEvent('console', { predicate: message => message.text().includes('[vite] connected'), timeout: 8000 })
  await Promise.all([connected, page.goto(tunnel + previewEntryPath('http://127.0.0.1:' + address.port + '/'))])
  const frame = page.frameLocator('iframe')
  await frame.getByText('original', { exact: true }).waitFor({ timeout: 5000 })
  await writeFile(source, "export const value = 'changed'")
  await frame.getByText('updated: changed', { exact: true }).waitFor({ timeout: 5000 })
})

function useAppHosts(t: TestContext, origin: string) {
  const previous = process.env.MEW_PREVIEW_ORIGIN
  process.env.MEW_PREVIEW_ORIGIN = origin
  t.after(() => { if (previous === undefined) delete process.env.MEW_PREVIEW_ORIGIN; else process.env.MEW_PREVIEW_ORIGIN = previous })
}

test('an app host serves only its own port, hides Mew credentials and ends with the login', async t => {
  useAppHosts(t, 'https://p{port}.apps.example.test')
  upsertUser(owner.email, owner.user)
  const login = createSession(owner.email)
  const mew = await listen(previewServer(req => { req.headers['x-forwarded-proto'] = 'https' }).server, t)
  const seen: http.IncomingHttpHeaders[] = []
  const upstream = await listen(http.createServer((req, res) => {
    seen.push(req.headers)
    if (req.url === '/away') { res.writeHead(302, { Location: upstream + '/next?q=1' }); res.end(); return }
    if (req.url === '/public.js') res.setHeader('Cache-Control', 'public, max-age=60')
    res.setHeader('Set-Cookie', ['app=one; Domain=example.test; Path=/', '__Host-mew_preview=stolen'])
    res.setHeader('Clear-Site-Data', '"cookies"')
    res.end(req.url)
  }), t)
  const port = new URL(upstream).port, origin = 'https://p' + port + '.apps.example.test'
  const get = async (path: string, headers: http.OutgoingHttpHeaders = {}) => {
    const request = http.get(mew + path, { headers: { host: new URL(origin).host, ...headers } })
    const [response] = await once(request, 'response') as [http.IncomingMessage]
    let body = ''
    for await (const part of response) body += part
    return { status: response.statusCode, headers: response.headers, body }
  }
  const open = () => get('/p:' + port + '/start?q=1', { host: 'mew.example.test', cookie: 'mew_session=' + login })

  assert.equal((await get('/')).status, 403)
  const launch = await open()
  assert.equal(launch.status, 302)
  const ticket = launch.headers.location!.slice(origin.length)
  assert.match(ticket, /^\/__mew_app\?ticket=[\w-]{43}$/)
  assert.equal((await get(ticket, { host: 'p1.apps.example.test' })).status, 403)
  const redeemed = await get(ticket)
  assert.equal(redeemed.headers.location, origin + '/start?q=1')
  const issued = redeemed.headers['set-cookie']![0]
  assert.match(issued, /^__Host-mew_preview=v1\.[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=\d+; Secure$/)
  assert.equal((await get(ticket)).status, 403)
  const cookie = issued.split(';')[0]

  const page = await get('/start?q=1', { cookie: cookie + '; app=two', origin, referer: origin + '/from', 'cf-connecting-ip': '192.0.2.1', 'x-forwarded-for': '192.0.2.1', authorization: 'Bearer app' })
  assert.equal(page.body, '/start?q=1')
  assert.equal(page.headers['cache-control'], 'private, no-cache')
  assert.deepEqual(page.headers['set-cookie'], ['app=one; Path=/'])
  for (const name of ['content-security-policy', 'x-frame-options', 'permissions-policy', 'clear-site-data']) assert.equal(page.headers[name], undefined, name)
  const request = seen.at(-1)!
  assert.equal(request.host, new URL(upstream).host.replace('127.0.0.1', 'localhost'))
  assert.equal(request.origin, 'http://localhost:' + port)
  assert.equal(request.referer, 'http://localhost:' + port + '/from')
  assert.equal(request.cookie, 'app=two')
  assert.equal(request.authorization, 'Bearer app')
  assert.equal(request['cf-connecting-ip'] ?? request['x-forwarded-for'] ?? request['x-forwarded-proto'], undefined)
  assert.equal((await get('/public.js', { cookie })).headers['cache-control'], 'private, max-age=60')
  await get('/', { cookie, origin: 'https://other.example.test' })
  assert.equal(seen.at(-1)!.origin, 'https://other.example.test')

  const before = seen.length
  assert.equal((await get('/', { cookie, host: 'p1.apps.example.test' })).status, 403)
  assert.equal((await get('/__mew_port_preview/' + cookie.split('=')[1].split('~')[0] + '/', { host: 'mew.example.test' })).status, 403)
  // A second tab keeps the first tab's session.
  const again = await get((await open()).headers.location!.slice(origin.length))
  assert.equal(again.headers['set-cookie']![0].split(';')[0], cookie)

  destroySession(login)
  assert.equal((await get('/data.json', { cookie, accept: '*/*' })).status, 403)
  const expired = await get('/start?q=1', { cookie, accept: 'text/html' })
  assert.equal(expired.status, 302)
  assert.equal(expired.headers.location, 'https://mew.example.test' + previewEntryPath('http://localhost:' + port + '/start?q=1'))
  assert.equal(seen.length, before)

  process.env.MEW_PREVIEW_ORIGIN = 'https://apps.example.test'
  const invalid = await get('/p:' + port, { host: 'mew.example.test', cookie: 'mew_session=' + createSession(owner.email) })
  assert.equal(invalid.status, 500)
  assert.match(invalid.body, /MEW_PREVIEW_ORIGIN/)
})

test('an app on its own host scripts child frames, stores data and opens any socket path as it does on localhost', { timeout: 25_000 }, async t => {
  upsertUser(owner.email, owner.user)
  const appServer = http.createServer((req, res) => {
    if (req.url === '/child') { res.setHeader('content-type', 'text/html'); res.end('<p>loaded</p>'); return }
    res.setHeader('content-type', 'text/html')
    res.setHeader('set-cookie', 'app=one')
    res.end(`<output></output><iframe id="written"></iframe><iframe id="loaded" src="/child"></iframe><script type="module">
      const load = (frame, html) => new Promise(resolve => { frame.onload = () => resolve(frame.contentDocument.body.textContent); if (html) frame.srcdoc = html; else frame.src = '/child' })
      const written = await load(document.querySelector('#written'), '<p>written</p>')
      const loaded = await load(document.querySelector('#loaded'))
      const visits = Number(localStorage.visits ?? 0) + 1
      localStorage.visits = visits
      const socket = new WebSocket(location.origin.replace('http', 'ws') + '/api/tmux/ws')
      const reply = await new Promise((resolve, reject) => { socket.onmessage = event => resolve(event.data); socket.onerror = reject })
      document.querySelector('output').textContent = [written, loaded, visits, document.cookie, reply, location.pathname + location.search + location.hash].join(' ')
    </script>`)
  })
  const upstream = await listen(appServer, t)
  const sockets = new WebSocketServer({ server: appServer })
  sockets.on('connection', (socket, req) => socket.send(req.headers.origin + req.url!))
  const { app, server } = previewServer(req => { req.headers['x-forwarded-proto'] = 'https' })
  app.use((_req, res) => { res.type('html').send('Mew login') })
  // The production server drops sockets on paths that Mew does not know.
  server.on('upgrade', (req, socket) => { if (!req.url?.startsWith(PORT_PREVIEW_WS_PREFIX + '/')) socket.destroy() })
  const tunnel = (await tunnelTo(await listen(server, t), t)).replace('127.0.0.1', 'mew.localhost')
  useAppHosts(t, tunnel.replace('mew.', 'p{port}.'))
  const browser = await connectTestBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ ignoreHTTPSErrors: true })
  const login = createSession(owner.email)
  const signIn = (value: string) => page.context().addCookies([{ name: 'mew_session', value, url: tunnel, secure: true, httpOnly: true, sameSite: 'Lax' }])
  await signIn(login)
  const port = new URL(upstream).port, local = 'http://localhost:' + port
  const address = tunnel.replace('mew.', 'p' + port + '.') + '/docs?q=1#two'
  await page.goto(tunnel + '/p:' + port + '/docs?q=1#two')
  const result = (visits: number) => page.getByText(`written loaded ${visits} app=one ${local}/api/tmux/ws /docs?q=1#two`, { exact: true }).waitFor({ timeout: 6500 })
  await result(1)
  assert.equal(page.url(), address)
  await page.reload()
  await result(2)
  destroySession(login)
  await page.reload()
  await page.getByText('Mew login').waitFor()
  await signIn(createSession(owner.email))
  await page.reload()
  await result(3)
  assert.equal(page.url(), address)
})
